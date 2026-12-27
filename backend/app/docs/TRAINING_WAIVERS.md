# Training Waivers & Leaves of Absence

## Overview

When a department member takes a leave of absence (medical, military, personal,
etc.), the system reduces their training requirements proportionally so they are
not penalised for time they were inactive. This guide explains how training
officers create and manage leaves, how the system adjusts compliance
calculations, and what members see on their end.

---

## How It Works (The Short Version)

1. A **training officer** creates a Leave of Absence for the member with a
   start date, end date, and leave type.
2. Unless `exempt_from_training_waiver` is set, the system **automatically
   creates a linked training waiver** with matching dates. Changes to the
   leave's dates, type and reason sync to the linked waiver, and deactivating the leave also
   deactivates the waiver.
3. The system works out which **calendar months** the leave excuses, by the
   department's **Months on leave** setting.
4. Every counted requirement with a time period (annual hours, quarterly
   shifts, etc.) has its required value **reduced proportionally**:

       adjusted_required = base_required x (active_months / total_months)

5. The member's compliance percentage and met/not-met status are recalculated
   everywhere: the member's own training page, the compliance matrix,
   training reports, and program enrollment progress.

---

## Step-by-Step: Granting a Leave of Absence

### From the Waivers page

1. Open **Waivers** in the Administration part of the side menu
   (`/members/admin/waivers`).
2. Click the **Create Waiver** tab.
3. Fill in the form:

   | Field          | Description                                                                                                                                  |
   | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
   | **Member**     | Select the member from the dropdown (sorted by last name).                                                                                   |
   | **Applies To** | Two checkboxes: _Training Requirements_ and _Meeting Attendance & Shift Requirements_. Tick one or both; the hint says what will be created. |
   | **Leave Type** | Choose one: _Leave of Absence_, _Medical_, _Military_, _Personal_, _Administrative_, _New Member_, or _Other_.                               |
   | **Start Date** | First day the member is on leave.                                                                                                            |
   | **End Date**   | Last day the member is on leave (must be on or after start date). Leave blank and check **Permanent** for waivers with no end date.          |
   | **Reason**     | Optional free-text explanation.                                                                                                              |

4. Click **Create Waiver**.

**Applies To options:**

There are two options, not three. Meetings and shifts are one choice because a
Leave of Absence has no field saying which of the two it covers — scheduling,
attendance and tier grading all treat a leave as excusing both. (Until
2026-09-28 the form offered them as separate boxes, but ticking _Meeting
Attendance_ alone still created a leave that excused every shift.) A waiver
that excuses meetings but not shifts is not possible today; see
`docs/KNOWN_LIMITATIONS.md` (W13-5).

- **Both ticked**: Creates a Leave of Absence and automatically creates a linked training waiver with matching dates. This is the most common choice.
- **Training Requirements only**: Creates a standalone training waiver without a Leave of Absence. The member's meeting attendance and shift scheduling are not affected.
- **Meeting Attendance & Shift Requirements only**: Creates a Leave of Absence with `exempt_from_training_waiver = true`. Training requirements are not adjusted.

**Permanent waivers:**

- Leave the **End Date** blank and check **Permanent (no end date)** to create a waiver that never expires.
- Permanent waivers display a purple "Permanent" badge in all status columns.
- Internally, the calculation layer maps a null end date to a far-future sentinel (9999-12-31) for period calculations.

**New Member leave type:**

- The **New Member** leave type is designed for long-service members who are exempt from certain training requirements. It functions identically to other leave types for calculation purposes.

The leave appears under **Active Waivers** straight away, and the member's
requirements are adjusted the next time they are read.

### When a member asks for leave

If the department takes leave requests (**Leave of Absence** in the Members
settings), a member asks from their own profile with **Ask for leave**. Approving
the request records the leave, with the same effect as one an officer creates.

### Managing existing leaves

- **See past leaves**: The **All Waivers** tab lists every leave and waiver,
  including expired and deactivated ones.
- **Deactivate a leave**: Click **Deactivate** on its row. This performs a
  soft-delete; the record is kept for audit history but no longer affects
  calculations.

---

## What the Member Sees

On the member's **My Training** page, each affected requirement shows a blue
info banner:

> Adjusted for 2 months on leave (originally 24 hrs, adjusted to 20 hrs for 10
> active months)

The note says "waived months" for months excused by a training waiver rather
than a leave. A shift or call target that comes down to zero reads "so nothing
is owed for this period".

The progress bar and compliance percentage reflect the adjusted (lower) target.

On the member's **Profile** page (visible to officers), active leaves appear
in the sidebar as yellow cards showing the leave type, date range, and reason.

---

## Waiver Calculation Details

### What counts as a "waived month"?

The department chooses, with **Months on leave** on the compliance settings
page (`leave_month_rule`):

| Setting                       | A month partly covered by leave                               |
| ----------------------------- | ------------------------------------------------------------- |
| **Full month** (the default)  | is excused in full, however few days the leave covers         |
| **15-day rule: proportional** | is excused by the share of its days on leave                  |
| **15-day rule: half**         | is half excused at 15 or more days, and owed in full below 15 |

A month covered from its first day to its last is always excused in full. For
example, a leave from Jan 20 to Jan 31 (12 days) excuses all of January under
**Full month**, 12/31 of it under **proportional**, and none of it under
**half**.

### Overlapping leaves

Overlapping leaves are merged by day before the rule is applied, so no day
counts twice.

### Which requirements are affected?

Leaves of absence apply to **all** training requirements, unless the leave was
recorded without the _Training Requirements_ box.

Training-specific waivers (created via the `/training/waivers` API) can
optionally target specific requirement IDs via the `requirement_ids` field.
When `requirement_ids` is null, the waiver applies to all requirements.

### Requirement types that are adjusted

| Requirement type                      | Adjusted field                                                      |
| ------------------------------------- | ------------------------------------------------------------------- |
| **Hours**                             | `required_hours` is reduced proportionally.                         |
| **Shifts**, **Calls**                 | The target is reduced proportionally, then rounded down.            |
| **Evaluated shifts, evaluated calls** | The target is reduced proportionally, then rounded down.            |
| **Transports**, **Refusals**          | The target is reduced proportionally, then rounded down.            |
| **Courses**                           | Not reduced (completion is binary, not proportional).               |
| **Certification**                     | Not reduced (the member either holds a valid certification or not). |

### Frequency-based evaluation windows

The adjustment is applied within the requirement's evaluation window:

| Frequency | Window                                                 |
| --------- | ------------------------------------------------------ |
| Annual    | Jan 1 – Dec 31 of the requirement year                 |
| Quarterly | Current quarter (3-month window)                       |
| Monthly   | Current calendar month                                 |
| Biannual  | The requirement's year and the calendar year before it |
| Rolling   | The last N whole calendar months                       |
| One-time  | No window (no adjustment applies)                      |

---

## Where Compliance Is Evaluated

The waiver adjustment is applied consistently across all compliance views:

| View / Endpoint                                                        | Description                                         |
| ---------------------------------------------------------------------- | --------------------------------------------------- |
| **My Training** (`GET /training/module-config/my-training`)            | Member's personal training dashboard.               |
| **Compliance Matrix** (`GET /training/compliance-matrix`)              | Officer view: all members x all requirements.       |
| **Training Report** (`GET /training/reports/user/{id}`)                | Individual member training report.                  |
| **Requirements Progress** (`GET /training/requirements/progress/{id}`) | Per-user, per-requirement progress.                 |
| **Program Enrollment Progress**                                        | Stored progress percentages in program enrollments. |

---

## API Reference

### Member Leaves of Absence (Membership Module)

These are the endpoints the Waivers page uses for leaves.

| Method   | Endpoint                                    | Permission                   | Description                                                  |
| -------- | ------------------------------------------- | ---------------------------- | ------------------------------------------------------------ |
| `POST`   | `/api/v1/users/leaves-of-absence`           | `members.manage`             | Create a leave.                                              |
| `GET`    | `/api/v1/users/leaves-of-absence`           | `members.manage`             | List org leaves (optional `user_id`, `active_only` filters). |
| `GET`    | `/api/v1/users/{user_id}/leaves-of-absence` | `members.manage` or own user | Get a member's leaves.                                       |
| `GET`    | `/api/v1/users/leaves-of-absence/me`        | Any authenticated user       | Get your own leaves.                                         |
| `PATCH`  | `/api/v1/users/leaves-of-absence/{id}`      | `members.manage`             | Update a leave.                                              |
| `DELETE` | `/api/v1/users/leaves-of-absence/{id}`      | `members.manage`             | Deactivate (soft-delete) a leave.                            |

### Training Waivers (Training Module)

These are more granular waivers that can target specific requirements.

| Method   | Endpoint                        | Permission             | Description                                               |
| -------- | ------------------------------- | ---------------------- | --------------------------------------------------------- |
| `POST`   | `/api/v1/training/waivers`      | `training.manage`      | Create a waiver.                                          |
| `GET`    | `/api/v1/training/waivers`      | `training.manage`      | List waivers (optional `user_id`, `active_only` filters). |
| `GET`    | `/api/v1/training/waivers/me`   | Any authenticated user | Get your own waivers.                                     |
| `PATCH`  | `/api/v1/training/waivers/{id}` | `training.manage`      | Update a waiver.                                          |
| `DELETE` | `/api/v1/training/waivers/{id}` | `training.manage`      | Deactivate (soft-delete) a waiver.                        |

---

## Session Waiver Requests

A waiver above is something a training officer grants. A **session waiver
request** is something a member asks for: to be excused from one training
session that counts against them (owner decisions, 2026-11-10).

**Off until the department turns it on.** A training officer saves the policy
(`PUT /api/v1/training/waivers/requests/policy`, `training.manage`). With no
policy saved, or one that cannot be read, members cannot ask and nothing else
changes. The policy chooses:

| Setting                     | Choices                                                                 |
| --------------------------- | ----------------------------------------------------------------------- |
| `deadline`                  | before the session starts; 24 hours after it ends; 7 days after it ends |
| `cap` / `cap_period`        | no cap, or 1–365 approved requests per calendar year or any 12 months   |
| `categories`                | up to 20 labels a member picks from, optionally required                |
| `reason_text`               | off, optional or required (default required since 2026-11-29)           |
| `attachment`                | supporting documents off, optional or required (default off)            |
| `attachment_retention_days` | days a request's documents are kept once it is closed (default 365)     |
| `approver_position_ids`     | the positions whose holders decide                                      |
| `chief_alternate_user_id`   | the Chief's or President's decider when the other office is vacant      |

**Who may ask.** A member may ask about a training session that is not
cancelled and is linked to a session-attendance requirement that applies to
them, before the deadline, once per session. Not a member who is exempt from
compliance, who checked in (or was recorded as attending), or who has no
waivers left under the cap. Withdrawing a pending request frees the session to
ask again; a denied request does not, unless its session moves (below).

**A department that takes no requests** _(owner decision, 2026-12-02)_. With
the workflow's policy switched off, eligibility refuses with `refusal_code`
`disabled` ("This department does not take requests to be excused from
training sessions.", or "... from meetings."), and the event page's
`AttendanceWaiverCard` now shows that sentence instead of rendering nothing,
so a member who declined can tell the feature is off rather than broken. A
cancelled session still shows nothing.

**A member already on leave** _(owner decision, 2026-11-30)_. A training
session on a day covered by an active leave of absence, or by an active
training waiver whose `requirement_ids` cover every requirement the session
counts toward (or is null), is still allowed: the grader reduces the period's
target by leave months rather than dropping the session, so a request may
still matter. Eligibility carries `on_leave: true` and `leave_notice`, the
warning to show (worded for a leave or a training waiver, and naming the cap
when there is one). The frontend then
prefills the RSVP note "On an approved leave of absence" on a decline and
starts "Ask to be excused" unticked; the decline reminder skips the member.
A business meeting on leave is refused (`on_leave`), as before: the meeting
tally excludes it.

**Declining from the RSVP** _(owner decisions 2026-11-30 and 2026-12-05)_.
Both workflows. On a training session or business meeting the eligibility
answer allows the member to ask about, the RSVP form at Not going carries the
request: an "Ask to be excused" checkbox, ticked by default, and the request's
fields (`useExcuseRequestForm`, `ExcuseRequestFields`, shared with the card's
dialog). One submit checks the request, saves the RSVP, then sends the
request through the ordinary submit endpoint; if only the request fails the
form stays open and a second submit sends just the request. The reason lives
only on the request: the RSVP note is for organizers and is never copied into
it. Unticked, the form calls `POST .../declined-without-asking`, which records
a reminder claim with `sent_at` NULL (`record_declined_without_asking`), so no
reminder is sent; it is a no-op unless the caller's own RSVP says Not going.
The Dashboard's **Can't** and the events grid's **Not Going** open the same
form (`useDeclineWithWaiver`, `DeclineWithWaiverFlow`) when eligibility says
`allowed`; when it is not, or cannot be read, they save the one-tap decline
(failing open).

**Back to Going** _(owner decision 2026-12-05)_. An RSVP saved as going or
waitlisted withdraws the member's pending request for that event, as their
own withdrawal (`EventService._withdraw_excuse_requests`, after the RSVP
commits; a failure is logged and never undoes the RSVP). An approved request
is left for the deciders.

**A whole series** _(owner decision 2026-12-05)_. Both workflows. When the RSVP
form's decline applies to the series, the form asks `GET
.../series-eligibility?event_id=` (`series_eligibility`): the eligibility
answer for each occurrence the series RSVP covers (parent and children, still
to start, not cancelled, not drafts), oldest first. An allowed occurrence
carries `beyond_cap` when approving it and every earlier allowed one would
pass the member's limit; that is a warning on the form, never a refusal,
since the cap is enforced at approval. The form then sends one ordinary
request per allowed occurrence with the same fields (`sendEach`), stopping at
the first refusal and naming its date; a second submit sends only the
occurrences not yet sent. Unticked, it records "declined without asking" for
each allowed occurrence.

**On the attendance roster** _(owner decision 2026-12-05)_. `GET
/events/{id}/rsvps` reports `excuse_request_status` per line: the status of
the member's newest request for that event (`excuse_request_statuses`),
ignoring withdrawn and voided ones. The reason is never included. The roster
shows it beside Not going lines only.

**After the RSVP closes.** Nothing changes: the event page's request card is
offered whatever the member's RSVP, until the policy's deadline, so a member
can still ask once the RSVP deadline has passed.

**Reminder after a decline** _(owner decisions, 2026-11-29 and 2026-11-30)_. A
member whose RSVP says Not going, and whom the eligibility answer above allows
to ask, is reminded 24 hours before the deadline, or on the next 15-minute
sweep after a later decline (while the deadline is still ahead): an in-app row
in the `attendance_waiver_decline_reminder` category and an email under
`training_reminders` (`event_reminders` for business meetings), both linking to
the event page. Only departments whose policy for that workflow is enabled;
cancelled and draft events and members outside `ACTIVE_ACCOUNT_STATUSES` are
skipped, as are members who declined without asking (above). Once per
member, session, workflow and deadline, enforced by the unique key on
`attendance_waiver_decline_reminders`; claimed before sending, so a crash loses
a reminder rather than repeating one. A session whose deadline later moves is
reminded about again, including a member who declined without asking: the
question is about the session at its new time (owner decision MM7-10). Members who never answered are not reminded. The
text never carries the RSVP note. `app/services/attendance_waiver_decline_reminders.py`,
scheduled task `attendance_waiver_decline_reminders` (`*/15 * * * *`; table
added by migration `5d2e8a17c4b9`, `deadline_at` by `c4e8b1f7a620`).

**Who decides.** The current holders of the chosen positions are asked. If
that leaves nobody (no positions chosen, the positions are vacant, or the only
holder is the member asking), the Chief is asked, and failing a Chief, every
holder of `training.manage`. A Chief or a President may always decide. Nobody
decides their own request, except the Chief (below). The first decision is final, except that the Chief
may approve a denied request, with a reason, never on their own request; the
denial stays on record beside the override.

**The Chief's and the President's own requests** _(owner decision,
2026-11-13)_. The Chief's request is decided by the President's holders, and the
President's by the Chief's; the chosen positions and the fallbacks do not
apply to either. A member holding both offices is decided by any other holder
of either. When the other office has no holder, the member named in
`chief_alternate_user_id` decides, while they are a current (active or
probationary) member and not the one asking. With neither, eligibility refuses
with `refusal_code` `no_decider` ("No one can decide this request: your
department has no President and no alternate is named in the waiver settings.
Ask an officer to name one."), so the request cannot be filed. Saving the
policy refuses an alternate who is not a current member of the department, and
`GET .../policy/alternate` (the manage permission) lists the members who can
be named and whether the stored one still qualifies, for the settings screen's
warning. `_officer_route` is the one rule; routing, `may_decide` and the
decider queue all read it.

**Deciding one's own** _(owner decision, 2026-12-26)_. Most bylaws give one
office the authority to approve these waivers, so that office may approve its
own request: the Chief a training session's, the President a business
meeting's (`WorkflowSpec.self_excusing_slugs`). The request is still sent to
the other office, or the alternate, and the first decision is final either way,
so a denial by them stands and the Chief cannot override it. With neither to
send it to, it is routed to the officer themselves and `no_decider` is never
returned. The cap and the deadline apply as to anyone, and the log and the
audit entry name them as both member and decider. They cannot deny their own
request (they withdraw it) or ask themselves a question. The Chief on a meeting and the President on a training session still
cannot decide their own.

**Who is copied** _(2026-11-13)_. `cc_position_ids` names positions whose
current holders are told the outcome of each final decision (approved, denied,
the Chief's override) by an in-app notice (category `attendance_waiver_cc`).
An email copy comes from the decided template's own CC positions instead, so
nobody named in both is emailed twice. They are informed only: the
notice names the member, the session, its date and the outcome, never the
reason, category or note; it leads to `/events/{id}` while the event exists and
nowhere after. The requester and the decider are left out, and each holder gets
one notice. Withdrawals, expiries and voids of a pending or denied request are
not decisions and are not copied. An approval that stops standing is
_(2026-11-30)_: `_ReversalCopies` writes the same in-app notice, reading the policy, its holders and the members' names once per void or move, inside the
void's or move's own transaction, when a cancelled or deleted session voids an
approved request or a move reopens one. Nobody decided it, so only the member
is left out. Saving the policy refuses a CC position outside the department (400),
as it does an approver position.

**The cap** counts approved requests, by the session's date, including denials
the Chief overrode. For training, only approvals that still excuse something
count _(2026-11-30)_: `_approved_dates` drops one whose event is gone or
cancelled, whose member is now exempt, or whose session no longer counts
toward a requirement that applies to the member (`_still_excusing`). It is checked when a request is approved, not when it is
made, so several may be pending at once. Under `rolling_12_months` no 12-month
span may hold more approved requests than the cap. A Chief's override is not
blocked by the cap, but counts toward it.

**What an approval does.** The session drops out of the member's held and
attended counts for every attendance requirement it counts toward, including
one linked after the approval, and off their missed-mandatory list. It is
matched on the session, never on the day: another session that day is still
owed, and no month of an hours, shifts or calls requirement is reduced. A
member who attended anyway is still credited with attending.

**Privacy.** The reason and the deciders' notes are encrypted at rest, shown
only to the member and to those who may decide, and kept out of notifications
and the audit log. Whoever decided a request can still open it once they no
longer may decide (moved out of the approver position, say), but they then
see its outcome only: no reason, no documents, and no notes but their own. The
member's data export carries their requests, reasons
included, and the decision log of each, notes included; it does not carry
notes the member wrote as a decider on anyone else's request. Anonymizing a
departed member clears the reason and the notes; the request itself is kept.

**Email.** Each step is emailed, after it is saved, one message per person,
using templates the department edits under Communications → Email Templates:

| When                           | Template                    | To                                      |
| ------------------------------ | --------------------------- | --------------------------------------- |
| A member asks                  | _Training Waiver Requested_ | everyone the request is routed to       |
| Approved, denied or overridden | _Training Waiver Decided_   | the member                              |
| The member withdraws           | _Training Waiver Withdrawn_ | the approvers the request email reached |

- The approvers' email names the member, the session, its date and the
  category, and says whether a reason was given. **The reason is never in an
  email**; the approver reads it in the Logbook.
- Its **Approve** and **Deny** buttons open `/attendance-waivers/{id}?action=…`.
  Opening one changes nothing — mail scanners such as Safe Links and
  Proofpoint open every link in a message — because the page requires sign-in
  and decides only when the approver confirms.
- An approver may switch these off under _Training officer duties_. The
  member's decision email is always sent: it changes how their attendance is
  graded. So are the member's other notices that change it — the expiry, a
  moved start, and a decider's question — which go under _Changes to your
  training record_ rather than _Training and certification reminders_. A
  void, whose session is not held, follows the reminders choice.
- A template's **default CC**, **CC positions** (say, the Secretary) and
  **BCC** each get their own copy, which has no buttons, no category and no
  decider's note, and says it is a copy for the department's records.
- A retried send is never sent twice: each one is recorded against the
  decision-log entry and the recipient, which the database keeps unique.
- No text message is sent. The in-app notifications are unchanged.

The meeting templates (_Meeting Waiver Requested / Decided / Withdrawn_) are
sent the same way for business-meeting requests, under the event-duty and
event-change email preferences rather than the training ones. Their buttons
and the member's link open the meeting request page,
`/meetings/waiver-requests/{id}`: the training page reads only training
requests, so a meeting request opened there is not found.

**Supporting documents.** When the policy's `attachment` is `optional` or
`required`, a member may file up to three documents with a request: PDF,
JPEG, PNG or HEIC, 10 MB each, judged by the file's contents, not its name.
Since 2026-11-26 a HEIC or HEIF photo is stored as a JPEG with no EXIF or XMP
(`app/utils/heic_to_jpeg.py`, decoded with `pillow-heif` in an isolated
child process). It is malware-scanned before it is decoded and again as a JPEG; an
undecodable photo or one over 25 MP is a 400, a busy converter a 503 with
`Retry-After`, and a missing decoder a 503. A HEIC filed before 2026-11-26
is kept as filed. Since 2026-12-09 every other member upload path converts
HEIC the same way and shares the one conversion slot per worker, so a busy
slot is more likely under load. Since 2026-11-26 a JPEG or PNG is also
stored without its metadata (`app/utils/photo_metadata.py`): EXIF, GPS, XMP, IPTC, comments,
thumbnails and anything after the end of the image are removed without
re-compressing the picture, and the colour profile and the orientation are
kept. It is malware-scanned before it is stripped and again as stored; a photo
that cannot be read is a 400 ("We couldn't read this photo. Save it again and
retry."). A JPEG or PNG filed before that date, and every PDF, is kept as
filed. See `docs/KNOWN_LIMITATIONS.md` for the limits.
They can be filed with the request (`POST .../with-attachments`, multipart)
or added while it is pending; nothing is added once it is decided or
withdrawn. Under `required`, a request without one is refused. Only the
member and the people who may decide the request can open a document; a
former decider who no longer holds the position cannot. Each download is
audited (`attendance_waiver_attachment_downloaded`, ids only), is sent
uncacheable, and is named `waiver-attachment-1.pdf` and so on: the uploader's
filename is never kept, because a doctor's note's name can say what it is
about. The daily `attendance_waiver_attachment_retention` task deletes a
request's documents `attachment_retention_days` after it was decided (or, for
one withdrawn or voided, after it closed) and audits the ids it removed; the
request and its decision log are kept. Since 2026-11-23 (migration
`241c1cc27313`) the sweep also adds the number it removed to the request's
`attachments_removed_count` and stamps `attachments_removed_at`, in the same
transaction as the row deletes, and the request page reads "N documents
removed under retention on <date>" to anyone who can see the request. A
request swept before that migration has neither, so its page still says
nothing: the older audit entries cannot be split into a count per request. Anonymizing the member deletes them at
once. The data export lists each document's record (type, size, checksum,
date) but not the file. Documents never appear in the annual review or in a
notification.

**In the annual review.** An evaluation template can show a member's requests
for the review period, by session date: `training.session_waivers_summary`
(how many were made, approved, overridden, denied, withdrawn, pending,
voided and expired) and `training.session_waiver_history` (one line per request: session,
outcome with who decided, category). Neither shows the reason, a decider's
note or an attachment, and neither can be scored. See
`docs/EVALUATIONS_MODULE.md`, "Figures".

**A moved session** (owner decision, 2026-11-13). When an event's start moves
(an edit, a series edit from that event on, or a postponement), every pending
or approved request for it, in either workflow, goes back to its member:
`reconfirm_for_rescheduled_events` in `attendance_waiver_service.py`, called by
`EventService` inside the move's own transaction. The request takes the new
title, start and date, returns to pending with its decision cleared (the log
keeps it, with a `rescheduled` entry naming both times), and waits on the
member (`reconfirm_requested_at`); an approved meeting request's waiver comes
off the minutes record, `present` untouched. The deciders' prompts are
archived; the member is told in the app at once and by email after the commit.
Nobody can approve or deny while it waits. `POST .../{id}/confirm` (the member
only) sends it back to the deciders, unless the member has since checked in or,
for a meeting, a leave or the Secretary now excuses them, in which case it is
refused and the member withdraws instead. _(2026-11-30)_ A denied request on a
moved session is closed as voided (`_supersede_denial`), and its member told
they may ask again; a correction or same-day move keeps a denial as it keeps
an approval, except that a postponement (`postponed=True`) never keeps either
decision. A cancelled or deleted session voids denied requests as well as
pending and approved ones, and the Chief's override is refused on a denial
whose session is gone or cancelled (`_session_still_held`). A
change that leaves the start alone does nothing, and a second run for one move
writes nothing. A member who never answers is closed by the seven-day expiry,
which for a request waiting on its member runs at least seven days from the
notice: a start corrected weeks after the session still gives the member a
week to answer before the session counts as missed.

**Who moved or cancelled it** _(owner decision, 2026-12-02)_.
`void_pending_for_events` and `reconfirm_for_rescheduled_events` take an
optional `actor_id`: the officer is set as the actor on the `voided` or
`rescheduled` log entry and as the user on the audit event, so the request's
history reads "Voided by …" or "Session rescheduled by …". `EventService`
passes it from every path (edit, series edit, postpone, cancel, cancel series,
delete, delete series), and course cohorts, event requests and the
historical-import undo pass the actor they already had. An id that is not one
of the department's members is ignored, and an automated change names nobody.

**Log order within a second** _(2026-12-02, migration `a4b23dbf1108`)_.
`attendance_waiver_request_actions.created_at` is `DATETIME(6)`, so two entries
written in the same second (an override then a reschedule) keep the order
they were written in. Entries stored before the upgrade have a zero fraction
and still fall back to the lifecycle-rank tie-break among themselves.

**Where it is in the app.**

| Who              | Where                                                                                                                                                                                                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Training officer | **Training Admin > Settings & Data > Session Waivers** turns requests on and sets the policy above, including **Supporting documents** and how many days they are kept                                                                                                            |
| Member           | A training session's page offers **Request to be excused** when the session counts against them, shows how many waivers are left, then the request's state; the request form has a document field when the policy takes them; **My Training > My Waiver Requests** lists them all |
| Approver         | **Training Admin > Records > Waiver Requests**, or `/attendance-waivers`, lists what they decide; `/attendance-waivers/{id}` is the page their email opens, with the filed documents to download (and, for the member, to add while pending)                                      |

The email's approve and deny buttons only pre-select a choice
(`?action=approve|deny`). The page never decides on load, because mail scanners
open every link; the approver presses the button and confirms. A denial needs a
note to the member, enforced by the service (`deny`) since 2026-11-30, not
only the page. The decision email never repeats the note: the "Note" line
reads "Shown on the request page after you sign in". A meeting decision email
is mandatory, like a training one (`EVENT_DUTIES`). The Chief's override appears only on a denied request and
only to a Chief.

| Method   | Endpoint                                                             | Who                                                                    |
| -------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `GET`    | `/api/v1/training/waivers/requests/policy`                           | Any authenticated user; who decides is shown to `training.manage` only |
| `PUT`    | `/api/v1/training/waivers/requests/policy`                           | `training.manage`                                                      |
| `GET`    | `/api/v1/training/waivers/requests/policy/alternate`                 | `training.manage`                                                      |
| `GET`    | `/api/v1/training/waivers/requests/eligibility`                      | Any authenticated user, about themselves                               |
| `POST`   | `/api/v1/training/waivers/requests`                                  | Any authenticated user, for themselves                                 |
| `GET`    | `/api/v1/training/waivers/requests/mine`                             | Any authenticated user                                                 |
| `GET`    | `/api/v1/training/waivers/requests`                                  | The requests the caller may decide or decided                          |
| `GET`    | `/api/v1/training/waivers/requests/{id}`                             | The member, or someone who may decide                                  |
| `POST`   | `/api/v1/training/waivers/requests/{id}/withdraw`                    | The member, while pending                                              |
| `POST`   | `/api/v1/training/waivers/requests/{id}/confirm`                     | The member, while a moved session waits                                |
| `POST`   | `/api/v1/training/waivers/requests/{id}/approve`                     | Someone who may decide, while pending                                  |
| `POST`   | `/api/v1/training/waivers/requests/{id}/deny`                        | Someone who may decide, while pending                                  |
| `POST`   | `/api/v1/training/waivers/requests/{id}/override`                    | A Chief, on a denied request                                           |
| `POST`   | `/api/v1/training/waivers/requests/with-attachments`                 | Any authenticated user, for themselves                                 |
| `POST`   | `/api/v1/training/waivers/requests/{id}/attachments`                 | The member, while pending                                              |
| `GET`    | `/api/v1/training/waivers/requests/{id}/attachments/{attachment_id}` | The member, or someone who may decide                                  |
| `DELETE` | `/api/v1/training/waivers/requests/{id}/attachments/{attachment_id}` | The member, while pending                                              |

Since 2026-11-23 (#4608, #4619) the policy read leaves out the approver and
copy-to position ids and `chief_alternate_user_id` unless the caller holds
`training.manage` (`meetings.manage` for the meeting policy). A member removes
a document from their own pending request with the `DELETE` route; the
response's `can_remove_attachment` says when the button applies. It answers
400 once the request is decided or withdrawn, or for the last document when
the policy requires one, 403 for a decider and 404 for anyone else.

### Expiry seven days after the session

Owner decision, 2026-11-13: a request nobody has decided by seven days after
the session closes on its own, as **Expired**, for both workflows. Undecided
means pending, including while it waits on a decider's question or on the
member to confirm a moved date.

**When.** The later of the end of the seventh day after the session on the
department's calendar (its timezone, so a request for a drill on 20 November
closes at midnight between 27 and 28 November local time) and the moment a
`7d_after_end` deadline would close for the event, so a request can never
close while it could still be made. Every pending request's response carries
the instant as `expires_at`, computed by `expires_at_for` in
`attendance_waiver_service.py`; the screens show it rather than work it out.

**What happens.** The hourly `attendance_waiver_expiry` task sets the status
to `expired`, frees the session's slot, clears an open question or
reconfirmation, writes an `expired` step with no actor to the decision log,
archives the deciders' prompts, tells the member in the app and by email
("…was not decided within seven days of the session and has closed; the
session counts as missed"), and audits `attendance_waiver_request_expired`
with ids only. Each request is expired in its own transaction, guarded on
the status still being pending under its lock, so a second run or a second
worker changes nothing; the email goes after the commit, so a crash can lose
it but never send it twice (the in-app notice is committed with the expiry).

**Warning the deciders** _(owner decision, 2026-12-15)_. The people
`AttendanceWaiverService.recipients` sends a new request to (less the member
and inactive accounts) get a list two days before a pending request's last
open day (`closing_day`: the local date of the instant just before
`expires_at`) and another on that day: one in-app row in the
`attendance_waiver_closing_reminder` category and one email under the
workflow's decider kind (`training_duties` / `event_duties`) per decider and
stage, listing every request of theirs due, linking to the queue. The hourly
`attendance_waiver_closing_reminders` task (`40 * * * *`) sends from 08:00 on
the department's clock. Left out: a request waiting on reconfirmation, and
one submitted on or after the first day of the window it would be listed in.
A sweep missed on the first day of the two-day window still warns on the day
before. A request that closes at an hour rather than at midnight (a session
over several days) is listed with that hour; one closing by 09:00, before
the first list of its last day can run (`warning_day`), gets both warnings a
day earlier. Once per request, stage and
closing day, enforced by the unique key on
`attendance_waiver_closing_reminders` (migration `28d4027b4355`), so a request
whose session moves is warned about again for its new closing day; claimed
and committed before sending, so a crash loses a warning rather than
repeating one. `app/services/attendance_waiver_closing_reminders.py`.

**Escalating on the last day** _(owner decision, 2026-12-15)_. With the
"today" list, the Chief (`AttendanceWaiverService.closing_escalation`), and
for a business meeting the President too, gets a list of the requests still
undecided that close that day, in the `attendance_waiver_closing_escalation`
category under the decider email kind. Left out: a request the officer was
already sent as a decider, and the Chief's or President's own request (both
excluded, since either may decide the other's). No permission changes: both
may already decide every member's request but their own. A request made on
its last open day, which its deciders get no list for, is still escalated
_(owner decision, 2026-12-16)_: it claims the stage `escalation` instead of
`today`, which sends the escalation alone, once. So does one closing by 09:00 and made that morning, after its warnings went out the day before (`warning_day`), while a sweep still runs before it closes.

**Escalating at filing** _(owner decision, 2026-12-16)_. The sweep is hourly, so a request made after its last run before the request closes was never escalated. Filing now sends the escalation at once, at any hour, for a request made on or after its warning day (`AttendanceWaiverClosingReminders.escalate_new`, called by `submit` and `submit_series` after the commit and the deciders' notices). It claims the same `escalation` row, so the sweep finds it claimed and sends nothing more; a request made earlier is left to the sweep. A failure is logged and never fails the filing, and the sweep still escalates the request if it runs before the request closes.

**Waiting five minutes before escalating** _(owner decision, 2026-12-20)_. Sending at filing let a member who withdrew and asked again alert the Chief once per change, since each new request has its own claim. Such a request is now escalated only once it has stayed pending for `SETTLE` (five minutes, `settled`), by the scheduled task `attendance_waiver_escalations` (`* * * * *`, `AttendanceWaiverClosingReminders.escalate_settled`), at any hour; the hourly sweep applies the same wait. Withdrawing and asking again restarts it, so the officers hear about the request that stands, and one withdrawn inside the wait is never mentioned. Once an alert has gone out, a request made after it waits its own five minutes and is escalated again (owner's choice). A request that closes before it would settle, or within `SETTLE_MARGIN` (two minutes, two ticks of the task) after, is still escalated at filing by `escalate_new`, since waiting would tell the officers after it closed: one settling between the last tick and its closing would otherwise never be told. Same `escalation` claim, so nothing is sent twice for one request.

**Reminding the member** _(owner decision, 2026-12-15)_. A pending request
waiting on its member, an officer's question (`info_requested_at`) or a moved
session to confirm (`reconfirm_requested_at`), gets the same two reminders on
the same days and hours, sent to the member: stages `member_two_days` and
`member_today` in the same claim table, category
`attendance_waiver_member_reminder`, the member-record email kind, one notice
per member and stage listing every such request, linking to where they
answer it (My Training, or the meeting's page). A request asked of the member
on or after the first day of a window is left out of that window, as for the
deciders. Claimed and committed before sending, like the deciders' lists.

**An expired request is an absence.** Nothing excuses it: the graders and the
meeting attendance figures read only approved requests. It can no longer be
approved, denied or withdrawn, and the Chief's override applies only to a
denial. The annual review counts it as `expired`, its own figure, not a
denial. Its documents follow the retention period from the day it closed.

### Asking the member for more information _(2026-11-13)_

Anyone who may decide a request may ask its member a question first, while the
request is pending, no question is already open (`info_requested_at` is NULL)
and it is not waiting on the member to reconfirm a moved session
(`reconfirm_requested_at` is NULL). Asking writes an `info_requested` log entry
whose note is the question, sets `info_requested_at`, and leaves the status
**pending**. The deciders' in-app prompts are archived, and the member gets an
in-app notice and an email naming who asked and the session, **never the
question**; the training notice links to My Training, where the answer form is.

Only the member answers, while the question is open. Answering writes a
`member_responded` entry whose note is the answer, clears
`info_requested_at`, and prompts the deciders again (in-app and email, worded
"answered your question", never the answer). The person who asked is told as
well, even when they are a Chief or President outside the request's route, as
long as they still may decide. Any number of rounds may follow, one open
question at a time.

Deciders may approve or deny without waiting for the answer; deciding,
withdrawing and voiding all clear `info_requested_at`. Questions and answers
are log notes, encrypted at rest like every note, and appear in no
notification, email, log line or audit row (audit rows carry ids only).
`describe` reports `can_request_info` (a decider, and the state above) and
`can_respond` (the member, while a question is open); `GET .../mine` returns
each request with its log so the member can read every round.

| Method | Endpoint                                              | Who                                                 |
| ------ | ----------------------------------------------------- | --------------------------------------------------- |
| `POST` | `/api/v1/training/waivers/requests/{id}/request-info` | Someone who may decide, body `{note}`               |
| `POST` | `/api/v1/training/waivers/requests/{id}/respond`      | The member, while a question is open, body `{note}` |
| `POST` | `/api/v1/meetings/waiver-requests/{id}/request-info`  | As above, for a business-meeting request            |
| `POST` | `/api/v1/meetings/waiver-requests/{id}/respond`       | As above, for a business-meeting request            |

A request in the wrong state is refused with 400 and a sentence saying why.

### The waiver report _(2026-12-15)_

The queue shows what one officer may decide. The report shows every request
in the department and what became of it, for the officers who manage the
workflow (owner decision 2026-12-15):

| Method | Path                                              | Who                                     |
| ------ | ------------------------------------------------- | --------------------------------------- |
| `GET`  | `/api/v1/training/waivers/requests/report`        | `training.manage`, paged                |
| `GET`  | `/api/v1/training/waivers/requests/report/export` | `training.manage`, the same rows as CSV |
| `GET`  | `/api/v1/meetings/waiver-requests/report`         | `meetings.manage`, paged                |
| `GET`  | `/api/v1/meetings/waiver-requests/report/export`  | `meetings.manage`, the same rows as CSV |

Each takes `date_from` and `date_to` (session dates, inclusive) and `status`;
a range that ends before it starts is refused with 400. Rows run latest
session first.

A row is the member, the session, its date and start, the status (an approval
the Chief gave on override reads "Approved (Chief override)"), when it was
submitted, and who decided it and when. **Neither the reason nor the category
is in it** (owner decision 2026-12-15): either can be medical, and a report is
read and passed around far more than one request is. Both stay on the request
page, for whoever may decide it.

The CSV's times are on the department's clock, and it is written with
`SafeCsvWriter`, so a name that starts with `=` cannot run as a formula. Each
export writes one `attendance_waiver_report_exported` audit event naming the
workflow, the filters and the row count, never a member, and commits it before
the first byte is sent. The file streams in batches of 500 requests, read from a
session of its own in one transaction, so a large department's export never
holds every row at once and a request filed mid-download cannot shift a later
batch (Codex security review of #5289; owner decision 2026-12-15). Both export
routes are on the security monitor's export list. Reading the report on screen is logged
too, as report generation is (`SECURITY.md`, Data Access; owner decision
2026-12-15): each page read writes one `attendance_waiver_report_viewed` event
with the workflow, the filters, the page, the total and the ids of the
requests shown, never a name or anything a request says.

---

## Example Scenario

**Situation**: Firefighter Smith takes a 3-month medical leave from March 1
through May 31. The department requires 24 hours of training per rolling
12-month period.

1. An officer opens **Waivers > Create Waiver** and records a leave for Smith:
   - Type: Medical
   - Start: 2026-03-01
   - End: 2026-05-31
   - Reason: "Shoulder surgery recovery"

2. March, April and May are each covered in full, so **3 months are waived**
   whichever **Months on leave** setting the department uses.

3. Smith's annual training requirement is adjusted:
   - Total months: 12
   - Waived months: 3
   - Active months: 9
   - Adjusted requirement: 24 x (9 / 12) = **18 hours**

4. If Smith has completed 18 or more hours during the active months, they
   show as **compliant** in the compliance matrix, training reports, and
   their own My Training page.

5. Smith's meeting attendance is also adjusted: any meetings held during
   March–May are excluded from the attendance denominator, so Smith's
   attendance percentage and voting eligibility are not penalised.

---

## Meeting Attendance

A Leave of Absence also affects **meeting attendance** calculations.
Meetings that fall within the leave period are automatically excluded from
the attendance denominator so the member's attendance percentage is not
penalised for meetings they could not attend.

### How it works

The attendance calculation is:

    attendance_pct = meetings_attended / eligible_meetings × 100

Where:

    eligible_meetings = total_meetings − per-meeting_waivers − meetings_during_leave

Any meeting whose `meeting_date` falls between a leave's `start_date` and
`end_date` (inclusive) is excluded.

**Check-in wins** (owner decision, 2026-11-10): a meeting the member was
marked present at counts as attended even if they also hold a waiver for it.
A per-meeting waiver excuses only a meeting the member missed. The rule lives
in `tally_attendance`, which the voting check, the attendance dashboard and
the annual evaluation all use, and the election attendee import copies the
same present members.

### Where attendance is affected

| View / Endpoint                                                 | Description                                          |
| --------------------------------------------------------------- | ---------------------------------------------------- |
| **Attendance Dashboard** (`GET /meetings/attendance/dashboard`) | Secretary's per-member attendance summary.           |
| **Voting Eligibility** (election service)                       | Uses attendance % to determine if a member can vote. |

### Per-meeting waivers vs. Leave of Absence

There are two ways a meeting can be excluded from a member's attendance:

1. **Per-meeting waiver**: An officer grants a waiver for a specific meeting
   (via the meeting detail page or `POST /meetings/{id}/attendance-waiver`,
   with `user_id` and `reason` in a JSON body; the reason is kept out of the
   URL and the audit log). This sets `waiver_reason` on the `MeetingAttendee`
   record. An approved member request (below) sets the same waiver.

2. **Leave of Absence**: Created on the Waivers page. Automatically excludes
   all meetings whose date falls within the leave period — no need to grant
   individual per-meeting waivers.

Both are subtracted from the denominator independently.

### Business-meeting waiver requests

A member can ask to be excused from a business meeting, in the same engine as
session waiver requests (`AttendanceWaiverService` bound to the
`business_meeting` workflow) and with the same rules: deadline presets, one
request per meeting, withdraw, the cap (counting only approved **meeting**
requests, Chief overrides included), one decision, and the Chief's override of
a denial. What differs:

- **Its own policy**, at `organizations.settings["meetings"]["waiver_policy"]`,
  saved by the Secretary through `PUT /api/v1/meetings/waiver-requests/policy`
  (`meetings.manage`). Off until saved; the generic settings save cannot write
  it.
- **It is about the business_meeting event**, since members cannot see a
  minutes record until it is approved. Not when the member checked in (or is
  marked present on the minutes record), when a leave of absence covers the
  meeting, or when the Secretary has already waived it.
- **Routing**: the chosen positions; failing them, the Secretary; failing the
  Secretary, every holder of `meetings.manage`. A Chief or a President may
  always decide. The Chief's and the President's own requests are routed as in
  training (to the other office, then the meeting policy's own named alternate).
- **Approving writes the waiver** onto the meeting's minutes record: the
  `MeetingAttendee` row gets `waiver_reason` "Excused: approved request" (plus
  the category), `waiver_granted_by` the decider and `waiver_request_id` the
  request; `present` is left alone (check-in wins). Never the member's reason:
  `waiver_reason` is plain text shown on voting and ballot screens, and the
  reason stays encrypted on the request. If the minutes record does not exist
  yet, `MeetingsService.create_from_event` carries approved requests over when
  it builds one (absent members get a row with `present=False`). A minutes
  record created by hand, with no event, cannot be requested; the Secretary's
  grant still works on it.
- Cancelling or deleting the event voids pending **and approved** requests
  (training ones too), and since 2026-11-30 denied ones as well (see "A moved
  session" above). An approved request voided this
  way stops counting toward the member's yearly limit, and a meeting waiver
  comes off the minutes (owner decision 2026-11-23, #4619). Before then only
  pending requests were voided. A correction to a session that had already
  started, or a move that stays on the same local date, keeps an approval
  rather than sending it back for confirmation. The member is told in the app and, once the
  cancellation or deletion commits, by email (`void_pending_for_events`
  returns the notices; `EventService` sends them with `send_member_notices`).
  Undoing a historical import's drills or staffing, which deletes the events
  it made, does the same: the undo endpoint sends them after its commit. Each
  email is claimed against the `voided` (or `rescheduled`) log entry and the
  member, so a retried send is not sent twice.

The routes mirror the training ones under `/api/v1/meetings/waiver-requests`
(`policy`, `eligibility`, submit, `mine`, the decider queue, one request,
`withdraw`, `approve`, `deny`, `override`).

---

## Auto-Linking: LOA ↔ Training Waiver

When a Leave of Absence is created (and `exempt_from_training_waiver` is not
set), the system automatically creates a linked training waiver:

1. **On LOA creation**: A `TrainingWaiver` record is created with the same
   `start_date` and `end_date`. The LOA stores the waiver ID in
   `linked_training_waiver_id`.

2. **On LOA date change**: If the LOA's dates are updated, the linked waiver's
   dates are updated to match.

3. **On LOA deactivation**: The linked training waiver is also deactivated.

4. **On exempt toggle**: If `exempt_from_training_waiver` is set to `true` on
   an existing LOA that has a linked waiver, the linked waiver is deactivated.
   If set back to `false`, a new waiver is created.

This ensures that an LOA created on the Waivers page and one created by approving a
member's request give the same result, with no separate training waiver to
create by hand.

---

## FAQ

**Q: Do I need to create both a Leave of Absence and a Training Waiver?**

No. When you create a Leave of Absence (from any UI), the system
automatically creates a linked training waiver unless you explicitly opt out
with the `exempt_from_training_waiver` flag. You only need a separate
standalone Training Waiver if you want to waive specific requirements while
keeping others active (tick only _Training Requirements_ on the Waivers page).

**Q: What happens if I deactivate a leave?**

The leave is soft-deleted, and its linked training waiver (if any) is also
deactivated. The member's requirements revert to the full unadjusted values.
Their compliance status is recalculated on the next page load.

**Q: Can a leave cover only part of a month?**

Yes. For **training**, what a partly covered month excuses depends on the
department's **Months on leave** setting: the whole month by default. See
[What counts as a "waived month"](#what-counts-as-a-waived-month). For **meeting attendance**, any
meeting whose date falls within the leave period is excluded regardless of how
many days the leave covers in that month.

**Q: Does the leave affect shift scheduling?**

The Member Leave of Absence is also read by the shift module to exclude the
member from scheduling during the leave period.

**Q: Do I need to grant per-meeting waivers for each meeting during a leave?**

No. The Leave of Absence automatically excludes all meetings during the leave
period. Per-meeting waivers are only needed for one-off absences outside a
formal leave.

**Q: Where can I see all waivers across the department?**

Navigate to **Members > Admin > Waivers** for a unified view of all waivers
(training, meetings, shifts). Training officers can also see training-specific
waivers in the **Training Admin > Dashboard > Training Waivers** tab.

**Q: What is the compliance summary card on member profiles?**

The profile card shows the member's Compliance Matrix standing as a
green/yellow/red indicator: green compliant, yellow at risk, red
non-compliant, against the member's compliance profile thresholds or else the
department's (2026-11-20). Waivers adjust it the same way they adjust the
matrix. Certificate expiry counts are shown for information and lower the
standing only through a requirement that grades the certificate.

## Officer-granted waivers: notices, leaves and access logging (2026-11-30)

Owner decisions of 2026-11-30.

- **The member is told.** Create, PATCH and DELETE on `/training/waivers`
  queue `training_waiver_notices.send_training_waiver_notice` after the commit.
  It writes an in-app row (category `training_waiver_update`) and sends an
  email through `send_waiver_email` under `TRAINING_RECORD_CHANGES`, which is a
  required kind. The notice gives the officer, the dates and the requirement
  names; never the reason or the waiver's type. `notice_kind` decides from the
  waiver before and after the request (start, end, requirements, active), so a
  repeat sends nothing. An officer's own waiver is not notified.
- **A leave's waiver is read-only.** PATCH and DELETE answer 409 for a waiver
  that `member_leaves_of_absence.linked_training_waiver_id` names. The leave
  excuses the member itself (`_leave_and_waiver_periods`), so an edit to its
  waiver could only widen what was excused, never narrow it.
- **Fully excused is met, shown as excused** (2026-12-01; 2026-11-30 had it
  not graded). `fully_excused` in `training_waiver_service` is true when
  waivers and leave excuse every month of the period. The grader then returns
  `completed` with `excused=True` for an hours, shifts, calls or evaluation
  requirement, instead of `adjust_required`'s floor of one active month. A
  session-attendance requirement with sessions held and none charged gets the
  same. `RequirementEvaluation.excused` reaches the matrix item and My
  Training's card (`excused`), which say "Excused" and never present it as met;
  the percentage counts it as met. `adjust_required` itself is unchanged.
- **Reads are audited.** `GET /training/waivers` writes
  `training_waivers_listed` with the waiver ids read, when any belongs to
  someone other than the caller. The request list and detail endpoints of both
  workflows write `attendance_waiver_requests_read`
  (`describe(log_read=True)`) when they show another member's reason and
  notes. Ids only. A member reading their own request, and a decision's
  response, are not logged.
