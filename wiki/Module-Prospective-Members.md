# Prospective Members Module

> The full engineering reference is [docs/PROSPECTIVE_MEMBERS_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/PROSPECTIVE_MEMBERS_MODULE.md).

An applicant-tracking pipeline: someone expresses interest, moves through the
stages the department defines — forms, documents, interviews, meetings, a
membership vote, a physical — and is converted into a member account at the
end. The membership coordinator works the pipeline; officers sign off where a
stage names them; the applicant can follow their own progress on a public
status page.

**On by default** (a standard module).

---

## Enabling it

**Administration → Organization Settings → Organization → Modules**
(`/settings`, needs `settings.manage`). Prospective Members is under
**Standard Modules**, described as "Applicant-to-member pipeline with
configurable stages".

Turning it off hides the screens and refuses every
`/api/v1/prospective-members` request; no data is deleted.

| Screen             | Route                                         | Menu                                             |
| ------------------ | --------------------------------------------- | ------------------------------------------------ |
| Pipeline           | `/prospective-members`                        | Administration → Members → Prospective           |
| Pipeline Settings  | `/prospective-members/settings`               | Administration → Members → Pipeline Settings     |
| Interview view     | `/prospective-members/:applicantId/interview` | From an applicant's detail                       |
| Print labels       | `/prospective-members/print-labels`           | **Print Badges** on the pipeline's selection bar |
| Sign-offs          | `/prospective-members/sign-offs`              | **Review** on the dashboard's "Needs you" list   |
| Application status | `/application-status/:token`                  | Public — the link emailed to the applicant       |

## Permissions

<!-- video: 8gi-my-applicants-vertical.mp4 -->

> **Short:** [An Applicant of Your Own](https://www.youtube.com/shorts/_JUEXnmVvKo)

<!-- /video -->

| Permission                     | Grants                                                                                                                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prospective_members.manage`   | The pipeline and Pipeline Settings screens; adding, editing, advancing, holding, rejecting, converting and purging applicants; building pipelines                                                     |
| `prospective_members.view`     | Read access only: applicant lists and details through the API, the print-labels page, and the applicants list on an event's detail page                                                               |
| `prospective_members.view_all` | _(2026-10-31)_ Every applicant, assigned or not, plus pipeline statistics, reports, labels and bulk actions. Without it, a holder of `view` or `manage` sees only the applicants they are assigned to |
| _(none — signed-in member)_    | The Sign-offs page, for a Multi-Signer Approval stage that names a position the member holds                                                                                                          |

**`view` alone does not open the pipeline screens** — both require `manage`.
At the API, most write actions also accept `members.manage`, and adding an
applicant accepts `members.create`; the screens themselves still gate on
`prospective_members.manage`.

Seeded positions (from `backend/app/core/permissions.py`):

| Position                                                 | Receives                        |
| -------------------------------------------------------- | ------------------------------- |
| IT Manager                                               | Everything (`*` wildcard)       |
| Chief, Deputy Chief, Assistant Chief, Captain            | `view`, `manage` and `view_all` |
| Lieutenant                                               | `view` and `view_all`           |
| President, Vice President, Secretary                     | `manage` and `view_all`         |
| Membership Coordinator, Assistant Membership Coordinator | `manage` and `view_all`         |

**Case managers and interviewers** _(2026-10-31)_. A coordinator assigns any
current member to an applicant, from its **Assigned** section, as case manager
or interviewer. The assignment is itself the grant to that applicant. Migration
`c588f525fdbb` gave `view_all` to every position that held view or manage, so
nobody's view narrowed on upgrade. Full rules, including what interviewers do
not see, in
[PROSPECTIVE_MEMBERS_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/PROSPECTIVE_MEMBERS_MODULE.md#case-managers-and-interviewers-2026-10-31).

**Sign-offs need no module permission.** The officers a Multi-Signer Approval
stage names rarely hold `prospective_members.*`. The Sign-offs page lists only
stages asking for a position the signer holds, shows the applicant's name and
stage — never the record — and the last required signature completes the
stage.

---

## Setting up a pipeline

**Pipeline Settings → Create Pipeline**, or **Use Template** to start from the
template gallery. A pipeline can be cloned, set as the default (star), saved
as a template or deleted from its header. **Add Applicant** on the pipeline
page stays disabled ("Set up a pipeline first") until one exists.

### Stage types

<!-- video: 8at-close-out-vertical.mp4 -->

> **Short:** [Applicants Move When You Close the Event Out](https://www.youtube.com/shorts/Z6vlnjwW_iU)

<!-- /video -->

Add stages under **Pipeline Stages**, drag to reorder, and click a stage to
configure it. The picker offers quick presets (Application Form, Background
Check Docs, Chief Interview, Membership Vote, Welcome Email, Physical Exam and
others) that fill in a starting configuration.

| Type                  | What it waits for                                                                     | Auto-advance option                                   |
| --------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Form Submission       | A form from the Forms module                                                          | Auto-advance when form is submitted                   |
| Document Upload       | The listed document types, uploaded by the department or, where ticked, the applicant | Auto-advance when documents are uploaded              |
| Meeting               | A **settled** check-in at an event of the stage's type (optionally Cal.com booking)   | Auto-advance when the event's attendance is finalized |
| Election / Vote       | A membership vote, through an election package                                        | —                                                     |
| Manual Approval       | A coordinator's approval                                                              | —                                                     |
| Enable Status Page    | Nothing — turns the applicant's public status page on (or off) on arrival             | Completes itself                                      |
| Automated Email       | Nothing — sends the configured email on arrival                                       | Completes itself once the email is sent               |
| Reference Check       | The configured number of references who answered (see below)                          | Auto-advance when all references have answered        |
| Checklist             | Every item ticked in the applicant's drawer                                           | Auto-advance when checklist is completed              |
| Interview Requirement | Interviews by the required number of different members                                | Auto-advance when interview requirement is met        |
| Multi-Signer Approval | A sign-off from each required position                                                | The last signature advances                           |
| Medical Screening     | A Passed or Completed record for each **Required Screening Type**                     | Auto-advance when all screenings pass                 |
| Follow-up Form        | The applicant submitting a form emailed to them, pre-filled with what is on file      | Advance the applicant when they submit the form       |

Every stage also has:

- **This stage is required (cannot be skipped)** — on by default. A required
  stage cannot be skipped, and conversion is refused until every required
  stage is complete.
- **Notify prospect when this stage is completed** — emails the applicant when
  they move past it.
- **Use a custom timeout for this stage** — overrides the pipeline's inactivity
  period for slow stages such as background checks.
- **Public visibility** — whether the stage appears on the status page.

**Stages check their evidence.** Completing a stage — by any route, including a
coordinator's click — is refused when the stage's own evidence is missing:
documents not uploaded, checklist not ticked, interviews or approvals not
recorded, screenings not passed. Two are worth knowing in detail:

- **Meeting stages** that name an event type advance only on a check-in at a
  matching event that is _settled_ — the event's attendance has been finalized,
  or it ended more than `PIPELINE_ATTENDANCE_SETTLE_DAYS` (default 7) ago. A
  nightly task (`prospect_attendance_advance`) catches events nobody finalized,
  and records a missed meeting. A meeting stage that names no event matches no
  event: it takes the coordinator's word and cannot auto-advance.
- **Election / Vote stages** cannot be passed while the applicant's election
  package reads _Added to Ballot_ or _Not Elected_ — the vote is the
  department's decision — nor when there is no package at all. After a _Not
  Elected_ vote, a new package does not reopen the stage until it has been
  voted on _(#5568, MP2-19)_. Withdrawing or rejecting an applicant takes them
  off the ballot, or leaves them out of the results if voting has opened.
  _(2026-12-16, #5368)_ The stage's **Victory Condition** now reaches the
  ballot: when the package is added to an election, its Approve/Deny item
  takes the stage's rule (and the **Required Percentage** for
  **Supermajority**, 67 when none was typed); before, it always fell back to
  the election's rule, so a two-thirds stage could pass an applicant on a
  plurality. The stage's **Voting Method** is not copied. The percentage must
  be a whole number from 1 to 100: the editor says "Victory percentage must
  be a whole number", the stage API refuses "A vote stage's required
  percentage must be a whole number from 1 to 100", and a leftover percentage
  under another rule is ignored. A tied vote under the default co-winners
  tie rule now fails, so the package reads _Not Elected_.

Four more rules, as of 2026-11-28 (app-review B9 pass 6):

- **Checklist ticks are matched, not counted.** Each tick must name an item on
  the stage's current list (by label or id, case and surrounding spaces ignored). A tick
  of an item since renamed no longer counts.
- **Required documents count only when filed at this stage.** The drawer's tick
  now follows the gate, so a document uploaded at an earlier stage shows no
  tick here.
- **Reference checks are recorded on the applicant's page** _(2026-12-22,
  MP2-18)_: who, contacted when, and the outcome. Only a reference with an
  outcome other than **Could not reach them** counts. An unfavorable one stops
  auto-advance and bulk advance, but a coordinator can still advance the
  applicant. Before this, nothing recorded a reference and the stage could not
  be completed. The stage's **Collection Method** setting was removed: nothing
  read it.
- **The Medical Screenings panel in the drawer shows the gate's own grading**
  _(2026-12-22)_: each required screening as **Passed** or **Not passed yet**, from
  `GET /prospective-members/prospects/{id}/medical-requirement` (MP2-21). It
  never says why a screening is not passed.

**A stage's arrival effects run whenever an applicant arrives on it** _(2026-12-22)_:
a forward advance, being created onto it, or being placed on it. That covers
the automated email, the status-page link email and the meeting auto-link.
Moving an applicant back does not send the stage's email again (MP2-22).

Two more, as of 2026-11-30 (pass 7):

- **A Cal.com or Documenso event the stage gate refuses is acknowledged, not
  failed.** The webhook answers 200 with `advanced: false` and writes its audit
  row; the applicant stays on the stage for a coordinator. It used to answer
  500, and the provider retried a delivery that is refused every time (MP2-28).
- **A refused stage save keeps the stage dialog open** with what was typed;
  it closes only once the save lands (MP2-27).

**Conversion needs an active application** _(2026-11-28)_. Converting an
on-hold, rejected, withdrawn or inactive applicant is refused ("This applicant
is on hold and cannot be converted to a member. Reactivate the application
first."), as every other forward move already was.

### Inactivity and purging

Under **Inactivity Timeout** set the **Default Inactivity Period** (default
3 months) and **Warning Threshold** (default 80%), then **Save Inactivity
Settings**. Applicants approaching the timeout show amber, then red, on the
board; past it, the daily `membership_inactivity_warnings` task marks them
**Inactive**. An application reactivated and left idle again is marked again
_(2026-11-28; before, the task skipped anyone it had ever marked)_. A warning is recorded in the applicant's activity log, at most
once a week per applicant. With **Notify coordinator** on (the default) the
membership coordinators are emailed the **Prospect Inactivity Warning**; with
**Notify applicant** on, the applicant is emailed **Application Going
Inactive**, which gives the date the application will be marked inactive.

**Auto-purge** (off by default) permanently deletes applications that have
been inactive longer than the purge period (default 365 days, clamped to
30–1095). The daily `membership_auto_purge` task emails the coordinators a list
of applications due for deletion within 7 days before it purges, and an
application with no recorded inactive date is never purged. Purging removes
the applicant's uploaded documents as well and cannot be undone.

**A converted applicant's record follows the member** _(2026-11-20/21)_.
Purge never takes a transferred application. Instead, anonymising the member
scrubs it (including the `prospect_activity_log` values and each step
progress's `notes`; the log keeps an allowlist of structural keys such as
`step_name` and `document_type`), and permanently deleting the member deletes
it with its documents, interviews and form answers
(`delete_transferred_applications`, documents queued on
`pending_file_deletions`). An event guest check-in that created the prospect
(`event_external_attendees.prospect_id`) is kept, as it is on Purge.

**Removing one applicant document** _(2026-12-15, #5243)_.
`MembershipPipelineService.delete_prospect_document` used to unlink the file
before the row's delete committed, so a failed commit left the document listed
and no longer downloadable. It now queues the confined path
(`StorageArea.APPLICANTS`, reason `PROSPECT_DOCUMENT_DELETED`) on
`pending_file_deletions`, logs the activity, deletes the row and commits, then
removes the file. A removal that fails after the commit no longer raises
"Could not delete the document file; please try again": the delete succeeds
and the hourly `PendingFileDeletionSweep` finishes it. A file another row
still names is kept, which the old direct unlink did not check. No migration:
`reason` is a `String(40)`, not a database enum.

### Status page and conversion settings

<!-- video: 04-chief-16-follow-up.mp4 -->
<!-- /video -->

- **Public Application Status Page** — "Let applicants check their
  application status through a public link". An Enable Status Page stage
  overrides this per applicant. **Show upcoming stages**, when off, shows the
  applicant only the stages they have completed — not the current one, and not
  how many remain.
- **Automatic Transfer to Membership** — "Make applicants members
  automatically when they complete the final stage". A recorded vote or
  sign-off on the final stage then creates the member; skipping the final stage
  never converts anyone.
- **When an Applicant Becomes a Member** — what each track becomes. An
  applicant who chose **Administrative** is on the administrative track;
  everyone else is operational. Defaults: operational → probationary
  operational member; administrative → regular administrative member.

### Pausing recruitment

<!-- video: 8cc-pause-recruitment-vertical.mp4 -->

> **Short:** [Pause Recruitment Without Losing Applicants](https://www.youtube.com/shorts/9ynBPQK8ZwE)

<!-- /video -->

**Pipeline Settings → Pause Recruitment** stops one pipeline taking applicants
for a while. You choose, each time:

- **What happens to a new application.** _Keep new applications on file_ leaves
  the form open; each applicant is emailed that the application was received
  and will be kept until recruitment re-opens, and none of the usual stage
  emails go out. _Close the application form_ shows your message in place of
  the questions and collects nothing.
- **Whether applicants already in the pipeline are put on hold too.** On hold,
  they cannot be moved and get no reminders. This is set when the pause begins.
- **The message on the form**, and optionally **a date to re-open
  automatically**. Without a date, recruitment stays paused until someone
  re-opens it. The date is checked once an hour.

**Re-open Recruitment** releases everyone the pause held and emails each of
them that recruitment has re-opened. Applications kept on file enter the
pipeline at its first stage. You can still add an applicant by hand during a
pause, and you can resume one held applicant early from their record; that
applicant gets no re-opened email. _(2026-12-05, MP2-35, MP2-38)_ Setting a
held application back to Active by editing it now starts it at the first
stage, as **Resume** does; pausing again while a release is still running
leaves the applicants not yet released on hold. **Pipeline Settings** no
longer clears unsaved edits in one card when another card saves (MP2-44), and
a failed pipeline list shows **Try again** rather than "No pipelines yet"
(MP2-45).

_(#5568)_ While the form is closed, a signed-in member's application is
refused too, and one already being sent when the form closed is kept on file as
an on-hold applicant (MP2-47). A held application whose start was interrupted is
finished by the hourly check (MP2-46). If someone else re-opened or paused
recruitment while your screen was open, saving is refused and the card reloads
(MP2-48).

_(2026-12-10, MP2-49)_ After the re-open date has passed but before the hourly
check re-opens the pipeline, **Save Pause Settings** accepts the stored date
sent back unchanged (compared to the minute), so the message or choice can
still be edited; any other past date is refused. The card then reads "It was
due to re-open on … and re-opens at the next hourly check."

The two emails are **Application Received While Recruitment Is Paused** and
**Recruitment Re-opened**, under Communications → Email Templates →
Prospective Members. Reword them there, or switch either off.

**Keep applications on file for (days)** is optional, from 30 to 730. Left
blank, applications are kept until recruitment re-opens. With a limit, an
application that has been on file that long becomes **Inactive**: it is not
deleted, it is no longer released when recruitment re-opens, and you can
reactivate it. The membership coordinators are emailed a week before, with the
list. Applicants who were already in the pipeline when the pause began are not
affected. If the pipeline has Auto-Purge on, an application made inactive this
way is purged after that setting's grace period like any other.

---

## Working the pipeline

<!-- video: 04-chief-14-pipeline.mp4 -->
<!-- /video -->

<!-- video: 24-membership-01-journey.mp4 -->
<!-- /video -->

### Bringing applicants in

- **Add Applicant** on `/prospective-members`.
- **A Membership Interest form** — in the Forms module, give a form the
  _Membership Interest_ integration; each submission creates an application.
  An email address that already has an **active** application does not get a
  second one — the applicant is sent a duplicate-application notice instead.
  An inactive or withdrawn application is not reactivated by a new submission;
  a coordinator reactivates it. A "Membership Type" question maps to the
  applicant's desired membership type.
- **From the public website** _(2026-11-30)_ — the [Public Website](Public-Website)'s
  Join us page can link to such a form (**Membership interest form** on its
  settings). The website only links; the form's submission does the rest, as
  above. It lands in the pipeline whose stage names that form, or the default
  pipeline when none does.

### Day to day

<!-- video: 8bv-checklist-advance-vertical.mp4 -->

> **Short:** [Tick the Checklist, Then Advance](https://www.youtube.com/shorts/ltdumddNsf0)

<!-- /video -->

<!-- video: 8eh-applicant-documents-vertical.mp4 -->

> **Short:** [An Applicant's Documents](https://www.youtube.com/shorts/Ih5i8DC_CA8)

<!-- /video -->

<!-- video: 8gk-follow-up-answers-vertical.mp4 -->

> **Short:** [Reading an Applicant's Follow-up Answers](https://www.youtube.com/shorts/BOdt60RsaNk)

<!-- /video -->

The page has **Active Pipeline**, **Inactive Applications**, **Rejected**,
**Withdrawn** and **Converted** tabs, with a board or table view on the
active tab. Click an applicant to open their detail, where you can:

- **Advance** (on the last stage the button reads **Convert**), move back to
  the previous stage, **Skip** a non-required stage, hold, reject or withdraw.
  Each action is recorded in the applicant's activity log. Moving back clears
  the sign-offs and checklist ticks on that stage and every later one
  _(#5568)_.
- On the board, a drag forward off the final stage is refused ("_Name_ is
  ready to convert — open them to convert to a member.") _(2026-11-30,
  MP2-26)_. It used to convert on the pipeline's defaults, or move the
  applicant past Convert. _(2026-12-05, MP2-40)_ The table's row menu does
  the same: on the convert stage it offers **Convert to Member**, which opens
  the record, instead of **Advance Stage**.
- Tick a Checklist stage's items — dragging a card on the board sends no
  ticks, so advance a checklist stage from the detail.
- Change the desired membership type (disabled for a viewer without work
  access to the applicant, such as an interviewer, since 2026-11-30), set a
  target position, link events,
  upload documents, record interviews, and build the election package (**Create
  Package**, then **Ready for Ballot** for the secretary to add it to an
  election).

Select several applicants for the bar's **Print Badges**, **Advance
Selected**, **Hold Selected** and **Reject Selected** (with an optional
reason). One failure does not stop the rest; the result names who was skipped
and why. On **Inactive Applications**, **Reactivate** returns an applicant to
where they were, and **Purge Selected** deletes them permanently.

### Converting

<!-- video: 04-chief-15-pipeline-decisions.mp4 -->
<!-- /video -->

**Convert** opens two steps — **Review Applicant**, then **Set Up Account**.
Member class and starting status are pre-filled from the pipeline's
conversion rule, the target position from the application. **How will they get
their password?** offers a link by email for choosing one (withdrawn when email
cannot send; it was a temporary password until 2026-12-22), setting one now, or setting it later with Reset Password.
Conversion is refused while any required stage is incomplete. While it runs,
Escape, the header × and Back do nothing, so the result panel is always seen
_(2026-11-30, MP2-24)_. The applicant moves to **Converted**, linked to the new
member, and the stage they were converted on is marked completed with who
converted them and when _(2026-12-05, MP2-37)_.

### What the applicant sees

The emailed link opens `/application-status/:token`. It shows the stages the
pipeline makes public, a **Your next step** card naming their next meeting
(with **Add to calendar** and **Get directions**), and **Withdraw
Application** while the application is open. A self-withdrawal emails the
Membership Coordinator and Assistant Membership Coordinator (or, if nobody
holds either, everyone with `prospective_members.manage`) and sends the
applicant a confirmation using the **Application Withdrawn** email template.
A coordinator can reactivate it like any other withdrawal.

---

## Rules and gotchas

- **Medical screening records follow the applicant into membership.**
  See [Medical Screening](Module-Medical-Screening#rules-and-gotchas).
- **Automated Email stages need working email.** With no SMTP configured, or a
  failed send, the applicant stays on the stage — the sign to fix email. Links
  in those emails are built from `FRONTEND_URL`, which must be the public
  address (see the [upgrade notes](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md)).
- **Advancing an applicant with nowhere to go returns an error** rather than a
  false "Advanced".
- **Built from app review B9 pass 7** _(2026-12-22)_:
  - MP2-30: the automatic probationary enrollment at conversion writes the same
    requirement rows, starting phase and dates as a manual one, and never uses
    a program that has been switched off.
  - MP2-31: the delete-stage warning counts active and on-hold applicants, the
    ones that are moved. Inactive, withdrawn and rejected ones are left on no
    stage.
  - MP2-32: a stage added behind an applicant is waived for them.
  - MP2-33: a status-page view leaves the inactivity clock alone.
- **Built in #5568** (owner decisions of 2026-12-16): MP2-46, an interrupted
  start of a held application is finished by the hourly check; MP2-47,
  signed-in applications are refused while the form is closed and a racing one
  is kept on file; MP2-48, a stale pause screen is refused and reloads. Also
  MP2-19, MP2-20 and MP2-23.
- **Fixed in app review B9 pass 9 (2026-12-10):**
  - MP2-50: the applicant drawer decides **Back**, **Skip** and
    **Advance**/**Convert** by the applicant's own pipeline
    (`useApplicantStagePosition`), not the open board's. An applicant from
    another pipeline could be offered **Advance** on their convert stage,
    bypassing the Convert dialog. Until their pipeline loads, the drawer shows
    no stage move and says why.
  - MP2-51: a stage add, edit or delete in the pipeline builder no longer
    overwrites a pipeline refresh that arrived while it saved.
  - MP2-52: the form-field check in **Edit Stage** shows the answer for the
    form chosen last, not a slower answer for an earlier pick.
  - Still open: `GET /validate-form` accepts only `prospective_members.manage`,
    while saving a form stage also accepts `members.manage`, so a
    `members.manage`-only coordinator sees no field check. Details in
    `docs/app-review/membership-pipeline.md` → Pass 9.
- **A member never sees their own applicant record** (it answers "not found").
  The record is matched to a member by the conversion link, an email they own,
  or full name with date of birth. Once the applicant changes their email,
  name or date of birth through a follow-up form, only the conversion link
  counts, so an applicant cannot hide their file from a coordinator by typing
  that coordinator's details. A coordinator's correction to one of those fields
  restores the other matches. The first public application is still matched on
  what was typed, by owner decision (see
  [Known Limitations](https://github.com/thegspiro/the-logbook/blob/main/docs/KNOWN_LIMITATIONS.md)).
- More symptoms and fixes:
  [Troubleshooting](Troubleshooting#prospective-members-module-issues).

## For developers

- **API:** `/api/v1/prospective-members` (gated on the `prospective_members`
  module) — `pipelines` (and `/{id}/steps`, `/kanban`, `/stats`,
  `/purge-inactive`, `/duplicate`), `prospects` (and `/{id}/advance`,
  `/regress`, `/skip-step`, `/assign-stage`, `/status`, `/transfer`,
  `/documents`, `/events`, `/interviews`, `/references`, `/election-package`),
  `prospects/bulk-advance`, `prospects/bulk-status`, `my-sign-offs`,
  `prospects/{id}/approve-step`, `election-packages`.
- **Public:** `/api/public/v1/application-status/{token}` (plus `/withdraw` and
  `/next-meeting.ics`); Cal.com and Documenso webhooks advance integration
  stages.
- **Models:** `app/models/membership_pipeline.py` — `membership_pipelines`,
  `membership_pipeline_steps`, `prospective_members`, `prospect_step_progress`,
  `prospect_activity_log`, `prospect_documents`, `prospect_election_packages`,
  `prospect_interviews`, `prospect_references`, `prospect_event_links`, `prospect_form_requests`
  (follow-up form links, drafts and reminders), `prospect_assignments` (case
  managers and interviewers; the assignment is what lets a member without
  `prospective_members.view_all` see the applicant). A converted applicant is
  stored as `transferred`; the frontend shows `converted`.
- **Scheduled tasks:** `membership_inactivity_warnings`,
  `membership_auto_purge`, `prospect_attendance_advance`,
  `prospect_follow_up_reminders` (hourly; follow-up form reminders every seven
  days, up to three), `membership_recruitment_reopen` (hourly; re-opens a
  paused pipeline whose date has passed, finishes an interrupted release, and
  applies a pause's retention limit to applications kept on file).
- **Notable migrations:** `77d4aa7798dd` (target position, lifecycle stamps),
  `1b52ea3a079e` (`public_show_future_stages`), `941e1251ad74` (Application
  Withdrawn template), `601fdb28ab8c` (`conversion_config`), `99b16109d44c`
  (resets stale in-progress stage rows), `feecd81eef2d` (`inactive_since`, the
  auto-purge clock — set to the upgrade time for applications already inactive,
  so nothing is purged until a full period after upgrading), `809893462b67`
  (`identity_edited_by_applicant_at`, backfilled from the activity log; while
  set, `app/api/prospect_privacy.py` matches the record to a member only by
  `transferred_user_id`).

## Related

- [Medical Screening](Module-Medical-Screening)
- [Elections](Module-Elections)
- [Events](Module-Events)
- [Integration-Calcom](Integration-Calcom)
- [Integration-Documenso](Integration-Documenso)
- [Role System](Role-System)
- [Configuration-Modules](Configuration-Modules)
