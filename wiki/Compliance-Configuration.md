# Compliance Configuration

<!-- video: 16-compliance-02-configure.mp4 -->
<!-- /video -->

How a department decides what "compliant" means: the thresholds that turn a
member's met/total tally into a standing, the profiles that grade different
groups differently, the member emails, and the scheduled compliance reports.

> The full reference is [docs/COMPLIANCE_CONFIG.md](https://github.com/thegspiro/the-logbook/blob/main/docs/COMPLIANCE_CONFIG.md).

What the standings mean, how each requirement type is counted, waivers and
grandfathering are on [Compliance](Module-Compliance). This page is only the
settings screen behind them.

---

## Where it lives

`/training/compliance-config` — the **Configure** button on the Compliance
Officer dashboard opens it. The Training module must be enabled.

| To                                                        | You need                                                         |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| Open the screen and read the settings                     | `compliance.manage`, or `settings.manage` plus `training.manage` |
| Save thresholds, notifications, profiles and the schedule | `compliance.manage` or `settings.manage`                         |
| Generate a report on demand, open a stored report         | `training.manage`                                                |
| List stored reports                                       | `training.manage` or `reports.view`                              |
| Delete a stored report                                    | `settings.manage` or `reports.manage`                            |

`compliance.manage` is deliberately enough on its own: compliance officers and
elected officers own the member-requirement rules but rarely hold
`settings.manage`.

The screen has four tabs, each addressable with `?tab=`:

| Tab            | `?tab=`      | Holds                                                              |
| -------------- | ------------ | ------------------------------------------------------------------ |
| Thresholds     | `thresholds` | Threshold type and values, evaluation period, member notifications |
| Profiles       | `profiles`   | Per-group requirement lists and threshold overrides                |
| Auto Reports   | `schedule`   | Frequency, day of month and recipients                             |
| Report History | `reports`    | Generate a report now; stored reports                              |

### A department that has never saved anything

Until the Thresholds tab is saved once, there is no configuration row and every
screen grades with the built-in defaults: percentage-based, compliant at 100%,
at risk from 75%, current month counted, no profiles, no member emails, no
scheduled reports. **Profiles cannot be created until the thresholds have been
saved** — the Profiles tab says so.

---

## Thresholds

| Setting           | Default    | Range    | Effect                                                                      |
| ----------------- | ---------- | -------- | --------------------------------------------------------------------------- |
| Threshold Type    | Percentage | —        | Percentage Based, or All Requirements Must Be Met                           |
| Compliant         | 100        | 0–100    | At or above this percentage of graded requirements: **compliant**           |
| At-Risk           | 75         | 0–100    | At or above this, below Compliant: **at risk**; below it: **non-compliant** |
| Evaluation Period | Counted    | on / off | Whether the in-progress month counts — see below                            |
| Months on leave   | Full month | 3 rules  | How a month partly on leave reduces an hours, shift or call target          |

**At-Risk may not be higher than Compliant.** The save is refused with the
server's reason — "at_risk_threshold must be less than or equal to
compliant_threshold" — rather than a generic failure. Since 2026-11-30 the
check is made against the values that will be stored, so a change to one of
the two (through the API, or a profile override) cannot invert the pair
either. Since 2026-12-10 a department save is also checked against every
profile that overrides only one half: lowering **Compliant** under a profile's
own **At-Risk** override, or raising **At-Risk** over its own **Compliant**
override, is refused with a reason naming the profile. Change that profile's
override first. A profile overriding both halves is not affected, and only an
inversion the save itself causes is refused: a profile already inverted
blocks no other change.

**All Requirements Must Be Met** makes a member compliant only when every
requirement that grades them is met. The screen then hides the two percentage
boxes and its preview reads "Non-Compliant: < 100%", but the server still
applies the stored At-Risk value below 100%: a member at 80% with At-Risk at 75
reads **at risk**, not non-compliant. Set At-Risk under the Percentage type
first if you want a different floor.

A member nothing grades — no requirement applies, a profile selects none, or
every one is still in its catch-up period — is **not applicable**: shown as
N/A and left out of every department percentage, never counted as 100%.

### Grace Period — not in effect

The **Grace Period (days)** box is saved but no compliance calculation reads
it, and the screen labels it "Not in effect yet". Setting it does not extend
any deadline.

### Evaluation Period

Departments that drill late in the month would otherwise see members flagged
mid-month for a drill that has not happened yet.

| Checkbox "Count the current (in-progress) month…" | Compliance is judged as of          |
| ------------------------------------------------- | ----------------------------------- |
| On (default)                                      | Today, in the department's timezone |
| Off                                               | The last day of the previous month  |

This is the department default. Each requirement can override it in the
requirement editor (Training Administration requirements page, or the Requirements tab
on `/training/programs`): **Use department default**, include, or exclude.
Registry-imported requirements are read-only there.

### Training done in an excluded month

<!-- video: 8ct-excluded-month-training-vertical.mp4 -->
<!-- /video -->

With the current month left out, by the checkbox above or by one
requirement's own setting, the department chooses what happens to training
dated in that month (owner decision 2026-12-14):

| Option                                 | Training, shifts, sessions and tests dated this month                    |
| -------------------------------------- | ------------------------------------------------------------------------ |
| Waits until the month closes (default) | Do not count until the month is over; everything stops at last month-end |
| Counts now                             | Count as soon as they are recorded. Only the deadline moves back         |

Every kind of credit follows the same choice. Before 2026-12-15 they did not
agree: a training record dated this month waited for the month to close while
a shift, an evaluation or a session attended this month counted at once. Anything dated after today never counts, whichever option
is chosen, so a record entered with a future date cannot meet a requirement
early.

With **Counts now**, a rolling requirement ("72 hours in any 12 months")
counts this month's training too: its window still starts where it did, and
its end moves from last month-end to today. A calendar period does not
stretch. A monthly requirement graded for November does not take December's
training, because that training belongs to December.

A session missed this month is charged only when the month closes, under
either option. With **Counts now**, a session the member attended this month
counts at once, so attending can only help.

The **"expiring soon"** warning for certifications ignores this setting and
always looks ahead from the department's actual date, so turning the current
month off never hides a card that is about to lapse.

### Notifications

Both are emailed by the daily `compliance_member_notices` task, judged exactly
as the Training dashboard judges the member (profiles, thresholds, waivers and
catch-up periods included). Neither sends a text message.

| Setting                                       | Default     | What the member receives                                                                                                                                                          |
| --------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Notify members when they become non-compliant | Off         | One email listing what is unmet. Not repeated while the same items stay unmet; sent again if a further requirement, or a new period, falls short. At-risk members are not sent it |
| Reminder Days Before Deadline                 | `30, 14, 7` | A reminder that many days before an unmet requirement's deadline. Each value 0–30; empty sends no reminders                                                                       |

A **rolling** requirement ("72 hours in any 12 months") has no deadline: it is
met or short on every day. It gets no reminder (a catch-up deadline aside), and
the non-compliance notice lists it once, not again each day while it stays
short (fixed 2026-11-21; it used to send both emails daily). Since 2026-11-23
it is listed **once per lapse**: the daily task remembers the last date the
member met it, so a member who catches up and later falls short again is
notified again. Those dates start with the first run after the upgrade; a
member already told before then is not re-emailed until they have met it and
lapsed once more.

A member who has turned training reminders off in their own email settings is
not sent either, unless the department made that email kind required.

### Monthly training emails

<!-- video: 16-compliance-05-monthly-emails.mp4 -->
<!-- /video -->

Three emails sent on the 1st for the month before, each graded as of the last
day of that month, the way the compliance matrix would grade it on that date.
Each is off until switched on in this section and saved.

| Email                   | Sent to                                                    | What it holds                                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Member summary          | Every graded member, compliant or not                      | Each requirement and its status, hours and sessions logged in the month, and certificates expiring within the look-ahead (90 days unless changed)                                                                                              |
| Training officer report | Current holders of the chosen positions (Training Officer) | Members out of compliance, each unmet requirement and since when; periodic requirements missed this month by members still in compliance overall; certificates expiring before the next report; who came back into compliance since last month |
| Chief's escalation      | Current holders of the chosen positions (Chief)            | Members past a requirement's escalation limit, members who will pass it before the next report, and periodic requirements missed this period. Not sent in a quiet month                                                                        |

**The send window is the first seven days of the month.** The daily
`monthly_training_emails` task sends on the 1st; a send the mail server
refused is retried the next day, up to the 7th. Each email goes to each person
at most once per month, and a member holding two of the chosen positions gets
one copy.

**The member summary's standing line** reads "_n_ of _m_ requirements met",
or, when every requirement that applies is still in its catch-up period or has
had no session held, "None of your requirements are graded yet" _(2026-12-12,
#5194; before, "0 of 0 requirements met")_. A lapse gets a **Needs your
attention** callout; a periodic window that closed unmet gets a **Missed last
period** callout naming the requirement and the day its window ended.

**Escalation limits are set on each requirement**, in its edit form: "Tell the
chief after this many days out of compliance". Blank never escalates; 0
escalates at the next month end. Days are counted from the day the lapse
began: a certificate's expiry date, the day after a rolling requirement was
last met, a passed catch-up deadline, or otherwise the first month end the
requirement was seen unmet. That last date starts again after any month in
which the lapse is not reported (met, or the requirement not applying), so a
later lapse is not dated from an earlier one. A periodic requirement whose window ended unmet
during the month (an annual hours total, say, or a custom period ending on the
15th) is listed once as missed, with the hours reached, and no day count; it
is not listed again in later months. The grace period is not applied, matching
the matrix.

**A deleted position** stays in the recipient list until it is changed, and
emails nobody meanwhile; saving other settings is not blocked by it. When none
of an email's chosen positions has a current holder with an email address, its
card says so, and each month's send logs a warning for that email.

**Required.** Ticking "Required" means recipients cannot turn that email off
in their own settings. Like the rest of the section it takes effect when you
press Save Configuration, and it needs settings access; for anyone else the
box is read-only. Switching the chief's escalation on makes it required.

**Send me a preview** emails you this month's version of that email, marked
"[Preview]", from the saved settings. It records nothing, so the real send
still goes out. The officer report and chief's escalation list members'
compliance by name, so previewing either also needs training management
access, the same as the compliance matrix. Each person may send twenty
previews an hour, counted once however many networks they use.

---

## Profiles

A profile grades one group of members differently from the rest of the
department.

| Field                                  | Effect                                                                                                                                                                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Profile Name, Description              | Labels only (name up to 100 characters)                                                                                                                                                                                                                                |
| Priority                               | **Higher number wins** when a member matches more than one profile; on a tie the older profile wins, and the editor warns                                                                                                                                              |
| Applies to Membership Types            | `active`, `probationary`, `administrative`, `life`, `retired`, `honorary`, `associate`, `junior`; none ticked matches every type                                                                                                                                       |
| Applies to Members Holding a Position  | The member must hold at least one ticked position, as well as a ticked type; none ticked matches any position                                                                                                                                                          |
| Compliant / At-Risk Threshold Override | Replaces the department value for this group; empty uses the department default. The pair the profile ends up with must keep At-Risk at or below Compliant, counting a department value it inherits; otherwise the save is refused with the same reason _(2026-11-30)_ |
| Required Training Requirements         | The requirements that grade this group — **only these**                                                                                                                                                                                                                |
| Optional Requirements                  | Listed on the member's training page, marked Optional; never graded, reminded or counted                                                                                                                                                                               |
| Required Admin Hours                   | Approved [Admin Hours](Module-Admin-Hours) per category and period (annual, biannual or quarterly)                                                                                                                                                                     |
| Required Event Attendance              | Check-ins at events of chosen types or categories per period, for example 3 community outreach events a year. See below _(2026-12-19)_                                                                                                                                 |
| Active                                 | Inactive profiles are skipped                                                                                                                                                                                                                                          |

### How a member's profile is chosen

<!-- video: 8gd-profile-by-position-vertical.mp4 -->
<!-- /video -->

1. Active profiles are tried from the **highest Priority down**; the first that
   matches is used, and the rest are ignored. Two profiles at the same Priority
   are tried **oldest first**, then by id (owner decision 2026-11-21), so
   adding a profile never re-grades members an existing one already covers.
   The profile list is shown in this order, and a tied profile's card says so.
2. A profile matches when the member's membership type is among its types (or
   it lists none) **and** the member holds one of its positions (or it lists
   none). Both are set on the profile form.
3. A member no profile matches is graded against every active requirement that
   applies to them, at the department thresholds.

Then each requirement still has to apply to the member on its own terms — join
date, rank and membership type — before it counts.

**Admin-hours targets come from the same profile** _(owner decision
2026-11-23)_. A member's **Required Admin Hours** are those of the profile
chosen above, when it sets any. When it sets none, they come from the
highest-priority matching profile that does. Before, admin hours chose a
profile with matching rules of their own that ignored the **junior** option,
so a junior member graded under a Junior profile could take the admin-hours
targets of the profile matching their stored membership type (often
Probationary) — one member under two profiles.

**Required Event Attendance** _(owner decisions 2026-12-19)_. Each entry
names the event types and custom categories that count, how many events a
member must attend, and the period: per year, half year, quarter or month,
starting on the month and day the department picks (a fiscal year starting
July 1, say). A member's validated check-in counts: checked in, or an
officer's recorded check-in, at an event that was not cancelled, is not a
draft _(#5477)_ and started inside the period on the department's calendar.
An RSVP alone does not count. Time on an outreach signup
sheet counts through the event it staffs. For a member who joins during a
period the department picks per entry: no reduction, a share scaled by the
time left (half the year left owes half, rounded up), or one fixed
percentage (shares are rounded up and never below one; a member who joined
after a period ended owes nothing in it). The targets come from the same
profile as admin hours do, and they do not change the training compliance
percentage. A profile holds up to 20 entries, each with its own name; each
needs at least one type or category and 1 to 1000 events, and the start day
is 1 to 28.

Where the figure shows, all from one computation
(`EventCountRequirementService.standings`):

- **The member's profile** — an **Event Attendance Requirements** card with
  "2 of 3 events", a bar, the period's dates, **Complete** / **In progress** /
  **Not met** / **Not required**, a "Reduced from …" note for a prorated
  target, and **Events that counted**, each linked. Shown to the member, and
  to officers with **View compliance records** or **Manage compliance
  records** on anyone's profile _(#5477: before, an officer holding only
  those saw no card)_. A failed read says so and offers **Try again**.
- **Reports → Event Attendance Requirements** (Compliance) — one row per
  member, requirement and period overlapping the reporting range (with no
  range, the current period), filterable by requirement; CSV and PDF export.
  Listed only for those two permissions, which also gate scheduled sends.
- **Evaluations** — the data sources `events.requirements` and
  `events.requirements_met_pct`; see
  [Evaluations](Module-Evaluations).

**Quarterly reminders** are off unless an entry's **Email quarterly
reminders** box is ticked. Then, in the first week of each quarter of the
entry's year (quarters start on its start month and day), each member who
owes it and has not met it yet gets one email listing their count, what is
left, when the period ends and the events that counted. A member who has
met it, or who owes nothing, gets none. The email is the optional **Event
attendance requirement reminders** kind: on by default, a member can turn it
off and the department can make it required. Each reminder is sent at most
once per member and quarter; a failed send is retried the next day while the
first week lasts, and a box ticked mid-quarter waits for the next quarter.
The daily `event_count_reminders` task runs at 09:20.

> **A profile saved with no Required Training Requirements ticked grades its
> members against nothing**, so every one of them reads N/A and drops out of the
> department percentage. Tick at least one requirement for any group you want
> measured. A profile created through the API with no required list at all is
> different: it grades every requirement except its optional ones, its card
> reads **Required: all except optional**, and since 2026-11-21 saving it from
> the screen keeps it that way (an unrelated save used to send an empty list
> and switch it to grading nothing).

The same resolution feeds the dashboard percentage, the compliance matrix, the
Department Compliance card, the member profile's compliance card, My
Training, the monthly and annual reports and — since 2026-11-20 — the member
status roster, compliance exports, forecast and
Scheduling's Shift Compliance report, so all of them agree. Stored reports
keep the figures they were generated with.

---

## Reports

<!-- video: 16-compliance-03-reports.mp4 -->
<!-- /video -->

### Generate one now

**Report History → Generate Report** (needs `training.manage`): choose Monthly
(with a month) or Yearly, and the year. Tick **Email report** to send it to
the configured recipients, plus any **Additional Recipients**. Each stored report records
its status (`pending`, `generating`, `completed`, `failed` with the error),
who it was emailed to and when, and how long it took. A failed report can
simply be generated again.

### Scheduled reports

Set on the **Auto Reports** tab and run by the daily `compliance_auto_reports`
task, using the department's date rather than UTC.

| Frequency | What is generated                                                                                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Disabled  | Nothing (the default)                                                                                                                                                                   |
| Monthly   | The **previous month's** report, every month on the chosen day                                                                                                                          |
| Quarterly | The previous month's report, on the chosen day of January, April, July and October only. It covers that one month, not the quarter, though the screen says "each quarter" (CS8-5, open) |
| Yearly    | The **previous year's** annual report, on the chosen day of January                                                                                                                     |

**Day of Month to Generate** is 1–28. **Email Recipients** is a
comma-separated list.

**Delivery is retried.** A report is stored before it is emailed, so a mail
outage leaves it stored and unsent. Every daily run first re-sends scheduled
reports from the last 7 days that were never emailed, then generates the day's
report. A failed send appears in the Error Monitor as "Compliance auto-report
email" and is tried again the next day. Reports an officer generated by hand
are never re-sent automatically, and nothing is retried when no recipients are
set. A rerun never produces a second report for the same period.

### Emailing a stored report

The send icon on a stored report (**Email report**) opens **Email Report**:
comma-separated **Recipients**, then **Send**. Since 2026-12-01 **Send** is
disabled while the email goes, so a double tap sends once.

> **Check it yourself (CS7-10, open).** The re-send also goes to every
> address in the **Auto Reports** tab's **Email Recipients**. The success
> message counts only the addresses typed, and the report's emailed-to list is
> replaced by them.

---

## Edge cases

| Situation                                             | Behavior                                                                                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No configuration saved                                | Built-in defaults; current month counted                                                                                                                            |
| Member matches two profiles                           | The higher Priority wins; at equal Priority, the older profile                                                                                                      |
| Profile threshold override left empty                 | The department value applies                                                                                                                                        |
| Evaluation period off, mid-month                      | Graded as of the end of last month; this month does not count against anyone, and hours logged this month wait until it closes (2026-12-14)                         |
| Requirement set to "Use department default"           | Follows the Thresholds tab checkbox                                                                                                                                 |
| Certificate expires within 90 days, current month off | Still shown as expiring soon                                                                                                                                        |
| Certificate lapsed this month, current month off      | Expired: expiry is read against today, not the end of last month (2026-12-14)                                                                                       |
| Past year's annual report, current month off          | Graded as of Dec 31 of that year with December counted: a closed period's last month is not in progress (2026-12-14)                                                |
| Reminder day list emptied                             | No reminders sent                                                                                                                                                   |
| Department deactivated                                | Its scheduled reports stop                                                                                                                                          |
| Save refused                                          | The server's reason is shown, not "Failed to save configuration"                                                                                                    |
| Configuration fails to load                           | Thresholds, Profiles and Auto Reports show "Failed to load compliance configuration" and **Try again** instead of the form; Report History still works (2026-12-01) |
| Report History fails to load                          | "Failed to load reports" and **Try again**, instead of "No reports generated yet" (2026-12-08)                                                                      |

---

## Related

- [Compliance](Module-Compliance) — standings, calculations, waivers, grandfathering
- [Training](Module-Training)
- [Admin Hours](Module-Admin-Hours)
- [Role System](Role-System)
- [Compliance Hub](Compliance-Hub) — regulatory frameworks, a different meaning of "compliance"
