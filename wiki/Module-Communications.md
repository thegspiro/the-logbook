# Communications Module

The Communications module covers how the department reaches its members:
**Department Messages** (internal announcements with read/acknowledgment
tracking and multi-channel delivery), **Email Templates**, and the outbound
**Message History** log. This page focuses on Department Messages; notification
_rules_ and the member notification inbox are covered under
[Events](Module-Events) and the Notifications page.

## Key Features

- **Department Messages** — leadership announcements targeted to everyone, to
  specific roles, to member statuses, or to hand-picked members.
- **Multi-channel delivery** — every targeted member gets an in-app
  notification (bell inbox, dashboard card, Messages page) **and an email**
  (the record-of-notice channel, sent for every priority); **urgent** messages
  add SMS (when Twilio is configured, the member has a mobile number, and the
  member has granted express SMS consent).
- **Required acknowledgment** — messages that members must confirm they've read.
  They stay "pending" until acknowledged, and officers get a per-recipient
  report of who has and has not acknowledged (with an audience denominator).
- **Scheduled send** — schedule a message to publish (and escalate) at a future
  time; it stays hidden until then.
- **Persistent messages** — stay on each member's dashboard until that member
  clears them; the clear is theirs alone. They follow the roster: members who
  join receive them, and members who leave stop owing them _(2026-12-22)_.
- **Editing & soft delete** — edit a message in place; deleting hides it from
  members but preserves read/acknowledgment records as compliance evidence.
- **Rename-safe role targeting** — role-targeted messages follow the role's
  identity, so renaming a role never silently stops delivery.
- **Member controls** — members opt out of urgent-SMS texts under
  My Account → Notifications (SMS also requires express consent under My Account →
  Privacy → Privacy Choices); the in-app notification is always delivered, and
  the department-message **email cannot be opted out of** — it is the record
  that the member was notified. Since 2026-09-28 every other member email is on
  one required/optional list, with a switch per optional email for members and
  a **Member Emails & Texts** page for leadership (see
  [below](#member-emails-and-notification-stacks-2026-09-28)).
- **Notification stacks** _(2026-09-28)_ — two or more in-app notifications of
  one category fold into one expandable row in the inbox and on the dashboard.

## Pages

| Page                        | Route                                         | Audience    | Permission                                                                                                                              |
| --------------------------- | --------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Messages (inbox)            | `/messages`                                   | All members | Authenticated                                                                                                                           |
| Department Messages (admin) | `/communications/messages`                    | Officers    | `notifications.manage`                                                                                                                  |
| Email Templates             | `/communications/email-templates`             | Admins      | `settings.manage` or `organization.update_settings` _(the second since 2026-12-22)_                                                     |
| ↳ **Footers** tab           | `/communications/email-templates?tab=footers` | Admins      | `settings.manage` or `organization.update_settings`, as the page _(2026-08-10; linkable 2026-08-11)_                                    |
| Suggestions                 | `/suggestions`                                | All members | Authenticated — the **Review** tab appears only for a box's reviewers _(2026-09-23)_                                                    |
| Suggestion Box Management   | `/communications/suggestion-boxes`            | Admins      | `suggestions.manage` — configures boxes, **does not read them** _(2026-09-23)_                                                          |
| Member Emails & Texts       | `/communications/member-emails`               | Admins      | View: `settings.manage`, `organization.update_settings` or `notifications.manage`; make an email required: the first two _(2026-09-28)_ |
| Member Email Opt-Outs       | `/communications/member-emails/opt-outs`      | Admins      | `settings.manage`, `organization.update_settings` or `notifications.manage` — read-only _(2026-11-05)_                                  |

Members also see messages needing their attention (unread, unacknowledged, or
persistent) on the **dashboard** "Department Messages" card and in the
notification **bell**.

## API Endpoints

```
# Admin (notifications.manage)
GET    /api/v1/messages                         # List (include_inactive, search, priority, pagination)
POST   /api/v1/messages                         # Create (optional scheduled_at defers publish)
GET    /api/v1/messages/roles                   # Roles available for targeting (id, name, slug)
GET    /api/v1/messages/{id}                     # Get one
PATCH  /api/v1/messages/{id}                     # Edit / reschedule
DELETE /api/v1/messages/{id}                     # Soft-delete (read/ack records preserved)
GET    /api/v1/messages/{id}/stats               # Read/ack counts + audience denominator
GET    /api/v1/messages/{id}/acknowledgments     # Per-recipient read/ack breakdown

# Member (authenticated)
GET    /api/v1/messages/inbox                    # Messages targeted to me
GET    /api/v1/messages/inbox/unread-count        # My unread/pending count
POST   /api/v1/messages/{id}/read                # Mark read
POST   /api/v1/messages/{id}/acknowledge         # Acknowledge (ack-required messages)
```

## Suggestion Boxes _(2026-09-23)_

<!-- video: 07-secretary-03-suggestions.mp4 -->
<!-- /video -->

<!-- video: 8ar-suggestion-box-vertical.mp4 -->

> **Short:** [A Suggestion Box Nobody Can Trace](https://www.youtube.com/shorts/mwT8VLUJawk)

<!-- /video -->

<!-- video: 8az-compliance-box-vertical.mp4 -->

> **Short:** [Your Department Already Has a Compliance Box](https://www.youtube.com/shorts/8Q5vn5paV3k)

<!-- /video -->

A department can run any number of suggestion boxes, each with its own
reviewers (positions and/or members), an **Anonymity** rule (**Submitter
chooses**, **Always anonymous**, **Always named**) and an **Allow follow-up**
switch. Members submit from **Suggestions** in the sidebar with a title,
details and up to five screenshots; reviewers set a disposition (**New**,
**Under review**, **Accepted**, **Implemented**, **Declined**, **Duplicate**),
keep an internal note and — in a follow-up box — reply in a thread. A reviewer
can **forward** one suggestion to other members or positions, who then review
that suggestion only.

- **`suggestions.manage` configures boxes and reads nothing.** Only a box's own
  reviewers read its submissions, which is what makes a complaints box possible.
  Seeded on the three chief ranks, President and Communications Officer, and
  back-filled onto existing installations by migration `394600cbfae2`.
- **Anonymity is structural:** no author id, no audit entry, day-precision
  timestamps, screenshots re-encoded (EXIF and filenames dropped). An anonymous
  submitter follows up with a one-time key whose SHA-256 digest alone is
  stored; a lost key cannot be recovered. What it does **not** cover —
  correlation by someone with access to the server's database, mail records,
  or a proxy the operator runs in front of the app — is in
  `docs/KNOWN_LIMITATIONS.md`.
- **Emails carry a link, never the content.** Anonymous submitters are never
  emailed.
- **Not gated by the Communications module switch**, which defaults off.
- **Missing answers are named on the field** _(2026-11-20, forms batch 24)_.
  The member's form is `noValidate`; Continue and Submit are never disabled.
  An unanswered required question, a missing title or details is named on its
  field. The submit endpoint answers a refused answer with a 400 string naming
  the question's label in quotes, and the form returns to the questions step
  with the reason on that question. The box dialog names a question with no
  wording, a choice question with no options or an option with no label before
  sending, and maps a 422 on `intakeQuestions.N.key` onto the Questions
  section.

**Added 2026-09-24 → 09-30:**

- **A default Compliance box** in every department, reviewed by the new seeded
  **Compliance Officer** position, anonymous-optional with follow-up. It is
  created **open**, so reports filed before anyone holds the position wait
  unread — appoint one promptly. Migrations `3c918c06466d` (seed, inactive) and
  `7d2b4e8a1c35` (switch on unedited seeds). The position also signs email as
  `{{compliance_officer_name}}` and friends.
- **Notices.** Reviewers get a bell entry, a web push where configured, and an
  email. _(2026-11-30, MSG2-22)_ The email is sent before the push, and each
  device's push failure is caught and logged by type on its own, so a failing
  or stalled push service no longer skips the email (Pitfall #18); **Also notify** names positions or members who are told a box received
  something but cannot open it. A **Suggestion Submitted** notification rule
  switches the new-submission notices off. The email is the optional
  "Suggestion box" kind a member can turn off.
- **Status history and public responses.** In a follow-up box the submitter
  sees a timeline from receipt through each status, and reviewers can write a
  **Response to the submitter** (2,000 characters) that appears on it under
  "Reviewers", never a name.
- **Idea board**, per box and off by default: reviewers publish their own title
  and summary (never the submission, screenshots or sender) and every member
  can vote.
- **Delete a box.** An empty box deletes after a confirmation; one with
  submissions offers **Archive instead** and needs its name typed for **Delete
  permanently**. Audited as `suggestion_box_deleted`.
- **Not logged** _(2026-09-30)_. Submission and follow-up requests are left out
  of the bundled nginx and backend access logs, and a failed one is not filed on
  Error Monitoring under the member's name. A proxy the operator runs in front
  must be configured the same way.
- **The submit form states the screenshot rules**: PNG, JPEG, WebP or GIF, 10 MB
  each, scaled to 2560 px on the longest side, animated GIFs to their first
  frame.

API under `/api/v1/suggestions` (`/boxes`, `/mine`, `/follow-up/*`, `/review/*`,
`/admin/*`). Engineering detail:
[`docs/COMMUNICATIONS_MODULE.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/COMMUNICATIONS_MODULE.md#suggestion-boxes-2026-09-23).
Walkthrough:
[`docs/training/07-documents-forms.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/07-documents-forms.md#suggestion-boxes).

## Delivery matrix

| Priority / flag         | In-app | Email | SMS |
| ----------------------- | :----: | :---: | :-: |
| Normal / Important      |   ✅   |  ✅   |  —  |
| Requires acknowledgment |   ✅   |  ✅   |  —  |
| Urgent                  |   ✅   |  ✅   | ✅  |

Email goes out for **every** message — it is the record-of-notice channel and is
not filtered by the member's email preference or consent. Important/urgent
messages carry an `[IMPORTANT]`/`[URGENT]` subject prefix.

Escalation runs as a background task (posting stays instant) and is
**rate-limited per organization** on the email/SMS channels so a runaway or
compromised account can't blast the whole department; the limiter fails open so
real urgent alerts still go out if the limiter is unavailable.

## Scheduled publishing

A message with a future `scheduled_at` is created hidden and published by the
`publish_scheduled_messages` scheduled task (runs every ~15 minutes), which marks
it live and escalates it. An already-published message cannot be moved back to a
future time (that would re-send it); pending messages remain reschedulable.

_(2026-11-28)_ The task clears `scheduled_at` and writes a message's recipient
rows in one savepoint, so a message that fails to publish stays scheduled and
is tried on the next run instead of going live for nobody. The edit form hides
the schedule field on a published message, sends the expiry and schedule only
when changed (an expired message can now be edited), and a published message's
audience is re-resolved only when its stored audience changes. Of that
review's open items, three were built on 2026-12-22: a retry whose channel no
longer applies is retired and the limit counts only a real send (MSG2-12), the
picker offers only **Active** and **Probationary** (MSG2-13), and the author is
left out of the audience (MSG2-15). The last two followed the same day:
standing notices follow the roster through the `sync_standing_messages` task,
with a per-member Dashboard clear (MSG2-14), and members acknowledge again only
when the editor ticks **Ask everyone to acknowledge again**, or are told when
acknowledgment first becomes required (MSG2-16).

## Recent Changes (2026-07-17)

### Features

- Cross-channel escalation (in-app + email + SMS) by priority.
- Required-acknowledgment enforcement + per-recipient acknowledgment report.
- Scheduled send; in-place editing; soft delete preserving ack evidence.
- Rename-safe role-id targeting (existing messages backfilled).
- Admin search / priority filter / pagination; clickable links in bodies.
- Member `sms_notifications` preference for urgent-message SMS.

### Data Model Changes

`department_messages` gained `deleted_at` (soft delete), `scheduled_at`
(deferred publish), and an `idx_dept_msg_scheduled_at` index; role targeting now
stores role **ids** rather than names. `department_message_reads` continues to
track per-user `read_at` / `acknowledged_at` and is retained on soft delete.

### Safety

- Message content is escaped on every surface (web, email subject/body); SMS is
  plain capped text — no injection path via a malicious message.
- The delivery path is fully failure-isolated: one bad message can't halt the
  scheduled-publish batch.

See the member/officer how-to in the
[Documents, Forms & Communications training guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/07-documents-forms.md#department-messages).

## Email Templates (2026-08-07)

<!-- video: 07-secretary-08-email-templates.mp4 -->

> **Video:** [Email Templates](https://www.youtube.com/watch?v=i8m9ubMJ-qA)

<!-- /video -->

**Saving with a refused field** _(2026-11-20, forms batch 24)_. The editor's
**Save** is no longer greyed out while a CC or BCC list holds a bad address.
A refused subject, body or copy list is named on its field and left out of the
update, so the rest saves; what was typed is put back after the draft
re-seeds from the saved template, and the field stays flagged until fixed.

### Catalogue Categories

The template catalogue had grown past three dozen entries rendered as a single
flat scroll. Templates are now grouped into collapsible categories with
per-category counts. _(2026-11-14)_ The categories are now **Members &
Accounts, Prospective Members, Events & Scheduling, Training & Certifications,
Meetings & Minutes, Elections & Voting, Inventory & Property, Performance
Evaluations, Suggestion Boxes, Department Store** and **Other**. Within a
category, templates follow the order `TEMPLATE_CATEGORIES` declares, then
name; they used to follow the `template_type` ENUM's declaration order. A
drift guard in `TemplateList.test.tsx` fails when any type but `custom` lands
in **Other**.

Ten notices that were built in code became templates (migration
`c4e81b7a2d95`); see
[Election and minutes notices are templates](#election-and-minutes-notices-are-templates-2026-11-14)
below, and
[guide 08, Email Templates](https://github.com/thegspiro/the-logbook/blob/main/docs/training/08-admin-reports.md#email-templates).

Two behaviours that keep the grouping from getting in the way:

- An active **search expands every group**, so a hit is never hidden behind a
  collapsed header.
- The category holding the **selected** template is force-expanded, so the
  selection cannot scroll out of view.

### Template copies on every send, and CC by position _(2026-11-13)_

Until #4248 a template's **Default CC** and **Default BCC** were used only by
scheduled emails; every immediate send dropped them (defect D1).

- `send_email` now adds the stored template's CC, CC positions and BCC to
  every send that names a template type. Test sends and the scheduled-email
  task pass `apply_template_copies=False`; the scheduled task merges its own
  copies.
- **Never copied:** the credential templates (`ALWAYS_SENT_TYPES`: welcome,
  password reset, IT password, ballot, applicant status link, follow-up
  form, contact changed), `custom`, the attendance-waiver types (which send
  their own copies without buttons, category or the decider's note), the
  pre-meeting package, and _(2026-12-02)_ the medical templates
  `screening_scheduled` and, _(2026-12-05)_, `screening_appointment_reminder`
  and `screening_expiry_reminder`, with _(2026-12-07)_
  `screening_appointment_day_of` and _(2026-12-15)_
  `medical_clearance_digest` (`RECIPIENT_ONLY_TYPES`). The editor says so on a credential template: _"This
  email carries a password, a sign-in or reset link, a ballot link or an
  applicant's private link, so it is never copied to anyone."_
- _(2026-12-06)_ **Scheduling** an email (`POST /email-templates/schedule`)
  with CC or BCC addresses is refused (400, "This email is sent to its
  recipient alone and cannot be copied to anyone") when the template it sends
  is never copied. The check reads the type of the template the `template_id`
  resolves to, the one the send task renders, not the `template_type` the
  request declares, so pairing a copyable type with a credential or medical
  template's id no longer carries the copies through (MSG2-37). An unknown or
  other-department `template_id` answers 400 "Invalid email template".
- **CC positions** (`email_templates.default_cc_position_ids`): a checkbox
  list under **Default CC / BCC Recipients**. Whoever holds a chosen position
  when an email is sent is CC'd, limited to current members. Saving checks
  each position is in the department, and is audited.
- Saved CC addresses that never fired before now do; `docs/UPGRADING.md` asks
  operators to review them.

### Medical Screening Scheduled _(2026-12-02)_

**Medical Screening Scheduled** (`screening_scheduled`, under **Training &
Certifications**) is emailed to a member when an officer saves their
screening record as Scheduled for today or later, or moves it to a new date.
_(2026-12-05)_ It also goes to an applicant still in the pipeline when their
record is scheduled, at the address on the application; their copy links to
a private public page (`/physicals/<token>`) rather than the members' page.
It names the screening and the date, adds the office from the physicals
information page, and links to that page (**Open the Information Page**).
It never names a result, status or note, and the subject ("Your appointment
is scheduled for {date}") names neither the member nor the screening. A
department can reword it, test-send it (the date is placed two weeks out) or
switch it off; with no stored row it is on.

It is **never copied**. The **Default CC / BCC** section shows no fields,
only: _"This email names a member's medical screening, so it goes to the
member alone and is never copied to anyone."_ Saving copies on it through the
API is refused. It is also sent without a message-history copy. Full rules:
[Medical Screening](Module-Medical-Screening#5-the-scheduled-screening-email-2026-12-02).

_(2026-12-05)_ With an appointment time on the record, `{{scheduled_date}}`
reads "January 12, 2027 at 9:30 AM", and `{{scheduled_time}}` holds the time
alone. The email attaches `appointment.ics`, a calendar event always titled
"Medical appointment". The record form's **Email the member a confirmation**
box skips the email for one save.

### Medical screening reminders _(2026-12-05)_

Three more templates under **Training & Certifications**, all never copied,
sent without a message-history copy, and muted by the member's **Training and
certification reminders** choice:

| Template                                   | Type                             | Sent                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Medical Screening Appointment Reminder** | `screening_appointment_reminder` | Task `medical_screening_appointment_reminders` (checked hourly, sending between 06:00 and 12:00 department time since 2026-12-09): the day before a member's or applicant's scheduled screening (applicants since 2026-12-07). Subject "Reminder: your appointment is tomorrow"                               |
| **Medical Screening Day-Of Reminder**      | `screening_appointment_day_of`   | _(2026-12-07)_ The same task, the morning of an appointment that got no day-before reminder (booked after the previous morning's reminders, or skipped as just confirmed). Not sent when booked that same day or once the appointment time has passed. Subject "Reminder: your appointment is today"          |
| **Medical Screening Due Reminder**         | `screening_expiry_reminder`      | Daily task `medical_screening_expiry_reminders`: 90, 60, 30 and 7 days before a screening falls due. Subject "A medical screening is due soon"                                                                                                                                                                |
| **Medical Clearance Digest**               | `medical_clearance_digest`       | _(2026-12-15)_ Daily task `medical_clearance_digest`, to everyone who can view medical screening: members in seats marked as needing medical clearance over the next 14 days who will not be cleared on the day. Names member, date and seat only. Subject "Scheduled members who need medical clearance (N)" |

The due reminder used to be fixed wording linking to the dashboard; its
default now links to the physicals information page and lists the office
posted there. Switched off, a due reminder is marked sent with nothing going
out, so switching it back on sends no backlog.

_(2026-12-15)_ **Editing the medical emails.** The five medical templates (the
scheduled screening email, the three reminders and the clearance digest) can
be edited, switched off or given attachments only by someone who can view
medical screening as well as manage settings; anyone else is told so when they
save. Their HTML may link only to this system's own address, a placeholder on
its own, `mailto:` or `tel:`, as the welcome and reset emails already may.
**Reset to default** still needs only the settings permission. The digest
cannot be scheduled by hand, and its subject may not carry the member list.

### Recruitment pause emails _(2026-12-04)_

Two templates under **Prospective Members**, added with the per-pipeline
recruitment pause (migration `2ab993dafede` adds the enum values):

| Template                                         | Type                               | Sent to                                                                                  |
| ------------------------------------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------- |
| Application Received While Recruitment Is Paused | `application_recruitment_paused`   | An applicant whose application arrives while the pipeline keeps new applications on file |
| Recruitment Re-opened                            | `application_recruitment_reopened` | Every applicant the pause held, when recruitment re-opens                                |

Both close with the **Public** footer and can be reworded or switched off.
Email only. See
[Prospective Members](Module-Prospective-Members#pausing-recruitment).

### Election and minutes notices are templates _(2026-11-14)_

Ten notices built in code became templates a department can reword, preview,
test-send, CC and switch off (#4295):

| Category           | Template types                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Elections & Voting | `election_nominations_open`, `election_nominated`, `election_nomination_accepted_for_you`, `election_proxy_authorized`, `pre_meeting_package` |
| Meetings & Minutes | `minutes_circulated`, `minutes_action_items`, `minutes_action_item_reminder`, `minutes_open_items_digest`, `meeting_action_item_reminder`     |

- Default wording matches the old built-in emails; the minutes types and
  `pre_meeting_package` keep the `template_type` they already logged under.
- The three election-manager delivery alarms (ballots, nominations
  announcement, automatic reminder not all sent) stay in code, so switching a
  template off cannot hide a mail failure.
- A switched-off **Pre-meeting package** refuses **Send** before the PDF is
  built. A switched-off reminder leaves its items unmarked.
- The minutes senders now pass the organization, so they use the
  department's mail settings, logo and footer.

The same week added the training-session waiver, preceptor-link
(`shift_evaluation_preceptor_link`) and leave templates under **Training &
Certifications**, and the business-meeting waiver templates under **Meetings &
Minutes** (#4248, #4264, #4303).

Three more leave templates joined them on 2026-11-22 (#4569): **Leave Cover:
Stand-in Named**, **Leave Cover: Cleared** and **Leave Cover: Ended**, the
emails to an officer named to decide leave requests in an approver's place.
None of them carries a request or its reason.

### Shift templates say "event" on an outreach sheet _(2026-12-07, #5063)_

Four shift templates are also sent about a community outreach signup sheet:
`shift_assignment`, `shift_decline` (coverage needed), `shift_reminder` and
`post_shift_validation`. Their defaults now take their wording from
variables, so one template serves both:

| Variable                  | Duty shift    | Outreach sheet                           |
| ------------------------- | ------------- | ---------------------------------------- |
| `{{shift_noun}}`          | shift         | event                                    |
| `{{shift_noun_title}}`    | Shift         | Event                                    |
| `{{shift_officer_label}}` | shift officer | event lead                               |
| `{{arrival_place}}`       | the station   | the event                                |
| `{{event_html}}`          | empty         | an **Event:** line naming the event      |
| `{{event_text}}`          | empty         | `Event: <title>` for the plain-text body |

Rendered for a duty shift, the new defaults are the old text, and a render
that supplies none of these gets the duty values, so no email prints a
literal `{{shift_noun}}`. Revision `9d800ce9510b` rewrote a department's
stored copy only where its subject and both bodies were exactly the previous
default. **An edited copy is left alone and keeps saying "shift" on a
sheet** until an administrator adds the variables or uses **Reset to
Default**. The **Shift briefing** chip on the reminder and the **Shift
notices** preference label are unchanged. Why and how the once-only reminder
and cancellation rule works: `docs/KNOWN_LIMITATIONS.md`, under the outreach
sheet entry.

### Officer Signature Variables

<!-- video: 8w-officer-signature-vertical.mp4 -->

> **Short:** [Sign Your Notices With the Right Officer's Name](https://www.youtube.com/shorts/UT454SM2vOM)

<!-- /video -->

A notice sent by a member-services clerk, or by a nightly scheduled task, had no
way to be signed by the officer whose name belongs on it.

A **department office directory** now backs every template. Each catalogued
office — President, Vice President, Chief, Deputy Chief, Assistant Chief,
Secretary, Assistant Secretary, Treasurer, Safety Officer, Training Officer,
Quartermaster, Compliance Officer, EMS Supply Officer — exposes
`{{<office>_name}}`, `{{<office>_title}}`, `{{<office>_email}}` and
`{{<office>_phone}}`.

**Former members** _(2026-11-19, #4380)_: the Officers panel's office-holder
picker, a message's **Specific members** list and the template preview's member
picker offer current members only (active or probationary). A holder or
recipient already saved who has since left stays listed, marked "(former
member)".

**Resolution order** for a holder: an admin override on the office → the member
the office is linked to (so the values track that member's profile) →
auto-detection from members carrying the matching position slug. The last of
these means a department that never opens the Officers tab still signs its
notices correctly.

_(2026-11-30, MSG2-21)_ The linked member resolves only while current
(`User.is_active`). Deactivating or retiring a member leaves the assignment's
`user_id` in place, and the departed member used to keep signing every
templated email with their own email and phone, rebuilt nightly. Now the
office falls through to auto-detection, as it already did after a hard delete.

**Caching.** The resolved values are flattened into
`Organization.settings["officer_directory"]`, which the _synchronous_
`EmailTemplateService.render()` reads from the organization it already receives —
avoiding an async lookup threaded through all ten render call sites. Only
catalogued variable names are injected, so a hand-edited settings blob cannot
introduce arbitrary template variables. The cache is rebuilt on every office
write, when the Officers tab loads, and nightly by `officer_directory_sync` — the
last of which catches a change made to the _member behind_ an office rather than
to the assignment.

See [DEPARTMENT_OFFICERS.md](https://github.com/thegspiro/the-logbook/blob/main/docs/DEPARTMENT_OFFICERS.md) for the full catalogue
and API.

## Email Footer Library (2026-08-10)

<!-- video: 8aa-email-footer-vertical.mp4 -->

> **Short:** [Change Your Email Footer Once, Not Thirty-Five Times](https://www.youtube.com/shorts/6uERbmK--_I)

<!-- /video -->

The footer was copy-pasted into all 35 default bodies: 32 copies of "This is an
automated message from …" and 25 of the contact line. Changing the wording meant
opening 35 templates one at a time — and once a template had been edited by hand,
the only way back was **Reset**, which discards the rest of that template's edits
too.

It is now a **named library on the organization**, with each template naming the
footer it closes with. Named rather than singular because a department does not
want to say the same thing to everybody:

| Seeded footer       | Audience                                                                                                                                                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Internal**        | Members. The routine "this is an automated message" close. The default. It no longer says "do not reply": replies reach the department (see below)                                                                                                                                  |
| **Public**          | Outside the department. Invites a reply and carries the mailing address. Event requesters and applicants get this one — telling somebody who asked the station to visit their school not to reply was wrong, and a physical address is what mail to the public is expected to carry |
| **Official notice** | On the record: separations, property return, election results                                                                                                                                                                                                                       |

Departments can rename, reword, add and delete these; a footer names its own
lines and toggles the contact and address blocks.

**Since 2026-09-28** a footer switches **phone**, **email** and **website**
separately (`show_phone` / `show_email` / `show_website`; a footer saved
before inherits all three from its old `show_contact`, which now means "any
part is shown"), and the editor shows the value each switch would print, or
"Not set, so it will not appear". A **Department contact details** card above
the footer list edits those values in place — they are the organization's own
phone, email, website and mailing address, saved through
`PATCH /organization/profile` with only those keys. Without `settings.manage`
the card is read-only.

**Where replies go.** Every message carries a `Reply-To` set to the
department's own contact email, the address templates show as
`{{organization_email}}`. The code sending a message can name a different one;
the ballot, for example, names its election administrator. The sending address
is often an unattended relay or `noreply@` account, and members reply to
notices anyway. When the department has no contact email set, no `Reply-To` is
added and replies go to the sending address, as before.

> **The seeded "do not reply" line is gone from saved libraries too**
> _(2026-09-25)_. A department that had saved its footer library kept the
> seeded "Please do not reply to this email." line, because saving writes the
> whole library. Migration `3f3b315165ed` removes that exact line from every
> stored footer and leaves every other line alone, including any wording of
> the same idea a department typed itself. Its downgrade restores the line
> only on an untouched Internal footer.

### How it renders

Mechanically the footer is two more variables, `{{footer_html}}` and
`{{footer_text}}`, that `build_context` injects like the organization ones — so
**every** render path picks it up, including the code defaults behind a template
row and the one-off bodies `wrap_email_body` builds for scheduled tasks.

It is resolved **a step before** the template body, because rendering is a single
substitution pass: a `{{organization_name}}` sitting inside an already-substituted
`{{footer_html}}` would mail as those literal braces.

### Storage and API

- `email_templates.footer_key VARCHAR(32) NULL` — which footer this template
  closes with. **NULL means "the one marked default"**, so a department that
  changes its default reaches every template that has not overridden it, without
  a data migration.
- The library itself lives in `Organization.settings`, like the officer directory
  and for the same reason: rendering is synchronous and already receives the
  organization, so it needs no extra query on any send path.

> **Every tab on this page is addressable** as of 2026-08-11:
> `?tab=templates`, `?tab=footers`, `?tab=officers`, `?tab=scheduled`,
> `?tab=history`, `?tab=recipients`. They were plain component state, so the footer library — the
> tab a colleague is most likely to be pointed at — could not be linked, and the
> screenshot harness could only ever capture the default. Same fix as the
> Notifications page took on 2026-08-10, and for the same two reasons.

```
GET    /api/v1/email-templates/footers        # The library, seeded on first read,
                                              #   with a live per-footer usage count
PUT    /api/v1/email-templates/footers        # Replace the library (whole, not per-footer)
```

Because the `PUT` replaces the library whole, the **Footers** tab offers no
editor until the library has loaded _(2026-11-30, MSG2-17)_. After a failed
load it shows "The footers could not be loaded, so they cannot be edited yet."
with **Try again**; before, it opened an empty editor whose save deleted every
footer but the one just added. `GET` returns a `version`, a fingerprint of the
library, and the `PUT` sends it back: a save made after somebody else's gets a
`409`, and the tab keeps the unsaved edits on screen with a **Load the latest**
button _(#5573, MSG2-25)_. _(2026-12-11, MSG2-39)_ The save takes the organization row lock that the member email policy
writers take, so a footer save can no longer write an older email policy back
over a newer one, and it writes an `email_footers_updated` audit event
(category `settings`) naming the default and footer keys before and after,
never the footer text. The officer directory sync on the **Officers** tab
re-reads the organization under the same lock before it writes, and only when
something changed (MSG2-40).

The **Scheduled** tab likewise says "The scheduled emails could not be loaded,
so any still queued are not shown." with **Try again** after a failed load,
instead of "No scheduled emails yet" _(2026-11-30, MSG2-20)_.

**A scheduled email is sent at most once** _(2026-12-22, #5578, MSG2-24)_. The
task commits `status = sending` before the SMTP send, which also frees the row
lock, then stamps `sent` or `failed`. A row still `sending` an hour later
belongs to a run that was interrupted; it is closed as `failed`, saying it may
or may not have gone out, and is never sent again. Cancelling a `sending` row
is a `400`.

_(2026-12-11, MSG2-41)_ A scheduled email whose **To (comma-separated emails)**,
**CC (comma-separated)** or **BCC (comma-separated)** list is too long to store (each list is kept encrypted in a 65,535-byte `TEXT` column)
is refused with a 422, shown under that field: "Too many addresses for one
scheduled email. Split the recipients across more than one." Before, it failed at the commit with a 500.
The bound is measured on the encrypted value, so nothing that used to save is
refused.

### Edge cases

| Scenario                                        | Behavior                                                                                                                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A template names a footer that has been deleted | Resolves to the **default**, not to nothing. Deleting a footer should cost the templates naming it their _choice_, not their footer. The screen says how many templates use each one before you delete it |
| `Organization.settings` is malformed            | Falls back to the seeded library rather than raising. **Mail has to keep going out**                                                                                                                      |
| An admin types HTML into a footer line          | Footer text is escaped before its variables are substituted, and the substituted values are escaped too                                                                                                   |
| A per-footer save                               | Not offered. The library saves **whole**, because a partial save could leave `default_key` naming a footer the same request deleted                                                                       |

## Organization Variables (2026-08-10)

Seven fields a department fills in on Organization Settings could not be put in
an email or a footer. All are now `{{organization_*}}` variables available to
every template and to footer lines:

| Variable                                                            | Why                                                                                                                                                                                      |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organization_tax_id`                                               | A 501(c)(3) asking for money is expected to state its EIN on the message that asks                                                                                                       |
| `organization_identifier` / `organization_identifier_label`         | Whichever of FDID / state ID / department ID the department nominated, **with the name of the scheme**, so an official notice can read "FDID 12345" and be right about which one that is |
| `organization_founded_year`, `organization_county`                  | The "Serving X County since 1923" line departments write by hand today                                                                                                                   |
| `organization_fax`, `organization_description`, `organization_type` | Completeness                                                                                                                                                                             |

Which columns reach templates is a **two-map ledger** —
`ORGANIZATION_FIELD_VARIABLES` for the ones offered and
`ORGANIZATION_FIELDS_WITHOUT_VARIABLES` for the ones deliberately withheld, with
the reason. A column in neither is one nobody ruled on, and the catalogue test
names it. That is what keeps the gap from silently regrowing the next time a
column is added.

The address composer now appends the **country**, except when it is the `"USA"`
the column defaults to — printing it unconditionally would put a line of noise
under every US department's own address.

## Email Design & Rendering (2026-08-10)

> **Superseded for the design itself.** The white-card-and-header-band look
> described here was replaced twice: by the centred-masthead shell (2026-09-25, #2708 — migration
> `f0d76814a9ab` moved untouched templates onto it), and on
> 2026-09-27 by the solid-tab shell, which every template was reset to — see
> [Email redesign and test sends](#email-redesign-and-test-sends-2026-09-27).
> "Untouched templates track the built-in stylesheet" no longer applies: no
> template keeps a stylesheet of its own. The fixes listed below still stand.

- **One stylesheet, one document shell, one table style.**
  `app/services/email_theme.py` is shared by the template service, the storefront
  and the election report, replacing three copies with drifting hex codes. The
  design is a white card on a grey page — system font stack, rounded header band,
  consistent paragraph rhythm, light table headers.
- **Untouched templates track the built-in stylesheet.** `create_template` used
  to copy `DEFAULT_CSS` into every row, freezing an organization's templates on
  whatever shipped the day they signed up. The service stores NULL and falls back
  at render time; migration `20260810_0003` clears the rows still holding a
  verbatim copy of a shipped default and leaves edited ones alone.
- **The preview endpoint runs the CSS inliner**, so what an admin approves is
  what ships.
- **Three notices gained template rows.** `shift_assignment`, `shift_decline` and
  `shift_reminder` were listed by the enum and the screen but composed in code —
  **the mail departments send most often was the mail they could not reword.**

### Fixed (2026-08-10)

- **The CSS inliner styled the first paragraph of every email and nothing after
  it.** `".parent child"` rules stopped at the first closing tag inside the
  parent. Gmail strips `<style>`, so that was the spacing most recipients
  actually saw. It now scopes by element depth, and declarations are normalised
  so a quoted font name cannot close the style attribute it lands in.
- **`items_removed_html` and `recipients_html` were missing from
  `_RAW_HTML_VARIABLES`**, so those lists were escaped and mailed as visible
  angle brackets.
- **The code-default fallback never filled in the organization variables** — and
  that path is the normal one until somebody opens the Email Templates screen,
  which is the only thing that creates the rows. Those departments were receiving
  footers reading a literal `{{organization_phone}}`.
- **The event-request status notice labelled Scheduled Date, Reason and Message
  unconditionally**, so a member of the public was getting bare "Reason:" lines.
- **The event-request fallback fed values to `re.sub` as replacement strings**, so
  a backslash in a public contact name was read as a group reference. Routing it
  through `_render_with_fallback` also gets these sends into Message History for
  the first time.
- **Three header colours failed WCAG AA against their white text** (`#f59e0b`
  2.2:1, `#d97706` 3.2:1, `#059669` 3.8:1), as did the 11px `#9ca3af` contact
  line in every footer.
- **"Send Test Email to Me" posted a blank recipient.** SMTP rejected it, the
  endpoint returned 200, and the UI reported success for an email nobody
  received.
- The duplicate-application notice printed its contact line twice.

### Fixed

- `inventory_notification_service` passed **no organization** to `render()`, so
  every `{{organization_*}}` variable was silently dropped from inventory change
  emails.

## Email redesign and test sends _(2026-09-27)_

**One design, applied to every template.** Every email renders into the
solid-tab shell (`app/services/email_theme.py`): the department's logo and name
centred at the top, a solid tab in the notice's accent naming its category with
one piece of urgency on the right (a deadline or time limit), the title on a
card tinted with the accent, the white message card, any callout cards under it,
and a centred footer. Mail apps that honour `prefers-color-scheme` (Apple Mail,
Outlook.com) get a dark rendering, unless the department chose **Always
light** ([2026-12-13](#light-or-dark-mail-and-the-previews-appearance-switch-2026-12-13)). Welcome emails are green; red is kept for
official notices.

- **Migration `15c5bc7700aa` reset every stored template of a shipped type**,
  edited ones included — subject, both bodies, footer choice and colour — and
  cleared `css_styles`. Each reset row's previous values went to the new
  `email_template_backups` table first. Custom-type templates (none can be
  created) and rows already on the default were left alone. The downgrade
  restores from the backups. Full operator text in
  [UPGRADING](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md#every-email-template-is-reset-to-the-new-design-2026-09-27).
- **Per-template stylesheets are gone.** The editor's **CSS Styles** box is
  removed; the API still accepts `css_styles` but does not store it.
- **Previous version panel.** A template with a backup shows **Previous
  version (before the redesign)** above the editor. **Load this wording** puts
  the backed-up subject, plain text, title and message into the current design
  as an unsaved draft (asking first if it would replace unsaved edits); check
  the preview and **Save**, or **Discard**. The old header, colours and
  stylesheet are not brought back. `GET /api/v1/email-templates/{id}/backups`,
  read-only, `settings.manage` or `organization.update_settings`.
- **Event-request templates** (Events → Settings → Email) are wrapped in the
  shell with the subject as the heading and the public footer; a body written
  as a whole HTML page is reduced to its `<body>`, and a template's own
  `{{organization_logo_img}}` renders empty because the masthead carries the
  logo.
- **Election rollback and deletion alerts** now send the editable **Election
  Rollback Alert** and **Election Deleted** templates.
- **Event reminders lead with a date tile** (month over day, in the
  department's timezone) beside the title — new variables `event_month` and
  `event_day`. Migration `ba5c348d7045` moves event-reminder rows still
  identical to the reset body onto it.
- Two days earlier, `b795d1b3401b` (#2736) had moved every template still
  matching **any** previously shipped default onto the then-current design by
  SHA-256, which is why untouched templates stopped reading **Edited**. The
  reset above superseded it for appearance.

> **The Templates tab banner** _(corrected 2026-10-04)_ now reads "Every email
> uses the current design, including templates your department had edited —
> there is nothing to adopt", points to **Previous version** for wording the
> redesign replaced, and says Reset replaces wording without changing the
> design. Before that it still told admins to press Reset "to adopt it", which
> since `15c5bc7700aa` only discarded their wording.

**Test sends and previews look like the real email** _(2026-09-28)_:

- **Links** keep the real sender's path on this deployment's `FRONTEND_URL`, not
  `example.com`.
- **The department's own** phone, address and other `{{organization_*}}` values
  fill the footer, blanks included, instead of "Sample Fire Department".
- **The greeting names the admin** the test goes to (first name where the real
  sender uses one); names that belong to someone else stay sample.
- **Dates are placed relative to today** on the department's calendar and
  formatted as the real sender formats them.
- **The department's next record** fills event reminders (next event that is not
  cancelled or a draft), series-end reminders, and shift reminder, assignment
  and decline notices (next shift, with its apparatus). With no record the
  samples stay; values typed into the preview still win.
- **Attachments** are attached to the test send under the real rule.

**A logo is validated when it changes** _(2026-09-28)_. Emails, the app icons
and the login page all render the organization logo, so a changed logo on the
Settings profile save now gets onboarding's validation: PNG or JPEG only,
bounded size and dimensions, re-encoded. A link is refused ("Upload the logo as
a PNG or JPEG file rather than a link."). An unchanged stored logo is not
re-checked.

**Email link address** _(2026-09-25 → 09-28)_. **Settings → Email** has an
**Email link address** card showing the address every emailed link starts with
and where it came from (`FRONTEND_URL`, or picked from `ALLOWED_ORIGINS`), with
warnings for loopback, `http://`, an address that differs from the one being
browsed, and — since #2770 — a **station-only** address (private or link-local
IP, `.local`, `.lan`, `.internal`, `.intranet`, `.home.arpa`, `.localdomain`, or
a single-label name). A holder of `system.manage_link_domain` (no default role;
the System Owner's wildcard matches) can change it there, to a host the server
already accepts. **Email Templates** shows the same warning, linking to that
card, whenever the address is loopback or station-only. Startup logs a
non-blocking warning for a station-only `FRONTEND_URL` when email is on. Detail
in
[EMAIL_DELIVERABILITY](https://github.com/thegspiro/the-logbook/blob/main/docs/EMAIL_DELIVERABILITY.md#links-inside-emails-2026-09-24).

## Light or dark mail, and the preview's Appearance switch _(2026-12-13)_

<!-- video: 8bz-dark-mode-email-vertical.mp4 -->

> **Short:** [Your Emails Follow Dark Mode](https://www.youtube.com/shorts/YFS3YzUdqG0)

<!-- /video -->

**Department setting (#5214).** Every email carries a `prefers-color-scheme:
dark` stylesheet, so a reader whose mail app is in dark mode sees it dark.
The **Footers** tab now opens with a **Light and dark mode** card:
**Follow the reader's device** (the default, recommended) or **Always light**.
It saves on change, with no Save button, and is read-only without permission.

- Stored as `settings["email_appearance"]`; anything other than `light`
  reads as `auto`, so a department that never chose keeps today's mail.
- `email_theme.apply_email_appearance` removes the dark
  `<style data-inline="false">` block and sets the `color-scheme` meta to
  `light only`. `EmailService` applies it at both points a message is
  finished (`send_email`, `build_batch_message`), before CSS inlining, so
  every sender, test sends included, follows it. The preview endpoint applies
  it too.
- Gmail's apps and classic Outlook recolour mail themselves either way; the
  card says so.
- The save locks the organization row, deep-copies the settings JSON and
  writes an `email_appearance_updated` audit event (category `settings`) with
  the value before and after.

```
GET    /api/v1/email-templates/appearance     # { appearance: "auto" | "light" }
PUT    /api/v1/email-templates/appearance     # settings.manage or organization.update_settings
```

**Preview switch (#5211).** The preview iframe answered
`prefers-color-scheme` from the device, so an admin on a dark-mode laptop
always saw the dark rendering while using the app in Light. The preview now
rewrites the built-in stylesheet's dark media query to `@media all` /
`@media not all` and starts on the app's theme (the root `dark` class).
**Appearance:** **Light** / **Dark** above the subject line overrides it, and
the pick survives an app theme change. The switch shows only when the
document has a dark rendering: not in plain-text mode, and not when the
department sends **Always light**.

## Template wording and store plain text _(2026-12-13)_

**Three wording fixes (#5212).** A review of all the default templates found
three that said something wrong:

- **Ballot Eligibility Summary** sent the secretary to "Organization
  Settings > Membership Tiers"; it now says **Members > Settings > Membership
  Tiers**, and its plain text names the Meeting Attendance panel as the HTML
  did.
- **Meeting Waiver Requested / Decided / Withdrawn** labelled the business
  meeting "Session" (the training workflow's word); the fact row now reads
  **Meeting**. Their descriptions no longer say "not sent until the meeting
  workflow is available": the workflow is live.
- **Leave Cover: Stand-in Named / Cleared** led with who set the cover up,
  which read "Captain Lopez named you to decide leave requests in Captain
  Lopez's place". The stand-in's duty now leads ("You have been named to
  decide leave requests in … place … {{set_by_name}} set this up.").

Migration `a27f674ca8d2` rewrites a stored row of those six types only when
its subject and both bodies still match the previous default exactly; edited
rows are untouched.

**Counts that read right for one (2026-12-24).** Four defaults hedged a plural
("1 item(s)"). **Member Dropped** and **Property Return Reminder** now give the
number alone beside "Outstanding items"; the new-course notice and the
open-ended leave digest put the count after the words it counts. Migration
`f92154b774ce` carries this onto stored rows nobody edited.

**Store plain text (#5213).** The ten **Store —** templates' plain-text part
was one sentence ("Order ORD-2026-0042 has a balance of $53.00."), with no
items, pay link or window details. Each computed `_html` variable now has a
`_text` twin (`items_table_text`, `payment_block_text`,
`receipt_footer_text`, `window_extra_text`, `member_notes_text`,
`cancellation_reason_text`, …) made by `fragment_text()`; a pay button keeps
its URL. The default text bodies lay out the same parts as the HTML, and
`storefront_notification_service._send` builds the text part from the
department's edited text body, or else the default, filled from the same
context, closing up blank runs left by an empty part. Migration
`f162a6a51a9c` rewrites `text_body` only where it is exactly the previous
default; subject and HTML are never touched.

**History rows for a partly refused send (#5185).** A bulk send whose mail
server refused some addresses used to be one SENT row naming every address.
It is now two rows: a SENT row naming the addresses that went and a FAILED
row naming the rest, "Failed to deliver to N of M recipient(s)". The
Recipients tab therefore counts only members actually sent to. The weekly
security report and the admin-only folder digest are now sent with
`EmailService(organization=…)`, so they use the department's mail settings
and carry its `organization_id` in History; the store's **Send this to me**
records its `sent_by`, so Recipients leaves it out like **Send Test to Me**.

**Every outgoing email is recorded (#5259, 2026-12-15).** `send_email` writes
a `message_history` row only when the caller passes `db=`, and 24 senders did
not; `send_batch` (election ballots) never wrote history. The daily low-stock
alert was the reported case. Now:

- **Senders pass their session and a `template_type` label**, shown in
  History's Type column: the inventory scheduled tasks (`inventory_low_stock`,
  `inventory_shelf_audit_due`, `inventory_overdue_checkout`,
  `inventory_nfpa_retirement`, `inventory_supply_expiration`), auto reorder,
  the inventory change digest, property return reminders and officer summary,
  organizer transfer, attendance requests, event-request assignee and message
  emails, apparatus seat requests, shift-generation skips, external shift
  hours, attendance waivers, cert escalation, skills test results (labelled
  `skills_evaluation_results`, so the Recipients tab hides its names), the
  finance approval link and the member-dropped email. Labels matching a real
  `EmailTemplateType` pass `apply_template_copies=False`: recording a send is
  no reason to start adding the template's default CC/BCC.
- **Ballots** are recorded by `record_batch_history()` after
  `send_batch(messages)`, whose signature is unchanged (one SENT and one
  FAILED row per subject and copy list; raw `(recipients, mime)` pairs are
  read from their headers, RFC 2047 subjects decoded). A test ballot records
  the requesting officer as `sent_by`, so the Recipients tab skips its
  `[TEST]` row. _(2026-12-15, #5310)_ `_smtp_send_batch` reads the
  refused-address dict `sendmail` returns: a message whose **primary**
  recipient was refused is reported `False` even when a copy address (a
  ballot's proxy holder) was accepted, so it is logged FAILED with the copy on
  the row; a refused copy-only address does not fail the message (SMTP only;
  election ballots are the one `send_batch` caller). And when the connection or login fails before
  any message goes, `send_ballot_emails` records the whole batch as FAILED and
  commits before re-raising, so History keeps the failure the callers' rollback
  used to erase.
- **`send_email(..., history_organization_id=)`** names the department for the
  finance approval email, which is sent without an organization on purpose.
- **`record_history(...)`** records results afterwards in a fresh session, for
  the member-dropped email, which must hold no DB connection during delivery.
- **A commit follows the send loop** wherever nothing committed after it
  (several inventory tasks, auto reorder, organizer transfer, seat requests,
  shift notices; the shelf-audit and overdue-checkout tasks also on an
  all-failed run), because the scheduler never commits after a runner.
- **Stored subjects** have links and bare `token=` values replaced with
  `[link]` (a ballot subject can carry `{{ballot_url}}`, whose fragment is the
  voter's live token) and are capped at the column's 500 characters.
- **Left out on purpose:** the three medical screening notices, because the
  history row keeps the subject unencrypted and their subjects can name the
  member's screening.

`tests/test_email_history_coverage.py` sweeps `app/` with the AST and fails on
any `send_email` / `send_batch` call without `db=` that is not in `ALLOWED`
with a reason, and on a stale allowlist entry.

**Deleting a template attachment (#5243, 2026-12-15).** `delete_attachment`
used to unlink the stored file before the row's delete committed, so a failed
commit left an attachment row naming a missing file and broke every send of
that template. It now deletes the row and queues the confined path
(`StorageArea.EMAIL_ATTACHMENTS`, reason `EMAIL_ATTACHMENT_DELETED`) on
`pending_file_deletions` in one commit, then removes the file. A removal that
fails is left to the hourly `PendingFileDeletionSweep`, and the delete answers
204 rather than 500. A file another row still names is kept.

## Member emails and notification stacks _(2026-09-28)_

<!-- video: 07-secretary-10-prompts-clear.mp4 -->
<!-- /video -->

<!-- video: 8ax-email-choices-vertical.mp4 -->

> **Short:** [Turn Off Just the Emails You Don't Need](https://www.youtube.com/shorts/IKC7fyiofQk)

<!-- /video -->

<!-- video: 8ay-required-email-vertical.mp4 -->

> **Short:** [Make an Optional Email Required](https://www.youtube.com/shorts/9hP_xTnxNl4)

<!-- /video -->

**Every member email is on one list.** `app/services/email_policy.py` classes
each email to a member's account as **required** (account and security,
election ballots, department messages, leaving the department, store receipts,
skills test results, overdue equipment, performance evaluations, training
record changes, whether you are cleared to staff shifts, the weekly security
report and critical security alerts) or **optional** (event and training
reminders, shift notices, equipment and inventory updates, store announcements,
your store balance, dues and finance requests, severe weather, action items,
minutes for review, the monthly training summary, volunteer calls, election
notices, suggestion box, and officer duty emails).
Senders ask the policy instead of reading preferences themselves, so **Email
Notifications** off now stops every optional email — before, it stopped some
and not others.

- **Members** get a switch per optional email on My Account → Notifications
  (**Emails you can turn off**) and a list of **Always emailed to you**. The
  old **Event Reminders** / **Training Reminders** switches are gone; choices
  made with them are still honoured.
- **Leadership** opens **Administration → Forms & Comms → Member Emails & Texts**
  (`/communications/member-emails`) to see every email, whether members can
  turn it off, and which alerts may be texted. With `settings.manage` or
  `organization.update_settings` they can switch **Require for every member**
  on an optional email; every sender then delivers it regardless of the
  member's choices. One-way, audited.
- **Who has opted out** _(2026-11-05)_: **See which members have turned these
  off** on that page opens **Member Email Opt-Outs**
  (`/communications/member-emails/opt-outs`), a read-only list of current
  members who have turned off Email Notifications or any optional email. Pick
  an email under **Show** to list just the members who will not be emailed it;
  each choice shows how many that is. An opt-out from an email the department
  requires is marked **still sent**. Members change their own choices; the
  department's lever is **Require for every member**.
- API: `GET`/`PUT /api/v1/email-templates/member-email-policy`,
  `GET /api/v1/email-templates/member-email-opt-outs`,
  `GET /api/v1/users/me/email-choices`.

**Same-category notifications stack.** Two or more in-app notifications sharing
a category (validation prompts, follow-up alerts) fold into one row in the
inbox — "5 attendance validations", **Latest:** the newest subject, an unread
badge and **Mark all read** — that expands to the individual rows. Pinned
notifications never stack. On the dashboard a stack is one My Updates row that
opens the inbox. `GET /api/v1/notifications/my/unread-by-category` and
`POST /api/v1/notifications/my/read-category`, both self-scoped.

## Recipients: who received each message _(2026-12-11)_

<!-- video: 03-admin-19-recipients.mp4 -->

> **Video:** [Who Is Getting What: The Recipients Tab](https://www.youtube.com/watch?v=0uuQxCBBcdY)

<!-- /video -->

**Administration → Forms & Comms → Email Templates → Recipients**
(`/communications/email-templates?tab=recipients`, `settings.manage`) answers
"why is the Chief getting so many messages". It is read-only, and it reads the
delivery logs rather than the rules each sender uses to pick its recipients, so
it cannot disagree with what was actually sent.

- **Two kinds of message.** _Email_ is read from the sent-email log, grouped by
  template. _In-app notifications_ is read from the notification log, grouped
  by category, with the subject lines inside each category. The subject lines
  need no permission beyond `settings.manage` (owner decision, 2026-12-14),
  but only categories whose subject is fixed wording, a count or a date list
  them (owner decision, 2026-12-18), along with those that carry an event's
  or a department message's title (owner decision, 2026-12-22). A restricted
  event's title, and that of a message not sent to everyone, is left out and
  counted. A category whose subject can name a
  member or quote a record shows its count, recipients and positions with
  "Subject lines are not shown for this notification…" in place of the list.
- **Two views.** _By message_ lists each message with how many were sent, the
  members who received it and the positions those members held. _By position_
  lists each position with its current holders and everything they received.
- **Period.** 7, 30, 90, 180 or 365 days, up to how long the log is kept
  (Organization Settings → data retention; 90 days by default for email) and
  never more than 365. The page shows the period it used.
- **Change it in.** Each message links to the screens that change it: its own
  template and copies (CC), Scheduling's notification settings for shift
  messages, and Member Emails & Texts. A template link opens that template
  directly (`?tab=templates&template=<type>`). A message whose recipients are
  fixed in code has no recipient setting to link to.

What it does and does not count:

| Case                                                             | How it is shown                                                                            |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A member in To                                                   | Counted once per message                                                                   |
| A member in CC or BCC                                            | Counted once per email sent: a send to 40 members with one CC is 40 emails to that CC      |
| A template test ("Send Test to Me")                              | Not counted                                                                                |
| An address that is not a member                                  | One "Not matched to a member" count per message; the address is never listed               |
| A failed send                                                    | Not counted; a bulk send that partly failed counts every address it tried                  |
| Evaluation, medical screening, leave, waiver, staffing clearance | Counted in the totals; no recipient, position or subject is shown, in either view          |
| A message not sent in the period                                 | Not listed                                                                                 |
| A position that changed hands                                    | Credited only with what was sent while each member held it, from the position term history |
| A current holder's messages as a member                          | Counted under their position: the log records who received a message, not why              |

Opening the report writes a `recipient_report_viewed` audit event. What the
log cannot show is listed under "Email Recipients Tab" in
`docs/KNOWN_LIMITATIONS.md`.

API: `GET /api/v1/message-history/recipients?channel=email|in_app&days=30`.

## The Send Log is your own send log _(2026-09-05)_

**`GET /notifications/logs` filtered on the organization and nothing else**, so
the Send Log tab showed the subject, body and recipient address of every
colleague's notifications to anyone who could open it — a grant that was seeded
to the whole department until it was revoked in August.

The endpoint now defaults to the caller's own deliveries, and the tab asks for
nothing else.

**The Send Log is now offered to every member.** What it shows is their own
delivery history — email as well as in-app, with delivered/failed status —
which is their own data on the same footing as their inbox, so it no longer
sits behind `notifications.view`.

**Email in a member's Send Log comes from the email history** _(2026-12-22)_.
Each `message_history` row stores the ids of the members it went to
(`recipient_user_ids`), settled when the email is sent. Before that the tab read
only `notification_logs`, where few emails are recorded, so the **Email** filter
was empty for a member who had been emailed. Emails sent before the upgrade are
not listed. An email to an applicant is not listed for a member whose profile
carries the applicant's address, because nothing verifies an address a member
enters. The organization-wide view still leaves email history out: reading
everyone's email needs `settings.manage` or `organization.update_settings`.

**The organization-wide view survives for auditing deliverability**, as an
explicit `scope=organization` request on `GET /notifications/logs` and
`POST /notifications/logs/read-all`. It requires **`notifications.manage`**,
matching the org-wide "mark all read" it sits beside rather than the read-only
permission that let the leak happen.

**Staffing clearance messages are left out of both department-wide lists**, this
view and `GET /message-history`, unless the reader also holds
`members.confirm_clearance` or `members.manage`. Having been sent one says a
member was not cleared to staff, and when. "Mark all read" leaves the same rows
alone.

> **⚠️ API change:** `POST /notifications/logs/read-all` previously **always**
> swept the whole organization and now defaults to the caller. Pass
> `scope=organization` for the old behaviour.

"Mark all as read" now clears exactly the rows the tab showed, across both
channels, and reconciles the inbox tab and the unread badge with it — the same
notification no longer reads as read on one tab and unread on the next.

## Who event and training notices reach, and the inbox when it fails _(2026-12-01)_

- **Current members only.** An event's cancellation, postponement and change
  notices are built from its Going and Maybe RSVPs, and leaving never removes
  an RSVP. The bell entries now go only to current members (active or
  probationary), as the emails already did. Struggling-member alerts and
  training-program deadline warnings are no longer sent about a member who has
  left, and the officer copies go only to current training officers. An event
  request's **Notify Coordinator** email is not sent to a coordinator who has
  left (see [Public Programs](Public-Programs)).
- **The struggling-member officer alert opens the program's Enrollments tab**
  (`/training/programs/{id}?tab=enrollments`). It had opened a "not found"
  page.
- **A failed inbox load says so.** It showed the empty inbox ("No
  Notifications", or "No Unread Notifications") and "All caught up",
  sometimes beside an unread badge. It now reads "Your notifications could not be loaded." with
  **Try again**. Changing **Show read** while a page is still loading keeps
  only the newest answer, so one filter's rows no longer land under the other.
- **Signing out clears the unread badge**, so on a shared station device the
  next member does not see the previous member's count while theirs loads.

Skills-test results and void reasons stay in the app: the push text on the lock
screen is generic _(2026-12-22, NOTIF2-22)_. The event-reminder task saves its
work after each event, so a failure can repeat at most one event's reminders
_(2026-12-06, NOTIF2-27)_.

## Long notification lists could skip a notification while you paged _(2026-09-05)_

Both the Send Log and the notification inbox are newest-first and asked the
server for _"rows 50–99 of the current answer"_. A notification arriving
between two page requests shifts every later row down one, so the next page
**re-served a row already on screen and skipped another** — with nothing on the
page saying so. Demonstrated against a real database: with one notification
arriving mid-paging, the old paging repeated one row and lost another.

Both lists now ask for _"the rows after this one"_.

**A fan-out is the worst case, not an edge case.** `sent_at` is stored to the
second, so every message sent to the whole department shares one timestamp.
Paging keyed on the timestamp alone would mis-handle exactly the group that
produces the most rows at once, so the key is **the timestamp paired with the
row id**.

Two consequences on the button itself:

- **It stops when the server says the list has ended**, rather than when a
  running total says so. The two disagree while notifications are arriving,
  which is when the count is least trustworthy.
- **It no longer claims how many are left.** It counted the whole list against
  the rows on screen, and the list includes newer notifications that arrived
  after you started paging — ones "load more" can never reach, because it
  continues from where you were. It reads "Load more".

### API and schema

`GET /notifications/logs` and `GET /notifications/my` accept a `cursor` and
return `next_cursor`, which is `null` — **never omitted** — at the end of the
list. `skip` continues to work for existing callers; a cursor supersedes it.

`notification_logs.sent_at` is now **NOT NULL** (`c8f4a1e6b309`), with a new
index behind the paged query. It always had a default, and a NULL would have
sorted last under `ORDER BY sent_at DESC` and been unreachable by any cursor —
silently absent from a list that claims to be complete.

## Message audience: revocation and provenance _(2026-09-01)_

Inbox visibility is authorized on the recipient row alone. Reconciling a
published message's audience deletes the rows of members who fell out of it,
but deliberately **keeps** any row carrying a `read_at`/`acknowledged_at`
receipt, because that receipt is the only record the member read the notice.

The two rules collided: **a member removed from an audience kept full access to
the message**, because the row kept for evidence was also the row that granted
access. `department_message_recipients.revoked_at` (`b2c9d4e6f813`) splits the
two.

`created_at` (`e93b6a4d21c7`) answers the other half — the audience is mutable
after publication, so "was this member in the audience when the notice went
out, or added afterwards?" was unanswerable from the table.

## Push-device cap, and acknowledgment history survives an audience change _(2026-09-06)_

- **A member could register an unlimited number of push-notification devices.**
  Every later notification to that member then fanned out to every registered
  device — an unbounded resource cost with no legitimate reason a real person
  would ever approach it. Registering a new device is now capped at **20 per
  member**; refreshing a device already registered is unaffected.
- **An email subtitle was not escaped before going into outgoing mail.** No
  current sender passes anything but static text through it, so this had no
  live effect — it is fixed so a future sender that does cannot reintroduce it.

### Narrowing an audience no longer erases the acknowledgment record

This is the user-facing half of the `revoked_at` column added earlier in this
window.

Editing who a department message goes out to **after it is published** could
silently erase the record of who had already read or formally acknowledged it —
because the row kept for evidence was the same row that granted access, so
removing access removed the evidence.

A member dropped from a corrected audience now **keeps their read/acknowledgment
record**, marked as no longer active rather than deleted. An acknowledgment
report therefore stays accurate after the audience is adjusted, and the member's
access to the message is still correctly withdrawn.

## Suggestion box intake questions _(2026-10-11)_

A box can ask its own questions before the title and details (`suggestion_boxes.intake_questions`; answers are stored on `suggestions.intake_answers` with their question wording). A question can be shown only after an earlier answer matches a rule (the Forms module's branching rule, shared). A dropdown or single-choice option can **route** the submission to another box: the destination must be in the same department, not the box itself, and open (a route to a closed box is ignored). Only the destination's reviewers and watchers are notified and can read it (`suggestions.routed_from_box_id`, `SET NULL`). A box that requires anonymity cannot route to one that refuses it. Every department's Compliance box is seeded with a required "What kind of concern is this?" question (and a safety follow-up); existing unedited Compliance boxes are backfilled by migration `4b7e1f0c9a2d`. Detail: `docs/training/07-documents-forms.md`.
