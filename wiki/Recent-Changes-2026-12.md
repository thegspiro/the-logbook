# Recent changes: December 2026

One section per documentation pass, newest first. Each pass adds its
section at the top of the current month's page, and a new month starts a
new page. The engineering audit behind each pass is in
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md).

## Recent changes: December 1 – 2, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-1--2-2026).

- **On leave, shown rather than asked.** A member on leave on the day of a
  training session or business meeting sees **On leave** instead of being
  asked to RSVP, and gets no RSVP nudges. They may still answer. If they
  answer **Going** or **Maybe**, they are reminded like anyone else coming.
  See [Events](Module-Events).
- **Shifts during leave.** A member on leave may now sign themselves up for
  a shift from the board, which shows a note on that day. Officers still
  cannot assign them. The crew board marks them **On leave**, and the platoon
  roster shows **Time off** apart from **On leave**. Watch out: changing the
  leave's dates cancels any shift the member signed up for during it. See
  [Scheduling](Module-Scheduling).
- **Excused for the whole period.** A requirement that waivers or leave
  excuse for its whole period reads **Excused** and counts as met. It no
  longer shows as unmet or complete. The printed matrix marks it **Exc**, and
  the Compliance Report prints **Excused**. See [Training](Module-Training).
- **Officer-granted waivers.** Members are told when an officer grants,
  changes or removes a waiver for them. A waiver made by a leave is changed
  through the leave.
- **Skills testing.** **Release** no longer appears on a result still waiting
  to be accepted. Returning a result for rework takes back an earlier
  release. See [Skills Testing](Module-Skills-Testing).
- **Finance.** Changing a check request's fiscal year clears its budget line.
  An advance that has reports or returns cannot be voided. Journal entries
  for checks are numbered `CK-…` (the guide said `CR-`). See
  [Finance](Module-Finance).
- **Prospective members.** An applicant cannot be dragged forward off the
  conversion stage, and a refused stage save keeps your edits on screen. See
  [Prospective Members](Module-Prospective-Members).
- **Events.** CSV import reads times in the department's time zone and says
  which zone. A draft cannot be emailed or notified until it is published.
- **Membership tiers: do not name one "Administrative"** while automatic
  advancement is on. Members moved into it lose their rank, and the monthly
  run does not check whether one of them is your last administrator. Name it
  Emeritus or similar.
- **Load failures are shown, not hidden.** The compliance configuration, the
  annual report, Monthly Status, the skills review queue and templates, and
  the finance approval-chain and QuickBooks settings now say when they could
  not load, with **Try again**.
- **Before upgrading:** nothing. No database changes.

## Recent changes: November 30 – December 1, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-november-30--december-1-2026).

- **Requests to be excused, settled.** Denying a request needs a note, which
  the member reads on the request page; the email does not repeat it. When a
  session is cancelled, deleted or moved, a denied request is closed as
  **Voided** and the member may ask again; the Chief can no longer override a
  denial for a session that is not being held. **Postpone** always reopens a
  decision. An approval counts toward the yearly limit only while it still
  excuses something. A member already on leave is warned before asking, and
  declining fills in "On an approved leave of absence" for them. The decision
  email for a business meeting can no longer be turned off. See
  [Training](Module-Training) and [Events](Module-Events).
- **Leave Waitlist** is still one tap: leaving a waitlist asks for no reason.
- **Apparatus nights.** Seat requests close when the night starts; waiting
  requests sit under their seat in a group headed **Waiting for your answer,
  first asked first**. The crew card does not yet stop a member being seated
  on two overlapping nights, or count crew seats with RSVPs, so check those
  yourself. See [Apparatus](Module-Apparatus).
- **Medical screening.** A member's "_n_ of _m_ met" counts only the
  requirements that apply to them, and one with none reads **Not
  applicable**. A lapsed waiver reads **Waiver expired**. One record with a
  far-future date can no longer stop compliance for the whole department.
- **Inventory.** Approving a write-off now closes the item's open checkouts,
  and a retired item leaves the totals.
- **Notices go to current members only.** Event cancellation, postponement
  and change notices, and training alerts, no longer reach people who have
  left.
- **Forms.** A validation pattern must match the whole answer, and on the
  form's link it is checked when the answer is sent. A form a pipeline's
  Follow-up Form stage uses cannot be deleted.
- **Load failures are shown, not hidden.** The Facilities dashboard, the
  inventory **Never Inspected** tab, **My Notifications**, the folder Move
  browser and form Preview now say when they could not load, with **Try
  again**, instead of showing an empty or all-clear screen.
- **Before upgrading:** nothing. No database changes.
