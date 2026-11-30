# Recent changes: November 2026

One section per documentation pass, newest first. Each pass adds its
section at the top of the current month's page, and a new month starts a
new page. The engineering audit behind each pass is in
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md).

## Recent changes: November 29 – 30, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-29--30-2026).

- **Youth Firesetter Cases.** A new page under **Events** for juvenile
  firesetter intervention: a case for each referral, its sessions, and how it
  ended. Only the Chief, the new **Youth Firesetter Interventionist** office
  (which starts with nobody in it: assign it in **Manage Positions**) and the
  IT Manager can open it. The child's name, the guardian's contact details and
  the notes are encrypted, and are cleared automatically a set time after a
  case closes. Outreach Impact shows counts only. See [Events](Module-Events).
- **Declining a training session or business meeting that counts now asks
  why.** Choosing **Not Going** asks **Why can't you attend?** and then opens
  the request to be excused, with your answer filled in. **Can't** on the
  Dashboard and **Not Going** on the Events list open the same form. A member
  who declined and has not asked to be excused is reminded the day before the
  deadline to ask, in the app and by email. See [Training](Module-Training)
  and [Events](Module-Events).
- **Outreach feedback.** Outreach Requests has a **Feedback** list with low
  ratings first; a low rating can be marked as followed up with a note of what
  was done. Outreach Impact shows feedback by type of outreach, and its CSV
  carries each request's rating. See [Events](Module-Events).
- **CRR repeat visits.** Logging an activity at an address visited before
  says so, and the activity reads **Repeat visit**, for members who can see
  resident details.
- **The public website** can now show **Events** (public events coming up),
  **Join us** (linking your membership interest form, which feeds Prospective
  Members) and **News** posts, and you can give it its own address. Each page
  is off until you turn it on. See [Public Website](Public-Website).
- **Smaller fixes you may notice:** IP Security lists page 50 at a time;
  **Export Errors** needs the audit export permission; the phone menu closes
  with **More** or Escape; push notifications stop for members who have left;
  a skills test voided before validation still reads **Awaiting validation**
  to the candidate, so tell them yourself.
- **Before upgrading:** nothing blocks a restart. Five database changes, each
  in [`UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md).
  Two new scheduled tasks need a cron line if you run tasks from cron. Members
  who already declined a counting session will be reminded on the first run.

## Recent changes: November 28 – 29, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-28--29-2026).

- **CRR activities can now be corrected.** **Edit** on an activity under
  **Events → CRR Activities** (or on an outreach event's **CRR activities**
  card) changes its counts, risk and population tags, and ZIP code, city and
  state. Members who can see resident details can also change or remove the
  resident's details and the notes. The activity type, when it happened, the
  event and who took part cannot be changed, because the members' Admin Hours
  were credited from them: to change one of those, delete the activity and
  record it again. You can edit what you recorded; events managers can edit
  any. See [Events](Module-Events).
- **Before upgrading:** nothing new. No database change in this range.

## Recent changes: November 26 – 28, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-26--28-2026).

- **An event's page is now in tabs:** **Overview**, **Attendance**,
  **Staffing & outreach** and **Messages**. Members on an ordinary event still
  see one page. Members who volunteer for an outreach event or take a crew
  seat find the sign-up under **Staffing & outreach**. Officers see fewer
  buttons beside the title: the QR code, reminders, duplicate, cancel and
  delete are under **More**. The attendance list is one line per person, with
  search and filters. See [Events](Module-Events).
- **Event reminders you send by hand now send.** **Remind Non-respondents**
  and **Remind All Members** used to report success and send nothing.
- **Training requirements can count one seat only**, for example 24 hours a
  year as Driver/Operator. Officers who can see members' hours can also filter
  the member roster by time in a seat. See [Training](Module-Training).
- **Waiver photos** (JPEG and PNG) are stored without where they were taken
  or the camera's details.
- **Evaluations** show what each figure is made of, and a form can be
  downloaded as a marked preview PDF before it is published. See
  [Performance Evaluations](Module-Evaluations).
- **Admin hours:** clocking out after a category's time limit credits only
  the limit and sends the entry to an officer. See
  [Admin Hours](Module-Admin-Hours).
- **Scheduling:** approving time off no longer removes a member from a shift
  that was already closed out. A shift created with custom times now ends on
  the right day; check any made that way before this upgrade. See
  [Scheduling](Module-Scheduling).
- **Equipment checks:** a check saved part-way and finished later now raises
  the alarm like any other, and an unfinished check reads **Incomplete**
  instead of Fail. The inventory item list can be sorted on a tablet. See
  [Inventory](Module-Inventory).
- **Numbers that may change:** dues **Total Waived** and **Total
  Outstanding**; fundraising **Outstanding Pledges** and the compliance task
  list, which now include overdue ones; training report hours, which count
  completed training only; the inventory report's **Available** count. See
  [Finance](Module-Finance) and
  [Grants & Fundraising](Module-Grants-Fundraising).
- **Department messages:** fixing a typo in a posted message no longer
  re-sends it, and clearing a standing notice from the dashboard asks first,
  because it removes it for everyone. See [Communications](Module-Communications).
- **Chat channels** (Slack, Discord, Teams) no longer announce draft events,
  or say a member completed training that was only scheduled.
- **Four things that do not work as the guides used to say**, now stated
  plainly in the guides while a decision is made: a **Reference Check** stage
  in a prospective-member pipeline cannot be completed; **Signature** and
  **File Upload** questions on a form are not reliable; a tier's **Exempt
  from training requirements** setting is followed by one report only; dues
  read **Overdue** on the due date itself, not the day after.
- **Before upgrading:** nothing new blocks a restart. Two database changes
  are applied on start. If your department saved the Claude (MCP)
  integration's settings recently, check that **Let members connect with
  their own account** is still on. See
  [Upgrading](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md).

## Recent changes: November 25 – 26, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-25--26-2026).

- **A public website for your community.** The Logbook can now serve a
  simple website for your department: a **Home** page, an **About** page and a
  **Contact** page, in one of three looks. Everything is off until an officer
  publishes it under **Administration → Organization Settings → Public
  Website**, and contact details come from the department's own record. It has
  its own address, which whoever runs your server points at it. Events,
  recruitment, news and History are planned but not on it yet. See
  [Public Website](Public-Website).
- **Before upgrading:** the web container now publishes a second port for
  the website (3002, or 7882 on Unraid). If something on the server already
  uses it, set `PUBLIC_SITE_PORT` first, or the web container will not start.
  Compose installs also rebuild the backend for the new HEIC photo support.
  See
  [Upgrading](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md).
- **iPhone photos on waiver requests** are kept as JPEGs, turned the right
  way up, without the hidden details such as where the photo was taken. See
  [Training](Module-Training).
- **The Events row stays at the top** of every Events page, Events
  Administration and each outreach request included, so **Events**, **Event
  Templates**, **CRR Activities** and the rest are one tap away.
- **Outreach.** Your own Completed email can now include the feedback link
  with `{{feedback_link}}`. Retired tags and retired CRR counts can no longer
  be added to new work, and a member can be listed on an activity once.
  Outreach Impact refreshes as soon as you save. See
  [Public Programs](Public-Programs) and [Events](Module-Events).
- **Minutes.** Action-item reminders now follow adopted minutes only, and
  include overdue items. Adopting minutes emails assignees only about items
  still open. A quorum set as a number of members rounds up. See
  [Meeting Minutes](Module-Meeting-Minutes).
- **Sort by on a phone** now works for medical supplies, the impact planner
  and grant applications.

## Recent changes: November 24 – 25, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-24--25-2026).

- **History articles and the public website.** Historians can write
  articles from text and archive photos, cite sources, and download each one
  as a PDF or a Word file. Public History records can now appear on the
  department's own website, and a "Today in history" widget can be added to
  it. Choose what shows under **History → Titles, lists and clearance →
  Public website**. See [History](Module-History).
- **Volunteer seats on outreach events.** Members sign up for a particular
  seat, and can give it up from the same card. Organizers can assign someone
  to a seat. A seat or role can be marked optional, so a coordinator sees at a
  glance whether every **essential** seat is filled. Apparatus nights are
  scheduled with **Add a night** and **Every day** / **Every week**. See
  [Events](Module-Events).
- **Outreach hours, not shift hours.** Time on a community outreach signup
  sheet now counts as outreach hours on the event it staffs, not as shift
  hours. Some members' shift hours may drop after the upgrade. An officer can
  credit past sheets once from Scheduling **Settings → General**. Sheets are
  named by their event, with a **Community outreach** tag. See
  [Scheduling](Module-Scheduling).
- **Yearly outreach goals.** Set targets for outreach figures and CRR counts
  and watch the pace on Outreach Impact. The coordinator is emailed when a
  requester leaves feedback. See [Public Programs](Public-Programs).
- **Training sign-offs** waiting 7 days, and again at 14, are emailed to the
  training officers. **Possible double credit:** when a finalized event
  repeats a self-report or a hand-entered record, both are kept and the pair
  is listed for an officer to keep or void. See [Training](Module-Training).
- **Removed files say so.** A certificate removed by retention or the malware
  scan leaves a dated note, and a waiver request says how many documents
  retention removed.
- **Deleting an event deletes its attachments**, and the dialog now says so.
  Download anything you need first.
- **Reports → Hours by Position** shows every member's credited hours,
  shifts and calls by seat. Tables shown as cards can be sorted with **Sort
  by**, and on a tablet the cards are laid out in columns.
- **Printed ID cards** can carry a member's certifications and a valid-through
  date. See [Member ID Cards](Member-ID-Cards).
- **Evaluations and elections.** Evaluation drafts pick a matching form and
  keep your edits when you update figures. Election counts now follow each
  race's own rules (one winner for a one-seat race, a motion's own winning
  rule), and a paper batch can be voided after the close. See
  [Evaluations](Module-Evaluations) and [Elections](Module-Elections).
- **Restoring Shared Drive files** from a copy now has a relink command. See
  [Backup and Recovery](Backup-Recovery).

## Recent changes: November 23 – 24, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-23--24-2026).

- **Community risk reduction.** Departments can keep a catalogue of CRR
  activities (smoke alarm installs, home safety visits and so on), log each
  one with its counts, place and members, and see the results by activity,
  risk and ZIP code, with a map, on Outreach Impact. Members logged get Admin
  Hours. See [Events](Module-Events).
- **Feedback from requesters.** Once an outreach request is completed, the
  requester can be asked to rate the visit through a form you choose. The
  answers show on the request and on Outreach Impact. See
  [Public Programs](Public-Programs).
- **Apparatus nights** can require a coordinator to approve each self
  sign-up. Requests nobody answers lapse when the night is finalized.
- **Draft events.** Training managers see draft Training events; members see
  no drafts at all.
- **Series edits** check the room for every occurrence they move, and copy
  only the fields you changed.
- **Waivers.** An officer is told at once that they cannot excuse
  themselves. Cancelling or deleting a session now voids approved requests
  too and gives them back toward the yearly limit. A correction to a session
  already held keeps the approval. Members can view and remove their
  supporting documents, and the queues load 50 at a time. See
  [Training](Module-Training) and [Meeting Minutes](Module-Meeting-Minutes).
- **Compliance agrees across screens.** Former members read **Not a Current
  Member** instead of being graded. Shift Compliance hours count closed-out
  shifts, the monthly average weights partly excused months, and a member who
  misses a rolling requirement again is told again. See
  [Compliance](Module-Compliance).
- **Forms say what is wrong on the field** in the requirement editor, the
  skill template builder, the course library, external training, crew
  training and the Enhancements dialogs.
- **Profiles and ID cards** list certifications with expiry dates, and My
  Hours breaks your hours, shifts and calls down **by position**. See
  [Member ID Cards](Member-ID-Cards) and [Scheduling](Module-Scheduling).
- **Erasing a member** now deletes their personal Member Files folder, strips
  the home address and reason from their separation letters, shows "Former
  member" for classes they taught, and keeps excused meetings excused. The
  Anonymize dialog lists all of this. Download anything you must keep first.
  See [Privacy](Security-Privacy).
- **Inventory import** checks every row before **Import** and lists the rows
  it will skip. Report columns can be sorted from the keyboard.
- **Documentation site.** The guides and these wiki pages are now published
  at [thelogbook.us](https://thelogbook.us/).

## Recent changes: November 22 – 23, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-22--23-2026).

- **Evaluations.** A member's evaluation shows their **Review history** with
  the grade each review stood at, and their self-evaluation beside the
  evaluator's ratings. A Goals item is a list of goals, each with a target
  date. For a review period, officers can see **Grades by evaluator** and
  **Download signed PDFs** as one zip. See [Evaluations](Module-Evaluations).
- **Nobody excuses themselves.** An officer cannot create or extend their own
  training waiver. A department where one officer alone holds
  `training.manage` needs a second. See [Training](Module-Training).
- **Certification expiry on the compliance matrix.** Cells show **On file**,
  **Expired** or **Not recorded** with the date, and the CSV and printout
  carry the expiry too. The CSV gains columns. See
  [Compliance](Module-Compliance).
- **Outreach.** Members sign up to volunteer from the event page or the shift
  panel by choosing a role. Four checklist steps on a request tick
  themselves. An event's own signup sheet can **Email the Membership** for
  help, and a shift swap moves the volunteer's RSVP. A request taken from a
  caller with only a phone number no longer fails. See [Events](Module-Events).
- **Printed records.** Unapproved minutes print DRAFT on every page. Report
  PDFs can add signature lines with **Add signature lines to PDF**. See
  [Meeting Minutes](Module-Meeting-Minutes).
- **Leave.** **Leave Requests** gains a **Calendar** and **Export leave
  records**, and a stand-in approver is told when named, cleared and ended.
- **Department store.** A window set to close automatically stops taking
  orders at its exact closing time, and payment reminders are a separate
  **Your store balance** email choice.
- **Also:** a purchase request's edit form shows its saved budget line and
  fiscal year, and the history import pages through every outside-agency
  entry. See [Scheduling History Import](Scheduling-History-Import).

## Recent changes: November 21 – 22, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-21--22-2026).

- **History gains apparatus, events and a timeline.** The Historian can
  catalogue past and present apparatus (starting from a fleet truck if you
  use the Apparatus module), record events with the people, apparatus, photos
  and documents involved, and see it all by decade on a timeline. A **Today in
  history** card appears on the History overview and on the Dashboard. See
  [History](Module-History).
- **Community Outreach opens on an Overview**: what is waiting on a reply,
  which events are short of volunteers, which need closing out, a week or
  month calendar, and the year's figures. Outreach has one set of names: the
  **Community Outreach Manager** leads, requests are on **Outreach Requests**,
  and the report is **Outreach Impact**. Volunteers no longer use up an
  event's attendee places, and cancelling a whole series stands down its
  signup sheets. See [Events](Module-Events).
- **Leave requests.** An approver's own request now goes to the Chief, an
  approver who will be away can name a stand-in, decided requests show who
  decided, and the shift assign picker marks members who have asked for
  leave. See [Scheduling](Module-Scheduling).
- **Training figures agree everywhere.** My Training and the officer views
  give the Compliance Matrix's answer (a certificate never held reads **Not
  recorded**). The Compliance Forecast re-grades each member 30, 60 and 90
  days ahead, so a member can drop late in the year when the next period
  starts empty. Officers, and members for their own uploads, can remove a
  file from a training record. See [Compliance](Module-Compliance).
- **Evaluations.** **Hand over work** moves a departed evaluator's open
  reviews to someone else in one step, this year's review can rate last
  year's goals, and four more figures can go on a form. See
  [Evaluations](Module-Evaluations).
- **Money and gear.** Zeffy dues payments now wait as **Awaiting
  confirmation** until a treasurer confirms whose dues they pay. The
  Department Store adds **Not received** for a payment that never arrived and
  only marks a window fulfilled once every order is finished. Inventory →
  Maintenance has a **Never Inspected** tab, and gear requests can no longer
  be fulfilled with a blank quantity. See
  [Grants & Fundraising](Module-Grants-Fundraising),
  [Inventory](Module-Inventory).
- **Upgrading:** the seeded outreach positions are renamed unless your
  department renamed them, and `main` briefly carries two migration heads
  until PR #4560 merges. See `docs/UPGRADING.md`.

## Recent changes: November 20 – 21, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-20--21-2026).

- **Outreach requests.** A coordinator can enter a request taken by phone
  or email with **New request**. Each request now opens on its own page
  that you can bookmark. A request type can carry a preset list of
  volunteer roles. An outreach event you create yourself can open a
  volunteer signup sheet. Finalizing the event completes the request, and a
  **How it went** card records materials handed out and the outcome. Open
  Shifts lists outreach sheets 60 days ahead. See [Events](Module-Events).
- **Apparatus events** put a vehicle and a named crew on an outreach event,
  can email members about open seats, and warn when a crew's hours would not
  be credited. Organizers are reminded to record an event's guest headcount.
- **My Training reads more plainly.** Hours requirements lead with your
  monthly average ("6.9/6 hrs/mo avg"), certifications show **On file**,
  **Expired** or **Not recorded**, and optional requirements are listed
  under their own heading without counting against you. See
  [Training](Module-Training).
- **Compliance figures agree.** Officer views, exports and the forecast now
  follow compliance profiles, and the Compliance Report grades as of today,
  like the matrix. Its CSV headers changed. Members short of a rolling
  requirement no longer get a reminder every day. See
  [Compliance](Module-Compliance).
- **Nobody approves their own.** An evaluator cannot calibrate or approve
  their own evaluation, and a manager can name who takes a step. A shift
  officer cannot record their own close-out hours, and nobody records their
  own leave of absence; officers file a leave request like anyone else. See
  [Evaluations](Module-Evaluations), [Scheduling](Module-Scheduling).
- **Evaluations** add a last-review card, period results with grades and a
  CSV export, and an annual starter with officer sections. PDFs, minutes and
  election records are numbered "Page X of Y".
- **Leave requests** gain questions, changed dates, extensions, reminders,
  escalation and **I'm back early**. See
  [Administration Pages](Administration-Pages).
- **Member records.** Anonymising deletes files on the member's training
  records and is refused for a member holding more privileges than you. A
  permanent delete also removes the applicant record and finishes deleting
  files even after a crash. See [Privacy](Security-Privacy).
- **Training events.** Duplicating an event saves a draft, credit hours
  follow a changed length, a series time change that would strand check-ins
  is refused, and a session awaiting sign-off no longer counts against
  attendees.

## Recent changes: November 19 – 20, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-19--20-2026).

- **My Hours redesigned.** The cards now total your own and other
  departments' hours, with a split bar. A chart shows the year by month, and
  one **All shifts** list holds every shift you worked; **Log outside shift**
  moved into it. Administrators can set a department **Short Name**
  (Settings → Profile) to label your own shifts. The Member Hours report is
  unchanged. See [Scheduling](Module-Scheduling).
- **Undo for bulk changes.** A Course Links link can be undone from **Recent
  links**, and each committed Historical Data Import step has **Undo this
  step**. Both keep records an officer has edited since. Links made before
  this update cannot be undone. See [Training](Module-Training) and
  [Historical Data Import](Integration-Historical-Data-Import).
- **Former members** no longer appear in the training, event coordinator,
  grant assignee, finance approver and messaging pickers, and the server
  refuses them. A record that already names one keeps them, marked
  "(former member)".
- **Forms point at the problem.** The shift template dialog, Scheduling
  settings, the apparatus form, facility sections, Store Settings, the
  suggestion form and box dialog and the email template editor name a refused
  value under its field. When editing, the rest saves; closing a form you
  have typed in asks first. A cleared overtime hours limit no longer quietly
  switches the advisory off.
- **My Issued Gear** shows **Quartermaster notified** with the date once you
  have sent a return notice.
- **False errors fixed**: archiving a vehicle, archiving or restoring a
  facility, and reordering a training program's requirements no longer show
  an error after they worked.
- **Phones**: seven training tables become cards, and the competency
  heat-map scrolls with its names pinned.

## Recent changes: November 18 – 19, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-18--19-2026).

- **My Training follows compliance profiles.** A member on a profile with its
  own required list now sees only those requirements on My Training and their
  profile card, matching the Compliance Matrix. See
  [Compliance](Module-Compliance).
- **Scheduling notification settings**: the Notifications section now shows
  what your department saved. Before, it showed defaults, and saving it
  overwrote your choices, so **check it once**. Failed equipment checks now
  alert Chief and Captain in a department that never set that group, as the
  screen always showed. See [Scheduling](Module-Scheduling).
- **Exports say where rows came from**: a **Source** column (Imported, The
  Logbook, or the training provider) ends the training record and
  certification exports, the Admin Hours exports and the event exports.
- **Training providers** stay verified when you only change their schedule;
  before, that silently stopped automatic syncs. **Test** any provider showing
  _Connection not verified_. Sync History marks **Manual pull**.
- **Department Store**: **Record refund** asks for an amount and a reason,
  then confirms. A typed payment cannot exceed the balance; an overpaid order
  offers a refund of the excess. Shipped orders read **Ready to ship** and
  **Shipped**. No item or option can be priced below zero, and reloading
  checkout keeps your cart.
- **Attendance Requests** lists requests passed on to you as well as those on
  your own events; the toggle reads **Sent to me**. See [Events](Module-Events).
- **Inventory**: a new item in a Consumable or Medical category starts as
  **Pool**. The Impact Planner PDF numbers its pages. See
  [Inventory](Module-Inventory).
- **Elections**: the election page's meeting picker lists the next 100
  upcoming events, so a business meeting weeks away can be linked.
- **Error messages** say whether the problem is your connection, a missing
  permission or the server (with an error code for IT).
- **Phones**: Scheduling Reports tables become cards; an installed Android app
  shows a white strip under the bottom bar in every theme.
- **Training videos**: Shorts 8A–8F have been produced, and their scripts now
  match what was recorded.

## Recent changes: November 17 – 18, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-17--18-2026).

- **Shift patterns live in one place**: make, **Edit** and generate them on
  **Shift Planning → Patterns**. The Templates tab no longer has its own
  Patterns switch. See [Scheduling](Module-Scheduling).
- **My Shifts → Past** shows the same credited hours as **Hours**. A shift an
  officer has not closed out yet reads "awaiting close-out" instead of adding
  to the total, and members with more than 50 past shifts now see all of them.
- **Event check-in**: when an officer checks a member in after the event has
  started, the member is credited from the scheduled start. Use **Edit Times**
  for someone who really arrived late. Members' own taps are unchanged.
- **Mandatory events**: how far ahead an unanswered mandatory event asks for a
  response is now a setting, **Event settings → Attendance → Mandatory event
  responses** (60 days unless changed).
- **Training requirements**: the **Operational members** button also ticks
  **Senior** if your department has that tier. Requirements scoped with it
  earlier don't include Senior: open them and select the button again. A
  rolling evaluated-shifts, calls, transports or refusals requirement now shows
  a due date from the member's latest evaluation.
- **Course cohorts**: the wizard lists only courses that have classes on
  their syllabus.
- **Imported training**: re-mapping a course after its hours were edited now
  moves the right hours.
- **Anonymizing a member** also deletes the certificates they uploaded with
  self-reported training (the training record stays). Permanently deleting a
  member removes their training and waiver files. See
  [Privacy](Security-Privacy).
- **Elections**: **Linked Meeting** lists upcoming events even when the
  Minutes module is off.
- **Phones and reports**: many more tables become labelled cards on a phone
  (grants, expense line items, message history, member import, inventory
  imports, election integrity report), and report results show as cards in the
  report window on every screen size. The inventory stock matrix keeps its
  Size column pinned.

## Recent changes: November 15 – 17, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-15--17-2026).
This pass overlapped the November 15 – 16 one below: the one training-event
form, Elections' header and sections, Course Links, **Evaluated Calls**, the
shift-evaluation changes, Needs You's window, apparatus operators and the
phone status bar are described there. Also in these days:

- **Waiver Requests** appears in the Training navigation (and under
  Governance for meetings, with the Minutes module on) for whoever decides
  them, with a count waiting. A member is emailed when a cancelled session
  closes their request.
- **Elections on a phone**: officers get a meeting-night dashboard with the
  vote count, the time left and one big button for the next step.
- **PDFs**: every page after the first carries a running header with the
  department's logo, name and document title. The Reports page's **CSV** and
  **PDF** (was **Print / PDF**) are built by the server and recorded in the
  audit log.
- **Security**: adding an authenticator app when you already have a passkey
  also asks you to confirm who you are. Draft events cannot be checked into.
  A shift-report reviewer cannot review their own report, and the Chief
  cannot override their own requirement.
- **Finance, grants and the store**: a save that is refused now says why on
  the field or inside the dialog, and keeps what you typed. A fiscal year's
  end date cannot be before its start. Size preferences save the rest when
  one size is refused.

**For whoever takes screenshots:** most of the Elections guide's images show
the old tab bar and need re-shooting; the list is in
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).
YouTube scripts 04, 05, 12 and 16 have beats marked for re-recording.

## Recent changes: the month in review, October 16 – November 16, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-month-review-october-16--november-16-2026).

Every guide and wiki page was checked against the last month of changes.
What changed in the guides, in short:

- **Voting** is set per member type under **Election Settings → Voter
  Eligibility**, not on membership tiers. New elections choose a **Kind of
  vote**, and can customize the rules with a reason. See
  [Elections](Module-Elections).
- **Leave of absence:** members can ask for leave, are emailed about their
  leave and reminded before it ends. A leave that does not waive training
  excuses nothing.
- **Training waivers:** members can ask to be excused from a session, with a
  supporting document; approvers decide on their own page.
- **Outside-agency shifts:** a preceptor can fill in the evaluation from a
  link, with no login.
- **History:** roster import, merging people, photos, audio, video and
  documents. See [History](Module-History).
- **Medical screening** sends expiry reminders at 90, 60, 30 and 7 days.
- **Finance and the store:** budget request drafts save blank; the store has
  **Cancel order** and stricter status changes.
- **Upgrading:** `UPGRADING.md` lists what an operator will notice, including
  integrations (weather alerts, webhooks) that start sending at upgrade.

## Recent changes: November 15 – 16, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-15--16-2026).

- **Training events have one form.** **Create Session** in Training
  Administration and **Create Event** with the type **Training** open the same
  four-step form. On the event page, the **Training details** card shows what
  the session counts toward; **Edit training details** changes it. **Require
  instructor confirmation** is now called **Require sign-off**. Saving training
  details needs the **Manage all events** permission. See
  [Training](Module-Training).
- **Elections pages are reorganised.** Managers get a row of links — **All
  Elections**, **Meeting Attendance**, **Settings** — in place of the gear
  button. Each election opens with a header showing its stage, when voting
  closes, turnout, the winner rule and the button for the next step. Each
  section (Ballot, Candidates, Results, Integrity & Audit, …) has its own web
  address you can send to someone; old links still work. See
  [Elections](Module-Elections).
- **Course Links.** **Training Admin → Curriculum → Course Links** finds
  training records typed with a course name that is not in the Course Library,
  suggests the matching course, and links them when an officer confirms, so
  they count toward course and certification requirements.
- **Evaluated Calls** is a new requirement type: the calls recorded on
  submitted shift evaluations. The existing **Calls** type still counts shift
  reports.
- **Shift evaluations:** the evaluations a shift asks for are fixed once it
  ends; taking a member off a shift or marking them No-show takes back its
  evaluation credit; a form still in use cannot be deactivated.
- **Training CSV imports** now show **Imported** as their source.
- **Events:** an unanswered mandatory event appears in **Needs You** only
  within two months of its start.
- **Apparatus:** only current members can be added as operators.
- **Phones:** the status bar matches the app's navigation bar for the theme
  you chose in the app.
- **Security:** changing your own sign-in email asks you to confirm it is you.

## Recent changes: November 16, 2026 (Google Workspace and Microsoft 365)

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-google-workspace-and-microsoft-365-settings-november-16-2026).

- **Google Workspace and Microsoft 365**: the guide now explains **Settings**
  on a connected card, which organization administrators already had. Change
  the admin, domain, groups and other settings without disconnecting; a blank
  key or secret keeps the saved one, and a new Microsoft secret goes in with
  its new expiry date. See [Google Workspace Integration](Integration-Google-Workspace)
  and [Microsoft 365 Integration](Integration-Microsoft-365).

## Recent changes: November 16, 2026 (Salesforce)

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-salesforce-settings-november-16-2026).

- **Salesforce**: a connected Salesforce card has a **Settings** button. Change
  contact matching, sync direction and the sync options without disconnecting,
  or **Re-authorize with Salesforce** if the sign-in was revoked or expired.
  The Instance URL and Environment can't be changed there: to change org,
  disconnect and connect again. See
  [Salesforce Integration](Integration-Salesforce).
- **Reconnecting Salesforce** now keeps the sync settings you had, instead of
  resetting them to the defaults.

## Recent changes: November 16, 2026 (Documenso)

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-documenso-settings-november-16-2026).

- **Documenso**: a connected Documenso card has a **Settings** button. Change
  the API token, base URL or webhook secret without disconnecting; blank token
  and secret boxes keep the saved ones. Moving to a different Documenso server
  needs that server's API token in the same save. See
  [Documenso Integration](Integration-Documenso).

## Recent changes: November 16, 2026 (Cal.com)

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-calcom-settings-november-16-2026).

- **Cal.com**: a connected Cal.com card has a **Settings** button. Change the
  API key, base URL or webhook secret without disconnecting; blank key and
  secret boxes keep the saved ones. Moving to a different Cal.com server needs
  that server's API key in the same save. See
  [Cal.com Integration](Integration-Calcom).

## Recent changes: November 14 – 15, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-14--15-2026).

- **Leave of absence**: members can ask for leave from **Leave Requests**
  (off until the department turns it on), and approvers decide by a rule the
  department picks. Members are emailed before their leave ends and when an
  officer records, changes or removes it; officers get a monthly list of
  open-ended leaves. The Annual Training and Program Requirement reports show
  leave. Settings are under **Members → Administration → Settings → Leave of
  Absence**.
- **My Training**: shift and call requirements have **Show monthly shifts**
  (or calls), with leave months labelled. A target that leave brings to zero
  reads **Nothing owed (on leave)**. Members see their own leave dates and the
  department's leave rule.
- **Training requirements**: **Member Categories** lists your department's
  own tiers, such as Senior. Check any requirement scoped by category.
  Evaluated-shift, transport and refusal requirements linked into a program
  are now credited from shift evaluations.
- **Evaluations**: three more figures for a template (events by type,
  certifications expiring soon, field shift evaluation averages); sources
  from a module that is off read **(turned off)**; the builder warns about
  gaps between score bands.
- **Shift close-out**: a trainee marked No-show or still Pending no longer
  needs a report or an evaluation. The shift report keeps everything typed
  when you step out to an evaluation.
- **Department Store**: an order shows how it is delivered, the address and
  the member's notes, and its subtotal, tax, shipping and discount. Cancel
  from the new **Cancel order** section (it emails the member and does not
  refund). An order moves back only among Ordered, Ready for pickup and
  Fulfilled.
- **Email Templates**: the election and minutes emails can be reworded,
  previewed and switched off, in **Elections & Voting** and a new **Meetings
  & Minutes** group.
- **Elections**: the **Candidates** tab shows a count; minutes say **Votes
  cast**.
- **History**: a **Documents** section for letters, minutes and clippings.
  See the new [History](Module-History) page.
- **Known problem**: `main` currently has three database migration heads, so
  a fresh install or upgrade from it will not start until PR #4323 merges.

## Recent changes: November 14, 2026 (PayPal)

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-paypal-settings-november-14-2026).

- **PayPal**: a connected PayPal card has a **Settings** button. Change the
  environment, credentials, Webhook ID or automatic settlement without
  disconnecting; blank credential boxes keep the saved ones.
- **Sandbox and live**: switching PayPal between them now needs that
  environment's Client ID and Client Secret in the same save. Before, the old
  pair was kept and every payment would have been rejected.
- **Store PayPal button**: under **Store → Settings → Payments**, choose
  whether members pay into **the connected PayPal account** (its PayPal.Me link
  and email, entered on the PayPal integration) or an account entered on the
  store. If the connected account cannot supply a link, the store's own is
  used. See [PayPal Integration](Integration-PayPal).

## Recent changes: November 13, 2026 (Zeffy)

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-zeffy-settings-and-screenshots-november-13-2026).

- **Zeffy**: a connected Zeffy card has a **Settings** button. Change the API
  key or the webhook signing secret there without disconnecting; a box left
  blank keeps what is saved. See [Zeffy Integration](Integration-Zeffy).
- **Zeffy and PayPal connect windows** no longer say a key is already stored
  on a first connection.
- **Training guides**: the Zeffy screens are pictured in the Grants &
  Fundraising and Integrations guides.

## Recent changes: November 10 – 11, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-10--11-2026).

- **Members Administration**: archived and dropped members move to a new
  **Former Members** page. Each row says things once: no repeated Member,
  status or class chips, no separate Status column, and Reset Password,
  Unlock, Reset MFA and Delete live in a **More actions** (⋯) menu.
- **Events**: **More → Postpone Event** moves an event to a new time with a
  reason. RSVPs stay; check-ins and credit for the old time are cleared;
  members who said Going or Maybe are told; the list shows a **Postponed**
  badge.
- **Evaluations**: the training-session attendance figure follows the
  member's session-attendance requirement, so its percentage may change, and
  it reads "unavailable" when no requirement applies.
- **Training**: the groundwork for members asking to be excused from a
  session is in place. It has no screen yet and is off until a policy is
  saved.
- **Shift history import**: an overlapping row's times can be fixed in the
  table with **Save times**.
- **Training events** keep their training details through Duplicate and
  rolling series; **Community Engagement** reports what outreach reached.
- **Documents**: generated PDFs embed Noto Sans; certified results,
  evaluations and minutes are PDF/A-2b.
- **Sign-in**: a member who must change their password goes straight to My
  Account.

## Recent changes: November 8 – 10, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-8--10-2026).

The November 8 – 9 notes below overlap this pass; where both mention a change, it is the same one.

- **My Shifts**: Upcoming sits under month headers; Past is grouped by year and
  month with a Year dropdown and an hours chart.
- **End-of-shift summary** lists call types as counts.
- **Events**: an officer can record one member, with times, after check-in
  closes. Moving an event's start lets its reminders go out again, and a drill
  excused by a training waiver no longer reads as missed.
- **Training**: a session-attendance requirement with no session held is not
  graded; each record shows whether it came from a provider, the import or The
  Logbook.
- **Members**: the roster is a table again on desktop, and a placeholder email
  no longer breaks the member list.
- **Historical import**: members to be created show their real names.
- **Printing**: PDFs keep ink inside the printable area and leave a binding
  margin; Avery 5160 labels line up.

## Recent changes: November 8 – 9, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-8--9-2026).

- **My Shifts**: Past shifts are grouped by year and month, with a Year
  dropdown and an hours-by-month chart.
- **End-of-shift summary** lists each call type once with a count.
- **Training programs**: the creation wizard keeps a browser draft; milestones
  can wait on courses and tests and notify chosen people; requirements show what
  uses them and can be permanently deleted.
- **Phones and narrow screens**: about twenty tables reflow to cards, and page
  header buttons share each row.
- **Meetings**: members see only approved, non-executive meetings.
- **Accounts**: you cannot make yourself a member's supervisor, and changing
  another member's email needs the same approval as a credential reset.
- **Fixes**: a training waiver takes an excused drill off "missed", moving an
  event's start lets its reminders go again, and platform analytics count whole
  local days.
- **Operators**: `/inventory/ws` accepts only the sign-in cookie, not a token in
  the URL.

## Recent changes: November 6 – 8, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-6--8-2026).

- **My Training**: a Courses requirement lists the courses it needs, ticked as
  you finish them, and counts in courses rather than hours. Certification
  requirements no longer show "hrs".
- **Training History** lists each record in two or three compact lines instead
  of a wide table.
- **Provider imports**: a completion the provider reports as 0 hours (a policy
  acknowledgment, for example) now takes the mapped course's Credit Hours.
- **Finance**: partial reversal of budget amendments, a pending-amendments
  queue, My Dues, mileage trip logs, shared receipts, board reports and an
  optional live QuickBooks Online connection. See
  [Module Finance](Module-Finance).
- **Integrations**: connecting, changing or disconnecting an integration now
  records the IP address in the audit log.

## Recent changes: November 5 – 6, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-5--6-2026).

- **Minutes** let each department choose whether late and left-early members
  count toward quorum and whether to use proxies; published minutes list their
  attachments and the PDF embeds them.
- **Elections**: rolling back a closed election files a dated correction rather
  than editing the minutes.
- **Fundraising**: donations can be edited; grant budget lines and expenditures
  can be edited and deleted; tasks can be assigned when created.
- **Training History** totals and list follow the selected period, with a new
  Last 12 Months choice.
- **Admin hours**: scanning another category's code names the session you are
  clocked in to and offers to clock out of it.
- **Sign-in** waits are counted per account, so a shared station computer no
  longer holds the next member.
- **Profiles** save with a blank name left unchanged and flagged.
- **Prospective members**: interviewers see sensitive answers on the Interview
  page only.

## Recent changes: November 4 – 5, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-4--5-2026).

- **Scheduling** can require approval before a member from another department
  takes a shift, and open swaps now reach members through the bell.
- **Session Attendance** is a new training requirement: attend a share of
  sessions rather than log hours.
- **Compliance Settings** moved to Training Admin → Settings & Data.
- **Historical Data Import** now brings in training records, and the member
  profile shows imported shift and call history.
- **Membership tiers** apply by membership status, every member shows a tier
  name, and **My Crew** lists the members you supervise.
- **Medical screening** grace periods now count, and a record only counts
  toward the requirement it is linked to.
- **Dashboard** sections say plainly when there is nothing to show.

## Recent changes: November 5, 2026 (later merges)

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-5-2026-later-merges).

- **Drill attendance can be a requirement.** A Session Attendance requirement
  (for example 60% of company drills this year) counts the drills a member
  attended. Drills are marked when created, and a badge tells members which count.
  The Chief can override it for a member, with a reason on record.
- **Evaluations can be graded by section**, with grade ranges, so "Meets
  expectations" across the board no longer reads as failing.
- **Historical import** brings in training records and turns company drill dates
  into held drills.
- **Medical screening grace periods now work**, and clinical details need their
  own permission. Check who holds it.
- **Members:** a My Crew page for supervisors and Shift & Call History on profiles.
- **Scheduling:** officers can seat anyone in a custom seat (with a reason), outside
  shifts can require approval, and open swaps post a bell entry.
- **Inventory:** category names are unique within a parent, and adding an item now
  counts as seeing it.
- **Fundraising:** donors and campaigns can be edited.
- **Dashboard and phones:** clearer shift times, All clear fold, wide tables turn
  into cards when narrow, and switches are round-ended pills.
- Operators: DigitalOcean and Google Cloud deployment guides.

## Recent changes: November 3 – 4, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-3--4-2026).

- **Historical Data Import** brings hours from your old system (shifts, on-call,
  training, administrative) into The Logbook, reviewed in monthly batches.
- **Interviewers are emailed** when an applicant reaches an interview stage, and
  **My applicants** now narrows the counts and archive tabs as well.
- **Evaluations** is one menu entry, with a setup checklist, a preview and two
  starter templates for a first-time chief.
- **Setup** asks about Public Information and says when the session has ended.
- **Shift Patterns** shows paused patterns so they can be resumed.
- **Members roster** switches to cards below 1024px.
- Operators: `REDIS_REQUIRED=true` now refuses to start without Redis.

## Recent changes: November 2 – 3, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-2--3-2026).

- **A History module** keeps the department's archive: past members, an Honor
  Roll of line-of-duty deaths, historical titles, and a review before a record
  goes public. Turn it on under Settings → Modules.
- **Leave and training:** leave now shows beside training hours, and a new
  **Months on leave** rule decides how a partly covered month counts. Every
  department starts on Full month, so some members' standing changes on
  upgrade (`docs/UPGRADING.md`).
- **Shifts on outside agencies' units** can be evaluated, once switched on for
  that agency.
- **Adopting minutes** now approves their meeting; meetings with adopted minutes
  are approved on upgrade.
- **Label printing** lets you set the printer's resolution for each label size.
- **Offline work** (equipment checks, skills scoring) can send by itself in
  Chrome and Edge, even with the app closed.
- Screenshots to create are in `docs/training/SCREENSHOT_CURRENCY.md`.

## Recent changes: November 1 – 2, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-november-1--2-2026).

- **Member performance evaluations** are described in their own entry below.
- **Top navigation** now has Medical Screening and My ID Card like the side menu.
- **Fixes:** Reports and Medical Supplies no longer show the error screen on a
  malformed response.

## Recent changes: Zeffy integration, November 2, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-zeffy-integration-november-2-2026).

- **Zeffy.** A department that raises money through Zeffy can connect it under
  **Integrations**. Under **Grants & Fundraising → Zeffy**, link each Zeffy
  campaign to a fundraising campaign, a fundraising event or a dues schedule,
  and its donations, ticket sales and memberships are recorded there as they
  arrive, refunds included. Linking applies payments from now on unless you
  choose an earlier date, so gifts already typed in are not counted twice.
  Guides 11, 12 and 16 cover it.

## Recent changes: member performance evaluations, November 1–2, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-member-performance-evaluations-november-12-2026).
The full guide is [Performance Evaluations](Module-Evaluations).

- **Member evaluations are here.** Build a form for each kind of member,
  open a review period, and draft evaluations one at a time or for the whole
  period at once.
- **Figures fill themselves in.** Training, meetings, shifts, calls,
  certifications and more are measured over the member's own time in the
  period, with leave and gaps left out.
- **Steps and signatures.** Self-evaluation, evaluator, optional calibration
  and approvals, then the member acknowledges or refuses with a reason. Signing
  needs your typed name and a quick identity check.
- **A PDF with your logo,** made once when the evaluation is final and kept as
  signed.
- **Emails** when a step is waiting on someone, before it is due, once it is
  overdue, and when it is final; all editable under Email Templates.
- **After it is final:** the member can attach a written response; a manager
  can amend it with a reason; the Chief can delete one with a reason the
  member can read.
- **Permissions:** the Chief gets all five evaluation permissions; give them
  to other positions in Role Management.

## Recent changes: October 31 – November 1, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-11.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-11.md#change-audit-october-31--november-1-2026).

- **Case managers and interviewers.** Assign members to an applicant; they reach
  it from **My Applicants**. Seeing every applicant now needs
  `prospective_members.view_all` (existing positions kept it).
- **Shift evaluations.** Build your own evaluation forms in Training Admin, link
  them to programs, and fill one out per member after a shift.
- **Shifts.** Swap times show correctly in any time zone; the board no longer
  offers seats on your approved time off; a deleted generated shift stays deleted.
- **Member profile** badges leaves Upcoming, Active or Ended.
- **Onboarding:** the backup recovery email must differ from the administrator's.
