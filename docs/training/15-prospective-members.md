# Prospective Members Pipeline

The Prospective Members module follows an applicant from first interest to
full membership. Along the way come interviews, documents, a membership vote
and conversion to a member. Your department builds a **pipeline** of stages
that matches its own onboarding process.

---

## Table of Contents

1. [Pipeline Overview](#pipeline-overview)
2. [Pipeline Configuration](#pipeline-configuration)
3. [Stage Types](#stage-types)
4. [Creating an Applicant](#creating-an-applicant)
5. [Moving Applicants Through Stages](#moving-applicants-through-stages)
6. [The Kanban Board](#the-kanban-board)
7. [Applicant Detail View](#applicant-detail-view)
8. [Document Management](#document-management)
9. [Interviews](#interviews)
10. [Election Vote Stage](#election-vote-stage)
11. [Sign-offs: Multi-Signer Approval](#sign-offs-multi-signer-approval)
12. [Converting to a Full Member](#converting-to-a-full-member)
13. [Inactivity Timeout](#inactivity-timeout)
14. [Bulk Actions](#bulk-actions)
15. [Pipeline Statistics & Reports](#pipeline-statistics--reports)
16. [Public Application Status Page](#public-application-status-page)
17. [Follow-up Forms](#follow-up-forms-2026-10-29)
18. [Emails to Applicants](#emails-to-applicants)
19. [Printing Labels](#printing-labels)
20. [Realistic Example: New Firefighter Application](#realistic-example-new-firefighter-application)
21. [Troubleshooting](#troubleshooting)
22. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Pipeline Overview

<!-- video: 24-membership-01-journey.mp4 -->
<!-- /video -->

Select **Prospective Members** in the menu. The main page shows every applicant
in the pipeline, grouped by their current stage.

| Page                                 | How to get there                                 | Who can open it                                     |
| ------------------------------------ | ------------------------------------------------ | --------------------------------------------------- |
| Pipeline dashboard (Kanban or Table) | **Prospective Members** in the menu              | Officers who can manage prospective members         |
| Pipeline settings and builder        | **Pipeline Settings** on the dashboard           | Officers who can manage prospective members         |
| Interview form                       | **Interview** in an applicant's drawer           | Officers who can manage prospective members         |
| Print labels                         | **Print Badges** in the selection bar            | Officers who can view or manage prospective members |
| Sign-offs                            | **Review** on your dashboard's **Needs you** row | Any signed-in member, while the module is on        |
| Public application status page       | The link emailed to the applicant                | The applicant; no sign-in needed                    |

Two permissions control the module. The Role Management screen lists them as:

| Permission                                  | What it allows                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------- |
| **View prospective member pipeline**        | See the pipeline, applicants and documents                             |
| **Manage prospective members and pipeline** | Add and edit applicants, move them, convert them, and set up pipelines |

![Prospective members kanban board with a column per pipeline stage](./images/15-01-pipeline-board.png)

---

## Pipeline Configuration

**Required Permission:** Manage prospective members and pipeline

Select **Pipeline Settings** on the Prospective Members page.

### Creating a Pipeline

1. Select **Create Pipeline**, or edit the default pipeline.
2. Enter a **name** and **description**.
3. Add stages with **Add Stage**. Each stage has a type that decides what it
   does. Every type can be added here, **Manual Approval** and **Election /
   Vote** included. Choosing Election / Vote shows its voting settings below
   the type grid.
4. **Drag and drop** stages to reorder them. The column order on the board and
   the stage **Advance** moves an applicant to always match.
5. Set each stage's options (auto-advance, timeout and so on).
6. Save.

**Where applicants with no chosen pipeline go.** A guest signing in at an
event, or anything else that adds an applicant without naming a pipeline, lands
on your **default** pipeline. If none is marked default, they land on the
oldest active pipeline that is not a template. So a department with one
pipeline never has to mark it.

![Pipeline builder listing the stages with their drag handles and types](./images/15-02-pipeline-builder.png)

![The Add Pipeline Stage dialog with Election / Vote selected, its voting configuration revealed below the type grid, and Add Stage enabled with no validation error](./images/20-12-stage-picker-election-vote.png)

### Pipeline Settings

| Setting                                | What it does                                                                                                                                                                                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Is Default**                         | New applicants with no chosen pipeline join this one                                                                                                                                                                                                                                                                    |
| **Automatic Transfer to Membership**   | Its own card. Tick "Make applicants members automatically when they complete the final stage" and finishing the final stage creates the member with nobody selecting **Convert**. Off by default. A recorded vote or sign-off on the final stage triggers it; a skip never does. Required stages must be complete first |
| **Inactivity Timeout**                 | When a quiet application is flagged and marked inactive. See [Inactivity Timeout](#inactivity-timeout)                                                                                                                                                                                                                  |
| **When an Applicant Becomes a Member** | The member class and starting status for operational and for administrative applicants. See [What Happens on Conversion](#what-happens-on-conversion)                                                                                                                                                                   |
| **Public Application Status Page**     | "Let applicants check their application status through a public link". See [Public Application Status Page](#public-application-status-page)                                                                                                                                                                            |
| **Show upcoming stages**               | Under the status-page switch. Untick it and applicants see only the visible stages they have completed — not the stage they are on, and not how many remain. On by default                                                                                                                                              |
| **Pause Recruitment**                  | _(2026-12-04)_ Its own card. Stop taking applicants into this pipeline for a while, and re-open it later. Not shown for a template pipeline. See [Pausing Recruitment](#pausing-recruitment-2026-12-04)                                                                                                                 |

![The Automatic Transfer to Membership card on Pipeline Settings, with its tickbox unticked](./images/15-20-auto-transfer-card.png)

_(2026-12-05)_ Saving one card on this page, or flipping a switch, no longer
clears what you typed but did not save in another (the pipeline's name,
description or inactivity settings). If the list of pipelines cannot be
loaded, the page says so with **Try again**, instead of "No pipelines yet".

---

![When an Applicant Becomes a Member: Operational applicants become Operational / Probationary, Administrative applicants Administrative / Regular, with Save Conversion Settings](./images/15-21-conversion-settings-card.png)

### Pausing Recruitment _(2026-12-04)_

<!-- video: 8cc-pause-recruitment-vertical.mp4 -->

> **Short:** [Pause Recruitment Without Losing Applicants](https://www.youtube.com/shorts/9ynBPQK8ZwE)

<!-- /video -->

**Required Permission:** Manage prospective members and pipeline

When your department is not taking new members for a while (a full recruit
class, a hiring freeze, the off-season), pause recruitment on the pipeline
instead of unpublishing your form. A pause belongs to one pipeline, so a
department with two pipelines can pause one and leave the other open.

1. Open **Pipeline Settings** and choose the pipeline.
2. Find the **Pause Recruitment** card.
3. Under **New applications during the pause**, choose one:
   - **Keep new applications on file**: "The application form stays open.
     Each applicant is emailed that the application was received and will be
     kept until recruitment re-opens, and none of the usual stage emails are
     sent."
   - **Close the application form**: "The form shows your message in place
     of its questions, and nothing is collected."
4. Tick **Also put applicants already in the pipeline on hold** if they
   should wait too. The card says how many are in progress now. On hold, they
   cannot be moved and get no follow-up form reminders until recruitment
   re-opens. You choose this only when the pause begins.
5. Optionally type a **Message on the application form** (up to 1,000
   characters). Left blank, the form shows a built-in notice.
6. Optionally set **Re-open automatically on**. Left blank, recruitment stays
   paused until someone re-opens it. The date is checked once an hour, so
   recruitment re-opens within the hour after it.
7. Optionally set **Keep applications on file for (days)**, from 30 to 730.
   Left blank, applications kept on file wait until recruitment re-opens.
8. Select **Pause Recruitment**. The confirmation, **Pause recruitment?**,
   sums up what will happen; select **Pause recruitment** (or **Keep it
   open**). The message **Recruitment paused** confirms it.

While the pause is on, the card says **Recruitment is paused** since when,
when it re-opens (or "It stays paused until someone re-opens it."), and how
many applications are kept on file and how many applicants are on hold. You
can change the choice of what happens to new applications, the message and
the date, then select **Save Pause Settings**.

_(2026-12-10)_ Once the re-opening date has passed but the hourly check has
not yet run, the card reads "It was due to re-open on _date_ and re-opens at
the next hourly check." instead of calling the date upcoming. You can still
change the message or the choice and select **Save Pause Settings** in that
window, leaving the date as it is. If another officer paused or re-opened
recruitment while your screen was open, saving is refused and the card reloads
with the current state _(#5568)_. Before, every save was refused because the
date was no longer in the future. Typing in a different date that has already
passed is still refused.

**What applicants see while it is paused**

| Choice                            | On the public application form                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Keep new applications on file** | A notice above the questions, **Applications are being kept on file**, with your message (or "We are not processing new applications right now. You can still apply: we will keep your application on file and contact you when recruitment re-opens.") and "Recruitment is expected to re-open on …" if you set a date. After sending: "Thank you. Your application has been received and will be kept on file until recruitment re-opens." |
| **Close the application form**    | **Applications are closed for now** and your message (or "We are not accepting applications right now. Please check back later.") in place of the questions, and "Applications are expected to re-open on …" if you set a date. Nothing can be sent                                                                                                                                                                                          |

- **Kept on file** applications become applicants on the pipeline's first
  stage, marked **On Hold**. The applicant gets only the **Application
  Received While Recruitment Is Paused** email: no stage email and no
  follow-up form. Applying twice with the same email address keeps the
  first application; no second one is made.
- **A closed form** collects nothing, signed in or not. An application already
  being sent when you closed it is kept on file as an **On Hold** applicant. A guest who signs in at a recruitment
  event is still signed in, but is not added to the pipeline.
- **You can still add an applicant by hand** with **Add Applicant**. A pause
  does not stop an officer.
- **In the applicant's drawer**, a held applicant carries a note: "Held by the
  recruitment pause: this application arrived while recruitment was paused
  and is being kept on file." (or, for someone already in progress, "Held by
  the recruitment pause, which put applicants already in the pipeline on
  hold."), followed by "Re-opening recruitment releases it and emails the
  applicant. Resuming it here releases this applicant alone, with no email."

**Re-opening**

Select **Re-open Recruitment** on the card, or let the date you set do it.
The confirmation, **Re-open recruitment?**, says how many held applicants
will be released; select **Re-open recruitment** (or **Stay paused**).

- Every applicant the pause was holding goes back to **Active** and gets the
  **Recruitment Re-opened** email.
- Applications kept on file then start properly at the first stage, as if
  they had just arrived. A stored application form completes its stage, which
  sends the pipeline's next email. If that is interrupted, the hourly check
  finishes it, and the drawer carries a note until then.
- The release runs in the background, so the board may take a moment to
  catch up.
- **An applicant you dealt with during the pause is left as you left them.**
  Choosing any status for a held applicant (rejecting them, for example) takes
  them out of the pause's hands, so re-opening does not bring them back.
- **Resuming one held applicant early** with **Resume** releases that
  applicant alone and sends no re-opened email. Setting their status back to
  **Active** some other way does the same and now also starts a kept-on-file
  application at the first stage _(2026-12-05)_. Before, that path left it
  active but never started.
- **Pausing again while a release is running** stops it. Applicants not yet
  released stay **On Hold** _(2026-12-05)_.
- If a held application's email address now belongs to another active
  applicant on the pipeline, it stays **On Hold** for you to settle.

Applications kept on file wait until recruitment re-opens unless you set
**Keep applications on file for (days)**. Past that limit an application
becomes **Inactive**, not deleted: coordinators are emailed a week ahead and
can reactivate it afterwards. Once it is Inactive, Auto-Purge can delete it
like any other inactive application. Applicants already in the pipeline when
the pause began are not affected by the limit.

![The Pause Recruitment card shows a paused pipeline, Keep new applications on file selected, a reopening date and a message](./images/15-48-pause-recruitment-card.png)

![The public membership application on a phone shows the department's closure message and expected reopening date](./images/15-49-public-form-recruitment-closed.png)

## Stage Types

<!-- video: 8at-close-out-vertical.mp4 -->

> **Short:** [Applicants Move When You Close the Event Out](https://www.youtube.com/shorts/Z6vlnjwW_iU)

<!-- /video -->

Each stage has a type that decides how it behaves:

| Type                              | What happens                                                                                                                  | Moves on by itself?                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **Form Submission**               | The applicant fills out a form from the Forms module                                                                          | Optional, when the form is submitted                      |
| **Document Upload**               | The required documents are on file                                                                                            | Optional, when every required document is on file         |
| **Manual Approval**               | A coordinator reviews and advances by hand                                                                                    | No                                                        |
| **Multi-Signer Approval**         | Named officers (the Chief, the President…) must each sign. See [Sign-offs](#sign-offs-multi-signer-approval)                  | Yes, when the last named officer signs                    |
| **Election Vote**                 | Members vote on the applicant. An election package is created the moment the applicant arrives, however they got there        | No; it depends on the vote. No package, no advance        |
| **Automated Email**               | The Logbook emails the applicant when they arrive                                                                             | Yes, once the email is sent, unless it is the final stage |
| **Meeting**                       | An interview, orientation or ride-along                                                                                       | Optional, when the event's attendance is finalized        |
| **Follow-up Form** _(2026-10-29)_ | The applicant is emailed a link to a form, filled in with what is on file. See [Follow-up Forms](#follow-up-forms-2026-10-29) | Yes, when they submit the form, unless you untick it      |

The builder offers thirteen types in all. The other five (Enable Status Page,
Reference Check, Checklist, Interview Requirement and Medical Screening) are
described in [Membership → Pipeline Stage Types](./01-membership.md#pipeline-stage-types).

> **On a Medical Screening stage** the drawer's **Medical Screenings** panel
> lists each screening the stage asks for as **Passed** or **Not passed yet**
> _(2026-12-22)_. **Advance** checks the same list. The panel never says why a screening
> is not passed: ask the medical coordinator.

> **What a form submission does to a Form Submission stage.** Submitting the
> stage's linked form completes the stage and advances the applicant. Untick
> **Auto-advance when form is submitted** to hold them there instead. The
> answers are still recorded against the stage for you to read, and you advance
> them by hand.
>
> A submission only ever affects the stage the applicant is **on right now**. A
> second submission of the same form (a duplicate application, or an applicant
> re-sending the interest form months later) records the new answers and moves
> nobody. Every set is kept _(2026-12-22)_: the stage shows the newest, with the
> ones before it below as **Earlier answers** and the date each was sent.

> **What counts as attendance on a Meeting stage.** A meeting stage that **names
> its event** (it has an **Auto-Link Event Type**, or was pinned to one
> specific event) is an attendance requirement. Two things must both be true
> before the applicant can leave it:
>
> 1. They are **checked in** at an event matching the stage's Auto-Link Event
>    Type (and category, if one is set), and
> 2. that event's **attendance has been finalized**: the organizer selected
>    **End Event**, recorded an **actual end time**, or selected **Finalize
>    Attendance**.
>
> A sign-in at the door is not the department's final word on who attended. A
> guest can be signed in and struck off ten minutes later. So an applicant who
> signs in tonight does not jump to the next stage during the meeting. They
> advance when the organizer closes the event out, together with everyone else
> who was there.
>
> **An event nobody finalizes still settles on its own.** Seven days after the
> event ends, the check-in counts as settled. A nightly job then advances anyone
> it clears. Your administrator can change the seven days. So the longest an
> applicant waits on an organizer who never closed the event out is about a
> week.
>
> **Attendance from before the application was opened does not count.** When
> the sign-in at a business meeting is what _creates_ the applicant, that
> meeting counts for them. But a later "attend a business meeting" stage needs
> a **second** meeting.
>
> **This applies to your own Advance button too.** On a stage that names its
> event, **Advance**, a drag across the board, **Advance Selected** and every
> automatic advance are all refused until the attendance is there. The
> applicant drawer says so before you select anything:
>
> _"The applicant must be checked in at this stage's event, and that event's
> attendance must be finalized, before they can advance. A check-in recorded
> before their application was opened does not count."_
>
> If you are refused, the message names the ways out. Try them in this order:
>
> 1. **Record the attendance that happened.** Add the applicant to that event's
>    attendees and check them in. You can do this after the fact from the event
>    itself. If the event is already finalized, an officer who can reopen
>    attendance must reopen it first. Finalizing it again then advances them,
>    and skips anyone already moved.
> 2. **Untick Required on the stage and Skip it**, if the department has decided
>    this applicant does not need it.
> 3. **Clear the stage's Auto-Link Event Type**, if the stage never should have
>    named an event.
>
> If the applicant is checked in but the event is not finalized yet, the refusal
> says that instead and names the event. The applicant did everything asked of
> them; the fix is for the organizer to close the event out.
>
> **A stage that names no event takes your word for it.** "Meet with the Chief"
> is an arrangement nothing records. A stage with Auto-Link Event Type set to
> _None_ is never checked: **Advance** moves the applicant on every path, bulk
> included. The trade-off is that such a stage **cannot auto-advance**: it has
> no event to watch. The stage builder will not save an auto-advancing meeting
> stage until you pick a type. **Meeting Type** does not stand in for it; that
> field only describes the stage's purpose. Stages that self-schedule through
> **Cal.com** are the exception. They advance when Cal.com reports the meeting
> ended, so they need no linked event.

![The applicant drawer for an applicant on the Attend a Business Meeting stage, whose Auto-Link Event Type is set: the hint above the action row says they must be checked in at the stage's event and that event's attendance must be finalized before they can advance](./images/20-14-applicant-meeting-stage-hint.png)

### Stage Configuration Options

Each stage can be set up with:

| Setting                                                                                                      | What it does                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Auto-Advance**                                                                                             | Move to the next stage automatically when this stage's condition is met                                                                                                                                                                                                                                       |
| **Required**                                                                                                 | The stage must be completed; it cannot be skipped                                                                                                                                                                                                                                                             |
| **Inactivity Timeout Override**                                                                              | A custom timeout for this stage, instead of the pipeline's                                                                                                                                                                                                                                                    |
| **Email Settings** (automated email stage)                                                                   | Subject, sections, welcome text, FAQ link, next meeting info, status tracker link                                                                                                                                                                                                                             |
| **Email Template** (automated email stage)                                                                   | A switched-on custom template to send instead of the section-built email; its subject and body are used, with first name, last name, prospect name, stage name and status link filled in. System templates cannot be chosen. A template that is later switched off or deleted falls back to the section email |
| **Notify prospect when this stage is completed**                                                             | Under **Prospect Communication**. Emails the applicant the **Application Step Completed** template when they advance past the stage. Off by default. See [Emails to Applicants](#emails-to-applicants)                                                                                                        |
| **Form** (form stages)                                                                                       | Which form to link                                                                                                                                                                                                                                                                                            |
| **Form** (Follow-up Form stage) _(2026-10-29)_                                                               | Which form to email the applicant. Only published forms are listed. The form does not need to be public                                                                                                                                                                                                       |
| **Message in the link email (optional)** (Follow-up Form stage)                                              | A line of your own, added to the email that carries the link                                                                                                                                                                                                                                                  |
| **Advance the applicant when they submit the form** (Follow-up Form stage)                                   | Ticked on a new stage. Untick it to keep the stage open after the form comes back, for a coordinator to complete                                                                                                                                                                                              |
| **Include follow-up form answers** (Election Vote stage, under **Election Package Contents**) _(2026-10-29)_ | Copies the applicant's submitted follow-up forms into their election package. Off by default. Sensitive answers are never copied. See [Follow-up Forms](#follow-up-forms-2026-10-29)                                                                                                                          |
| **Event Type** (meeting stage)                                                                               | Interview, orientation, or ride-along                                                                                                                                                                                                                                                                         |
| **Auto-Link Event Type** (meeting stage)                                                                     | Which event type the stage waits on. Naming one makes attendance required                                                                                                                                                                                                                                     |
| **Scheduling** (meeting stage)                                                                               | _Manual_ or _Cal.com self-scheduling_; shown only when Cal.com is connected                                                                                                                                                                                                                                   |
| **Applicant can upload** (document stage) _(2026-12-22)_                                                     | Beside each required document. Ticked, the applicant is asked for it on their status page. See [Letting the Applicant Upload](#letting-the-applicant-upload-2026-12-22)                                                                                                                                       |
| **Collection Method** (document stage)                                                                       | _Upload_ or _Documenso e-signature_; shown only when Documenso is connected                                                                                                                                                                                                                                   |

![Editing the Attend a Business Meeting stage: Auto-Link Event Type set to Next Business Meeting, its help text saying that naming an event makes attendance required, the next upcoming meeting it will link, and the checkbox reading Auto-advance when the event's attendance is finalized, with its explanation that a sign-in at the door is not enough on its own](./images/15-15-meeting-stage-config.png)

![Prospect Communication in a stage's settings: Notify prospect when this stage is completed, ticked, with its note that the applicant is emailed when they advance past the stage, and Show this stage on the public status page](./images/15-37-notify-prospect.png)

**Required stages cannot be skipped.** **Skip** is refused on a stage marked
Required, and the button is disabled with an explanation. To bypass one, untick
**Required** on the stage first. That is a deliberate change to the pipeline
that everyone can see, not a quiet exception for one applicant. Stages are
Required by default.

**A new stage does not reach back.** _(2026-12-22)_ Add a stage ahead of where
applicants already are and it is waived for them: they were never offered it,
so it does not hold up their **Convert**, even if it is Required. It applies to
everyone who has not passed that point yet. Moving an applicant back onto the
new stage makes it theirs to complete.

**A refused save keeps the stage dialog open** _(2026-11-30)_. If **Add Stage**
or **Update Stage** is refused, the reason shows in a message and the dialog
stays open with everything you entered, so you can correct it and save again.
It closes only once the stage is saved. Before, a refused save closed the
dialog and lost what you had typed, a long email stage included.

![The automated email stage editor stays open after a refused update, with its typed subject and welcome message intact](./images/15-47-stage-save-refused.png)

**The email's Next Meeting stays current.** On an Automated Email stage, **Next
Meeting Details** with **Pull from upcoming event** saves the event that is next
when you set the stage up. The email uses that event while it is still
upcoming. Once it has passed or been cancelled, the email names the next event
of the same type instead. The preview under the dropdown shows the event the
email will use. When the saved one has passed, it says so: "The saved event has
passed or was cancelled. The email will include the next one instead". Drafts
are never named. If no event of the type is coming up, the email goes out with
only your **Additional details**, and the applicant's activity log records that
the meeting was missing.

![Next Meeting Details on the Welcome Packet Email stage: Pull from upcoming event set to Next Business Meeting, and the preview reading The saved event has passed or was cancelled. The email will include the next one instead, above the next business meeting](./images/15-38-email-stage-next-meeting.png)

![Editing the Welcome Packet Email stage: the Email Template picker at the top reading None, build the email from the sections below, its note on the template variables, and the Email Subject and sections underneath](./images/15-39-email-stage-template-picker.png)

### Using Cal.com and Documenso in Stages

If your department has connected the **Cal.com** or **Documenso**
integrations, two stage types gain extra options. See
[Integrations → Cal.com](./16-integrations.md#calcom-interview-scheduling) and
[Integrations → Documenso](./16-integrations.md#documenso-document-e-signatures).
When an integration is **not** connected, the stage editor shows a "Connect
Cal.com" or "Connect Documenso" link instead.

**Meeting stage → Cal.com self-scheduling**

1. Edit a **Meeting** stage and set **Scheduling** to _Cal.com_.
2. Paste your Cal.com booking link (for example,
   `https://cal.com/your-department/interview`).
3. Applicants on this stage see a **Schedule** button on their status page and
   pick their own time.
4. The applicant advances by themselves once the booked meeting has finished,
   but only if your IT administrator has set up Cal.com to tell The Logbook
   when a meeting ends. Otherwise the coordinator advances them by hand after
   the interview.

> **The booking is not the meeting.** Picking a time slot does not move anyone.
> Only the end of the meeting itself can.

**Document Upload stage → Documenso e-signature**

1. Edit a **Document Upload** stage and set **Collection Method** to _Documenso
   e-signature_.
2. Optionally enter a Documenso **Template ID**. It is stored for automatic
   sending in a later release.
3. Applicants on this stage see a "Documents sent for signature" note on their
   status page.
4. If your IT administrator has set up Documenso to report back, a completed
   signature advances the applicant. Otherwise the coordinator advances them by
   hand once it is signed.

> **Note:** Both match the applicant by **email**. The applicant must book or
> sign with the same email they applied with. Only the applicant's _current_
> stage is advanced, and only if that stage uses the integration.

**The stage's other requirements still apply** _(2026-11-30)_. A finished
meeting or a completed signature completes the stage only if the stage's
other requirements are met: for example, the documents it lists are on file,
or the event it names has a settled check-in. If not, the applicant stays
on the stage and nothing is shown to them. Complete what is missing, then
select **Advance** yourself. The message from Cal.com or Documenso is recorded
in the audit log either way. Before, such a refusal was answered with an error,
and Cal.com or Documenso kept sending the same message.

---

## Creating an Applicant

**Required Permission:** Manage prospective members and pipeline

1. Choose the pipeline in the dashboard's pipeline picker. The applicant joins
   the pipeline the page is showing.
2. Select **Add Applicant** at the top of the page. Until the department has a
   pipeline, it is disabled and reads "Set up a pipeline first".
3. Fill in the details:
   - **First Name** and **Last Name** (required)
   - **Email** (required; used for notifications and ballots)
   - **Phone** (optional)
   - **Membership Type**: **Regular Member** or **Administrative**
   - **Target Role** (optional): the position the applicant is joining for,
     "Applied to the member record when this applicant is converted." Leave it
     on **No specific role** if there is none.
4. Select **Add to Pipeline**.

**Choosing a Target Role is granting it.** The role is copied onto the new
member at conversion. So you can only choose a role whose permissions you hold
yourself. Otherwise it is refused with "This applicant's target position grants
permissions beyond your own." The same check runs again at conversion.

**Applicants who apply from your website** _(2026-11-30)_. You do not have to
type every applicant in. A public form with the **Membership Interest**
integration (the **Membership Interest Form** starter template has it) creates
an applicant from each submission, in the pipeline one of whose stages names
that form, or in your default pipeline when none does. If your department uses
the Public Website, its **Join us** page can link to that form: see
[Administration → The Public Website](./08-admin-reports.md#the-join-page-2026-11-30).
While that pipeline's recruitment is paused, the form keeps applications on
file or is closed, as the pause says; see
[Pausing Recruitment](#pausing-recruitment-2026-12-04).

> **A form made from the starter template before 2026-12-06 may not submit.**
> Its two required questions, **Previous Fire/EMS Experience** and
> **Availability**, had no choices to pick (the form builder badges them
> **Needs setup**), so nobody could send it. The template now gives them
> **Yes** / **No** and **Weekdays**, **Weekday evenings**, **Weekends**,
> **Flexible** and **Other**. Forms already made from it are not changed: open
> yours in the form builder and add choices to both questions, or make them
> optional.

### Duplicate Detection

When you add an applicant, The Logbook checks for an existing member or
applicant first:

- A **member** has that email, or the same first and last name → **This may be
  a duplicate**, which says how many members match. **Go back** returns you to
  the form, and **Create anyway** adds the applicant
- An **archived member** matches → adding the applicant is refused, with a
  message to reactivate the member instead
- Another active **applicant** has that email → **Already an applicant**, which
  names their pipeline and stage. **Open existing applicant** takes you to
  them, and nothing is created

![The Already an applicant warning: the person is already an active applicant with this email, naming their pipeline and stage, with Go back and Open existing applicant](./images/15-30-duplicate-applicant.png)

![Add Applicant dialog with contact fields, membership type and the Target Role picker](./images/15-03-create-applicant.png)

### Edge Cases

| Situation                                          | What happens                                                                                                                                                                                      |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The email or name matches a current member         | A warning, with the choice to go back or create anyway                                                                                                                                            |
| The email or name matches an archived member       | Refused. Reactivate the archived member instead                                                                                                                                                   |
| The email belongs to an active applicant           | A warning naming the applicant, their pipeline and stage, with the choice to go back or open them. Nothing is created and no email is sent. (It used to say "Applicant added" and create nothing) |
| No email                                           | Required: you cannot add an applicant without one                                                                                                                                                 |
| **The referring member is not in your department** | Refused with a clear message. It is deliberately vague: it will not say whether the person exists in another department, because that would let someone probe another department's roster         |
| An invalid pipeline is selected                    | Refused with a clear message                                                                                                                                                                      |

> **Why "Referred by" is checked at all.** The referring member is copied onto
> the new member's own record when the applicant is elected and converted. An
> unchecked value would not just sit on the application; it would land in the
> member directory. If an older application's referrer turns out not to be one
> of your members, conversion drops the referral rather than blocking the
> election.

---

## Moving Applicants Through Stages

<!-- video: 04-chief-15-pipeline-decisions.mp4 -->
<!-- /video -->

### Advancing to Next Stage

<!-- video: 8bv-checklist-advance-vertical.mp4 -->

> **Short:** [Tick the Checklist, Then Advance](https://www.youtube.com/shorts/ltdumddNsf0)

<!-- /video -->

1. Open the applicant's drawer.
2. Select **Advance**. The applicant moves to the next stage.
3. What happens next depends on the new stage's type:
   - **Automated Email:** the email goes out, the stage completes itself and the
     applicant moves on again. If the email fails, they stay on the stage.
   - **Form Submission:** the form link goes to the applicant (if auto-advance
     is on).
   - **Election Vote:** an election package is created, however the applicant
     arrived: Advance, a drag, a bulk advance, Skip, Back, placing, or
     auto-advance.
   - **Meeting (Cal.com):** the applicant books their own time; the meeting
     ending can advance them.
   - **Document Upload (Documenso):** the applicant signs electronically; a
     completed signature can advance them.
   - Other types: the applicant waits for someone to act.

**A checklist stage** lists its items in the applicant's drawer as checkboxes
under **Checklist**, with a line such as _"1 of 2 items done — tick every item
to advance"_. Tick each item as it is done, then select **Advance**. The ticks
are saved with the advance, for that applicant and stage, so refreshing the
page does not lose them. Dragging the card on the board does not send the
ticks, so advance a checklist stage from the drawer. **Skip** works as usual.

Each tick is matched to an item on the stage's current list _(2026-11-28)_. If
someone renames an item in the stage's settings after you ticked it, the old
tick no longer counts and **Advance** is refused, for example _"All 3 checklist
items must be completed; only 2 done."_ Tick the renamed item and advance
again.

![The applicant drawer's Checklist block on a two-item stage, one item ticked: 1 of 2 items done — tick every item to advance](./images/15-22-checklist-stage-drawer.png)

### Moving Back (Regression)

1. Select **Back** in the applicant's drawer.
2. The applicant returns to the previous stage.
3. Progress on the stage they left is reset.
4. Sign-offs and checklist ticks on the stage they return to, and on every
   later stage, are cleared _(#5568)_. Each must be signed or ticked again.
   Documents stay.
5. You can add notes explaining why.

The drawer shows only the stages the applicant has reached. A stage ahead of
them never appears as in progress.

### Completing a Step

Stages with their own completion condition (a form submitted, documents on
file, a checklist ticked, a vote recorded, the last signature) complete when
that condition is met. If the stage auto-advances, the applicant then moves to
the next stage by themselves. Otherwise select **Advance**.

### Placing an applicant who is on no stage

An applicant can end up on no stage at all. Deleting a stage moves its active
and on-hold applicants to the next stage, or to the previous one if you deleted
the last. But if you delete a pipeline's _only remaining_ stage, there is
nowhere to move them. Inactive, withdrawn and rejected applicants on a deleted
stage are not moved: they are left on no stage.

**The delete warning counts everyone who will be moved** _(2026-12-22)_: active and
on-hold applicants. Inactive ones are not in the count and lose their stage, so
check the **Inactive Applications** tab before deleting a stage.

The board shows these applicants in an **Unassigned** column rather than hiding
them. The column holds only this pipeline's applicants with no stage. Open one
and you see **Not on a stage**, with a list of the stages in their pipeline.
Choose the stage they should be working on and select **Place**. The stage is
marked in progress, and the placement appears in their activity log.

This is for recovery only:

- It is refused for an applicant who is already on a stage. Use **Advance**,
  **Back** or **Skip** for them. So it cannot move someone past a stage's
  requirements.
- Placing an applicant mid-pipeline does not mark the earlier stages complete,
  because nobody completed them. Their progress count reads low until those
  stages are worked or skipped. A required stage among them cannot be skipped: it
  has to be finished before the applicant can be converted to a member
  _(2026-12-22)_.

![The Not on a stage panel in an applicant's drawer: the stage picker and the Place button](./images/20-07-applicant-place-on-stage.png)

### Holding, Rejecting, or Withdrawing

| Action         | What it does                                                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hold**       | Pauses the applicant. They stay on their stage, marked **On Hold**                                                                                                     |
| **Resume**     | Returns a held applicant to **Active**                                                                                                                                 |
| **Reject**     | Takes the applicant out of the pipeline, onto the **Rejected** tab                                                                                                     |
| **Withdraw**   | Moves the applicant to the **Withdrawn** tab. A coordinator can do it, and so can the applicant; see [Public Application Status Page](#public-application-status-page) |
| **Reactivate** | Returns a withdrawn, rejected or inactive applicant to **Active**                                                                                                      |

![Applicant drawer action bar with the stage-movement buttons](./images/15-05-applicant-actions.png)

---

![The Withdrawn tab for the Reinstatement Pipeline: two applicants with their Withdrawn Date and Reason](./images/15-23-withdrawn-tab.png)

## The Kanban Board

<!-- video: 04-chief-14-pipeline.mp4 -->
<!-- /video -->

The page opens on the **Active Pipeline** tab, with applicants shown as **cards
on a kanban board**: one column per stage. The other tabs are **Inactive
Applications**, **Rejected**, **Withdrawn** and **Converted**.

- **Drag and drop** cards between columns to advance an applicant or move them
  back, one stage at a time.
- **An applicant on the final stage is converted from their drawer, not
  dragged** _(2026-11-30)_. Dragging their card forward is refused with
  "_Name_ is ready to convert — open them to convert to a member." Open them
  and select **Convert**, so the Convert dialog asks for their class, status
  and password. Before, the drag converted them on the pipeline's defaults
  when **Automatic Transfer to Membership** was on, or moved them past the
  only stage that offers **Convert** when it was off. Dragging them back a
  stage still works.
- Cards show the applicant's name, email, time on their current stage, and a
  status badge (**Active**, **On Hold**).
- Switch to **Table** for a sortable list, one page at a time. Where the
  table shows as cards (a phone, a tablet, a narrow window), sort it with the
  **Sort by** list and the arrow button above the cards _(2026-11-24)_.
- **Filter** by status: **Active** or **On Hold**.
- **Search accepts a full name.** Every word you type must match the first
  name or last name, or be the applicant's complete email address. So "John
  Smith" and "smith john" find the same person. Part of an address no longer
  matches, because addresses are stored encrypted _(2026-10-26)_.

![Kanban board with a column per pipeline stage and applicant cards](./images/15-04-kanban-board.png)

- **The table does the same** _(2026-12-05)_. In **Table** view, an
  applicant's row menu offers **Convert to Member** instead of **Advance
  Stage** when they are on the stage that converts them. It opens their
  record, where **Convert** asks for the class, status and password. Before,
  **Advance Stage** there could convert them on the pipeline's defaults or move
  them past **Convert**.

### How many applicants the board shows

The board loads the whole pipeline, up to **200** applicants. Switching
between **Kanban** and **Table** reloads, so neither view starts on the
other's page.

**Past 200 applicants, the board tells you.** It states how many it is not
showing instead of quietly dropping them.

> **Past that limit, the column counts only count what loaded.** The notice
> gives you the real total for the pipeline, but each column header counts only
> the cards on screen. So a stage can show fewer than it holds. Work from the
> table view at that size: its filters and paging see everyone.

> **If your pipeline has more than 200 active applicants**, use the table view
> with its filters and search for day-to-day work. The board is a visual
> overview, and at that size it tells you so.

![Kanban board reporting that it is showing only the first page of a larger pipeline](./images/15-02-board-truncated.png)

### What a card carries

A card carries the same information as a table row, and nothing more. The one
addition is the **Contact details changed** flag, which a follow-up form can
raise (see [Follow-up Forms](#follow-up-forms-2026-10-29)) _(2026-10-29)_.
In particular it never carries the applicant's private status-page link, their
date of birth, home address or coordinator notes. Officers with view-only
access to the pipeline see only what is on the card.

---

## Applicant Detail View

Select an applicant card to open the **detail drawer**. It is one scrolling
column of sections, not a set of tabs. Sections that do not apply to this
applicant are left out:

- **Contact Information:** email, phone, date of birth and address, editable in
  place. The editor also carries the application's **Target Role**. Clearing a
  field and saving clears it. An address with only some parts filled in (a city
  and state with no street) is still shown.
- **Desired Membership Type:** regular or administrative. Changing it needs
  the same access as working the applicant. For an interviewer, or anyone else
  who can only view the applicant, both buttons are disabled _(2026-11-30;
  before, they looked live and answered with an error)_.
- **How They Found Us:** the referral source (a guest sign-in records
  "Attended: _event name_"), the member who referred them, and why they want to
  join. Each line appears only when it is on file. A referrer from another
  department is never named.
- **Application Data:** what they submitted, when there is a linked
  application.
- **Current Stage:** the stage and when they entered it.
- **Linked Events:** orientations, ride-alongs and open houses, with **Link
  Event**.
- **Progress:** the stage rail, "_n_ of _m_ stages completed", and time in the
  pipeline.
- **Checklist Progress**, **Approval Status**, **Reference Checks**, **Medical
  Screenings**, **Interview Requirement:** shown when the current stage needs
  that.
- **Documents:** see [Document Management](#document-management).
- **Follow-up Forms** _(2026-10-29)_: the forms Follow-up Form stages have
  sent, with **Send now** or **Resend**. Shown once the applicant has reached
  such a stage. See [Follow-up Forms](#follow-up-forms-2026-10-29).
- **Election Package:** at the election-vote stage only.
- **Stage History:** every stage entered, with its date.
- **Notes** and **Activity Log:** the log is collapsed until you open it. The
  conversion entry includes any notes typed into the Convert dialog. A skipped
  stage is recorded as skipped, not completed.

The action bar stays at the bottom. Left to right: **Interview**, **Back**,
**Withdraw**, **Hold**, **Skip**, **Reject** and **Advance**. On the final stage
**Skip** is not offered and the last button reads **Convert**. The final stage
is the one marked final in the pipeline, wherever it sits. A pipeline with no
stage marked final treats its last stage as final.

_(2026-12-10)_ **Back**, **Skip** and **Advance** (or **Convert**) are decided
by the applicant's own pipeline, not the board you have open. That matters for
an applicant opened from another pipeline, for example from the **Already an
applicant** warning: before, their final stage could show **Advance**, which
moved them on without the Convert dialog. While the drawer is still loading
that pipeline it leaves those three buttons out and says "This applicant’s
stages have not loaded yet. Advance, Back and Skip appear once they have;
reopen the applicant if they do not."

![The applicant drawer explains that stages are not loaded, and does not offer Advance, Back or Skip](./images/15-50-drawer-stages-not-loaded.png)

![Applicant detail drawer with contact details, current stage, progress, stage history and the action bar](./images/15-14-applicant-drawer-overview.png)

![The applicant drawer's Approval Status on a Chief and President approval stage: Chief pending, President approved](./images/15-24-approval-status-drawer.png)

---

## Document Management

Coordinators can add documents for an applicant at any stage: background check
forms, driver's license copies, certifications.

### Uploading a Document

1. Open the applicant's drawer.
2. Go to the **Documents** section.
3. Select **Upload** and choose the file (up to 50 MB).

The document is attached to the stage the applicant is on.

**On a Document Upload stage**, the section lists the documents the stage
needs, with one upload button for each, for example "Background Check" or
"Photo ID". Use those buttons: the stage advances only when a document of each
named type is on file, and the button files it under exactly that name. A
filed type shows a tick, and its button replaces the document.

Only a document filed **at this stage** earns the tick _(2026-11-28)_. A
"Photo ID" uploaded while the applicant was on an earlier stage stays in the
list but does not count here, so upload it again with the stage's button.
Before, the tick showed green for it and **Advance** then refused with
"Missing required documents".

### Letting the Applicant Upload _(2026-12-22)_

The department can always upload a document. A stage can also ask the applicant
for one, so they send it themselves:

1. Go to **Pipeline Settings** and edit the **Document Upload** stage.
2. Tick **Applicant can upload** beside each document the applicant should
   send. Leave it off for one that has to come from somebody else, such as a
   background check result.
3. Keep **Show this stage on the public status page** ticked, and save.

While the applicant is on that stage, their status page shows **Upload Your
Documents** with an **Upload** button for each ticked document. No sign-in is
needed: the page is opened from their own link. It takes PDF, JPEG, PNG and
HEIC files up to 20 MB, and each is checked for malware like any other upload.

- The document appears in the applicant's **Documents** section marked **From
  the applicant**, under the name the stage uses, and it counts toward the
  stage like one you uploaded.
- The Membership Coordinators and the applicant's case managers are emailed.
- The applicant sees **Received**. They cannot open, replace or remove a
  document from their page. To ask for a better copy, remove the one on file;
  their **Upload** button comes back.
- With **Auto-advance when documents are uploaded** ticked, the last document
  moves the applicant on whoever uploaded it. Leave it off to look at what they
  sent first.

Nothing is asked for while the application is on hold, when the stage is hidden
from the status page, when the pipeline hides the stages still ahead, or when
the stage uses Documenso.

### Removing a Document

Select its delete button and confirm with **Remove document**.

_(2026-12-15)_ The document leaves the list as soon as the removal is saved.
The stored file is removed straight after; if the file store cannot be
reached at that moment, The Logbook tries again every hour until the file is
gone, and the removal still succeeds. Before, a file that could not be
removed stopped the whole removal with "Could not delete the document file;
please try again", and a failure while saving could leave the document listed
with its file already gone, so it no longer downloaded.

### Downloading Documents

Coordinators can download any uploaded document from the **Documents**
section. Files are stored securely.

### Edge Cases

| Situation                    | What happens                                |
| ---------------------------- | ------------------------------------------- |
| The file is over 50 MB       | Refused with a size-limit message           |
| Two files with the same name | Both are kept; each shows its original name |

---

## Interviews

**Required Permission:** Manage prospective members and pipeline

Select **Interview** in the applicant's drawer to open their interview page.

**Interviewers are asked to interview.** When an applicant reaches an
**Interview Requirement** stage, each interviewer assigned to them is emailed
a link to the applicant's Interview page (the **Interview Requested**
template). It goes out each time the applicant lands on the stage: advanced,
moved back, placed from no stage, or moved to a deleted stage's fallback. An
interviewer who has already logged an interview for that stage is not asked
again, and a member who is both interviewer and case manager gets this email
only, not the case managers' notice as well.

### Recording an Interview

1. Select **New Interview** to open the form.
2. Fill it in:
   - **Your Role / Title**: how you sat on the panel (Membership Coordinator,
     Chief, President). Your name is recorded automatically; this is the role
     you served in.
   - **Interview Notes & Comments**: what you observed, the questions asked,
     and the applicant's answers.
   - **Recommendation**: Recommend, Recommend with Reservations, Do Not
     Recommend, or Undecided. Choosing one shows a **Recommendation Details**
     box for your reasons.
3. Select **Submit Interview**.

The interview is stamped with the time you submit it, so there is no date field.

![Interview form with its scheduling, interviewer and recommendation fields](./images/15-07-interview-form.png)

### Edge Cases

| Situation                         | What happens                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Editing an interview              | Only the person who filed it can edit it                                                                                                                                        |
| Several interviews                | Supported. Each interviewer files their own. The stage counts different interviewers, so two by the same person count once _(#5568)_                                            |
| The applicant cannot be loaded    | The page shows the reason, for example when you are no longer assigned to them. It never shows, or files an interview against, the applicant you had open before _(2026-11-28)_ |
| The interviewer's account is gone | The interview stays on the applicant's record under the interviewer's name. Only a permanently deleted account makes it read **Unknown Interviewer**                            |

---

## Election Vote Stage

An applicant reaches an **Election Vote** stage in many ways: **Advance**, a
drag on the board, a bulk advance, **Skip**, **Back**, being placed on it, a
deleted stage moving them onto it, auto-advance, or a pipeline that starts with
its vote. Every one of them creates one **election package** for the applicant,
containing:

- **Applicant snapshot**: name, email, phone, address and date of birth,
  frozen when the package is made
- **Documents**: every document uploaded at earlier stages
- **Stage history**: a summary of the completed stages
- **Supporting statement**: written by the coordinator, shown to voters
- **Coordinator notes**: internal notes, not shown to voters

Coming back onto the vote stage reuses the package that exists. It never adds a
second one.

**The stage's vote settings.** When you add or edit the stage, choose the
**Victory Condition**. Whether the vote is anonymous is set on the election the
applicant is added to. **Victory Condition** offers **Most Votes**, **Majority (>50%)**,
**Supermajority** (with a **Required Percentage**, 67 unless you change it)
and, since 2026-12-15, **Two-thirds (exactly 2/3)**. Choose two-thirds when
your bylaws say "two-thirds": no whole percentage is exactly two-thirds, so a
67% bar refuses a 2-to-1 vote. See
[Elections → How is the Winner Determined?](./14-elections.md#how-is-the-winner-determined).

**The ballot uses the stage's rule** _(2026-12-16)_. When the secretary adds
an applicant's package to an election, the applicant's Approve / Deny item
takes this stage's **Victory Condition**, and its **Required Percentage** for
**Supermajority** (67 if none was typed). Only a stage with no rule set leaves
the item on the election's rule. Before, every membership item used the
election's rule, so a stage set to two-thirds could pass an applicant on a
plurality. A membership item is always one Approve or Deny per voter. Under the default tie rule, **Declare all
tied candidates winners**, a tied vote fails and the package reads **Not
Elected**; before, it read **Elected**.

**The Required Percentage is a whole number from 1 to 100.** The editor says
"Victory percentage must be a whole number" for a value such as 66.7, and
saving is refused with "A vote stage's required percentage must be a whole
number from 1 to 100". For an exact two-thirds bar, choose **Two-thirds
(exactly 2/3)**. A percentage left in the box after switching away from
**Supermajority** is ignored and does not block the save.

**No package, no advance.** An applicant on a vote stage with no election
package cannot be advanced or converted past it: "This applicant has no
election package for this vote. Create one from the applicant's Election Package
section, then advance once the vote is recorded." This happens only if the
package was deleted, or the applicant reached the stage in an older version.
The drawer's Election Package section says so: "This applicant has no election
package, so they cannot be put on a ballot or advanced past this stage yet.",
and offers **Create Package**. A pipeline with no vote stage is not affected.

**Making the package again replaces it.** Selecting **Create Package** for an
applicant whose package is still **Draft** or **Ready** builds a fresh snapshot
and removes the old one. The applicant never has more than one package being
prepared. Your coordinator notes and supporting statement carry over. A package
already **Added to Ballot**, **Elected** or **Not Elected** is the record of
that vote and is kept.

**Pipelines with more than one vote stage.** A package's privacy settings come
from its vote stage. So if the pipeline has two or more vote stages and the
applicant is on neither, **Create Package** is refused: "This pipeline has more
than one election vote stage and the applicant is not on any of them. Choose
which election vote stage this package is for." Create the package while the
applicant is on the vote stage.

### Package Workflow

| Status              | Meaning                                          |
| ------------------- | ------------------------------------------------ |
| **Draft**           | Package created; the coordinator is reviewing it |
| **Ready**           | The coordinator marked it ready for a ballot     |
| **Added to Ballot** | The secretary added it to an election            |
| **Elected**         | The membership vote passed                       |
| **Not Elected**     | The membership vote failed                       |

![Election package section showing the package status for an applicant at the vote](./images/15-08-election-package.png)

> **The ballot holds the stage.** Once a package reaches **Added to Ballot**,
> both **Advance** and **Convert** are refused until the election closes and the
> result is recorded. A package that comes back **Not Elected** is refused
> outright: reject or withdraw the application, or hold a new vote. A new
> package does not reopen the stage until that new vote has passed _(#5568)_.
> This is what
> stops an applicant the department voted down from becoming a member. It
> applies whether the conversion is automatic or a coordinator selects
> **Convert** by hand.
>
> A department that votes at a meeting and records the result by hand is not
> affected as long as the package exists. A package still **Draft** or **Ready**
> advances normally, unless an earlier vote came back **Not Elected**. Nothing about the _result_ is checked until a package is
> actually put on a ballot. (A stage with **no** package is refused; see
> above.)
>
> **Withdrawing or rejecting an applicant calls off their vote** _(#5568)_.
> Before voting opens they come off the ballot. Once it is open, their item
> reads **Vote called off** and is left out of the results.

![An applicant's drawer after a losing vote: the Membership Vote stage, the red not elected package status, the banner and a link to the closed ballot, and an action row that offers Advance](./images/20-13-applicant-drawer-not-elected.png)

See [Elections & Voting > Prospective Member Election Packages](./14-elections.md#prospective-member-election-packages)
for the voting workflow.

---

## Sign-offs: Multi-Signer Approval

<!-- video: 8bi-sign-off-vertical.mp4 -->

> **Short:** [An Applicant Is Waiting on Your Signature](https://www.youtube.com/shorts/FpfyWc01gFo)

<!-- /video -->

A **Multi-Signer Approval** stage names the officers who must each approve an
applicant: "Require Chief and President to both approve". Those officers
rarely hold any prospective-members permission, so they sign from a page of
their own.

1. When an applicant reaches such a stage, each officer holding one of the named
   roles sees a **Needs you** row on their dashboard ("Alex Rivera is waiting on
   your sign-off", or "3 applicants are waiting on your sign-off") with
   **Review**.
2. **Review** opens **Sign-offs**: "Applicants waiting on your approval before
   they can become members." Each card shows the applicant's name, the stage and
   pipeline, the stage's description, and a pill for each required role reading
   **signed** or **waiting**.
3. Select **Sign as Chief** (or whichever role you hold). The dialog says "Your
   name and role are recorded with the approval." Add an optional **Note** and
   select **Sign**. **Not now** backs out.
4. When the last named role signs, the stage completes and the applicant
   advances.

One member signs one role per stage _(#5568)_. Someone who holds two of the
named roles signs as one of them, and another member must sign as the other.

The page needs no pipeline permission, only the module switched on. It shows a
signer the applicant's **name and stage only**, never their record: holding the
Chief's position is not a reason to read an applicant's address or the
coordinator's notes. It lists only stages that ask for a role you hold. With
nothing waiting, it reads **Nothing is waiting on you**.

In the applicant's drawer, **Approval Status** lists the stage's named signers
and who has signed. A stage that needs several approvers names each by office
(for example **Chief**, **EMS Supply Officer**), not by the raw role key.

![Sign-offs for an officer in the Chief position: one applicant on the Chief and President approval stage, pills Chief: waiting and President: signed, and Sign as Chief](./images/15-25-sign-offs-chief.png)

---

![The Sign as Chief dialog naming the applicant and stage, with an optional Note and the Sign and Not now buttons](./images/15-26-sign-off-dialog.png)

## Converting to a Full Member

<!-- video: 04-chief-15-pipeline-decisions.mp4 -->
<!-- /video -->

When an applicant has completed the pipeline, convert them to a member.

> **If your pipeline ends in a membership vote, check the election package
> first.** Convert is refused while the package reads **Added to Ballot**, and
> refused outright when it reads **Not Elected**. See
> [The ballot holds the stage](#election-vote-stage). A package still **Draft**
> or **Ready** converts normally, unless an earlier vote was **Not Elected**.
>
> **Every Required stage must be complete.** Convert (and automatic conversion
> after a final stage) is refused while any stage marked **Required** is not
> completed, and the refusal names it. A **skipped** stage does not count as
> complete. Optional stages never hold up conversion. Convert also checks the
> stage the applicant is on as if completing it. So an unsigned Multi-Signer
> Approval stage answers "Approval still needed from: …", naming who has not
> signed. See [Sign-offs](#sign-offs-multi-signer-approval). If a stage is
> marked Required but your department does not really require it, clear its
> **Required** setting in Pipeline Settings.

> **A probationary operational member starts not cleared to staff**
> _(2026-12-27)_, unless your department turned that off. They are emailed why,
> and the result of the conversion says so. See
> [Members in Training](./01-membership.md#members-in-training-2026-12-27).

1. Select **Convert** in the applicant's drawer.
2. **Step 1: Review Applicant** sums up what is on file (name, email, phone,
   target membership type and role) so you can check it before an account is
   created. Select **Continue**.
3. **Step 2: Set Up Account** collects the details of the new member record:
   - **Member class** (Operational, Administrative or Social) and **Starting
     status** (Probationary or Regular, or _(2026-11-04)_ one of your
     department's own membership tiers, under its own name). Both are filled
     in from the pipeline's **When an Applicant Becomes a Member** setting for
     the applicant's desired type: "Pre-filled from this pipeline's conversion
     settings. Changing it here affects this applicant only."
     **Convert to Member** stays disabled until both are set. Choosing
     Administrative clears and disables **Rank**.
   - **Rank**: starting rank, picked from your department's ranks. A rank that
     carries access you do not have is greyed out.
   - **Station**: assigned station, typed in.
   - **Target Role**: filled in from the application and changeable here:
     "Granted to the new member in addition to the default member position." You
     can only grant a role whose permissions you hold yourself.
   - **Middle Name**: optional. The first and last name come from the
     application.
   - **Hire Date**: today by default, in the department's time zone.
   - **Emergency Contact**: optional name, relationship and phone.
   - **How will they get their password?**: one of:
     - **Email them a link to choose a password** (the default)
       _(2026-12-22; it was a temporary password before)_. When email cannot
       send, it is greyed out with "Unavailable: email isn't set up for this
       department."
     - **Set an initial password now**: type it twice (at least 12 characters)
       and give it to them yourself. They must change it when they first sign
       in.
     - **Set it later**: "They can't sign in until you set one with Reset
       Password in Member Management."
   - **Notes (optional)**: up to 2,000 characters, recorded on the applicant's
     activity log with the conversion.
4. Select **Convert to Member** to confirm. This creates the member account and
   marks the applicant converted. It cannot be undone. While it runs, the
   dialog cannot be closed: **Escape**, the **×** in its header and **Back** do
   nothing until the result appears _(2026-11-30)_. Before, Escape or the ×
   closed it mid-conversion, and the result below was never seen.
5. The result screen shows the new **Membership #** and what is left to do:
   - the welcome email went out, or
   - hand over the password you set, or
   - when you chose **Set it later**, or the email failed: the member "has no
     password they know yet. Set one with Reset Password in Member Management
     before they can sign in."
   - _(2026-10-17)_ when the department provisions Google Workspace or
     Microsoft 365 accounts, what happened to the new member's account: for
     example _"Microsoft account (address) was created; its temporary password
     went to the member's personal email."_ If it was not created, or its
     password has not reached the member, the screen says so: retry
     from the member's profile. See
     [Integrations](./16-integrations.md).

**One applicant, one account.** Two coordinators converting the same applicant
at the same moment (or one person double-clicking) create exactly one member.
The second attempt waits for the first and is then refused with _Prospect has
already been transferred_.

### What Happens on Conversion

- A new member record is created from the applicant's details.
- The member's **class** and **starting status** come from the pipeline's **When
  an Applicant Becomes a Member** setting, chosen separately for operational and
  for administrative applicants. For example, a department can make
  administrative applicants **regular administrative** members while
  operational applicants start as **probationary operational** members.
  Automatic conversion after a vote or final approval uses the same setting.
- A pipeline that has not changed the setting uses: operational applicants →
  probationary operational; administrative applicants → regular administrative.
- The member gets the default **Member** position, plus the application's
  **Target Role** if one was set.
- A membership number is assigned if the department numbers members
  automatically. It is never a number held, or once held, by another member.
- The password is delivered the way the dialog chose (email, set now, or
  later).
- The applicant's status changes to **Converted**, and the application is
  linked to the new member.
- The activity log records the conversion with the date and time.
- The stage they were converted on is marked complete, with who converted
  them and when _(2026-12-05)_. Before, a manual **Convert** left it open.
- If the department has a probationary training program (the one chosen for
  automatic enrollment, or else the first active program with "probationary"
  in its name), the new member is enrolled in it, and the result says
  "Auto-enrolled in training program: …".

The enrollment is a complete one _(2026-12-22)_, the same as enrolling the member by
hand: every requirement listed, the first phase started and target dates set.
A program that has been switched off is never used.

![Step 2 of the Convert to Member modal: member class and starting status, rank, station, target role, hire date and how they get their password](./images/15-09-convert-modal.png)

### Edge Cases

| Situation                                                                  | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The email already belongs to a member                                      | Conversion is blocked and shows that member's details. An email or username held by a **deactivated** member gets a plain explanation                                                                                                                                                                                                                                                                                                                               |
| A member already has the applicant's name, with another email _(#5568)_    | A warning, **Same name as an existing member**, names them. Select **Different person, convert** once you have checked, or **Go back and check**                                                                                                                                                                                                                                                                                                                    |
| The application is on hold, rejected, withdrawn or inactive _(2026-11-28)_ | Conversion refused, for example "This applicant is on hold and cannot be converted to a member. Reactivate the application first." Resume or reactivate it, then convert. Before, only an applicant who was already a member was refused                                                                                                                                                                                                                            |
| A **Required** stage is unfinished or skipped                              | Conversion refused, naming the stage                                                                                                                                                                                                                                                                                                                                                                                                                                |
| The Target Role grants more than you hold                                  | Refused: "This applicant's target position grants permissions beyond your own. Choose positions you can grant, or ask someone who holds them to convert this applicant."                                                                                                                                                                                                                                                                                            |
| A typed membership number belonged to a former member                      | Refused; it is kept for them. See [Membership → Numbers Are Never Reissued](./01-membership.md#numbers-are-never-reissued)                                                                                                                                                                                                                                                                                                                                          |
| Automatic Transfer to Membership is on                                     | The applicant converts automatically at the final stage, **unless the ballot or a Required stage holds it**. The welcome email goes out when email can send. When none goes out, the activity log says so and the approver gets an in-app notice. The Target Role is applied only if whoever chose it is still active and holds every permission it grants. Otherwise the member gets the default position, and the activity log says a leader must assign the role |
| The pipeline has no election stage                                         | Conversion is allowed without a vote                                                                                                                                                                                                                                                                                                                                                                                                                                |
| The election package reads **Added to Ballot**                             | Conversion refused until the election closes and the result is recorded                                                                                                                                                                                                                                                                                                                                                                                             |
| The election package reads **Not Elected**                                 | Conversion refused outright; reject or withdraw, or hold a new vote                                                                                                                                                                                                                                                                                                                                                                                                 |
| The ballot closed but the result was never recorded                        | The applicant stays put. Record the result, or untick **Required** on the stage and **Skip** it, which is recorded                                                                                                                                                                                                                                                                                                                                                  |

### After Conversion, the File Stays Confidential

<!-- video: 8x-own-file-vertical.mp4 -->

> **Short:** [An Applicant Can't Read Their Own File](https://www.youtube.com/shorts/U-1gP_cKNNA)

<!-- /video -->

A prospective-member record is **not the applicant's copy of their
application**. It holds interview notes, recommendations, reference checks,
election-package comments and coordinator notes written in confidence by other
members. It stays sensitive after the applicant is elected.

That matters most when a new member is later given access to the pipeline
themselves, as a membership coordinator or an officer. **A member can never
see their own prospect record:**

- Opening it, or any action on it, answers **"not found"**.
- It is left out of the applicant list (and its total), the kanban board, the
  pipeline statistics, the election-package list, label printing, and the
  dashboard's **Prospective-member pipeline** widget: its counts, aging groups
  and names.

> **Why "not found" rather than "you may not view this"?** A permission message
> would confirm the record exists and holds something about them. That is
> exactly what is being protected.

**How The Logbook matches you to your own record:** by the link made at
conversion; by an email address you own, department or personal; or by full
name **together with a matching date of birth**.

> **Matching is deliberately careful.** A name alone is not enough: two J.
> Smiths in one department is normal, and a false match would hide a **real
> applicant** from the coordinator working their file. If a member reports that
> an applicant has vanished from the board, check whether the two records share
> a name _and_ a date of birth.

**Once an applicant edits their own details, only the conversion link counts.**
An applicant can change their email, name or date of birth through a follow-up
form. If they do, The Logbook stops matching that record on those details and
uses only the link made at conversion. Otherwise an applicant could type a
coordinator's email, or their name and birth date, and hide their own file from
that coordinator. If a coordinator corrects one of those fields on the
applicant record, the record is matched on its details again, because the
values are now the department's.

> **The first application still matches on what was typed.** An application
> sent through the public interest form with a coordinator's email, or their
> name and birth date, is hidden from that coordinator from the start. That is
> deliberate, so a member's own application stays hidden from them before they
> join. If you suspect an applicant is missing, ask another coordinator to look:
> they will see the record.

---

## Inactivity Timeout

A pipeline can flag quiet applications and mark them inactive.

### Configuration

In **Pipeline Settings**, the **Inactivity Timeout** card holds:

| Setting                       | Options                                                                                                                             | What it does                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Default Inactivity Period** | 3 months, 6 months, 1 year, Never, Custom                                                                                           | How long before an applicant counts as inactive. 3 months by default                                            |
| **Warning Threshold**         | A percentage (80% by default)                                                                                                       | Show a warning when this share of the period has passed                                                         |
| **Notifications**             | "Notify membership coordinator when applications approach timeout"; "Notify the applicant that their application is going inactive" | Who is emailed, at most once a week per applicant. The coordinator is notified by default; the applicant is not |
| **Auto-Purge**                | On or off, plus a grace period (30–1,095 days)                                                                                      | Permanently delete inactive applications after the grace period (see below). Off by default                     |

### How It Works

Once a night, The Logbook checks when each active applicant last had any
activity:

1. Past the warning threshold, the applicant is flagged with a warning.
2. Past the full period, the applicant is marked **Inactive** and moves to the
   **Inactive Applications** tab. An application you **reactivated** is marked
   again if it then sits quiet for the full period _(2026-11-28; before, an
   application was marked only once, so a reactivated one stayed Active
   however long it sat)_.
3. If **Auto-Purge** is on and an application has been **Inactive** for the
   grace period, the application and its uploaded documents are permanently
   deleted. This is checked once a day.

> **How the Auto-Purge grace period is counted.** It counts from when the
> application last became **Inactive**. Reactivating it stops the clock. If it
> goes inactive again, the period starts over.
>
> - Only inactive applications are purged, never withdrawn, rejected or on-hold
>   ones.
> - Seven days before an application is deleted, the membership coordinators get
>   one email listing it with its deletion date. Reactivate it before then to
>   keep it.
> - Turning **Auto-Purge** on, or shortening the grace period, deletes nothing
>   for seven days. Applications already past the period are in that first
>   email.
> - Each purge is recorded in the audit log.
> - You can still purge by hand from the **Inactive Applications** tab. See
>   [Purging inactive applications](#purging-inactive-applications).

### Per-Stage Override

A stage can override the pipeline's period. For example, a background check
stage might allow 180 days rather than the default 90, because background
checks take time.

![Prospective members settings showing the inactivity configuration panel](./images/15-10-pipeline-settings.png)

---

## Bulk Actions

Select several applicants on the pipeline dashboard to act on all of them at
once:

1. Tick the boxes next to applicant names. In **Table** view, the checkbox in
   the header row selects everything on the current page. It shows a **minus**
   when only some rows are selected.
2. **One action bar appears** above the board or table, reading "N selected":
   - **Print Badges** opens the label sheet for the selected applicants.
   - **Advance Selected** moves each one to their next stage.
   - **Hold Selected** puts them all on hold.
   - **Reject Selected** asks for an optional reason first, then **Confirm
     Rejection**.
   - The **×** clears the selection without doing anything.
   - On the **Inactive Applications** tab, the bar offers **Reactivate** and
     **Purge Selected** instead.
3. Confirm the action.

**The selection only holds applicants you can see** _(2026-11-28)_. Switching
pipeline, searching or filtering, changing page, or rejecting or converting
one applicant from the drawer drops any ticked applicant who is no longer in
the list, and "N selected" falls to match. Before, they stayed selected out of
sight, and a bulk **Reject**, **Hold** or **Advance** reached them too. The
**Inactive Applications** tab's selection works the same way.

> **There is no bulk delete of active applicants.** They are withdrawn or
> rejected, not deleted.

![Pipeline table with applicants selected and the one bulk action bar](./images/15-11-table-bulk-actions.png)

### Purging inactive applications

On the **Inactive Applications** tab, select applications and select **Purge
Selected**. **Purge Applications** asks first: "This permanently deletes N
inactive application(s) and all of the personal data in them.", and
**Permanently Delete** does it.

- Only applications that are still **Inactive** are deleted: exactly what the
  tab lists. Withdrawn, rejected and on-hold applications are never purged.
- Their uploaded **documents are deleted** first. If a file cannot be removed,
  nothing is deleted, and you can try the purge again.
- The message counts what was actually deleted, not what you selected. If some
  were no longer inactive: "Purged 2 of 3 application(s). The rest are no longer
  inactive and were kept."
- The purge is recorded in the audit log: how many, and which records, no
  applicant details.

### What a bulk action reports

A bulk action reports, item by item, what it did: how many succeeded, how many
did not, and for each one that did not, the applicant's name and the reason.

**One failure never stops the rest.** If one applicant is already at the final
stage, the other twenty-nine still advance.

![Bulk advance reporting how many moved and naming the applicants it skipped](./images/15-09-bulk-action-result.png)

**A rejection or hold reason does not overwrite your notes.** The reason you
type is recorded in each applicant's activity log. It never goes into the
coordinator notes field.

#### Edge cases

| Situation                                         | What happens                                                                                                              |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| An applicant is **already at the final stage**    | Reported as skipped, with that reason. The rest still advance                                                             |
| An applicant has **no current stage**             | The same: skipped and named, not counted as moved                                                                         |
| **Your own applicant record** is in the selection | Reported as "not found". A coordinator who is themselves in a pipeline cannot act on their own file, in bulk or otherwise |
| You select more than **200** applicants           | Refused. Work in batches of 200 or fewer                                                                                  |
| A stage sends an **automated email**              | It still sends, once for each applicant who actually advanced                                                             |

**Advance refuses when there is nowhere to go.** Advancing an applicant who is
already at the final stage, or has no current stage, shows a clear message
saying they have nowhere to advance to. Nothing changes, and nothing is written
to the audit log. The audit log records an advance only when one really
happened.

---

![The Purge Applications confirmation over two selected inactive applications, with Cancel and Permanently Delete](./images/15-27-purge-dialog.png)

## Pipeline Statistics & Reports

The pipeline dashboard shows summary cards:

| Card                     | What it shows                                                           |
| ------------------------ | ----------------------------------------------------------------------- |
| **Total Active**         | Applicants currently active                                             |
| **Converted**            | Applicants who became members                                           |
| **Avg. Days to Convert** | Average days from application to conversion                             |
| **Conversion Rate**      | Percentage of applicants who become members                             |
| **Near or Past Timeout** | Applicants near or past the inactivity period (shown only when any are) |
| **Inactive**             | Inactive applicants (shown only when there are any)                     |

The count of applicants on each stage is in each column header on the board.

![Pipeline statistics cards across the top of the applicant board](./images/15-12-pipeline-stats.png)

**The cards count the same applicants the list shows.**

- Every action (converting, skipping, placing, advancing, moving back, holding,
  resuming, reactivating) refreshes both the cards and the list. So does
  **Refresh**.
- A search or a source-event filter narrows the cards the same way it narrows
  the list. The **status** filter deliberately does not apply to the cards:
  counting through it would zero the Converted and other figures.
- Switching pipelines quickly never leaves the previous pipeline's numbers on
  screen.

---

## Public Application Status Page

<!-- video: 04-chief-16-follow-up.mp4 -->
<!-- /video -->

Applicants get a private link to check their application without signing in.

- It shows their current stage, completed stages and next steps. When the
  pipeline's **Show upcoming stages** is off, it shows only the visible stages
  they have completed, with progress read as "N completed" rather than "N / M".
- The link is created when the applicant is added, and it goes out in the
  pipeline's emails.
- The link stays the same each time they open it. It stops working if it is
  not opened for 30 days; each visit starts the 30 days again.
- An automated email that includes the **Application Tracker Link** renews the
  link as it goes out _(2026-11-28)_. Before, an applicant who had not looked
  for over a month could be emailed a link that opened **Application Not
  Found**. An **Enable Status Page** stage's link email already did this.
- If the page cannot reach the department (an outage, a dropped connection),
  it reads **Status Unavailable** with **Try again**. Only a link that really
  matches no application reads **Application Not Found**.

**Opening the page does not count as activity** _(2026-12-22)_. An applicant who only
checks their status page still becomes due for the inactivity warning, and is
marked **Inactive**, on the usual schedule.

### The next meeting to attend

When the pipeline has a Meeting stage with an **Auto-Link Event Type**, the page
shows a **Your next step** card naming the meeting the applicant should attend.
It gives the title, the date and time in the department's time zone (labelled,
such as "7:00 PM EST") and the location with its street address. **Add to
calendar** downloads the meeting as a calendar file. **Get directions**, shown when
the meeting has a location, opens it in Google Maps.

- The card shows from the day they apply, and goes once the meeting stage is
  behind them.
- If the applicant is already linked to an upcoming event, that is the one
  shown. Otherwise it is the next event of the stage's type. Cancelled and draft
  events are never shown.
- If the meeting stage is hidden from applicants, there is no card. If the
  pipeline hides upcoming stages, the card waits until the applicant reaches the
  meeting stage.
- **A missed meeting is replaced.** As soon as it ends, the card names the next
  one. Once the missed meeting's attendance is settled with no check-in, a
  nightly job records the miss in the applicant's activity log and links them to
  the next event. A check-in at the linked event stops this.

### Turning the page on for one applicant

The pipeline switch decides for everyone by default. An **Enable Status Page**
stage decides for each applicant who reaches it, overriding the switch either
way:

- An enabling stage turns their page on and emails them the link, with the
  stage's optional message.
- A disabling stage turns it off and sends nothing.
- Either kind then completes itself.

The latest such stage an applicant has reached wins. Moving them back before it
undoes it. The status page, the applicant's own withdrawal (below) and the
email stages' tracker link all follow that per-applicant answer. Full detail in
[Membership → Enable Status Page Stages](./01-membership.md#enable-status-page-stages).

### The applicant can withdraw

While the application is **active** or **on hold**, the page shows a "No longer
interested?" card with **Withdraw Application**. The dialog ("Withdraw your
application?") takes an optional **Reason** ("Shared with the department's
membership coordinator.") and offers **Withdraw Application** or **Keep My
Application**.

- The application moves to the **Withdrawn** tab, and its activity log records
  that the applicant did it. A coordinator can reactivate it like any other.
- Members holding the **Membership Coordinator** and **Assistant Membership
  Coordinator** positions are emailed the applicant, pipeline, stage and reason.
  If nobody holds either, every officer who can manage prospective members is.
- The applicant gets a confirmation email, dated in the department's time zone.
  It uses the **Application Withdrawn** template (**Email Templates**, under
  Prospective Members), which the department can reword.
- If either email fails, the withdrawal still stands. These are emails only, no
  text messages.
- In any other state (approved, converted, rejected) there is no button. The
  applicant contacts the department instead.

![An applicant's public status page with the Withdraw your application? dialog open, a reason typed, and Withdraw Application and Keep My Application](./images/15-28-status-page-withdraw.png)

> **You cannot look up an applicant's link inside The Logbook.** The link works
> like a password: anyone holding it can read that applicant's progress, and
> withdraw the application, without signing in. So it is never shown anywhere
> in The Logbook: not in the applicant's drawer, not on the board. The only
> copy goes to the applicant by email. If someone loses their link, re-send it
> from their record.
>
> **If old printed badges may be in the wrong hands**, ask your IT administrator
> to issue new status links for your department. Every applicant in the
> department gets a new link, so every old badge **and every status link already
> emailed** stops working. No new link goes out automatically. An applicant gets
> theirs with the next pipeline email that carries the status tracker, or when
> you re-send it from their record.

![Public application status page showing an applicant's progress through the pipeline, with the Your next step card naming the next business meeting, its time in the department's time zone, Add to calendar and Get directions](./images/15-13-application-status.png)

---

## Follow-up Forms _(2026-10-29)_

<!-- video: 04-chief-16-follow-up.mp4 -->
<!-- /video -->

A **Follow-up Form** stage emails the applicant a form you built in the Forms
module. Use it to confirm what the interest form said and to ask more
questions. The form opens already filled in with what is on file, so the
applicant only corrects what has changed.

### Setting it up

1. Build the form in the Forms module and publish it. For each question that
   should show what is on file, set **Pre-fill from applicant (follow-up
   forms)** (see
   [Documents & Forms → Adding Fields](./07-documents-forms.md#adding-fields)).
2. Add a stage, choose **Follow-up Form**, and pick the **Form**. Only
   published forms are listed. The form does not have to be public.
3. Optionally write a **Message in the link email (optional)**.
4. Leave **Advance the applicant when they submit the form** ticked, or untick
   it to complete the stage yourself.

![Editing the Confirm Your Details stage, a Follow-up Form stage: the Form picker set to Applicant Details Confirmation, the Message in the link email, and Advance the applicant when they submit the form ticked](./images/15-35-follow-up-stage-config.png)

### What the applicant receives

- **When.** The moment the applicant first reaches the stage, however they get
  there: advanced, placed, moved back, or added straight onto it. They are
  emailed the **Application Follow-up Form** template with a personal link. It
  needs no sign-in.
- **Only once.** Moving them back onto the stage later does not email them
  again. To send it again, use **Resend** (below).
- **One link.** Every send carries the same link. A second link is never made.
- **How long it works.** Until they submit the form, and only while the
  application is in progress or on hold. Rejecting, withdrawing or
  transferring the application, or letting it go inactive, stops the link.
  Reactivating the application brings the link back, with any draft intact. A
  stopped link reads "This form is not available".
- **The status page is separate.** The follow-up link is not the status-page
  link, and turning the status page off does not affect it.

### Filling it in

- The page greets the applicant by first name and says what is already filled
  in.
- Answers save by themselves a few seconds after they stop typing. **Save and
  finish later** saves at once. They can come back to the same link to finish.
- Required questions and email addresses are checked on **Submit**. A problem
  is shown next to the question.
- Once submitted, the link shows a thank-you page. It cannot be submitted
  twice.

![Mateo Alvarez's follow-up form, Applicant Details Confirmation: Hi Mateo above the form, his name, email and city filled in from his record, the mobile phone, street address, guardian and school questions still to answer, and Save and finish later beside Submit](./images/15-40-follow-up-form-page.png)

### What a submission changes

- **The applicant record.** A pre-filled answer the applicant changed is
  written back to their record. A blank answer never clears their first name,
  last name or email.
- **A record of what changed.** The drawer's **Follow-up Forms** section lists
  **Changes to the applicant record** as old → new, for example "Phone: (blank)
  → 555-0100". The activity log names only which fields changed.
- **Sensitive questions** never pre-fill and are never copied to the record.

### When contact details change

A changed email, phone or mobile number raises a **Contact details changed**
flag on the applicant's card. In the drawer the form reads "Contact details
changed. Check the new details before relying on them." Check the new details,
then select **Mark reviewed**. The drawer then records who reviewed it, and
when.

![Mateo Alvarez's card on the Junior Firefighter Pipeline board, with the Contact details changed flag above his name](./images/15-46-card-contact-changed.png)

![The Follow-up Forms section of Mateo Alvarez's drawer after he submitted the form: Submitted, the warning Contact details changed. Check the new details before relying on them. with Mark reviewed, and Changes to the applicant record listing his new mobile number and street address, each from (blank)](./images/15-45-follow-up-drawer-contact-changed.png)

**A changed email takes effect straight away.** Later pipeline emails go to
the new address. The **old** address is sent the **Application Contact Details
Changed** template. It says the email address changed, but never gives the new
one. If the applicant did not make the change, this is how they find out.

**An email another open application already uses is not applied.** The record
keeps the old address. The change list marks it "Not applied: another open
application uses this address." The applicant is not told, because that would
reveal that the address belongs to another applicant.

> **The link is the key.** Anyone the applicant forwards the email to can open
> the form and see what it pre-fills. That is why the old address is told about
> an email change, and why the flag stays until someone reviews it.

### Send now and Resend

The drawer's **Follow-up Forms** section shows each form sent, its stage, and
its status: **Not sent**, **Sent**, **Draft saved** or **Submitted**. It also
shows when it was last sent, when a draft was saved, and when it was
submitted.

- **Send now** appears when the applicant is on a Follow-up Form stage but the
  email has not gone out, for example, the department's email was down.
- **Resend** sends the same link again, for an applicant who lost the email.
- Both are offered to a member with **prospective_members.manage** and to the
  applicant's **case manager** (see Case Managers and Interviewers below). They
  work only while the application is in progress or on hold, and neither is
  offered once the form is submitted.
- If the stage's form was deleted or unpublished, nothing is sent and you are
  told why. Publish the form, or pick another on the stage.

![The Follow-up Forms section of Mateo Alvarez's drawer: Confirm Your Details, Applicant Details Confirmation, Not sent, with Send now](./images/15-34-follow-up-drawer-send-now.png)

![The Follow-up Forms section of Mateo Alvarez's drawer once his link has gone: Applicant Details Confirmation, Stage: Confirm Your Details, Sent, when it was last sent, and Resend](./images/15-44-follow-up-drawer-resend.png)

### How the stage completes

Submitting the form completes the stage and advances the applicant, as long as
they are still on that stage. With **Advance the applicant when they submit
the form** unticked, the stage stays open and you advance them by hand. Either
way the answers are kept as a submission of the form in the Forms module.

### Reminders _(2026-10-29)_

<!-- video: 8go-applicant-reminders-vertical.mp4 -->
<!-- /video -->

While the form is not submitted, the applicant is emailed a reminder seven days
after the last contact, up to three times. Each reminder uses the
**Application Follow-up Form Reminder** template and carries the same link.
There are no settings for the timing.

- **The last contact** is the latest of the link email, a **Resend**, a
  reminder and a saved draft. A resend or a draft saved this week moves the
  next reminder back. A resend never restarts the count of three.
- **Days are counted on the department's calendar**, in its time zone. A
  reminder goes out only between 09:00 and 20:00 there, so it usually arrives
  soon after 09:00 on the day it falls due.
- **Reminders stop** once the form is submitted, the applicant moves off the
  stage, or the application closes. An application a coordinator put on hold
  still counts as open and is still reminded. One put on hold by a
  [recruitment pause](#pausing-recruitment-2026-12-04) is not reminded until
  recruitment re-opens.
- **A reminder that fails to send** is tried again on the next hourly run.
  It does not count towards the three.
- **The drawer shows how many have gone.** The **Follow-up Forms** section
  reads, for example, **Reminders** 2 of 3, with when the last one went. The
  activity log records each one.
- **To stop reminders for the whole department**, switch the **Application
  Follow-up Form Reminder** template off (see
  [Emails to Applicants](#emails-to-applicants)). The first link email cannot
  be switched off.

### The coordinator notice _(2026-10-29)_

<!-- video: 8go-applicant-reminders-vertical.mp4 -->
<!-- /video -->

When an applicant submits a follow-up form, the membership coordinators are
emailed the **Application Follow-up Form Submitted** template. It names the
applicant, the form and the stage, links to the applicant's Interview page, and
says so when the applicant changed their contact details. **It never carries
an answer**, because an email cannot be taken back and answers can be
sensitive.

- **Who gets it.** The same people as the withdrawal notice: members holding
  the **Membership Coordinator** and **Assistant Membership Coordinator**
  positions, or, if nobody holds either, every member who can manage
  prospective members.
- **How it is controlled.** A member who turned off **Membership and store
  administration** emails in their own email preferences is skipped, unless the
  department requires those emails. Switching the template off stops the notice
  for everyone.
- **It never undoes the submission.** It is sent after the submission is
  saved. If it fails, the submission and the stage still stand.
- **The case managers' notice.** _(2026-12-21)_ The applicant's case
  managers are also emailed, with the **Applicant Needs Your Attention**
  template: one sentence saying the applicant submitted the form, and a link to
  the applicant on **My Applicants**. A case manager who is also a coordinator
  gets only the coordinator notice. It follows the same **Membership and store
  administration** preference.

### Reading the answers _(2026-10-29)_

<!-- video: 8gk-follow-up-answers-vertical.mp4 -->

> **Short:** [Reading an Applicant's Follow-up Answers](https://www.youtube.com/shorts/BOdt60RsaNk)

<!-- /video -->

**On the Interview page.** Select **Interview** in the applicant's drawer. A
**Follow-up Forms** panel lists each submitted form with its stage and when it
was submitted, then every answer in the form's order. Choices show their
labels, and a signature reads "Signed". A blank answer reads "(no answer)".
The panel does not appear until a form has been submitted.

![The Follow-up Forms panel on Mateo Alvarez's Interview page: Applicant Details Confirmation, Stage: Confirm Your Details, submitted today, then each answer in the form's order, from his name and email to his parent or guardian and school](./images/15-43-interview-follow-up-answers.png)

**Sensitive answers.** A question marked sensitive in the Forms module carries
a **Sensitive** badge. Its answer is shown only to members who hold
**sensitive_answers.view**, and each time it is shown the audit log records it,
as it does in the Forms module (see
[Documents & Forms → Sensitive fields](./07-documents-forms.md#sensitive-fields-2026-10-26)).
_(2026-11-06)_ An assigned interviewer sees sensitive answers only on the
**Interview** page; anywhere else they read as withheld, as they do for case
managers. Everyone else reads "Withheld: you do not have permission to view sensitive
answers" in its place, so a withheld answer is never mistaken for a blank one.

**In the election package.** On an **Election Vote** stage, tick **Include
follow-up form answers** under **Election Package Contents** to copy the
submitted forms into each package made after that. It is off by default, and
off for a stage saved before the setting existed. **Sensitive answers are never
copied**, whoever makes the package, because the package is stored unencrypted
and read by everyone it is shown to. The copied answers appear in the drawer's
Election Package section. A package made before the form was submitted does not
pick the answers up: make the package again with **Create Package** while it is
still **Draft** or **Ready**.

![Election Package Contents on the Membership Vote stage, with Include follow-up form answers ticked and its note that answers to sensitive questions are never included](./images/15-36-election-vote-follow-up-answers.png)

**On the applicant's status page.** While the applicant is on the stage and
has not submitted, their status page shows a card reading "Complete your
form:" and the form's name, with an **Open the form** button that opens the same link. When a
draft is saved, the card says their answers so far are saved. Like the stage
itself, the card appears only when the stage is visible to applicants and the
pipeline's **Show upcoming stages** is on.

![Mateo Alvarez's status page on the Confirm Your Details stage: the card reading Complete your form: Applicant Details Confirmation, The department needs a few more details from you, and Open the form](./images/15-41-status-follow-up-card.png)

**When the member is anonymized.** Anonymizing a converted member empties
their follow-up submissions, and cuts each election package's copy of the
applicant down to the anonymized name, the membership type and the stage list.
The package's coordinator notes and supporting statement are cleared. The
ballot item is an election record and is kept.

Since 2026-11-20 anonymizing also empties the coordinators' notes on each
pipeline step and strips the values out of the applicant's activity log (old
and new contact details, uploaded file names, notes). Each log entry still
says what happened and at which step. See
[Anonymizing a Departed Member](./17-privacy-data-rights.md#anonymizing-a-departed-member-admin).

**When the member is permanently deleted** _(2026-11-21)_. Deleting a
converted member now deletes their application too: the applicant record, its
interviews and notes, its form answers and its uploaded documents. Before, the
delete only cut the link, and the application stayed with nobody able to
remove it (Purge takes only inactive applications). A guest check-in at an
event that first created the applicant stays with the event's history.

---

## Case Managers and Interviewers _(2026-10-31)_

<!-- video: 8gi-my-applicants-vertical.mp4 -->

> **Short:** [An Applicant of Your Own](https://www.youtube.com/shorts/_JUEXnmVvKo)

<!-- /video -->

An officer with **manage** can assign members to an applicant as a **case
manager** or an **interviewer**. The assignment is itself the grant: a board
member or trustee with no recruitment permission reaches their own applicant
from **My Applicants** (in the menu, shown only to a member who has at least
one) and from that applicant's **Interview** page.

| Role             | Can do                                                                                                                                         | Cannot do                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Case manager** | Work the applicant: details, documents, checklists, forms, advance, skip, move back, interviews. **Withdraw** an active or on-hold application | Reject, hold, resume, convert, build the election package, assign people. These stay with **manage**   |
| **Interviewer**  | See details and documents; log and edit **their own** interview                                                                                | See other interviewers' interviews, the activity log, the election package, or the coordinators' notes |

**Who sees every applicant.** Seeing the whole list now takes the new
`prospective_members.view_all`. Holders of `view` or `manage` without it see
only the applicants assigned to them. An upgrade gave `view_all` to every
position that already held `view` or `manage`, so nobody's list narrowed;
check **Positions** if you want a position to see only its own applicants.

**My applicants narrows the counts too.** With **My applicants** on, the
pipeline's totals and the Inactive, Rejected, Withdrawn and Converted tabs
count and list only the applicants assigned to you, not the whole pipeline.

**Withdrawing as a case manager.** The status dialog offers a case manager only
**Withdraw** (no Reject, Hold or Resume).

![My Applicants for a member with no recruitment permission: Mateo Alvarez on Confirm Your Details with the Case manager badge, Grace Liu on Interest Form Received with the Interviewer badge, each with Open and Interview](./images/15-31-my-applicants.png)

![Mateo Alvarez's applicant dialog as his case manager: Callum Frazier named as case manager, and an action row offering Interview, Back, Withdraw, Skip and Advance, with no Hold or Reject](./images/15-32-case-manager-dialog.png)

![The Assigned section of Mateo Alvarez's drawer: Callum Frazier as case manager, with the control to assign another member](./images/15-33-assigned-section.png)

## Emails to Applicants

_(2026-10-26)_ The emails the pipeline sends an applicant are templates the
department can reword. Open **Administration > Forms & Comms > Email
Templates** (needs **settings.manage**) and expand the **Prospective Members**
group. Editing, previewing, **Send Test to Me** and **Reset** work as for any
template; see
[Administration → Email Templates](./08-admin-reports.md#email-templates). Each
one sent to an applicant closes with the **Public** footer by default.

![Email Templates filtered to Application: the Prospective Members group listing Application Step Completed, Application Status Link and the other applicant templates](./images/15-42-applicant-email-templates.png)

| Template                                                | Sent when                                                                                                                                                       | Variables                                                                                                                |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Application Step Completed**                          | The applicant advances past a stage with **Notify prospect when this stage is completed** ticked                                                                | `first_name`, `applicant_name`, `step_name`                                                                              |
| **Application Status Link**                             | The applicant reaches an enabling **Enable Status Page** stage                                                                                                  | `first_name`, `applicant_name`, `status_url`, `custom_message`, `custom_message_html`, `custom_message_text`             |
| **Application Going Inactive**                          | The application nears the inactivity timeout and the pipeline is set to notify the applicant (see [Inactivity Timeout](#inactivity-timeout))                    | `first_name`, `applicant_name`, `days_inactive`, `inactive_date`                                                         |
| **Application Withdrawn**                               | The applicant withdraws from their status page                                                                                                                  | `applicant_name`, `withdrawal_date`                                                                                      |
| **Duplicate Application Notice**                        | Someone applies again with an email address that already has an active application. The department's own email address is BCC'd                                 | `applicant_name`, `original_date`                                                                                        |
| **Application Follow-up Form** _(2026-10-29)_           | The applicant reaches a **Follow-up Form** stage, or a coordinator selects **Send now** or **Resend**. See [Follow-up Forms](#follow-up-forms-2026-10-29)       | `first_name`, `applicant_name`, `form_name`, `form_url`, `custom_message`, `custom_message_html`, `custom_message_text`  |
| **Application Contact Details Changed** _(2026-10-29)_  | A follow-up form changes the applicant's email. Sent to the **old** address                                                                                     | `first_name`, `applicant_name`, `changed_details`                                                                        |
| **Application Follow-up Form Reminder** _(2026-10-29)_  | Seven days after the last contact, up to three times, while a follow-up form is unsubmitted. See [Reminders](#reminders-2026-10-29)                             | `first_name`, `applicant_name`, `form_name`, `form_url`, `reminder_number`, `draft_note_html`, `draft_note_text`         |
| **Application Follow-up Form Submitted** _(2026-10-29)_ | An applicant submits a follow-up form. Sent to the membership coordinators, not the applicant. See [The coordinator notice](#the-coordinator-notice-2026-10-29) | `recipient_name`, `applicant_name`, `form_name`, `stage_name`, `applicant_url`, `contact_note_html`, `contact_note_text` |
| **Application Received While Recruitment Is Paused**    | An application arrives while the pipeline keeps new applications on file. See [Pausing Recruitment](#pausing-recruitment-2026-12-04)                            | `first_name`, `applicant_name`, `received_date`, `reopen_date`, `reopening_note`                                         |
| **Recruitment Re-opened**                               | Recruitment re-opens. Sent to every applicant the pause was holding                                                                                             | `first_name`, `applicant_name`                                                                                           |

- **`status_url` is the applicant's private link.** Keep it in the Application
  Status Link template: delivering it is the reason the email exists.
- **`form_url` is the applicant's link to their follow-up form.** Keep it in
  the Application Follow-up Form template _(2026-10-29)_.
- **`changed_details` names what changed**, such as "email address". It never
  carries the new value _(2026-10-29)_.
- **`reminder_number` is 1, 2 or 3.** `draft_note_html` and `draft_note_text`
  say the applicant's saved answers are still there, and are empty when they
  have saved none _(2026-10-29)_.
- **The coordinator notice carries a link, never the answers.**
  `applicant_url` opens the applicant's Interview page. `contact_note_html` and
  `contact_note_text` say the applicant changed their contact details, and are
  empty when they did not. Keep answers out of this template if you reword it
  _(2026-10-29)_.
- **The stage's message.** The Enable Status Page stage's **Message in the link
  email (optional)** reaches the template three ways. The Follow-up Form
  stage's message does the same in the Application Follow-up Form template
  _(2026-10-29)_. `custom_message_html` is
  that message as its own paragraph and `custom_message_text` is it followed by
  a blank line, for the plain-text version; both are empty when the stage has
  no message, so no gap is left. `custom_message` is the message exactly as
  written.
- **Untouched templates read as before.** The built-in wording of the first two
  is what those emails said before they became templates.
- **`reopening_note` is a sentence**, "We expect to re-open recruitment on
  _date_.", and is empty when the pause has no date, as is `reopen_date`
  _(2026-12-04)_.
- **Switching a template off stops that email.** Nothing goes out in its place.
  Switching off **Recruitment Re-opened** re-opens recruitment without telling
  anyone.
- **Medical screening emails are listed elsewhere.** An applicant whose
  screening is saved as **Scheduled** is emailed **Medical Screening
  Scheduled** _(2026-12-05)_, and the day before the appointment **Medical
  Screening Appointment Reminder** _(2026-12-07)_, both with a private link to
  the department's Physicals page. An appointment booked too late for the
  day-before reminder gets **Medical Screening Day-Of Reminder** on the
  morning instead _(2026-12-07)_. They are under **Training &
  Certifications**, not this group. See
  [Medical Screening → The email an applicant gets](./13-medical-screening.md#the-email-an-applicant-gets-2026-12-05).
  **Application Status Link**, **Application Follow-up Form** and
  **Application Contact Details Changed** cannot be switched off, because the
  applicant has no other way to receive what they carry _(2026-10-29)_.

The **Automated Email** stage's own email is still built from the stage's
**Email Settings**, or from the custom template chosen in its **Email
Template** setting (see [Stage Configuration Options](#stage-configuration-options)).
A converted applicant's welcome email uses the department's **Welcome Email**
template.

---

## Printing Labels

**Print Badges** prints name labels for applicants, for a recruitment night or
an open house. Officers who can view or manage prospective members can use it.

1. Select applicants on the pipeline dashboard with the checkboxes.
2. Select **Print Badges** in the selection bar.
3. Choose a label format and print.

Each badge carries a short code for the applicant, never their status-page
link.

See [Inventory > Labels in other parts of The Logbook](./05-inventory.md#labels-in-other-parts-of-the-logbook)
for label format options.

---

![Print Applicant Badges with three demo applicants' labels, each with the name and a short-id barcode](./images/15-29-print-labels.png)

## Realistic Example: New Firefighter Application

<!-- video: 24-membership-01-journey.mp4 -->
<!-- /video -->

### Background

**Oakville Fire Department** receives an application from **Alex Rivera**, who
wants to join as a regular (volunteer) firefighter.

### Part 1: Application Received

Membership Coordinator **Lt. Morrison** adds the applicant:

- Name: Alex Rivera
- Email: alex.rivera@email.com
- Membership Type: Regular Member
- Pipeline: Default Firefighter Pipeline

The pipeline has 6 stages:

1. Interest Form (auto-advance on form submission)
2. Application Review (manual)
3. Background Check (document upload, 180-day timeout override)
4. Interview (meeting stage)
5. Membership Vote (election vote)
6. Welcome & Onboarding (automated email)

### Part 2: First Three Stages

**Stage 1 (Interest Form):** Alex gets an email with a link to the interest
form. He fills it out, and moves on to Stage 2 by himself.

**Stage 2 (Application Review):** Lt. Morrison reviews the application, checks
references, and selects **Advance**.

**Stage 3 (Background Check):** Lt. Morrison starts the background check. Three
weeks later the results come back clean. He uploads the results document with
the stage's **Background Check** button, and Alex moves on to Stage 4.

### Part 3: Interview

**Stage 4 (Interview):** Alex is interviewed at the next meeting. Three officers
interview him and each files a record:

- Capt. Davis: **Recommend**
- Lt. Hernandez: **Recommend**
- FF Brooks: **Recommend with Reservations** (details: "Limited availability on
  weekday shifts")

Lt. Morrison reviews the interviews and advances Alex to Stage 5.

### Part 4: Membership Vote

**Stage 5 (Membership Vote):** An election package is created automatically,
with Alex's snapshot, his uploaded documents, and a supporting statement written
by Lt. Morrison.

Lt. Morrison marks the package **Ready**. Secretary Sarah Kim adds it to the
December business meeting election as an approval vote.

At the meeting, members vote:

- 35 Approve, 3 Deny → Alex is **Elected** (92% approval)

The package status changes to **Elected**, and Lt. Morrison is notified.

### Part 5: Conversion

Lt. Morrison selects **Convert**, then fills in step 2:

- Member class and starting status: Operational, Probationary (the pipeline's
  default for a Regular applicant, already filled in)
- Membership number: assigned automatically (OFD-2026-047; the department's
  pattern is a prefix, the year and a three-digit number)
- Rank: Probationary Firefighter
- Station: Station 1
- Password: **Email them a link to choose a password**; the result screen confirms
  the welcome email went out

Alex Rivera is now a full member of the Oakville Fire Department.

---

## Troubleshooting

| Problem                                                  | What to do                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An applicant is stuck at a form stage                    | Check the form is linked to the stage correctly. Check the applicant received the form email.                                                                                                                                                                                                                                                     |
| No election package                                      | Every way onto a vote stage creates one. If one is missing (it was deleted, or the applicant arrived in an older version), use **Create Package** in the drawer's Election Package section.                                                                                                                                                       |
| You cannot convert an applicant                          | The refusal names the reason: an unfinished or skipped **Required** stage, a missing signature ("Approval still needed from: …"), the ballot, an existing or deactivated member with the same email, or a Target Role granting more than you hold.                                                                                                |
| A signer cannot find where to sign                       | **Sign-offs**, linked from **Review** on their dashboard. It lists only stages asking for a role they hold; check the stage names their position.                                                                                                                                                                                                 |
| A converted member cannot sign in                        | If **Set it later** was chosen, or the welcome email failed, they have no password yet. Set one with **Reset Password** in Member Management.                                                                                                                                                                                                     |
| An inactive application was not auto-purged              | **Auto-Purge** must be on for its pipeline, and the grace period counts from when it last became inactive. Purge it by hand from the **Inactive Applications** tab if it should go now.                                                                                                                                                           |
| An applicant never got their follow-up form              | Open the drawer's **Follow-up Forms** section. **Not sent** means the email failed: check the department's email settings and the applicant's address, then select **Send now**. Otherwise select **Resend**; it is the same link.                                                                                                                |
| An applicant was not reminded about their follow-up form | Reminders go seven days after the last contact, which a **Resend** or a saved draft moves back, and only between 09:00 and 20:00 in the department's time zone. None go once three have been sent, or if the **Application Follow-up Form Reminder** template is switched off. The drawer's **Follow-up Forms** section shows how many have gone. |
| An applicant is stuck on an automated email stage        | The email did not send. Check the department's email settings and the applicant's address, then advance the stage by hand.                                                                                                                                                                                                                        |
| Duplicate detection warns about an old member            | If the member was dropped, select **Create anyway** and note the connection. If they are archived, the applicant is refused: reactivate the member instead.                                                                                                                                                                                       |
| The status page shows the wrong stage                    | The applicant may be using another applicant's link. Re-send the link from the right applicant's record.                                                                                                                                                                                                                                          |
| The inactivity warning never appears                     | Check the pipeline's Inactivity Timeout settings. If they are right, ask your IT administrator to check that The Logbook's nightly jobs are running.                                                                                                                                                                                              |
| Documents do not download                                | Check the document finished uploading. If it did, ask your IT administrator to check file storage.                                                                                                                                                                                                                                                |
| A bulk advance fails for some applicants                 | Applicants at the final stage cannot advance further. Read the reason given for each.                                                                                                                                                                                                                                                             |
| New applicants arrive **On Hold** with no stage email    | Recruitment is paused on that pipeline with **Keep new applications on file**. See [Pausing Recruitment](#pausing-recruitment-2026-12-04)                                                                                                                                                                                                         |
| The form says **Applications are closed for now**        | Recruitment is paused on its pipeline with **Close the application form**. Re-open it, or switch the pause to **Keep new applications on file**, on **Pipeline Settings**                                                                                                                                                                         |
| Recruitment did not re-open on the date set              | The date is checked once an hour, so allow up to an hour after it. If it is still paused, ask your IT administrator to check that The Logbook's scheduled tasks are running                                                                                                                                                                       |
| The drawer shows no **Advance**, **Back** or **Skip**    | The applicant belongs to another pipeline and its stages have not loaded. Wait a moment; if the note stays, close the applicant and open them again                                                                                                                                                                                               |

---

## If You Learned an Older Version

If you are following older notes, an older recording or an SOP, these things
work differently from what they may say.

- **Buttons were renamed.** **Add Applicant** and **Add to Pipeline** (not
  "Create Applicant" and "Create"). The bulk buttons read **Advance
  Selected**, **Hold Selected** and **Reject Selected** (not "Advance All",
  "Hold All", "Reject All"); they act only on your selection. Table view has
  one selection bar, not two.
- **There is no Form Dropdown stage type**, and no **Delete** bulk action.
- **Purging inactive applications deletes them.** At one time **Purge Selected**
  reported success without deleting anything. If your department purged
  applications back then, check the **Inactive Applications** tab again.
- **Auto-Purge works.** If you switched it on in an older version, it now
  deletes applications after the grace period. Applications that were already
  inactive when it started working count their grace period from that point.
- **Older applications may be missing their Target Role.** At one time the
  **Add Applicant** form did not save it. Check the **Target Role** in the
  drawer on older applicants before you convert them.
- **Multi-Signer Approval stages are enforced.** At one time no screen let an
  officer sign and Convert ignored the stage. Applicants already sitting on
  such a stage stay there until the named officers sign on **Sign-offs**.
- **Older converted members** may have the wrong class or status (every
  automatic conversion once made a probationary operational member), may lack
  the Target Role position, or may have had no usable password. Check and fix
  them in Member Management.
- **Meeting stages wait for the event to be finalized**, not for the door
  sign-in, and the stage decides for every button, single, drag and bulk
  alike.
- **A refused Advance on a meeting stage says why.** At one time a single
  **Advance** showed only "An unexpected error occurred" there. It now names
  the stage, the event if there is one, and what to do.
- **A stage email's Next Meeting no longer drops out.** At one time, once the
  event saved on the stage had passed, every later email left the section out.
  It now names the next event of the same type.
- **Older audit entries may show advances that did not happen.** At one time an
  advance with nowhere to go was still logged. When reviewing old membership
  decisions, check the applicant's stage history, not the audit entry alone.
- **An old bulk rejection may have overwritten coordinator notes.** If notes on
  an older applicant look wrong, check the activity log for the original.
- **Destroy old printed applicant badges.** Badges once carried the applicant's
  private status-page link. Today's badges carry only a short code.
- **The step-completed and status-link emails can be reworded.** They used to
  have fixed wording. They are now the **Application Step Completed** and
  **Application Status Link** templates; see
  [Emails to Applicants](#emails-to-applicants). A converted applicant's welcome
  email once ignored the department's edited **Welcome Email** template; it now
  uses it.
- **Cal.com bookings do not advance anyone.** Only the end of the meeting does;
  your IT administrator may need to update the Cal.com setup.
- **Recruitment can be paused per pipeline** _(2026-12-04)_. Older notes may
  tell you to unpublish the application form when the department is not
  recruiting. Pause the pipeline instead, so the form says why and, if you
  choose, keeps applications on file; see
  [Pausing Recruitment](#pausing-recruitment-2026-12-04).
- **The final stage is not dragged past** _(2026-11-30)_. A drag forward off
  the final stage once converted the applicant on the pipeline's defaults, or
  moved them past **Convert**. Members converted that way may have the wrong
  class, status or password delivery: check them in Member Management.

---

**Previous:** [Elections & Voting](./14-elections.md) | **Next:** [Integrations](./16-integrations.md)
