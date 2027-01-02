# Medical Screening

Medical Screening is where your department tracks the health checks members
and prospective members must pass. That covers physicals, drug screenings,
fitness tests, psychological evaluations and other medical clearances. The
Logbook records each result, tracks when it expires, and shows who is behind.

## Lesson at a Glance

<!-- video: 21-physicals-12-routine.mp4 -->

> **Video:** [Your Weekly, Monthly and Yearly Routine](https://www.youtube.com/watch?v=oh78r9ZyYy4)

<!-- /video -->

|                     |                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| **Who this is for** | Health and safety officers and anyone else who handles screening results. Members only need one section |
| **What you need**   | The Medical Screening module turned on, and a role that can view (or manage) member medical screenings  |
| **Essential path**  | Members: 5 minutes. Officers: about 40 minutes                                                          |
| **Full guide**      | About 1 hour                                                                                            |
| **Last verified**   | 2026-10-14                                                                                              |
| **Owner**           | Your department's health and safety officer                                                             |

**Members:** read only
[What Members See on Their Own Dashboard](#what-members-see-on-their-own-dashboard)
and [The Physicals Page](#the-physicals-page), including
[Booking and marking done your own physical](#booking-and-marking-done-your-own-physical-2026-12-07).

**Officers:** read the whole guide. Pay special attention to
[Grace Period](#grace-period) and to linking each record to its requirement
(see [How Compliance Is Calculated](#how-compliance-is-calculated)): both
changed on 2026-11-04 and can change who reads as compliant. Since 2026-12-14,
also read [Required for Duty](#required-for-duty-2026-12-14): the requirements
you mark there decide who is cleared for duty, and Scheduling can refuse a
seat to a member who is not.

---

## Table of Contents

1. [Medical Screening Overview](#medical-screening-overview)
2. [Screening Requirements](#screening-requirements)
3. [Creating Requirements](#creating-requirements)
   - [Required for Duty](#required-for-duty-2026-12-14)
   - [Starting From a Standard (NFPA 1582)](#starting-from-a-standard-nfpa-1582-2026-12-14)
   - [Prices and Billing](#prices-and-billing)
4. [Screening Records](#screening-records)
5. [Recording a Screening](#recording-a-screening)
   - [The Email a Member Gets When You Schedule a Screening](#the-email-a-member-gets-when-you-schedule-a-screening)
   - [What Each Visit Cost](#what-each-visit-cost)
6. [The Physicals Page](#the-physicals-page)
   - [What Members See of Their Own Screenings](#what-members-see-of-their-own-screenings-2026-12-14)
7. [Compliance Dashboard](#compliance-dashboard)
   - [What Members See on Their Own Dashboard](#what-members-see-on-their-own-dashboard)
8. [Expiring Screenings](#expiring-screenings)
   - [Daily Clearance Digest](#daily-clearance-digest-2026-12-15)
9. [Prospect Screening](#prospect-screening)
10. [Realistic Example: Annual Physical Compliance](#realistic-example-annual-physical-compliance)
11. [Troubleshooting](#troubleshooting)
12. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Medical Screening Overview

<!-- video: 21-physicals-01-job.mp4 -->

> **Video:** [Your Job in Medical Screening](https://www.youtube.com/watch?v=LQ1yVsIGt-4)

<!-- /video -->

**Where to find it:** **Administration → Members → Medical Screening**.

**Turning it on:** Medical Screening is an opt-in module. An administrator
turns it on under **Organization Settings → Modules → Additional Modules**.
While it is off, the menu item is hidden.

The page has four sections, each opened from its own box:

| Section          | What it is for                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| **Requirements** | Set which screenings your department requires and how often                                                  |
| **Records**      | Log each screening result for a member or prospect                                                           |
| **Compliance**   | See who meets every requirement, who does not, and what expires soon                                         |
| **Info Page**    | Edit the **Physicals** page every member reads _(2026-12-02)_. See [The Physicals Page](#the-physicals-page) |

When any screening expires in the next 30 days, an amber line above the boxes
says how many, for example "2 screenings expiring in the next 30 days".
Screenings already past due but still in their grace period are counted apart:
"1 screening past due and in the grace period" _(2026-12-23)_.
_(2026-12-09)_ If that check fails, the line instead reads "Screenings
expiring in the next 30 days could not be checked." with a **Check again**
button. Before, a failed check showed no line at all, which looked the same as
nothing expiring.

![Medical Screening landing page with a box for each of its four sections: Requirements, Records, Compliance and Info Page](./images/13-01-medical-landing.png)

### Permissions

<!-- video: 21-physicals-02-who-sees.mp4 -->

> **Video:** [Who Can See the Results](https://www.youtube.com/watch?v=liR6vws4om0)

<!-- /video -->

Three permissions control this module. Role Management lists them under
Compliance as **View member medical screenings**, **View the clinical detail
of medical screenings (provider, results, notes)** and **Manage member medical
screenings**.

| What you want to do                                                        | Who can do it                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| See requirements, records and compliance                                   | Roles that can **view** member medical screenings                              |
| Read a record's **Provider / Facility**, **Result Summary** and **Notes**  | Roles that can view the **clinical detail**, or **manage** medical screenings  |
| Add, edit or delete requirements                                           | Roles that can **manage** member medical screenings                            |
| Add, edit or delete screening records                                      | Roles that can **manage** member medical screenings                            |
| See **your own** screening counts on the dashboard                         | Every signed-in member                                                         |
| Book, move and mark done **your own** screenings on the **Physicals** page | Every signed-in member, for the requirements that apply to them _(2026-12-07)_ |
| Read the **Physicals** page                                                | Every signed-in member _(2026-12-02)_                                          |
| Edit the **Physicals** page (the **Info Page** tab)                        | Roles that can **manage** member medical screenings                            |
| Choose **What members see about their own screenings** (Info Page tab)     | Roles that can **manage** member medical screenings _(2026-12-14)_             |
| **Start from a standard** (adopt NFPA 1582 components)                     | Roles that can **manage** member medical screenings _(2026-12-14)_             |
| See who is medically cleared on a shift's crew (Scheduling)                | Roles that can **view** member medical screenings _(2026-12-14)_               |

**Buttons follow the permission** _(2026-11-20)_. Without **manage**, the
page shows no **Add Requirement**, **Add Record**, **Edit** or **Delete**
buttons. A role that can only view reads the tabs and the roster. Before, the
buttons appeared and the save was refused.

Your own dashboard counts and the **Physicals** page are the only parts of
this module a member sees without any of these permissions. The counts are
counts only. The Physicals page holds department information, and since
2026-12-07 a **Your physicals** box at the top that lists the reader's own
requirements, their standing and any booked appointment. Nobody sees anyone
else's there, and it never shows a result, provider or note. See
[What Members See on Their Own Dashboard](#what-members-see-on-their-own-dashboard)
and [The Physicals Page](#the-physicals-page). _(2026-12-14)_ How much of
this a member sees is now the department's choice: only whether they are
cleared for duty, their requirements and due dates (the default, as above),
or their full record with results. See
[What Members See of Their Own Screenings](#what-members-see-of-their-own-screenings-2026-12-14).

**Status or detail** _(2026-11-04)_. The view permission on its own shows
compliance status: who is due, the dates, the requirement, and the outcome
(passed, failed or waived). The provider, result summary and notes on a record
are clinical detail, shown only to roles that also hold the clinical-detail
permission (or the manage permission, whose edit form writes them). Without
it, the Records tab leaves the provider out of each row and the record form
does not show those three fields. When this arrived, every role that could
view screenings was given the clinical-detail permission too, so nobody lost
access. To make a role status-only, such as a scheduler's, remove the
clinical-detail permission from it in Role Management. Roles holding the
clinical-detail permission must use MFA, as for the other two.

**The Physicals Coordinator position** _(2026-12-21)_. This built-in position
carries all three permissions, for whoever books the physicals and records the
results. Nobody holds it until your department assigns it, and only someone who
already has all three permissions can assign it, so the first time that is the
IT Manager. Besides the IT Manager, no other built-in position can open Medical
Screening, including the Chief.

> **Important: this is protected health information.** Screening records are
> private health information under HIPAA. Give these permissions only to roles
> that truly need them, such as chief officers, the health and safety officer
> or HR administrators. A role that only needs to know who is due needs the
> view permission without the clinical-detail one.

> **What is recorded in the audit log?** Adding, editing and deleting
> requirements and records is logged. So is every screen that shows someone's
> screening data: the Records list, a single record, a member's or prospect's
> compliance detail, the department compliance list and the expiring list.
> Each page load writes **one** entry that names the people it showed. The log
> can therefore answer "who looked at this member's results, and when?". A
> member's own dashboard counts are not logged, because they show nothing
> about anyone else.

### Screening Types

There are six screening types:

| Screening type               | Typical use                                                    |
| ---------------------------- | -------------------------------------------------------------- |
| **Physical Exam**            | Annual NFPA 1582 physicals, DOT physicals                      |
| **Medical Clearance**        | Return-to-duty clearance, SCBA clearance                       |
| **Drug Screening**           | Pre-employment, random and post-incident drug or alcohol tests |
| **Vision & Hearing**         | Hearing tests, vision tests                                    |
| **Fitness Assessment**       | Candidate Physical Ability Test (CPAT), fitness evaluations    |
| **Psychological Evaluation** | Pre-employment and fitness-for-duty evaluations                |

---

## Screening Requirements

A requirement says **what** your department requires and **how often**. Open
the **Requirements** tab to see them. Each row shows the name, **Active** or
**Inactive**, the screening type, how often it repeats ("Every 12 months" or
"One-time"), any roles you listed, and the description. _(2026-12-14)_ A
requirement marked **Required for duty** carries a red **Required for duty**
badge beside its name, and one with a **Standard** carries it as a grey badge,
such as **NFPA 1582**.

![Medical screening Requirements tab listing each requirement with its screening type, frequency and description](./images/13-02-requirements-tab.png)

### Requirement Fields

| Field                                                                | What it means                                                                                                                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name** (required)                                                  | A clear name, such as "Annual NFPA 1582 Physical"                                                                                                                               |
| **Screening Type**                                                   | One of the six types above                                                                                                                                                      |
| **Description**                                                      | Instructions or notes                                                                                                                                                           |
| **One-time requirement (not recurring)**                             | Tick for a screening needed only once. A new requirement starts unticked, repeating every 12 months _(2026-11-10)_                                                              |
| **Frequency (months)**                                               | How often it repeats. Shown only for repeating requirements; must be at least 1                                                                                                 |
| **When it is due**                                                   | _(2026-12-22)_ Counted from the last visit, the same date or month for all, or the end of their birth month. See [When a Screening Is Due](#when-a-screening-is-due-2026-12-22) |
| **Applies to Positions**                                             | Members are graded on this only if they hold one of these positions; see [Role-Based Requirements](#role-based-requirements)                                                    |
| **Grace Period (days past expiration)**                              | How many days a member stays compliant after a screening falls due; see [Grace Period](#grace-period)                                                                           |
| **Hard limit (months since last clearance)**                         | _(2026-12-30)_ Optional. When clearance ends whatever is still under way; see [Hard Limit](#hard-limit-2026-12-30)                                                              |
| **Standard**                                                         | Where the requirement comes from, such as NFPA 1582 or your state's code section (up to 120 characters). Shown as a badge _(2026-12-14)_                                        |
| **Required for duty**                                                | Tick when this requirement decides whether a member is cleared for duty; see [Required for Duty](#required-for-duty-2026-12-14) _(2026-12-14)_                                  |
| **Cost per visit**, **Prices for particular positions**, **Billing** | What a visit costs the department and how the clinic bills; see [Prices and Billing](#prices-and-billing)                                                                       |
| **Active**                                                           | Only active requirements count toward compliance                                                                                                                                |

### One-Time vs Recurring Requirements

- **Repeating:** with a frequency such as 12 months, members need a new
  screening regularly. The **Expiration Date** on each record decides when it
  runs out. When you link a record to a repeating requirement and enter the
  completed date, the form fills in the expiration date from the frequency;
  change it if the provider gave a different date. A record saved with no expiration date of its own now falls
  due the requirement's **Frequency** after its completed date (shown **by
  frequency**) _(2026-10-25)_. A requirement with no frequency still counts as
  met for good. Records saved without an expiration before this change can
  change standing the first time they are read after the upgrade. A record a
  newer one replaced no longer appears on the expiring list, and a waiver that
  lapses within 30 days is listed and marked **Waiver**.
- **One-time:** a single qualifying record with no expiration date satisfies
  it for good.

---

## Creating Requirements

<!-- video: 21-physicals-03-require.mp4 -->

> **Video:** [Set Up What Your Department Requires](https://www.youtube.com/watch?v=Mbo8lbErNQs)

<!-- /video -->

**Who can do this:** roles that can manage member medical screenings.

1. Open the **Requirements** tab.
2. Select **Add Requirement**.
3. Fill in the fields. For example:

| Field                    | Example                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| **Name**                 | Annual NFPA 1582 Physical                                                                            |
| **Screening Type**       | Physical Exam                                                                                        |
| **Description**          | Annual medical examination per NFPA 1582 standard. Includes cardiac stress test for members over 40. |
| **Frequency (months)**   | 12                                                                                                   |
| **Applies to Positions** | _(blank)_                                                                                            |
| **Active**               | Ticked                                                                                               |

4. Select **Add Requirement**. When you edit an existing one, the button reads
   **Save Changes**.

![The Add Screening Requirement form filled in for an annual physical: name, type, description, a 12-month frequency with its note, Applies to Positions with its explanation, and the grace period](./images/13-05-add-requirement.png)

### Editing and Deleting Requirements

- Select the pencil button on a requirement to edit it. Changes apply the next
  time anyone opens a compliance view.
- Select the bin button to delete it. The confirmation reads _"Delete
  “(name)”? Screening records filed under it are kept, but will no longer be
  linked to a requirement. You can't undo this."_ Its button is **Delete
  Requirement**.
- The records stay in each member's screening history. To stop a requirement
  counting without losing it, untick **Active** instead.

![The Delete Requirement confirmation for Annual NFPA 1582 Physical: screening records filed under it are kept but will no longer be linked to a requirement, and it cannot be undone, with Cancel and Delete Requirement](./images/13-08-delete-requirement-confirm.png)

### Role-Based Requirements

**Applies to Positions** limits a requirement to the members who hold one of
the positions you list.

- **Leave it empty** and the requirement applies to every member, as it always
  has.
- **Choose positions** from the list, one at a time, and only members who hold
  at least one of them are graded on it. The list is your department's own
  positions, so there is nothing to spell _(2026-12-22)_. Each one you choose
  appears under the box; its X takes it off again.
- A member the list leaves with **no** requirement that applies reads **Not
  applicable** on the roster, not **Compliant**: nothing is being graded.
- **Prospects** hold no positions, so they are always graded on every active
  requirement.
- **Renaming a position changes nothing here.** The requirement keeps applying
  to the members who hold it, under its new name.
- **A deleted position** stays on the requirement, marked _"no longer a
  position"_. Nobody can hold it, so it counts nobody. Take it off, or choose
  the position that replaced it; until you do, the form keeps the stored list
  and saves your other changes.

Example: a respirator fit test listed for `Firefighter` is graded for members
who hold the Firefighter position. An administrative member who holds only the
default Member position is not graded on it, and still is on a requirement with
a blank list, such as a CPR card.

### When a Screening Is Due _(2026-12-22)_

Each repeating requirement has its own **When it is due** setting:

| Choice                          | When the next one is due                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Counted from the last visit** | The frequency, counted from the last completed visit. Every requirement starts this way        |
| **Same date or month for all**  | The date you choose, every year. Leave **Day** on **Last day** to make it the end of the month |
| **End of their birth month**    | The last day of the month each person was born in, whatever day they were born on              |

The two yearly choices need a frequency in whole years, such as 12 or 24.

- **A visit up to 6 months early counts for the year**, and the next due date
  stays the same. A member due by June 30 who goes in February is next due
  June 30 of the following year.
- **An Expiration Date on the record still wins.** With a yearly choice the
  record form leaves it blank and says when the screening falls due. Fill it in
  only when the doctor gave a different date.
- **A member with no birthday on file** cannot be given a birth month due date.
  The Compliance tab counts them and **Show them** lists them. Open the person,
  enter **Date of birth** and choose **Add birthday**. Until then their current
  clearance stands. A birthday already on file is changed on the member's
  profile, not here.

**The first annual after an entry screening.** A new member's entry screening
and a yearly date can fall far apart. If the first annual would land more than
13 months after the entry screening, it is due at 13 months. The Fire Chief can
allow the later date under **First Annual Approvals**, in the Members section
of the menu, and can undo it there. The page shows names, requirements and
dates, and never a result. The permission is **medical_screening.approve_gap**.

### Waiting on the Doctor _(2026-12-22)_

A result often arrives days after the visit. When the member has been but the
doctor has not answered, set the record to **Waiting on the Doctor** with the
**Completed Date** of the visit.

| When the visit happened                           | While you wait                             |
| ------------------------------------------------- | ------------------------------------------ |
| On or before the due date, or in the grace period | The member stays compliant                 |
| After that                                        | Not compliant until the doctor clears them |
| The member has never been cleared                 | Not cleared until the doctor clears them   |

There is no limit on how long a member can wait unless the requirement has a
[hard limit](#hard-limit-2026-12-30). When the doctor answers, set
the record to **Passed** or **Failed**. Failed takes effect at once.

**Reminder.** Everyone who manages medical screenings is emailed when a visit
has waited 30 days, and every 30 days after that, so somebody can call the
doctor. The email lists names and visit dates only, and links to the waiting
list. **Waiting on the doctor** in the **Show** filter opens the same list.

### Follow-up Needed From the Member _(2026-12-30)_

Sometimes the doctor cannot answer until the member sends something, such as
eye exam results. Keep the record at **Waiting on the Doctor**, so a member who
went on time stays compliant, and fill in:

- **Follow-up needed from the member:** what you need, written to the member.
- **Follow-up due:** the date you need it by. Optional.
- **Email the member that follow-up is needed:** ticked to start with. The
  email does not say what is needed or name the screening.

The record needs its **Linked Requirement** and the visit's **Completed Date**,
because that is where the member's page and the reminders look for it.

The fields also appear on a **Failed** record. They show only to people who can
read clinical details.

- **The member** sees what is needed, and the date, under **Your physicals** on
  the **Physicals** page. If your department's settings hide screenings there,
  the email asks them to contact the medical officer.
- **The Compliance tab** shows that follow-up is needed and the date, not what
  it is. **Follow-up needed** is also a count and a **Show** filter.
- **Reminders:** the member is emailed 7 days before the date and on it.
  Everyone who manages screenings is emailed on it.
- **Missing the date does not take a member off duty.** Set the record to
  **Failed** if they should be.
- Follow-up closes when you save the doctor's answer as **Passed** or
  **Completed**.
- **Applicants** do not see follow-up and are not emailed. Contact them
  yourself.

### Hard Limit _(2026-12-30)_

Some jurisdictions void a physical after a fixed time, even while a new one is
being completed. Enter that number of months, such as 15, in **Hard limit
(months since last clearance)** on the requirement. It is blank, meaning no
limit, until you set it, and cannot be shorter than the frequency.

- **It counts from the last physical that ended in clearance**: the visit date
  of the latest **Passed** or **Completed** record. A visit still waiting on the
  doctor does not restart it.
- **It overrides the grace period and Waiting on the Doctor.** From the day
  after the limit the member is not compliant, and not cleared for duty if the
  requirement is required for duty.
- **A waiver still excuses the member** while it runs.
- **Warnings:** while a visit is waiting on the doctor, the member and everyone
  who manages screenings are emailed 30 and 7 days before the limit. The
  member's **Your physicals** also shows the date.

Example: a 12-month physical with a 30-day grace period and a 15-month limit,
passed January 10, 2026. The next is due January 10, 2027. The member goes on
January 5 and waits on the doctor. They stay compliant through April 10, 2027,
and not after it unless the doctor has cleared them.

### Grace Period

_(2026-11-04)_ **Grace Period (days past expiration)** is applied. A member
stays compliant for that many days after a screening falls due, whether the
due date is the record's own expiration date or one worked out from the
frequency. The field says so: _"Members stay compliant this many days after a
screening falls due, shown as past due. Enter 0 to mark them non-compliant the
day after."_

- A new requirement starts at 30 days, and every requirement that existed
  before 2026-11-04 holds 30 days too. Members who had lapsed within that window
  read compliant again after the upgrade.
- **During the grace period** the screening still counts, but it is not hidden.
  The member's compliance panel reads **Past due — grace period until _date_**,
  the expiring list reads **Past due _n_ days** with **Grace period until
  _date_**, and it is counted as expiring soon.
- The day after the grace period ends, the member reads **Not compliant**.
- **Enter 0** for a requirement that must be renewed before the due date. The
  field is required, so leave it at 0 rather than blank.

Plan renewals before the due date anyway: the
[Expiring Screenings](#expiring-screenings) list gives you 60 days' notice.

### Required for Duty _(2026-12-14)_

<!-- video: 8cj-required-for-duty-vertical.mp4 -->

> **Short:** [Which Screenings Decide Who Rides](https://www.youtube.com/shorts/KD3iBoca36I)

<!-- /video -->

<!-- video: 21-physicals-04-cleared.mp4 -->

> **Video:** [Decide Who's Cleared for Duty](https://www.youtube.com/watch?v=0qMOQf06YFw)

<!-- /video -->

**Who can do this:** roles that can manage member medical screenings.

Not every screening decides whether a member may ride. **Required for duty**
on a requirement marks the ones that do. A member is **cleared for duty**
when every active requirement marked this way, and that applies to their
positions, is met. "Met" is decided exactly as on the
[Compliance tab](#how-compliance-is-calculated), grace periods included, so a
member inside a grace period is still cleared.

- **Requirements you do not mark** are still tracked, graded on the
  Compliance tab and reminded about. They never decide clearance.
- **Nothing is marked until you mark it.** Every requirement that existed
  before 2026-12-14 starts unmarked, so nobody's clearance means anything
  until you tick the box on at least one requirement.
- **A member no marked requirement applies to** has no determination at all
  (it is "not applicable", never "cleared"). Scheduling lets such a member
  take a seat that needs clearance.
- **A screening a member marks done themselves does not clear them for duty**
  until someone who can manage screenings edits and saves that record, which
  removes its **Self-recorded** badge. _(2026-12-22)_ On the Compliance tab it is
  [waiting on the doctor](#waiting-on-the-doctor-2026-12-22). Without this, a member could
  clear themselves for a seat that needs clearance, even over an earlier
  failed result.

Clearance is used in two places:

- **Scheduling**, when your department marks seats that need it. See
  [03: Scheduling](./03-scheduling.md#seats-that-need-medical-clearance-2026-12-14).
- **What members see**: a member is told whether they are cleared on the
  Physicals page, and, when your department shows them only that, on their
  dashboard. See
  [What Members See of Their Own Screenings](#what-members-see-of-their-own-screenings-2026-12-14).

### Starting From a Standard (NFPA 1582) _(2026-12-14)_

<!-- video: 8db-start-from-a-standard-vertical.mp4 -->

> **Short:** [Start Your Screenings From NFPA 1582](https://www.youtube.com/shorts/UnGgUxpE6R0)

<!-- /video -->

**Who can do this:** roles that can manage member medical screenings.

Instead of typing each requirement, you can start from the components of the
NFPA 1582 annual medical evaluation and keep the ones your department uses.

1. Open the **Requirements** tab and select **Start from a standard**.
2. The **Start from a standard** window shows **NFPA 1582 annual medical
   evaluation** and lists its components, each with its screening type and
   "every 12 months".
3. Tick each component you use (**Choose all** and **Clear** tick or untick
   them all). For each one you tick, also tick **Required for duty** if it
   should decide whether a member is cleared.
4. Select **Add _n_ requirements**. The message reads, for example, "Added 9
   requirements from NFPA 1582".

| Component                                      | Screening type     |
| ---------------------------------------------- | ------------------ |
| Medical history                                | Physical Exam      |
| Physical examination                           | Physical Exam      |
| Vital signs                                    | Physical Exam      |
| Body composition                               | Fitness Assessment |
| Vision testing                                 | Vision & Hearing   |
| Hearing (audiometry)                           | Vision & Hearing   |
| Pulmonary function (spirometry)                | Physical Exam      |
| Electrocardiogram (ECG)                        | Physical Exam      |
| Laboratory blood work                          | Physical Exam      |
| Chest X-ray                                    | Physical Exam      |
| Cancer screening                               | Physical Exam      |
| Immunizations and infectious-disease screening | Medical Clearance  |
| Fitness evaluation                             | Fitness Assessment |

Each component you add becomes an ordinary requirement that you can edit,
deactivate or delete like any other. It starts:

- repeating **every 12 months**, applying to **every member** (**Applies to
  Positions** blank) and **Active**;
- with a **grace period of 0 days**, not the 30 days **Add Requirement**
  starts with. Raise it if your department allows one;
- with **NFPA 1582** in its **Standard** field.

> **Important: check it against your edition.** The list is a summary of
> what the NFPA 1582 annual evaluation covers, not the standard's text, and
> the window says so. Check each component and its interval against the
> edition your department follows. The **Chest X-ray** in particular is done
> as clinically indicated rather than every year: set the interval your
> physician uses, or leave it off.

- **A component already added** is shown ticked and greyed out, marked
  "already added", and cannot be added a second time. When every component is
  added, the window says "Every component of this standard is already added."
  Deleting the requirement makes its component available again.
- **A state standard** is not built in. Add its requirements with **Add
  Requirement** and put the state code section in each one's **Standard**
  field.

![NFPA 1582 standard with two requirements already added and three more selected, including one required for duty](./images/13-44-start-from-standard-dialog.png)

### Prices and Billing

<!-- video: 21-physicals-11-cost.mp4 -->

> **Video:** [What Physicals Cost](https://www.youtube.com/watch?v=ursWkF2ObdU)

<!-- /video -->

**Who can do this:** roles that can manage member medical screenings.

A requirement can say what each visit costs the department, so the treasurer
can forecast the year's screening costs (see
[Screening Costs](./11-finance.md#screening-costs)). The **Cost** section of
the requirement form says _"Each visit takes its price from here when it is recorded, and
Finance uses the prices to forecast screening costs. No one is billed from
them."_

| Field                               | What it means                                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Cost per visit**                  | What one visit costs, for any member no position price applies to. Leave it blank if you don't track this requirement's cost                     |
| **Prices for particular positions** | **Add a position price** for a position whose physical costs more or less, such as Interior Firefighter. Choose the position and enter its price |
| **Billing**                         | How often the clinic bills: **Per visit**, **Monthly** or **Quarterly**. New requirements start on **Per visit**                                 |

- A member holding several priced positions is priced at the **highest** of
  them; everyone else at the cost per visit.
- Enter amounts in dollars and cents, such as 125 or 125.50.
- Each position can be priced once: one that already has a price is left out of
  the other rows' lists. Renaming a position keeps its price; if a position is
  removed, its row says it _"is no longer a position"_, and the prices are not
  saved until you remove the row or choose another position.
- Prices belong to the requirement, never to a member's record. When a
  visit takes place, its price is copied onto that visit's **Visit cost**, so
  a later price change does not rewrite what a past visit cost. See
  [What Each Visit Cost](#what-each-visit-cost).
- _"No one is billed from them"_ means nothing is billed or paid from The
  Logbook. Each visit that has taken place has a recorded cost taken from
  these prices.

A priced requirement shows a line on the **Requirements** tab, such as
_"Cost: $150.00 per visit, Interior Firefighter $425.50. Billed quarterly."_

![Cost section of the screening requirement form: the note under the heading, Cost per visit 150.00, position prices of 425.50 for Firefighter and 185.00 for EMT, and Billing set to Quarterly](./images/13-51-requirement-cost-section.png)

---

## Screening Records

A record holds the **result** of one screening: who, when, what type, the
outcome, and who reviewed it. Open the **Records** tab to see them.

Each row shows the screening type, the status, the person's name, the linked
requirement, the provider (only to roles that can read the clinical detail),
the scheduled date and the expiration date. A record linked to no requirement
carries an amber **Not linked to a requirement** badge _(2026-11-04)_: it
counts toward nothing until you link it.

**Finding a record** _(2026-12-22)_. The newest records come first, a page at a time,
with the total above the list. Narrow it with **Screening type**, or with
**Person** if you manage screenings. **Person** also lists former members and
closed applicants who have a record on file. Before, the tab showed only the newest 100
records and older ones could not be reached.

![Medical screening records tab listing completed screenings](./images/13-03-records-tab.png)

### Record Statuses

| Status                    | Colour | Meaning                                        |
| ------------------------- | ------ | ---------------------------------------------- |
| **Scheduled**             | Blue   | Booked but not done yet                        |
| **Completed**             | Grey   | Done; the result has not been reviewed         |
| **Passed**                | Green  | Done, with a passing result                    |
| **Failed**                | Red    | Done, with a failing result                    |
| **Waiting on the Doctor** | Yellow | Seen; the doctor has not answered yet          |
| **Waived**                | Purple | Not required for this person (note the reason) |
| **Expired**               | Orange | Set by hand to mark a result as out of date    |

> **Important: the status on a record does not change by itself.** A Passed
> record stays **Passed** on the Records tab after its expiration date. The
> Compliance tab is where expiry shows: it grades the person **Expired** or
> **Not compliant**.

### Record Fields

| Field                             | What it means                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Record is for** (required)      | **Member** or **Prospect**, and the person. See [Prospect Screening](#prospect-screening)             |
| **Linked Requirement (optional)** | The requirement this result counts toward, and the only one. Choosing one fills in the screening type |
| **Screening Type**                | The type of screening done                                                                            |
| **Status**                        | See the table above                                                                                   |
| **Scheduled Date**                | When it was booked                                                                                    |
| **Completed Date**                | When it was actually done                                                                             |
| **Expiration Date**               | When this result runs out                                                                             |
| **Provider / Facility**           | The doctor, clinic or lab. Clinical detail                                                            |
| **Result Summary**                | A short result, such as "Cleared for full duty". Clinical detail                                      |
| **Notes**                         | Anything else. Clinical detail                                                                        |

The three fields marked clinical detail appear on the form only for roles that
can read the clinical detail (see [Permissions](#permissions)). A manager
without it edits the rest of the record and leaves those three as they were.

The Logbook also records who reviewed the result and when, and whether the
record is **Self-recorded** (see below).

> **Tip: record outcomes, not medical detail.** Result Summary and Notes can
> hold health information. Where you can, record the outcome (passed, failed,
> waived) rather than detailed findings.

---

## Recording a Screening

<!-- video: 21-physicals-08-result.mp4 -->

> **Video:** [Record the Result](https://www.youtube.com/watch?v=Vn_YGr_RC9U)

<!-- /video -->

**Who can do this:** roles that can manage member medical screenings.

1. Open the **Records** tab.
2. Select **Add Record**.
3. Under **Record is for**, choose **Member** or **Prospect**, then pick the
   person.
4. Fill in the other fields. For example:

| Field                   | Example                                                    |
| ----------------------- | ---------------------------------------------------------- |
| **Record is for**       | Member — FF Jake Thompson                                  |
| **Linked Requirement**  | Annual NFPA 1582 Physical                                  |
| **Screening Type**      | Physical Exam                                              |
| **Status**              | Passed                                                     |
| **Scheduled Date**      | 2026-05-15                                                 |
| **Appointment time**    | 9:30 AM (optional; shown once a scheduled date is set)     |
| **Completed Date**      | 2026-05-15                                                 |
| **Expiration Date**     | 2027-05-15                                                 |
| **Provider / Facility** | Dr. Sarah Chen, Occupational Health Associates             |
| **Result Summary**      | Cleared for full duty, no restrictions                     |
| **Notes**               | Stress test normal. Follow-up recommended for elevated BP. |

5. Select **Add Record**. When you edit a record, the button reads **Save
   Changes**.

Things to know about the form:

- Every record belongs to exactly one member or one prospect. **Add Record**
  stays greyed out until you choose someone.
- The member list holds current members, including those on leave or
  suspended. Former members are not listed.
- The prospect list holds only prospects still open in the pipeline (Active or
  On Hold).
- **Link the record to its requirement.** Under **Linked Requirement** the
  form says: _"A record counts only toward the requirement it is linked to.
  With none, it counts toward no requirement."_ _(2026-11-04)_ You can set or
  change the link when you edit a record too. Editing never changes who the
  record belongs to.
- **Appointment time** _(2026-12-05)_ appears once **Scheduled Date** has a
  date. It is optional, and **Clear time** removes it. The time goes into the
  confirmation email and its calendar invite, and the **Records** list shows
  it after the date, for example "at 9:30 AM". Clearing the date clears the
  time too.
- **Email the member a confirmation** _(2026-12-05)_ appears, ticked, when
  saving would send the
  [scheduling email](#the-email-a-member-gets-when-you-schedule-a-screening).
  For a prospect it reads **Email the applicant a confirmation**. Clear it for
  an appointment the person booked and already knows about; that save sends
  nothing.

![A new member screening record scheduled for 9:30 AM, with the confirmation email checked](./images/13-17-record-form-time-and-confirm.png)

![The Add Screening Record dialog with Record is for set to Member and a member chosen, above Linked Requirement and Screening Type](./images/13-07-add-record-linkage-notice.png)

### Self-Recorded Screenings

<!-- video: 21-physicals-06-members-book.mp4 -->

> **Video:** [Let Members Book Their Own](https://www.youtube.com/watch?v=i98hOOVGy_A)

<!-- /video -->

A screening manager may record their own screening. In a small department, the
person who logs everyone's results often needs their own entered too. The
result counts toward compliance like any other.

It is flagged, though. A record whose status was last saved by the member it
is about carries an amber **Self-recorded** badge. The badge shows on the
Records tab, in the expiring list and in the person's compliance detail.

The badge follows whoever last saved the record's status:

- Adding a record for yourself, or saving the status on your own record, adds
  the badge.
- Another manager saving the record removes it. The Edit dialog always saves
  the status. That manager also becomes the reviewer when the status is
  Passed, Failed or Waived.

If your department wants every result confirmed by a second person, have
another manager open and save each self-recorded record.

_(2026-12-07)_ **Any member can now record their own screening**, without a
screening permission, from **Your physicals** on the Physicals page: they set
the appointment date and later mark it done. See
[Booking and marking done your own physical](#booking-and-marking-done-your-own-physical-2026-12-07).
Those records carry the **Self-recorded** badge too, so you can tell them
apart. _(2026-12-22)_ A record the member marks done is saved as
**Waiting on the Doctor**, not Completed. A visit on time keeps them compliant;
set it to **Passed** or **Failed** when the doctor answers.

### Status Workflow

A record usually moves like this:

```
Scheduled → Completed → Waiting on the Doctor → Passed / Failed
                                              → Waived (note the reason)
```

- **Scheduled to Completed:** after the screening, add the completed date and
  the provider.
- **Waiting on the Doctor:** when the visit has happened and the result has
  not arrived. See [Waiting on the Doctor](#waiting-on-the-doctor-2026-12-22).
- **Waiting on the Doctor to Passed or Failed:** when the doctor answers. The
  Logbook records who saved it and when.
- **Waived:** set directly. Put the reason in **Notes**.

### The Email a Member Gets When You Schedule a Screening

<!-- video: 21-physicals-07-book.mp4 -->

> **Video:** [Book a Physical and Let the Reminders Work](https://www.youtube.com/watch?v=PYwsvk1Ir3U)

<!-- /video -->

_(2026-12-02)_ When you save a member's record as **Scheduled** with a
**Scheduled Date** of today or later, The Logbook emails the member a
confirmation. Changing the date on a scheduled record sends a new one for the
new date. _(2026-12-05)_ A prospect's record sends one too; see
[The email an applicant gets](#the-email-an-applicant-gets-2026-12-05).

The email's subject is "Your appointment is scheduled for" followed by the
date. The body names the screening (the linked requirement's name, such as
"Annual NFPA 1582 Physical", or the screening type when no requirement is
linked) and the date. It adds the office's name, address, phone and hours
from [The Physicals Page](#the-physicals-page), and an **Open the Information
Page** button. It never names a result, a status or a note. _(2026-12-05)_
When the record has an **Appointment time**, the date reads, for example,
"January 12, 2027 at 9:30 AM", in the subject and the body.

**The calendar invite** _(2026-12-05)_. The email carries an attachment,
`appointment.ics`, that the member can add to their calendar.

- With an appointment time it is a one-hour event at that time. Without one
  it is an all-day event on the date.
- Its title is always "Medical appointment". It never names the screening,
  because calendars are often shared with family or other people. The email
  itself still names it.
- The office is the event's location, and the event links to the Physicals
  page.
- When you reschedule, the new email carries the same event with the new
  date or time. Most calendar apps move the event they already have; a few
  add a second copy.

- **When it is not sent:** a date in the past (entering an appointment
  after it happened confirms nothing); saving a scheduled record without
  changing its date or time, for example to add a note; records already
  scheduled before this email existed, until you change their date; and a
  save with **Email the member a confirmation** cleared.
- **A new time sends again** _(2026-12-05)_. Changing only the appointment
  time, on the same day, sends a new confirmation for the new time.
- **Once per date.** Saving the same record twice for the same date sends
  one email.
- **Moving a date back sends again** _(2026-12-05)_. The Logbook remembers
  only the date it last confirmed. If you move an appointment from the 10th to
  the 17th and then back to the 10th, the member is emailed for the 10th
  again. A record saved as something other than **Scheduled** forgets its
  date, so scheduling it again on the same day sends a new email. Before
  2026-12-05, moving back to a date already sent once sent nothing, and the
  member was left holding the later date. _(2026-12-09)_ This also holds when
  the move away was saved without an email: with **Email the member a
  confirmation** cleared, by the member moving it themselves with their email
  box unticked, or by the member marking it done. Before 2026-12-09, moving it
  back to the 10th after such a save sent nothing.
- **A failed email is not retried by itself**, but saving the record again
  tries again _(2026-12-22)_, with the same date and without changing anything.
- **Resend** _(2026-12-22)_. If a member says the email never arrived, select **Resend**
  beside their scheduled record on the **Records** tab and confirm. It sends
  the confirmation again even when it was sent before. If it cannot be sent,
  for example because the member has no email address or has turned this kind
  of email off, the message says why. You need permission to manage
  screenings.
- **Who gets it:** current members with an email address. A member who turns
  off **Training and certification reminders** in **My Account →
  Notifications**, or the master **Email Notifications** switch, gets no
  confirmation, as for the screening reminders, unless your department has
  made **Training and certification reminders** required. Since 2026-12-19
  that choice's list on **My Account → Notifications** names this
  confirmation and the appointment reminders, so a member turning it off is
  told it stops them. Applicants are emailed too; see
  [The email an applicant gets](#the-email-an-applicant-gets-2026-12-05).
- **Email only.** No text message and no bell notice. It is never copied to
  anyone, and it is not kept in the department's message history, because it
  names a member's screening.
- **Changing the wording or switching it off:** the template is **Medical
  Screening Scheduled** under **Training & Certifications** in
  **Communications → Email Templates**. Its **Default CC / BCC** section has
  no fields; it says the email "names a member's medical screening, so it
  goes to the member alone and is never copied to anyone."

Fill in the office on the Physicals page before you start scheduling. With
no office posted, the email gives only the screening, the date and the link.

#### The reminder the day before _(2026-12-05)_

<!-- video: 8ec-screening-day-before-reminder-vertical.mp4 -->

> **Short:** [The Reminder the Day Before a Physical](https://www.youtube.com/shorts/MJdfk_voxA4)

<!-- /video -->

Once a day, in the morning (between 06:00 and noon on your department's
clock, since 2026-12-09), The Logbook emails every member and applicant whose
screening is **Scheduled** for the next day, in your department's timezone. The subject is
"Reminder: your appointment is tomorrow". The body names the screening, the
date (with the time, when one is set) and the office, and has an **Open the
Information Page** button. It carries no calendar invite; the confirmation
already did.

- **Applicants are reminded too** _(2026-12-07)_, at the email address on
  their application, while they are still in the pipeline (active, on hold or
  approved). Their **Open the Information Page** button opens their private
  copy of the Physicals page, the same link their confirmation carried. A
  record carried across when an applicant became a member reminds the member,
  with the members' Physicals page. Before 2026-12-07 only members got this
  reminder.
- **Not sent** when the confirmation for that date went out in the last 24
  hours (an appointment booked for tomorrow; since 2026-12-07 it is reminded
  on the morning instead, see below), when the member has no email
  address or has turned off **Training and certification reminders**, when
  the applicant has left the pipeline, or when the template is switched off.
  An applicant has no email choices of their own; switching the template off
  stops the reminder for everyone.
- **A member's own choices** _(2026-12-19)_: turning off **Email
  notifications** on their profile stops it too. Neither choice stops it if
  your department has made **Training and certification reminders** required.
  Since 2026-12-19 the list of what that choice covers names these reminders
  and the scheduling confirmation.
- **Once per appointment date**, never copied to anyone, and not kept in the
  message history.
- **Changing the wording or switching it off:** the template is **Medical
  Screening Appointment Reminder** under **Training & Certifications** in
  **Communications → Email Templates**. If your department had this template
  before 2026-12-07, its description still says "Sent to a member the day
  before…". That text is only a label on the templates screen; applicants are
  reminded all the same.

#### The reminder on the day _(2026-12-07)_

<!-- video: 8eg-screening-day-of-reminder-vertical.mp4 -->

> **Short:** [The Reminder on the Day of a Physical](https://www.youtube.com/shorts/aOLCvb1QElM)

<!-- /video -->

Some appointments never get the day-before reminder: one booked after the
previous morning's reminders went out, or one they skipped because its
confirmation had just gone out. Those are emailed on the morning of the
appointment. Reminders go out between 06:00 and noon on your department's clock
(since 2026-12-09; before that they went out at whatever hour the server last
started). The
subject is "Reminder: your appointment is today", and the body is like the
day-before one.

- **Each appointment is still reminded once**: the day before when it can be,
  on the day when it cannot.
- **Not sent** when the appointment was booked that same day (its
  confirmation is the reminder), or when its time is at or before the run, or
  for any of the reasons the day-before reminder is not sent. Members and
  applicants are treated alike.
- **Changing the wording or switching it off:** the template is **Medical
  Screening Day-Of Reminder** under **Training & Certifications** in
  **Communications → Email Templates**. It is on by default. Switching it off
  does not affect the day-before reminder.
- If you switch off the day-before reminder but leave this one on,
  appointments are reminded on the morning instead, except one booked that
  same day or one whose time has already passed by the run.

#### The email an applicant gets _(2026-12-05)_

<!-- video: 8dy-applicant-screening-email-vertical.mp4 -->

> **Short:** [Directions for an Applicant's Physical](https://www.youtube.com/shorts/jcNxY-UQNiY)

<!-- /video -->

A prospect's record works the same way: saving it as **Scheduled** for today
or later emails the applicant the same **Medical Screening Scheduled**
confirmation. Until 2026-12-05 only members were emailed.

- **Who gets it:** the applicant, at the email address on their application,
  while they are still in the pipeline (active, on hold or approved). A
  withdrawn, rejected or inactive applicant is not emailed. An applicant has
  no email choices of their own; switching the template off stops it for
  everyone.
- **The link is private.** An applicant cannot sign in, so the email's **Open
  the Information Page** button opens a public copy of the Physicals page at
  `/physicals/` followed by a long code. See
  [The applicant's copy of the page](#the-applicants-copy-of-the-page-2026-12-05).
- **Everything else is as for a member:** once per date, email only, never
  copied to anyone, and never naming a result, status or note.
- **The label on the templates screen** _(2026-12-19)_: if your department
  had this template before 2026-12-19, its description still says "Sent to a
  member when an officer schedules…". That text is only a label; applicants
  are emailed all the same.
- **The day before, they are reminded** _(2026-12-07)_, with the same private
  link. See [The reminder the day before](#the-reminder-the-day-before-2026-12-05).

![The scheduled annual physical confirmation shows 9:30 AM, the clinic details, the Information Page button, and appointment.ics](./images/13-14-screening-scheduled-email.png)

### Editing and Deleting Records

- Select the pencil button on a record to edit it, for example to change
  Scheduled to Passed.
- Select the bin button to delete it. The confirmation reads _"Delete this
  (type) record? You can't undo this."_ with a **Delete Record** button. The
  deletion is logged.
- While a delete is saving, both buttons are greyed out and **Delete Record**
  (or **Delete Requirement**) shows a spinner, so a second tap cannot send it
  twice. The dialog closes when the delete finishes.

**What if …?**

| What happened                                      | What it means                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| A record has no linked requirement                 | It counts toward nothing and carries **Not linked to a requirement**. Edit it and choose its **Linked Requirement** |
| The expiration date is already past when you save  | The record saves. It does not count toward compliance                                                               |
| The completed date is after the expiration date    | The record saves. Nothing checks this, so look for a typing mistake                                                 |
| A row reads **Not linked to a member or prospect** | It belongs to nobody and counts for nobody. Re-enter it for the right person, then delete it                        |

### What Each Visit Cost

**Who can do this:** roles that can manage member medical screenings.

Once a record says a visit took place, The Logbook records what that visit
cost. Finance uses the figure in its
[Screening Costs](./11-finance.md#screening-costs) report. A visit counts as
taken place when its status is anything but **Scheduled** or **Waived**, and
its **Completed Date** is today or earlier. A failed physical is still a
visit the clinic billed.

Open such a record with the pencil button. Below the record's fields, a
**Visit cost** box shows:

| Part                    | What it means                                                                                                                                                                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The first line          | _"Priced at $150.00 when the visit was recorded."_, or _"Nothing priced this visit when it was recorded."_ when the linked requirement had no price, or no requirement was linked. Then: _"Finance counts this cost in its screening forecast. It never sees the result."_ |
| **This visit's cost**   | Optional. A different figure for this one visit, such as a clinic invoice that differs from the price. _"Leave blank to use the price."_                                                                                                                                   |
| **Who paid the clinic** | **The department paid the clinic** (the default) or **The member paid, to be reimbursed**. The department bears the cost either way                                                                                                                                        |
| **Save cost**           | Saves these two fields. It reads _"Cost saved: $175.00."_ when done                                                                                                                                                                                                        |

![The Visit cost box on a Passed physical's record: Priced at $150.00 when the visit was recorded, This visit's cost set to 175.00, Who paid the clinic set to The member paid, to be reimbursed, and Cost saved: $175.00 beside Save cost](./images/13-52-record-visit-cost.png)

Things to know:

- **A clinic's bill can cover several visits.** Where the Finance module is on,
  **Clinic invoices** on the **Records** tab opens the
  [Screening Invoices](./11-finance.md#screening-invoices) page, where a bill
  is matched to its visits. Once an invoice is marked paid, the date, cost and
  payer of its visits can no longer change; the treasurer marks the invoice
  open first.
- **The cost saves on its own.** **Save cost** saves it; the record's **Save
  Changes** does not. Pressing Enter in **This visit's cost** saves the cost,
  not the record.
- **Saving the record with an unsaved cost keeps the dialog open.** The
  record is saved, and the dialog says _"Record saved. The visit cost below
  is not saved yet: save it, or undo the change to it."_ Closing the dialog
  with an unsaved cost asks whether to discard it.
- **The price is taken once.** It comes from the linked requirement when the
  visit is first recorded: a member's highest position price, else the cost
  per visit. A prospect is priced at the cost per visit. Changing the
  requirement's prices later does not change it. Linking the record to a
  different requirement takes that requirement's price instead.
- **The box appears only once the visit has taken place.** A **Completed
  Date** later than today shows no box until that day. A new record shows it
  after you save and open it again.
- **Setting a record back to Scheduled or Waived removes its cost**, your own
  figure included. If it later records a visit again, it is priced afresh.
- **A member who marks their own physical done** on the Physicals page gets a
  visit cost too, at the price. They never see it.
- A record saved before visit costs existed reads _"Not recorded yet. Saving
  takes the price from the linked requirement."_ **Save cost** records it.
- Opening the box is recorded in the audit log as a read of medical
  information (`medical_screening.charge_viewed`), as reading a record is.
  Saving it is logged too, with the figure and who paid
  (`medical_screening.charge_updated`).
- Finance never sees the screening type, status or result. Today its only
  view of visit costs is the **Screening costs** report, which adds them into
  totals and names no one.

---

## The Physicals Page

_(2026-12-02)_ **Who can use it:** every signed-in member reads it while the
module is on. Roles that can **manage** member medical screenings edit it.

The Physicals page is your department's one place for what members need to
know about physicals and other screenings: where to go, how to book, what to
bring, the forms to fill in, and answers to common questions. Members open
**Physicals** in the main menu (`/medical-screening/info`), and the
[scheduled-screening email](#the-email-a-member-gets-when-you-schedule-a-screening)
links to it. One page serves the whole department; it is not split by
requirement. _(2026-12-05)_ A member whose screenings need attention also
finds a link to it on their dashboard; see
[What Members See on Their Own Dashboard](#what-members-see-on-their-own-dashboard).

### What members see

The page is headed **Physicals**. _(2026-12-07)_ It opens with **Your
physicals**, the member's own requirements (see
[Booking and marking done your own physical](#booking-and-marking-done-your-own-physical-2026-12-07)).
Below that it shows only the parts you have filled in, in this order:

- The office: its name (or **Where to go** if you gave none), address, phone,
  email and hours. Tapping the phone number or email address opens the
  phone's dialler or mail app.
- **How to schedule**, **What to bring and how to prepare** and **More
  information**. These can carry headings, bold text, lists and links
  _(2026-12-05)_. On a page not saved since then, they show as typed, with
  any web address made a clickable link.
- **Forms**: the files in the **Medical Screening** folder in Documents, each
  with a **Download** button.
- **Frequently asked questions**: each question opens to show its answer.

Before anything is posted, members read "Your department has not posted
physicals information yet. Ask your medical officer." Officers who can edit
it see an **Edit this page** button at the top. _(2026-12-05)_ Once the page
has been saved, **Last updated** and the date appear under the title. On a
phone, the phone and email icons sit level with their links.

> **Important: department information only.** Every member can read this
> page, and applicants read a copy of it. Never put a member's name,
> appointment or result on it. The **Your physicals** box is different: each
> member sees only their own, and applicants' copies never have it.

![The signed-in Physicals page shows Your physicals, clinic information, forms and an expanded FAQ](./images/13-12-physicals-page-member.png)

### Booking and marking done your own physical _(2026-12-07)_

<!-- video: 8cf-book-your-physical-vertical.mp4 -->

> **Short:** [Booked Your Physical? Put It In](https://www.youtube.com/shorts/Lrtrk7TgvA4)

<!-- /video -->

**Who can use it:** every signed-in member, for each screening requirement
that applies to them. It is not limited to physicals: a drug screening or
fitness test that applies to you is listed too, because some departments
combine them in one appointment.

At the top of the **Physicals** page, **Your physicals** lists each
requirement with your standing, for example **Up to date until** a date,
**Due by** a date, **Past due …, still in the grace period** or **Not up to
date**. A visit the doctor has not answered reads **waiting on the doctor**
with its date. _(2026-12-30)_ If the medical office needs something from you,
it is shown here with the date it is due. A booked appointment shows as **Booked for** the date and time. A
member with no requirement that applies to them does not see the box.

_(2026-12-14)_ When a [requirement marked Required for duty](#required-for-duty-2026-12-14)
applies to you, the box opens with a line saying either **You are cleared for
duty.** or **You are not cleared for duty. Contact your medical officer to
arrange what is due.** If your department shows members only that
determination, the line is all the box holds: no requirements, no **Set
date** and no **Mark done**, because your medical officer books and records
your screenings for you. See
[What Members See of Their Own Screenings](#what-members-see-of-their-own-screenings-2026-12-14).

**To book or move an appointment:**

1. Select **Set date** (or **Change date** once one is booked).
2. Enter the **Date** and, if you have one, the **Time**. The date must be
   today or later; if the visit already happened, mark it done instead.
3. Leave **Email me a confirmation with a calendar invite** ticked to get the
   same confirmation an officer's booking sends. Your reminder comes either
   way, unless you have turned off **Training and certification reminders**.
4. Select **Save appointment**. The message says whether a confirmation was
   sent. If it reads "No confirmation was emailed", note the date and time
   yourself _(2026-12-23)_.

Booking again moves your existing appointment; it does not add a second one.

_(2026-12-09)_ **Your physicals** stays on the page even when the rest of the
Physicals page cannot be loaded. The office details and forms are then
replaced by an error (usually "The physicals information could not be
loaded.") and **Try again**, but you can still book and mark done. Before, a failed load hid the
box too.

![Your physicals still offers Set date and Mark done when the department's physicals information fails to load](./images/13-43-physicals-page-load-failed.png)

**To mark it done:**

1. Select **Mark done**.
2. Enter **Date it was done** (today or earlier).
3. If your department credits physicals to admin hours, you can tick **Claim
   the time as admin hours** and enter when it **Started** and **Finished**.
   The entry says only "Department physical", never which screening or its
   result, and waits for approval like any hours you type in. _(2026-12-09)_
   The times must fall on the **Date it was done**, in your department's
   timezone; a window on another day, or one running past midnight, is
   refused and nothing is saved.
4. Select **Mark done**. The message is **Marked done, waiting on the
   doctor.** When you claimed hours it adds **Your hours are waiting for
   approval.**

What happens:

- _(2026-12-22)_ The screening is saved as **Waiting on the Doctor**. If you
  went before it was due, you stay up to date while you wait. It carries the **Self-recorded** badge so officers can see you entered it.
- _(2026-12-14)_ It does **not** clear you for duty until an officer who can
  manage screenings checks and saves the record. Until then, a seat on a shift
  that needs medical clearance may still be refused to you.
- An appointment booked for that date or earlier is the one marked done. An
  appointment booked for a later date stays booked, with its reminder.
- Marking the same requirement done twice for the same date is refused:
  "This is already marked done for that date."
- Each booking and each **Mark done** is written to the audit log.

![Your physicals shows a booked annual exam at 9:30 AM and an up-to-date drug screening, with scheduling and completion actions](./images/13-22-your-physicals-panel.png)

![Mark it done for an annual physical with a completion date and admin hours from 9:30 AM to 10:15 AM](./images/13-42-mark-done-dialog-hours.png)

### What Members See of Their Own Screenings _(2026-12-14)_

<!-- video: 8cl-my-screenings-vertical.mp4 -->

> **Short:** [How Much Members See of Their Screenings](https://www.youtube.com/shorts/lbqF_2tmqPI)

<!-- /video -->

**Who can change it:** roles that can **manage** member medical screenings.
Roles that can only view see the choice greyed out.

At the top of the **Info Page** tab, **What members see about their own
screenings** sets how much each member is shown about their own screenings,
on their dashboard and on the Physicals page. It never shows one member
anything about another. Choose one and select **Save**; the message **Saved
what members see** confirms it.

| Choice                         | What a member sees                                                                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Determination only**         | Only whether they are cleared for duty. No requirement names, dates, counts or appointments, so they cannot book or mark done their own; your medical officer does     |
| **Requirements and due dates** | Each requirement that applies to them, when it is due, and **Set date** / **Mark done**. No results. **The default**, and how the page worked before this setting      |
| **Full record**                | Everything above, plus a **Your records** list at the foot of **Your physicals**: each of their own records with its status, dates, provider, result summary and notes |

- **Determination only** depends on
  [Required for duty](#required-for-duty-2026-12-14). With no marked
  requirement applying to a member, they see nothing at all: no **Your
  physicals** box, and no mention of screenings on the dashboard.
- Under **Determination only**, a member's dashboard reads **Not clear to
  respond — not medically cleared for duty**, or lists **medical clearance**
  among what is current. See
  [What Members See on Their Own Dashboard](#what-members-see-on-their-own-dashboard).
- Under **Full record**, each time a member opens the Physicals page their
  own records are read, and that read is written to the audit log, as an
  officer's would be. If a booking or **Mark done** saves but the list cannot
  be refreshed, the member is told "Your change was saved, but we could not
  refresh your records." with **Try again**.
- Each change to the setting is written to the audit log.

![The officer's three choices for what members see about their screenings, with Determination only selected and Save enabled](./images/13-45-member-view-setting.png)

![Your physicals shows only the not-cleared-for-duty message in Determination only mode](./images/13-46-your-physicals-determination-only.png)

![Your physicals shows a cleared-for-duty determination and a passed annual exam with dates, provider and result](./images/13-47-your-physicals-full-record.png)

### Editing the page

<!-- video: 21-physicals-05-page.mp4 -->

> **Video:** [Write the Page That Answers the Phone](https://www.youtube.com/watch?v=dtG4FIZglbs)

<!-- /video -->

1. Open **Administration → Members → Medical Screening** and select the
   **Info Page** tab, or select **Edit this page** on the Physicals page.
2. Fill in **Where physicals take place**: **Office name**, **Address**,
   **Address line 2**, **City**, **State**, **ZIP code**, **Phone**,
   **Email** and **Hours**.
3. Fill in **Instructions**: **How to schedule**, **What to bring and how to
   prepare** and **More information** (up to 5,000 characters each).
4. Under **Frequently asked questions**, select **Add question** for each
   one, and type the question and its **Answer**. The bin button removes a
   question. Up to 50 questions.

_(2026-12-05)_ The three instruction sections and each **Answer** use the
same formatting toolbar as the minutes: bold, italic, underline, two heading
sizes, bulleted and numbered lists, quotes and links. The 5,000-character
limit counts the words, not the formatting. A section with nothing but
formatting is saved empty, and an answer with no words stops the save. The
office fields stay plain text, because they are copied into emails. A page
written before this keeps its look until someone saves it; opening it in the
editor does not count as a change.

When the page is ready, select **Save page**. The message **Information page saved** confirms it.

- **Every field is saved as it stands.** Clearing a box and saving removes
  that part from the page.
- **A question needs an answer, and an answer a question.** A half-filled one
  stops the save with "Question 3 needs both a question and an answer."
- **View as a member** opens the page as members see it.
- **Admin hours** _(2026-12-07)_: **Credit physicals to** names the admin-hours
  category a member's time at their own physical is credited to when they
  mark it done. Only active categories are listed. Left at **Don't offer admin
  hours**, members are not offered hours. A category deactivated since it was
  chosen reads **A deactivated category (offers no hours)**; choose another.
  If the categories cannot be loaded, the picker is greyed out, the line "The
  admin hours categories could not be loaded." appears under it, and the rest
  of the page still saves. _(2026-12-09)_ While the list is loading, or after
  it fails, a saved category reads **The saved category (loading the list)**
  or **The saved category (the list could not be loaded)**. Before, it read
  **Don't offer admin hours** at those moments although members were still
  offered hours, and "could not be loaded" showed during an ordinary load.
- Leaving the page with unsaved changes asks you first.
- Each save is written to the audit log.
- A role that can only **view** screenings sees, on this tab, that editing
  needs the manage permission, and an **Open the information page** button.
- If two officers save the very first version at the same moment, one is told
  "The page was saved by someone else at the same moment. Reload it and save
  again."

![The Info Page editor shows clinic details, formatted instructions, FAQ, forms, and an Admin hours category](./images/13-13-info-page-tab-editor.png)

### Adding the forms

Forms are not uploaded on the Info Page tab. The page lists the files in the
**Medical Screening** folder in **Documents**, in alphabetical order (up to
100). To add one, open **Documents** (the **Open
Documents** button on the tab), open the **Medical Screening** folder and
upload the blank form there. Uploading needs the Documents manage permission.
The tab tells you how many files are listed now.

- **Blank forms and handouts only.** The folder is readable by every member
  who can open Documents. A member's completed form or results belong in the
  member's screening record, never in this folder.
- A member whose role cannot open Documents sees no **Forms** section.
- **Check it yourself:** open **Documents** and look for the **Medical
  Screening** folder before you tell members to expect forms. The folder is
  made with the department's other built-in folders, and a department whose
  built-in folders already existed before 2026-12-02 may not have it. If it
  is missing, report it to your IT administrator; until it exists the page
  shows no **Forms** section.
- **Applicants see the forms only while the folder is open to everyone**
  _(2026-12-05)_. In the folder's **Manage folder** settings, **Who can open
  it** must be **Organization**, with nothing picked under **Also require a
  permission**. Restrict the folder in any way and the applicant's copy of the
  page shows no forms. Members are not affected.

### The applicant's copy of the page _(2026-12-05)_

<!-- video: 8em-applicant-physicals-page-vertical.mp4 -->

> **Short:** [When an Applicant's Physicals Link Stops Working](https://www.youtube.com/shorts/nHiH8UXwKPg)

<!-- /video -->

An applicant has no account, so the scheduled-screening email sends them to a
public copy of the Physicals page instead. It is headed **Physicals**, "Where
your physical takes place, how to schedule it, and what to bring.", and shows
the same office, instructions, forms and questions as the members' page,
with no **Edit this page** button. Its forms download straight from the page.

- **The link is personal and runs out.** It names your department and that
  applicant, and it works for 90 days from the email.
- **It stops working at once** when the applicant leaves the pipeline
  (withdrawn, rejected, inactive or converted to a member) or the department
  turns Medical Screening off.
- **A link that no longer works** shows **Link No Longer Active**: "This link
  has expired or is no longer active. Contact the department for directions
  to your physical." Every reason looks the same to the applicant. If an
  applicant still in the pipeline needs the page again, schedule or reschedule
  their screening to send a new email, or give them the directions yourself.
  An applicant who has left the pipeline is sent no email, so give them the
  directions yourself _(2026-12-19)_.
- **If the page cannot load** (a network or server problem), it shows **Page
  Unavailable** with **Try again**, so a working link is never called dead.
- **Before anything is posted**, the applicant reads "The department has not
  posted physicals information yet. Contact them for directions."

![The applicant’s Physicals page on a phone shows the clinic, scheduling instructions, and two forms](./images/13-15-applicant-physicals-page.png)

---

## Compliance Dashboard

<!-- video: 21-physicals-09-behind.mp4 -->

> **Video:** [Find Out Who's Behind](https://www.youtube.com/watch?v=VcxKuZjlUik)

<!-- /video -->

The **Compliance** tab shows who meets every requirement, who does not, and
whose screenings expire soon.

![Medical screening compliance tab with summary cards and per-member status](./images/13-04-compliance-tab.png)

### Compliance Summary

Under **Department compliance**, six counts cover every current member and
open prospect:

| Count                     | What it counts                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Requirements**          | Active screening requirements                                                                               |
| **Compliant**             | People who meet every requirement, with none expiring within 30 days                                        |
| **Not compliant**         | People with any requirement not met: lapsed or never recorded                                               |
| **Expiring soon**         | People who meet every requirement but have one expiring within 30 days, or past due inside its grace period |
| **Waiting on the doctor** | _(2026-12-22)_ People with a visit the doctor has not answered. They are also in one of the counts above    |
| **Follow-up needed**      | _(2026-12-30)_ People who still have to send something. They are also in one of the counts above            |

Below the counts is one row per person. Each row shows "_n_ of _m_ met", how
many are not met or expiring soon, and their standing. Prospects are marked
**Prospect**.

- _m_ is the number of requirements that **apply to that person**, not the
  department's total _(2026-11-30)_. A member who holds no position a
  driver-only requirement lists, and meets the other two, reads "2 of 2 met".
- A person to whom no active requirement applies reads _"No requirement
  applies"_, with the standing **Not applicable**.

- The **Show** filter narrows the rows to **Everyone**, **Not compliant
  (overdue or missing)**, **Expiring within 30 days** or **Compliant**. The
  counts always describe everyone. _(2026-12-22)_ It also offers **Waiting on
  the doctor** and **Birthday needed**, and _(2026-12-30)_ **Follow-up needed**.
- **View** on a row opens that person's detail. See
  [Per-Member Compliance](#per-member-compliance).
- With no active requirements, the tab says _"No screening requirements are
  active, so nobody is graded."_ It does not report the department compliant.

### What Members See on Their Own Dashboard

A member does not need any medical screening permission to know whether they
are behind. The readiness line on their dashboard includes their own
screenings.

It shows **counts only**: how many screenings are overdue and how soon the next
one runs out. It never shows a screening's name, type, date or result. The
dashboard may be on a station tablet, where anyone walking past can read it.
Administrative members do not see this verdict (_2026-10-18_): it is a statement
about riding, and they hold no riding role. Their certification expiries still
appear under **Needs you** on the dashboard. An operational member with no
qualifying seat yet still reads **Not clear**. A member might see:

> **Not clear to respond** — 1 screening overdue

or, when one runs out within 60 days:

> **Clear, with conditions** — a screening expiring in 12 days

- **A link to the Physicals page** _(2026-12-05)_. While a screening is
  overdue or expiring soon, a **Physicals: where to go and what to bring**
  link appears under the readiness card. It names no screening. A member with
  no certifications on record who taps the card itself also goes to the
  Physicals page; a member with certifications goes to their training page,
  as before.

- **When your department shows members only the determination**
  _(2026-12-14)_, the line carries no counts at all. It reads **Not clear to
  respond — not medically cleared for duty**, or names **medical clearance**
  among what is current, for example **Clear to respond — 1 certification and
  medical clearance current**. With no
  [requirement marked Required for duty](#required-for-duty-2026-12-14)
  applying to you, screenings are not mentioned. See
  [What Members See of Their Own Screenings](#what-members-see-of-their-own-screenings-2026-12-14).
- To find out _which_ screening, ask your health and safety officer or
  whoever can view medical screenings.
- If your department has no screening requirements, the dashboard does not
  mention screenings at all.
- If The Logbook cannot read your screenings, the line leaves them out. It
  never suggests they were checked and passed.

![The phone dashboard shows Clear, with conditions and a separate link to the Physicals page](./images/13-16-dashboard-physicals-link.png)

### How Compliance Is Calculated

For each active requirement, The Logbook grades every current member and open
prospect:

1. **Find the latest result.** It looks at the person's records **linked to
   that requirement** with a status of **Passed**, **Completed**, **Waived**
   or **Failed**. It takes the one with the latest **Completed Date**.
   Scheduled and Expired records are ignored. A visit **Waiting on the Doctor**
   keeps an earlier clearance going when it was on time, and otherwise clears
   nobody. _(2026-11-04)_ A
   record counts only toward the requirement it is linked to, so one physical
   no longer satisfies two physical requirements with different frequencies,
   and a record linked to nothing counts toward nothing.
2. **A Failed result is not met.** The requirement stays not met until a
   newer Passed, Completed or Waived record is added. The member's panel shows
   _"Failed — not cleared"_.
3. **Otherwise, check the due date** against today's date in your department's
   time zone (set under **Organization Settings → Profile**):
   - Expiration date is today or later: **met**.
   - No expiration date: the record falls due as
     [the requirement says](#when-a-screening-is-due-2026-12-22). Counted from
     the last visit, that is by **frequency**, that many months after its **Completed Date**, using the frequency of the
     requirement it is linked to. With no frequency (a one-time requirement)
     or no Completed Date, it is **met** for good.
   - Due date has passed, but not by more than the requirement's
     [grace period](#grace-period): **met**, shown as past due.
   - Due date and grace period have both passed: **not met**.
4. **No result at all:** **not met**.

Which requirements apply to a member is set by
[Role-Based Requirements](#role-based-requirements).

**What if …?**

| What happened                                            | What it means                                                                                                                                                                                 |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A person has several records for one requirement         | Only the result with the latest Completed Date counts                                                                                                                                         |
| A Passed record, then a newer Failed one                 | Not met. The older Passed record no longer counts                                                                                                                                             |
| A Failed record, then a newer Passed one                 | Met: the newer pass clears the failure                                                                                                                                                        |
| Two results on the same day                              | The one entered later counts                                                                                                                                                                  |
| A record has no Completed Date                           | It is treated as the oldest, so any dated record for that requirement wins                                                                                                                    |
| A requirement is not Active                              | It is left out of compliance completely                                                                                                                                                       |
| A record with no expiration date                         | Due by the requirement's frequency; met for good if it has none                                                                                                                               |
| A Waived record with no expiration date                  | The same: due by frequency, or met for good                                                                                                                                                   |
| A Waived record with an expiration date                  | Met until that date                                                                                                                                                                           |
| An expiration date far in the future, such as 9999-12-31 | Met; it never falls due. Since 2026-12-22 a date must be before the year 2200, a frequency at most 1,200 months and a grace period at most 3,650 days, so this is only a record saved earlier |
| The screening expires today                              | Still met, and counted as expiring soon                                                                                                                                                       |
| Past the due date, inside the grace period               | Still met, shown as past due, and counted as expiring soon                                                                                                                                    |
| A record linked to no requirement                        | Counts toward nothing                                                                                                                                                                         |

### Per-Member Compliance

Select **View** on any row of the department list. A panel opens for that
person. It shows:

- "_n_ of _m_ requirements met", with how many are not met and how many expire
  soon.
- Each requirement, with the screening type, the status and date of the record
  it is graded on, and its expiry. A date worked out from the frequency reads
  "due _date_ (by frequency)" rather than "expires _date_".
- A verdict for each: **Met**, **Expires in _n_ days**, **Expires today**,
  **Past due — grace period until _date_**, **Expired**, **Failed — not
  cleared**, **Waiver expired**, **Compliant, waiting on the doctor**,
  **Waiting on the doctor, not cleared yet**, **Met, birthday needed** or **No
  qualifying record**. "Expires in"
  shows for anything due within 30 days. A waiver past its expiration date and
  grace period reads **Waiver expired** _(2026-11-30)_; it used to read **No
  qualifying record**.
- The **Self-recorded** badge on a record the person filed themselves.

When no active requirement applies to the person, the panel reads _"No active
requirement applies to this person."_ rather than reporting them compliant.
The department may still have active requirements that apply only to other
positions. Each opening is recorded in the audit log.

![The Compliance tab lists Jordan Avery as Not applicable, with No requirement applies](./images/13-10-compliance-not-applicable-row.png)

![Riley Chen’s compliance panel shows Waiver expired for the annual physical](./images/13-11-panel-waiver-expired.png)

![The Compliance tab with one member's panel open: the annual physical with no expiration date of its own reading due on a date (by frequency), the fitness assessment marked Waived and expiring soon, and the two requirements with no qualifying record](./images/13-09-compliance-by-frequency-waiver.png)

---

## Expiring Screenings

The bottom of the Compliance tab lists **Screenings Expiring Within 60 Days**,
so you can book renewals early.

### Viewing Expiring Screenings

Each entry shows the person, the screening type and linked requirement, the
days left and the expiration date. The soonest is at the top. A waiver about
to run out is listed too, with a **Waived** badge, because renewing it is
different work from booking a screening. A record with no expiration date of
its own is listed when it falls due by frequency, and reads "Due _date_ (by
frequency)" instead of "Expires _date_". A screening past its due date but
inside its grace period is listed too _(2026-11-04)_, at the top, reading
**Past due _n_ days** with **Grace period until _date_**.

_(2026-12-22)_ The list names the same people as the compliance list: current
members and open applicants. Someone who has left, or an applicant who withdrew
or was not accepted, is no longer named.

| Icon and colour | When            |
| --------------- | --------------- |
| Red             | 7 days or fewer |
| Amber           | 8 to 30 days    |
| Blue            | 31 to 60 days   |

![Compliance tab listing screenings approaching expiry with urgency badges](./images/13-06-expiring-screenings.png)

While the list loads it reads _"Loading screenings that expire soon…"_. When
nothing is due, it reads _"No screenings expire in the next 60 days."_

**What is not listed:**

| Record                                                  | Why                                                                    |
| ------------------------------------------------------- | ---------------------------------------------------------------------- |
| Past its due date and its grace period                  | It shows as not met in the compliance list instead                     |
| No expiration date and no frequency                     | One-time screenings never expire                                       |
| Status Scheduled or Failed                              | They do not count toward compliance either                             |
| Passed, then a newer Failed record                      | The failure is the result that counts                                  |
| A requirement for a position the member no longer holds | They are not graded on it, so it is not theirs to renew _(2026-11-30)_ |

_(2026-12-22)_ The list names only the people the roster above grades. Someone
who has left the department, or a prospect who withdrew or was rejected, is not
listed, and no reminder is sent about them.

### Reminder Emails _(2026-11-10)_

<!-- video: 8fe-screening-reminder-emails-vertical.mp4 -->

> **Short:** [When a Medical Screening Falls Due](https://www.youtube.com/shorts/SM6DMFZeJv4)

<!-- /video -->

Members are emailed before one of their screenings falls due: 90, 60, 30 and 7
days before, as for certifications. A member gets only the most urgent one
reached, so a screening recorded 20 days before it is due sends the 30-day
email once, not three emails on one morning.

- The email names the requirement and the due date, nothing else. The subject
  names neither. There is no text message and no bell notice.
- _(2026-12-05)_ The email links to [The Physicals Page](#the-physicals-page)
  and lists the office posted there. It used to link to the dashboard and say
  "your medical officer can tell you how".
- The wording is the **Medical Screening Due Reminder** template under
  **Training & Certifications** in **Communications → Email Templates**. Its
  subject stays "A medical screening is due soon". Switching the template off
  stops the reminders, and the ones skipped while it was off are not sent
  later when you switch it back on.
- Only current members are reminded, and only about requirements they are
  graded on. Prospects are not emailed.
- To stop them for the whole department, disable the **Medical Screening
  Expiry** rule on the **Notification Rules** tab of **Notifications**. With
  no rule, they are on.
- A member who turns off **Training and certification reminders** in **My
  Account → Notifications** gets no screening reminders either.

### Daily Clearance Digest _(2026-12-15)_

<!-- video: 8cq-daily-clearance-digest-vertical.mp4 -->

> **Short:** [Who Is Scheduled but Not Cleared](https://www.youtube.com/shorts/YH2Oc1Hkeco)

<!-- /video -->

**Who receives it:** every current member who can view medical screening.

When your department marks seats that need medical clearance (see
[03: Scheduling](./03-scheduling.md#seats-that-need-medical-clearance-2026-12-14)),
each morning at about 06:20 the people who can view medical screening are
emailed one list: the members seated in a marked seat over the next 14 days,
today included, who will not be cleared for duty on the day of their shift.
It is the same answer the seat check and the **Medically cleared** badges
give, so a member inside a grace period is cleared and not listed.

- **What it says.** Each line names the member, the shift date and the seat.
  It never names the requirement, a result or a lapse date. The subject,
  _"Scheduled members who need medical clearance (3)"_, names nobody. The
  email links to Medical Screening.
- **Who is listed.** Current members on live seats (not declined or
  cancelled) in a marked seat. Training seats are not checked, so they are
  never listed.
- **When nothing is sent.** On a day with nobody to list. And not at all
  unless the Medical Screening module is on, the **Medical clearance**
  enforcement is **Warn** or **Block** with at least one seat ticked, the
  **Medical Clearance Digest** template is switched on, and the **Medical
  Clearance Digest** rule on the **Notification Rules** tab of
  **Notifications** is not disabled (with no rule, it is on).
- **Only by email.** There is no bell notice and no text, and no copy is kept
  in **Message History**, because the email carries a department-wide list of
  members who are not cleared.
- **Turning it off for yourself.** It counts as **Scheduling officer duties**
  under **My Account → Notifications → Emails you can turn off**.
- **Sent once a day.** A second run the same day sends nothing more; a send
  the mail server refused is tried again on the next run.

The wording is the **Medical Clearance Digest** template under **Training &
Certifications** in **Communications → Email Templates**. It cannot be
scheduled by hand, and its subject may not carry the member list. **Only
someone who can view medical screening may change a medical screening
template** (this one, the due reminder, the scheduled-screening email and the
two appointment reminders), switch it off or change its attachments. Anyone
else is refused with _"This email names members' medical screening, so only
someone who can view medical screening may change it."_ A link in one of
these templates may point only to The Logbook itself, an email address or a
phone number.

![Medical Clearance Digest email at phone width: the subject Scheduled members who need medical clearance (3), the heading Medical Clearance for Upcoming Shifts, a greeting to the recipient, three members each with a shift date and seat, and the Open Medical Screening button](./images/13-50-medical-clearance-digest-email.png)

---

## Prospect Screening

<!-- video: 21-physicals-10-applicants.mp4 -->

> **Video:** [Physicals for New Applicants](https://www.youtube.com/watch?v=Y6kTS1zxjOw)

<!-- /video -->

You can record screenings for **prospective members** before they join. This
is useful for pre-employment physicals, drug screenings and psychological
evaluations.

> **See also:** [Membership Management > Prospective Members Pipeline](./01-membership.md#prospective-members-pipeline)
> for how the pipeline works.

### Recording a Prospect Screening

It works like a member screening:

1. Open the **Records** tab.
2. Select **Add Record**.
3. Under **Record is for**, choose **Prospect**, then pick the person.
4. Fill in the other fields.
5. Select **Add Record**.

Only prospects still open in the pipeline (Active or On Hold) are listed.

If the prospect is waiting at a **Medical Screening** stage that is set to
advance automatically, a **Passed** or **Completed** result can move them on.
The stage still waits until every screening it requires has cleared.

### Prospect Compliance

Prospects appear in the department list on the **Compliance** tab, marked
**Prospect**. Select **View** to see their detail. They are graded against
every active requirement, the same as members.

### Prospect-to-Member Transition

Departments differ in when they screen. Some screen applicants before the
membership vote; others bring them in as members first and screen afterwards.
Both work:

- **Screened as a prospect.** When the prospect becomes a member, their
  screening records go with them. They count toward the new member's
  compliance from the moment of the transfer, and the prospect's history still
  shows them.
- **Screened after joining.** Record the screenings against the member, as for
  anyone else.

**What if …?**

| What happened                                     | What it means                                                                           |
| ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A prospect has no screening records               | Their detail shows 0 met out of every active requirement                                |
| A prospect is deleted or purged from the pipeline | Their screening records are deleted with them                                           |
| A prospect becomes a member                       | Their records go with them and count for the new member. Nothing needs re-recording     |
| You need pre-employment screenings                | Create one-time requirements for them and check each prospect's detail before they join |

> **Important.** Prospect screening records have the same health-information
> protections as member records, under the same permissions. Make sure
> anyone in the hiring process who needs to see them has the right permission.

---

## Realistic Example: Annual Physical Compliance

This walkthrough follows one department from creating a requirement to
handling expirations.

### Background

**Oakville Volunteer Fire Department** has 45 active members across three
stations. The Health and Safety Officer, **Captain Diane Alvarez**, needs to
track annual NFPA 1582 physicals. The department also requires a
pre-employment drug screening for every new member.

---

### Part 1: Setting Up Requirements

Captain Alvarez opens the **Requirements** tab and adds two requirements.

**Requirement 1: Annual Physical**

| Field                    | Value                                                                                                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name**                 | Annual NFPA 1582 Physical Examination                                                                                                                                 |
| **Screening Type**       | Physical Exam                                                                                                                                                         |
| **Description**          | Annual medical examination per NFPA 1582. Includes cardiac stress test for members aged 40+. Must be performed by a department-approved occupational health provider. |
| **Frequency (months)**   | 12                                                                                                                                                                    |
| **Applies to Positions** | _(blank)_                                                                                                                                                             |
| **Active**               | Ticked                                                                                                                                                                |

**Requirement 2: Pre-Employment Drug Screening**

| Field                                    | Value                                                                                  |
| ---------------------------------------- | -------------------------------------------------------------------------------------- |
| **Name**                                 | Pre-Employment Drug Screening                                                          |
| **Screening Type**                       | Drug Screening                                                                         |
| **Description**                          | 10-panel drug screening required before membership is finalized. One-time requirement. |
| **One-time requirement (not recurring)** | Ticked                                                                                 |
| **Applies to Positions**                 | _(blank)_                                                                              |
| **Active**                               | Ticked                                                                                 |

No records exist yet, so the Compliance tab shows all 45 members as **Not
compliant**.

---

### Part 2: Recording Existing Physicals

The department's occupational health provider sent a spreadsheet. It shows 38
of 45 members had their physical in the past year. Captain Alvarez enters a
record for each.

**Example record for FF Maria Torres:**

| Field                   | Value                                           |
| ----------------------- | ----------------------------------------------- |
| **Record is for**       | Member — FF Maria Torres                        |
| **Linked Requirement**  | Annual NFPA 1582 Physical Examination           |
| **Screening Type**      | Physical Exam                                   |
| **Status**              | Passed                                          |
| **Scheduled Date**      | 2026-03-10                                      |
| **Completed Date**      | 2026-03-10                                      |
| **Expiration Date**     | 2027-03-10                                      |
| **Provider / Facility** | Occupational Health Associates — Dr. Sarah Chen |
| **Result Summary**      | Cleared for full duty, no restrictions          |

Everyone still needs the drug screening too, so nobody is fully compliant yet.
The department list now shows "1 of 2 met" for 38 members and "0 of 2 met" for
the other 7. Four of the 38 have a physical expiring within 30 days, so their
rows also say "1 expiring soon".

---

### Part 3: Handling the 7 Members Without a Current Physical

Captain Alvarez sets **Show** to **Not compliant (overdue or missing)** and
selects **View** on each row. Seven members have no current physical:

1. **FF James Kowalski**: physical expired 2026-04-15.
2. **FF/EMT Priya Patel**: physical expired 2026-05-12.
3. **Lt. Mike Chen**: no physical on record.
4. **FF Rosa Martinez**: physical expired 2026-05-20, 38 days ago.
5. **FF David Kim**: no physical on record (joined 2026-06-01).
6. **FF/Paramedic Amy Larson**: on leave; physical expired 2026-02-01.
7. **Probie Chris Washington**: probationary; no physical on record.

What she does:

- **Kowalski and Patel:** books physicals for next week, with **Scheduled**
  records.
- **Lt. Chen:** his physical was done by a different provider. She enters it
  as **Passed**.
- **Martinez:** the requirement's grace period is 30 days, and her physical
  expired 38 days ago, so the grace period has run out and Martinez reads
  **Expired**. (Had it expired 26 days ago, she would still count as compliant,
  reading **Past due — grace period until** the 30th day, and would not be in
  this list.) Captain Alvarez books her physical for the following week.
- **Kim and Washington:** books their first department physicals.
- **Larson:** on leave. The physical will be needed when she returns to duty.

---

### Part 4: Tracking a Prospect

A candidate, **Alex Rivera**, is in the membership pipeline. Captain Alvarez
records his pre-employment drug screening before the committee votes.

1. Opens the **Records** tab.
2. Selects **Add Record**.
3. Under **Record is for**, chooses **Prospect** and selects **Alex Rivera**.
4. Chooses **Pre-Employment Drug Screening** as the linked requirement, which
   sets the type to **Drug Screening**.
5. Sets **Status** to **Waiting on the Doctor** (lab results expected in 3 days).
6. Enters **Scheduled Date** 2026-06-25 and **Provider / Facility**
   "QuickScreen Labs".
7. Selects **Add Record**.

Three days later the results arrive. She edits the record:

- **Status:** Passed.
- **Completed Date:** 2026-06-25.
- **Result Summary:** "10-panel negative, all clear".
- **Expiration Date:** left blank (one-time screening).

On the Compliance tab, Alex's detail shows "1 of 2 requirements met". The
committee can see the pre-employment screening is done.

When Alex becomes a member, the drug screening goes with the new member
account. Captain Alvarez does not record it again.

---

### Part 5: Monitoring Expirations Over Time

Two months later (August 2026), Captain Alvarez checks the Compliance tab. The
expiring list shows:

| Member          | Screening     | Expires    | Days left | Colour |
| --------------- | ------------- | ---------- | --------- | ------ |
| FF Sarah Odom   | Physical Exam | 2026-08-30 | 3         | Red    |
| EMT Tom Bradley | Physical Exam | 2026-09-05 | 9         | Amber  |
| FF Carlos Reyes | Physical Exam | 2026-09-18 | 22        | Amber  |
| Lt. Lisa Park   | Physical Exam | 2026-10-15 | 49        | Blue   |

She calls FF Odom at once and books her physical. She sends a reminder to
everyone expiring in September.

---

### Key Takeaways from This Example

1. **Requirements drive compliance.** Set them once; The Logbook grades
   everyone.
2. **Renew before the expiration date.** The grace period keeps a member
   compliant for a while after it, but they show as past due meanwhile, and
   are not compliant the day after it ends.
3. **One-time requirements suit pre-employment checks.** One qualifying record
   with no expiration date satisfies them.
4. **Prospects can be screened before they join.** Their records go with them
   when they become members, so nothing needs re-recording.
5. **Use the 60-day list.** Colour-coded warnings give you time to book
   renewals before anyone falls behind.

---

## Troubleshooting

| Problem                                                | What to do                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Medical Screening is not in the menu                   | An administrator must turn it on under **Organization Settings → Modules → Additional Modules**. Your role also needs to view member medical screenings                                                                                                                                                                                        |
| You get a permission message when viewing records      | Your role needs **View member medical screenings**. Ask your administrator                                                                                                                                                                                                                                                                     |
| You get a permission message when adding or editing    | Your role needs **Manage member medical screenings**. Ask your administrator                                                                                                                                                                                                                                                                   |
| A member shows not compliant but has a passing record  | Check the record's expiration date and the requirement's grace period; both may have passed. Check the status is Passed, Completed or Waived, and that the record is linked to the requirement                                                                                                                                                 |
| A record carries **Not linked to a requirement**       | It counts toward nothing. Edit it and choose its **Linked Requirement**                                                                                                                                                                                                                                                                        |
| A member shows past due but compliant                  | Expected inside the grace period. See [Grace Period](#grace-period)                                                                                                                                                                                                                                                                            |
| A member is not graded on a requirement                | Check the requirement's **Applies to Positions**: it applies only to members who hold one of the positions listed. See [Role-Based Requirements](#role-based-requirements)                                                                                                                                                                     |
| The counts do not match your own count                 | Check which requirements are **Active**. A member is graded only on the active requirements that apply to their positions; prospects are graded on all of them                                                                                                                                                                                 |
| The expiring list is empty                             | Nothing Passed, Completed or Waived expires or falls due in the next 60 days, and nothing is in its grace period                                                                                                                                                                                                                               |
| A record still says Passed after it expired            | Expected. The status does not change by itself. Add a new record with the new result and expiration date                                                                                                                                                                                                                                       |
| A drug screening counts as compliant for ever          | Expected for a one-time requirement with no expiration date. To require re-testing, give the requirement a frequency                                                                                                                                                                                                                           |
| A new member's prospect screenings do not count        | They move to the member at conversion. Check each one is linked to a requirement: a record with **Not linked to a requirement** counts toward nothing                                                                                                                                                                                          |
| The Add Record button stays grey                       | Choose **Member** or **Prospect** and pick a person first                                                                                                                                                                                                                                                                                      |
| A row reads **Not linked to a member or prospect**     | Re-enter the record for the right person, then delete the unlinked one                                                                                                                                                                                                                                                                         |
| The data looks out of date                             | Compliance is worked out each time you open it. Refresh the page                                                                                                                                                                                                                                                                               |
| A member was not emailed when you scheduled them       | Check the date is today or later, and the member has an email address and has not turned off **Training and certification reminders**. Saving a record that was already scheduled for that date sends nothing; see [the scheduling email](#the-email-a-member-gets-when-you-schedule-a-screening)                                              |
| A member was not emailed after you changed only a note | Expected. Only a new date, a new time or a change to **Scheduled** sends the email. To skip one on purpose, clear **Email the member a confirmation**                                                                                                                                                                                          |
| A member got no reminder the day before                | The confirmation went out less than 24 hours earlier (since 2026-12-07 they are reminded on the morning instead), or the member has turned off **Training and certification reminders**, or the **Medical Screening Appointment Reminder** template is switched off                                                                            |
| A member got no reminder on the day                    | Expected when they got the day-before one, booked that same day, or the appointment time had passed before that morning's reminders went out (from 06:00). Otherwise check **Training and certification reminders** and the **Medical Screening Day-Of Reminder** template. See [The reminder on the day](#the-reminder-on-the-day-2026-12-07) |
| A member does not see **Your physicals**               | No active requirement applies to them. Check the requirement's **Applies to Positions**. Under **Determination only** _(2026-12-14)_, no requirement marked **Required for duty** applies to them                                                                                                                                              |
| A member is compliant but reads not cleared for duty   | _(2026-12-14)_ Their latest record for a **Required for duty** requirement is one they marked done themselves. Check it, then edit and save it; it then clears them. See [Required for Duty](#required-for-duty-2026-12-14)                                                                                                                    |
| No member is told whether they are cleared for duty    | _(2026-12-14)_ No active requirement is marked **Required for duty**, or none applies to their positions. Mark the requirements that decide clearance                                                                                                                                                                                          |
| A component in **Start from a standard** is greyed out | It is already added as a requirement. Edit that requirement instead, or delete it to add the component again                                                                                                                                                                                                                                   |
| A member cannot book or mark done their own physical   | _(2026-12-14)_ The department shows members only the determination. Book and record it for them, or change **What members see about their own screenings** on the **Info Page** tab                                                                                                                                                            |
| **Claim the time as admin hours** is not offered       | **Credit physicals to** on the **Info Page** tab is empty or names a deactivated category. Choose an active one                                                                                                                                                                                                                                |
| A member's claimed physical hours are refused          | The admin-hours rules apply: the times may overlap another entry, run past 24 hours or lie in the future, and they must fall on the day it was done. Mark it done without the time, then log the hours separately                                                                                                                              |
| An applicant got no reminder the day before            | The confirmation went out less than 24 hours earlier, the application has no email address, the applicant has left the pipeline (withdrawn, rejected or inactive), or the **Medical Screening Appointment Reminder** template is switched off. Applicants are reminded from 2026-12-07                                                         |
| The calendar invite has the wrong time                 | The time is your department's local time. Check the record's **Appointment time**, correct it and save; the member gets a new email with the moved event                                                                                                                                                                                       |
| An applicant was not emailed when you scheduled them   | Check the date is today or later, the application has an email address, and the applicant is still in the pipeline (active, on hold or approved). See [The email an applicant gets](#the-email-an-applicant-gets-2026-12-05)                                                                                                                   |
| An applicant's link says **Link No Longer Active**     | It is more than 90 days old, or the applicant has left the pipeline, or the module is off. Reschedule their screening to send a fresh email, or give them the directions yourself                                                                                                                                                              |
| An applicant's physicals page shows no forms           | The **Medical Screening** folder is restricted. Applicants see the forms only while **Who can open it** is **Organization** with no permission picked. See [Adding the forms](#adding-the-forms)                                                                                                                                               |
| A tab says "Failed to load …"                          | _(2026-12-05)_ That list (records, requirements, compliance or expiring screenings) could not be loaded; the other tabs are unaffected. Refresh the page. Before, a failed load could show an empty list beside the error                                                                                                                      |
| The scheduling email has no office or address          | Nothing is filled in under **Where physicals take place** on the **Info Page** tab. Fill it in; later emails include it                                                                                                                                                                                                                        |
| The Physicals page shows no Forms section              | The **Medical Screening** folder in Documents is empty or missing, or the member's role cannot open Documents. See [Adding the forms](#adding-the-forms)                                                                                                                                                                                       |
| Physicals is not in a member's menu                    | The Medical Screening module is off. It needs no permission beyond signing in                                                                                                                                                                                                                                                                  |
| A record has no **Visit cost** box                     | Its status is **Scheduled** or **Waived**, it has no **Completed Date**, or that date is after today. Save the record with the date it was done; the box appears on or after that day. See [What Each Visit Cost](#what-each-visit-cost)                                                                                                       |
| A visit's cost went back to the price, or disappeared  | The record was set back to **Scheduled** or **Waived**, which removes its cost and your figure with it, or it was linked to another requirement, which takes that requirement's price. Set the figure again                                                                                                                                    |

---

## If You Learned an Older Version

If you are following older notes or an SOP, these things work differently.

- **Deleting a requirement keeps its records.** In older versions, deleting a
  requirement also deleted every screening record filed under it. Records lost
  that way cannot be recovered from The Logbook; restore them from a backup if
  they matter.
- **Every record names a person.** Records entered before the **Record is
  for** choice existed may belong to nobody. They read **Not linked to a member
  or prospect** and count for nobody. Re-enter them for the right person and
  delete the unlinked copy.
- **The grace period is applied** _(2026-11-04)_. Until 2026-11-04 it was
  saved but not used, and a member was not compliant the day after expiry.
  Now a member stays compliant through the grace period; see
  [Grace Period](#grace-period).
- **A record counts only toward its linked requirement** _(2026-11-04)_. It
  used to count toward every requirement of its screening type. The upgrade
  linked each unlinked record to its department's one requirement of that
  type. Where two or more requirements share a type, it could not choose, and
  left the record unlinked, so it stopped counting. Look for **Not linked to a
  requirement** on the Records tab and link each one from its Edit dialog.
- **Provider, result summary and notes need the clinical-detail permission**
  _(2026-11-04)_. Viewing screenings used to show them to every role that
  could view; see [Permissions](#permissions).
- **Applies to Roles was described as working, and now does.** It is renamed
  **Applies to Positions** and limits a requirement to the members who hold one
  of the positions listed; see
  [Role-Based Requirements](#role-based-requirements).
- **Button names:** **Add Requirement**, **Add Record** and **Save Changes**
  (not Create and Update); the delete buttons read **Delete Requirement** and
  **Delete Record**.
- **Expiry follows your department's date.** A screening no longer reads as
  expired a few hours early in the evening.
- **A record with no expiration date now falls due by frequency.** It used to
  count as met for good, whatever the requirement's frequency. It now falls
  due that many months after its Completed Date, so a member whose only such
  record is older than the frequency now reads not compliant. Add a new record
  when they are screened again.
- **Waivers about to run out are listed.** The expiring list used to leave
  waived records out, even though the count above the tabs included them.
- **View-only roles no longer see Add, Edit or Delete** _(2026-11-20)_. Those
  buttons used to appear for every role that could view, and the save was
  refused. Ask for the **manage** permission if you need them.
- **Members are emailed before a screening falls due** _(2026-11-10)_. There
  were no screening reminders before; see
  [Reminder Emails](#reminder-emails-2026-11-10).
- **Scheduling a member's screening emails them** _(2026-12-02)_. Saving a
  record as **Scheduled** for today or later used to send nothing. See
  [The Email a Member Gets When You Schedule a Screening](#the-email-a-member-gets-when-you-schedule-a-screening).
- **There is a fourth tab, Info Page, and a Physicals page for every member**
  _(2026-12-02)_. Where to go, how to book and the forms used to live
  outside The Logbook; see [The Physicals Page](#the-physicals-page).
- **Scheduling a prospect's screening emails the applicant** _(2026-12-05)_.
  Older notes say a prospect's record sends nothing. The email links to the
  applicant's own copy of the Physicals page; see
  [The email an applicant gets](#the-email-an-applicant-gets-2026-12-05).
- **Moving an appointment back to an earlier date emails again**
  _(2026-12-05)_. It used to send nothing when that date had been confirmed
  once before.
- **Appointments can have a time, and the email carries a calendar invite**
  _(2026-12-05)_. See [Recording a Screening](#recording-a-screening).
- **You can skip the confirmation**, and **members are reminded the day
  before** _(2026-12-05)_. **Applicants are reminded too** _(2026-12-07)_. See
  [The reminder the day before](#the-reminder-the-day-before-2026-12-05).
- **The due-soon reminder is an editable template that links to the
  Physicals page** _(2026-12-05)_. It used to be fixed wording that linked to
  the dashboard.
- **The Physicals page instructions and answers can be formatted**
  _(2026-12-05)_. They used to be plain text.
- **Requirements can be marked Required for duty, and members can be cleared
  for duty** _(2026-12-14)_. Before, no screening decided whether a member
  could ride. Existing requirements start unmarked. See
  [Required for Duty](#required-for-duty-2026-12-14); Scheduling can now
  refuse a seat to a member who is not cleared.
- **What members see of their own screenings is a setting** _(2026-12-14)_.
  The default, **Requirements and due dates**, is what every member saw
  before. See
  [What Members See of Their Own Screenings](#what-members-see-of-their-own-screenings-2026-12-14).

---

**Previous:** [Grants & Fundraising](./12-grants-fundraising.md) | **Next:** [Elections & Voting](./14-elections.md)
