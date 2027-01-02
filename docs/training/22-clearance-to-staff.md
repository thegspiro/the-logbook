# Clearance to Staff

Whether a member may take a crew seat on a shift is one question. Whether they
are a member is another. The Logbook keeps the two apart: a member who can't
ride today is **not cleared to staff**, and everything else about their
membership carries on.

## Lesson at a Glance

|                     |                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Who this is for** | The officers who decide who may staff, and whoever sets the rules up. Members need one section                                                                                              |
| **What you need**   | **Confirm whether a member is cleared to staff**. The Chief, Deputy Chief and Assistant Chief have it. The settings also open to anyone who can manage members or the department's settings |
| **Essential path**  | Members: 3 minutes. Officers: about 20 minutes                                                                                                                                              |
| **Full guide**      | About 40 minutes                                                                                                                                                                            |
| **Last verified**   | 2026-12-29                                                                                                                                                                                  |
| **Owner**           | Your department's Chief                                                                                                                                                                     |

**Members:** read [What the Member Sees](#what-the-member-sees).

---

## Table of Contents

1. [What Cleared Means](#what-cleared-means)
2. [First Setup](#first-setup)
3. [Changing a Setting Later](#changing-a-setting-later)
4. [Example: A Small Volunteer Company](#example-a-small-volunteer-company)
5. [Example: A Department Using Finance and Medical Screening](#example-a-department-using-finance-and-medical-screening)
6. [Deciding About a Member](#deciding-about-a-member)
7. [Recruit School](#recruit-school)
8. [Senior and Life](#senior-and-life)
9. [What the Member Sees](#what-the-member-sees)
10. [Common Questions](#common-questions)
11. [Where the Details Are](#where-the-details-are)

---

## What Cleared Means

A cleared member can take any seat their rank and qualifications allow. A member
who is not cleared can't take a crew seat. They still sign in, sign up for
classes, vote and get messages. There are four reasons:

| Reason                    | Example                               | Who starts it                                          | Who ends it                              |
| ------------------------- | ------------------------------------- | ------------------------------------------------------ | ---------------------------------------- |
| **Still in training**     | A recruit who has not finished school | The app, for a new probationary member                 | A chosen training program, or an officer |
| **Out of compliance**     | CPR has lapsed                        | An officer. The app may propose it, after warning them | An officer                               |
| **An officer's decision** | Under review after an incident        | An officer                                             | An officer                               |
| **On a leave of absence** | Away for the summer                   | The leave's first day                                  | The day after the leave ends             |

A member can have more than one, and is cleared when none is left. Only
operational members have a clearance. Administrative and social members never
staff a shift, though either can ride in a parade.

This replaces the old **Inactive** and **On Leave** statuses, which also locked
the member out of the app.

**Which one do I want?**

| The member                                  | Do this                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------- |
| Can't ride for now, but is still one of you | Mark them **not cleared**                                               |
| Is away between two dates                   | Record a [leave of absence](./01-membership.md#leave-of-absence)        |
| Must stay away from the department          | Change their status to **Suspended**                                    |
| Is a member who has stopped riding for good | Tick [No longer rides](./01-membership.md#members-who-no-longer-ride)   |
| Is a Life member who has moved away         | Mark them [Retired](./01-membership.md#retired-life-members-2026-12-29) |
| Has left                                    | Change their status to one of the two **Dropped** choices               |

## First Setup

<!-- video: 04-chief-24-clearance-settings.mp4 -->
<!-- /video -->

Allow 20 minutes with the Chief and whoever knows your bylaws. Open **Members
Admin → Settings → Clearance to Staff**. Every change saves by itself.

1. **Decide what each reason stops.** Crew seats are always stopped. Under
   **What a member who is not cleared cannot do**, choose whether a reason also
   stops training seats, events, reimbursement requests or store orders. The
   starting choices suit most departments: a recruit may ride as a trainee, and
   a member who is out of compliance may not.
2. **Decide what counts.** Under **What counts against clearance**, every lapse
   starts off. Turn on the ones your bylaws already treat as a reason to stand
   down. Start with one or two.
3. **Set the warning and the grace period for each.** The warning is how long
   before the lapse the member hears about it. The grace period is how long
   after it they have to fix it.
4. **Set the shortest notice anyone gets.** It protects members whose lapse is
   already old on the day you turn it on.
5. **Choose the recruit programs.** See [Recruit School](#recruit-school).
6. **Check who can decide.** Nobody can decide about themselves, so at least two
   people need the permission. Add it to a position under **Role Management**.
   Holding it requires two-factor sign-in.

> **Tell your members first.** The day after you turn on a lapse, everyone near
> or over the limit is emailed. A message from the Chief beforehand saves a lot
> of phone calls.

## Changing a Setting Later

Open the same page and change it. What it does to members already in the
process:

| You                        | A member already not cleared                                             | A member already warned                                                                    | A member waiting for an officer     |
| -------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ----------------------------------- |
| Turn a lapse off           | Stays not cleared until an officer clears them                           | The warning is withdrawn with the next daily check                                         | Withdrawn with the next daily check |
| Shorten a grace period     | No change                                                                | They keep the date they were given                                                         | No change                           |
| Lengthen a grace period    | No change                                                                | They get the later date with the next daily check, unless the lapse has no date of its own | An officer still decides            |
| Change what a reason stops | Applies at once                                                          | No change                                                                                  | No change                           |
| Untick a recruit program   | Stays in training until another ticked program or an officer clears them | No change                                                                                  | No change                           |

Nothing already taken away is given back, and nothing already granted is taken
back: seats, RSVPs and orders a member has are kept. Each change to the settings
is in the audit log with who made it.

## Example: A Small Volunteer Company

Pine Hollow has 24 members, no Finance module and no medical records in The
Logbook. Its bylaws say riders need a current CPR card and must make a third of
the meetings.

| Setting                                           | Their choice                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------ |
| **A certification expires**                       | On, for CPR. Warned 60 days before, 14 days' grace                             |
| **Meeting attendance is too low**                 | On. Lowest attendance 33% over 12 months, 30 days' grace                       |
| Everything else                                   | Off. Dues are not shown, because Finance is off                                |
| **Stop training seats** for out of compliance     | Off. They want the member riding along while they catch up                     |
| **Shortest notice anyone gets**                   | 30 days                                                                        |
| **Clear a member as soon as everything is fixed** | On. The Chief is one person and does not want to press a button for every card |

In March, Dana's card has 60 days left. Dana gets an email with the date. The
class is in May, a week after the card runs out. That is inside the 14 days, so
Dana is never marked not cleared and the Chief is never asked.

Lou forgets. When the 14 days are up, the Chief is emailed and finds Lou under
**Waiting for an officer**, selects **Mark not cleared**, and Lou is emailed why
and taken off two shifts. Lou rides as a trainee in the meantime. When the new
card is recorded, Lou is cleared by the next check and emailed, because Pine
Hollow turned that on.

## Example: A Department Using Finance and Medical Screening

Harbor County has 140 members and uses every module. Its bylaws ask for a yearly
physical, CPR, 36 training hours a year and paid dues.

| Setting                                               | Their choice                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **A physical or screening is overdue**                | On. Warned 90 days before. The grace period is the one on each screening requirement |
| **A certification expires**                           | On, for CPR and EMT. 90 days before, no grace: a lapsed card can't ride              |
| **Training is behind**                                | On, for the yearly hours. 30 days before, 30 days' grace                             |
| **Dues are unpaid**                                   | On. 7 days before, 60 days' grace                                                    |
| **Stop training seats** for out of compliance         | On                                                                                   |
| **Stop reimbursement requests** for out of compliance | On                                                                                   |
| **Clear a member as soon as everything is fixed**     | Off. The Deputy Chief confirms each return                                           |

Kim's physical and dues have both run out. The Deputy Chief confirms both. Kim
has the physical on Monday; the Deputy is not asked yet, because dues are still
owed, and Kim is told what is left. Kim pays on Thursday. Now nothing holds Kim,
so the Deputy gets a nudge, selects **This is resolved** for each, and Kim is
cleared.

An officer who can see clearance but not medical screening reads "A department
requirement" in place of the physical.

## Deciding About a Member

<!-- video: 04-chief-25-clearance-decide.mp4 -->
<!-- /video -->

Open **Members → Clearance to Staff** and work down **Waiting for an officer**:

1. Read what lapsed and when they were told.
2. Select **Mark not cleared** to put it into effect, or **Keep them cleared**
   with a note if there is a good reason.
3. For a member the email did not reach, tell them, then select **I told them
   myself**. Their time to fix it starts that day.
4. When they fix it, they come back to this list. Select **This is resolved**.

To mark someone for a reason the app does not watch, use **Mark not cleared**
under **Cleared to staff** on their profile. Your message is emailed as you
write it, so say what is wrong and what would put it right.

A Life member brought back from **Retired** also starts not cleared, and can be
cleared only once they meet every requirement.

## Recruit School

<!-- video: 05-officer-07-recruit-clearance.mp4 -->

> **Video:** [Clear Recruits When They Finish School](https://www.youtube.com/watch?v=sONOYkwfaGQ)

<!-- /video -->

Set it up once, and finishing school clears the recruit:

1. Build the school as a training program, with every class and skill it takes.
   See [Training programs](./02-training.md).
2. On **Members Admin → Settings → Clearance to Staff**, under **Members in
   training**, tick it.
3. Enroll each new member as usual. They start not cleared, with **Still in
   training**, and can take training seats.

The moment they complete the program, the reason ends and they are emailed. If
you run two schools, tick both; either one is enough. Do not tick a driver
program: a driver trainee already staffs.

## Senior and Life

<!-- video: 04-chief-26-senior-life.mp4 -->
<!-- /video -->

These are membership tiers, not clearances. A Life member who rides needs to be
cleared like anyone else. What it takes to reach them is set under **Members
Admin → Settings → Membership Tiers**: years, total hours, total calls, and
whether a member needs all of them or any one. An officer confirms each member
on both to start with. See
[Membership Tiers](./01-membership.md#membership-tiers).

## What the Member Sees

<!-- video: 8ku-why-am-i-not-cleared-vertical.mp4 -->

> **Short:** [Why Am I Not Cleared to Staff?](https://www.youtube.com/shorts/d7_0JM1DXoY)

<!-- /video -->

- **An email for every change,** with the reason and what to do next. It can't
  be switched off.
- **Your profile** shows **Cleared to staff** or **Not cleared to staff**, why,
  what it stops, and what you have been warned about with the date to fix it by.
- **Other members** see only "Not cleared to staff". They never see why. The
  officers who confirm clearance and those who manage members do.
- **What still works:** signing in, classes, meetings, ballots and messages,
  except anything your profile lists as stopped.

To get cleared, do what the message asks. When it is recorded, the officers are
told by themselves. You do not need to ask.

## Common Questions

**I renewed my card. Why am I still not cleared?**
Your department confirms each return unless it has turned on **Clear a member as
soon as everything is fixed**. Check too that the new card is on your training
record, because the app goes by the record.

**I was taken off my shifts. Do I get them back?**
No. Someone else may have the seat. Sign up again once you are cleared.
Standing shifts start seating you again by themselves.

**Can someone who is not cleared come to a drill or a meeting?**
Yes. Training is never stopped. Other events are stopped only if your department
turned that on, and an officer can still check the member in.

**Can an officer put someone who is not cleared on a shift just this once?**
Not in a crew seat. Clear them first, or give them a training seat if your
department allows it for that reason.

**The Chief's own card has lapsed. Who decides?**
Anyone else with the permission. If nobody else has it, give it to a second
officer.

**Someone has two reasons. Which one counts?**
Both. Anything either one stops is stopped, and both have to end.

**Can I see who was not cleared, and when?**
Each member's profile keeps the history for those who may see it. The audit log
records each change without the reason.

**A member was wrongly warned.**
Correct the record the warning came from. It is withdrawn with the next daily
check. If they were already put forward, select **Keep them cleared**.

## Where the Details Are

| For                                      | See                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| Every reason, and how it starts and ends | [Cleared to Staff](./01-membership.md#cleared-to-staff-2026-12-27)                           |
| Each lapse, with its starting numbers    | [What Counts Against Clearance](./01-membership.md#what-counts-against-clearance-2026-12-27) |
| The three lists officers work from       | [Deciding Who Is Cleared](./01-membership.md#deciding-who-is-cleared-2026-12-27)             |
| Each switch, and what it stops           | [What Each Reason Stops](./01-membership.md#what-each-reason-stops-2026-12-27)               |
| Recruits, imports and driver trainees    | [Members in Training](./01-membership.md#members-in-training-2026-12-27)                     |
| What Suspended stops                     | [What a Suspension Blocks](./01-membership.md#what-a-suspension-blocks-2026-12-16)           |
