# Recent changes: December 2026

One section per documentation pass, newest first. Each pass adds its
section at the top of the current month's page, and a new month starts a
new page. The engineering audit behind each pass is in
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md).

## Recent changes: December 30 – 31, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-30--31-2026).
Before upgrading, read [`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md): new probationary
members now start unable to take a crew seat, and Life members who were recorded as
Retired no longer count toward a percentage quorum.

- **Shared stations.** Put a touchscreen in a room, and members sign in to it with
  their phone. It opens only the areas you choose and signs them out when they finish.
  It has not yet been tried on a real Raspberry Pi. See
  [Shared Stations](Shared-Stations).
- **Warnings before a lapse.** A department can watch certifications, physicals,
  training, shifts, meeting attendance and dues. The member is warned first, and an
  officer decides whether they are still cleared to staff. All of it starts off. See the
  [membership guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/01-membership.md#what-counts-against-clearance-2026-12-27).
- **New probationary members start not cleared to staff**, and are emailed why. An
  officer clears them, or finishing a training program you choose does. You can turn
  this off.
- **Retired Life members.** Mark a Life member who has stepped away as Retired. They
  keep Life, their sign-in and their notices, and have no shifts or requirements. Your
  department decides whether they count toward quorum and whether they vote.
- **Google, Microsoft and Authentik sign-in.** Members who sign in this way are not
  asked to change a password. They can set a backup one from **My Account**. If
  someone's outside account was replaced, an officer can reset the link. Only the
  provider the department chose works. See [Authentication](Security-Authentication).
- **The menu.** Finance setup, Grants & Fundraising, Short Links and Legal Documents
  are now under **Administration**. A member's own dues and requests stay in
  **Finance**. Course Library and Programs are the same reading page for everyone;
  officers manage them in **Training Administration**.
- **Smaller fixes.** Many buttons that open a page are now links, so they can open in
  a new tab. Screen readers announce error messages. "Saved" notices close by themselves
  again after an error is dismissed.

**Screenshots:** 31 need replacing, 22 are needed and 4 need checking; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 29 – 30, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-29--30-2026).
Before upgrading, read
[`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md):
members no longer reach Life by themselves, and members on leave can no longer
sign up for shifts.

- **Cleared to staff.** An officer can mark a member not cleared, with a reason.
  The member still signs in, but can't take a crew seat until an officer clears
  them. They are emailed the reason; everyone else sees only that they are not
  cleared. Each department chooses what else a reason stops, under **Members
  Admin → Settings → Clearance to Staff**. See the
  [membership guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/01-membership.md#cleared-to-staff-2026-12-27).
- **Leave blocks shift sign-up** inside the leave dates, unless the department
  allows it. Members are emailed which shifts they came off.
- **Rigs out of service.** A shift on a rig that can't respond now says so, and
  schedulers are emailed about its next 14 days. Nobody is stopped from signing
  up. See [Scheduling](Module-Scheduling#a-shift-whose-rig-is-out-of-service).
- **Failed equipment checks.** The alert opens the rig's **Findings** tab, where an
  officer can open a repair or take the rig out of service. See
  [Apparatus](Module-Apparatus#repairs-and-out-of-service).
- **Life members are confirmed by an officer.** Members with the years wait under
  **Members → Tier Confirmations**.
- **No dues for a whole tier.** Tick it on the tier, and its members are recorded
  as Exempt when dues are generated. See [Finance](Module-Finance).
- **Earlier positions.** Officers and the historian can record offices a member
  held before The Logbook. They carry into the member's
  [history record](Module-History) when it is started.
- **Physicals.** Medical staff can write what a member still has to send in, and
  set a hard limit after which a physical no longer counts. See
  [Medical Screening](Module-Medical-Screening).
- **Member profiles have tabs** and open on an overview with what needs attention.
- **Public website.** Forms, photos and buttons can go in the text of any page or
  news post. See [Public Website](Public-Website).
- **Signing in.** A computer left signed in no longer signs you out on your phone.
  Changing a member's email cancels a password link already sent. See
  [Authentication](Security-Authentication).
- **Keyboard and screen readers.** Every field and button has a name, and every
  list opens from the keyboard. Revoking a Chief override and going back to the
  calculated quorum now ask first.

**Screenshots:** 7 need replacing, 15 are needed and 2 need checking; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 28 – 29, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-28--29-2026).
Before upgrading, read
[`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md):
life members who still ride are now graded on training.

- **Mark life members who have stopped riding.** Open the member, choose the
  **Membership** tab and tick **No longer rides**. They keep their ballots, are
  excused from training and come off shift signup. Life members who still ride
  are graded like everyone else, so compliance figures can drop until this is
  done.
- **Signing up is not attending.** When you import an old staffing roster, past
  sign-ups with no recorded time go on a list called **Imported Sign-ups**. An
  officer says who was there. See
  [Historical Data Import](Integration-Historical-Data-Import#sign-ups-with-no-recorded-time).
- **Fix import rows on the page.** A rejected row in a member import can be
  corrected and checked again without going back to the spreadsheet. The template
  now has ten example members; delete them before you upload.
- **Edit Member has tabs.** One **Save** covers the boxes you type in, and the bar
  at the bottom names the tabs with unsaved changes.
- **Finance.** Members who only raise requests no longer see what a restricted
  fund has left, only whether their request is more than that. The owner of a
  budget line asked to cover a grant overrun no longer sees the request's amount.
  See [Finance](Module-Finance).
- **Two new positions:** an administrative aide to the Chief and one to the
  President. Nobody holds them until you assign them. See
  [Role System](Role-System).
- **Public website.** The editor shows a picture of each page, and previews your
  changes before you save them. See [Public Website](Public-Website).
- **Voting eligibility** shows a box for each kind of meeting, with the reason.
- **Labels.** On a computer, **Print Labels** always opens the print window, and
  the PDF matches the preview.
- **Phones.** On an iPhone, the notification settings now say to install the app
  first. A dismissed install banner comes back after 30 days.
- **Knowledge tests.** A new guide covers
  [how people cheat and how to prevent it](https://github.com/thegspiro/the-logbook/blob/main/docs/training/02-knowledge-test-cheating.md).

**Screenshots:** 9 need replacing, 6 are needed and 3 need checking; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 27 – 28, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-27--28-2026).
Before upgrading, read
[`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md):
more data is encrypted, and imported meetings stop counting toward voting until
somebody confirms them.

- **Before your next election, confirm past meetings.** Meetings brought in by the
  Historical Data Import count toward voting only after an officer has checked who
  was there. Open **Elections → Meeting Attendance → Past meetings**. See
  [Elections](Module-Elections).
- **Quartermaster has its own menu entry.** Its **Desk** finds the member at the
  counter and shows who is asking for gear or bringing it back. **Member Gear**
  shows everything one member holds on one screen. Inventory Administration keeps
  the catalog and stock. See [Inventory](Module-Inventory).
- **Administration pages have a shorter header.** Figures are on one line, sections
  are tabs, and a red button opens the list of what needs attention.
- **Only the IT Manager can change the mail server** or sending account. Emails
  carrying a password, a sign-in link or a ballot can no longer be scheduled.
- **More is encrypted:** performance evaluations, notes about members and
  applicants, reasons for being excused, and links that work without signing in.
  Backups taken before the upgrade still hold the plain text. See
  [Encryption](Security-Encryption).
- **Private meetings stay private.** The Audit Log no longer shows their titles,
  and invited members' browsers no longer receive the list of who was left out.
- **Notifications.** Tapping one opens its page without restarting the app, and
  asks first if you have unsaved work.
- **Members.** The Edit Member page can now change everything an officer can change
  on the profile. A Life member who rejoins with service restarted at zero comes
  back as Regular.
- **Public website.** Each page is edited on its own screen, with its photo.
- **Public forms** point out a wrongly formatted answer before the form is sent.
- **Driver exceptions.** A chief can take back a request they raised, or turn down
  one raised for them. Approving still needs another chief.
- **Evaluations.** Amending one keeps the figures it was first written on.
- **Exports.** The Audit Log file follows your search, and Excel shows accented
  names correctly.
- **Finance.** Screening Invoices is under **Reports** in Finance Administration.

**Screenshots:** 18 need replacing, 7 are needed and 1 needs checking; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 26 – 27, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-26--27-2026).
Before upgrading, read
[`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md):
campaign totals can go up, and some members' hire dates change.

- **Stay in a knowledge test.** Members read the rules before starting. Switching
  apps or tabs, or locking the phone, counts as leaving. On most tests the third
  time submits the test. Officers set the number for each test and see how often
  each member left. See [Training](Module-Training#knowledge-tests).
- **No signal? The app waits.** Opening it without a connection used to send you
  to the sign-in page. It now says **No signal** and opens by itself. After a
  long wait you may have to sign in again, and **unsent work on the phone can
  then be lost**, so send it before you lose signal.
- **Public website.** A fourth look, **Fire station**, is drawn in your own
  apparatus colors. Every look can show your photos, and a news post can have
  one. See [Public Website](Public-Website).
- **Your work moved.** What is waiting because of your positions is now on the
  dashboard's **My Department** tab, with a count beside its name.
- **Fundraising events count.** What an event made after expenses is added to its
  campaign's total. Do not also record it as a donation. See
  [Grants & Fundraising](Module-Grants-Fundraising).
- **Members.** The list brings you back to where you were. Class and status are
  one line on the profile. A member's first stint of service always starts on
  their hire date.
- **Being excused.** The President can approve their own request for a business
  meeting, and the Chief for a training session. Nobody else can approve their
  own. The meeting settings are now in Events settings, under **Attendance**.
- **Private meetings.** Somebody outside the meeting cannot answer its RSVP at
  all. Before, **Not going** was accepted.
- **Email Templates → Recipients** now lists requests for attendance credit,
  with the member's name.
- **Finance.** A draft left in a locked year can be cancelled. The QuickBooks
  export checks every file a payment went out in. See [Finance](Module-Finance).
- **Backups.** One a month is kept for a year. Making the keys runs an encrypted
  backup straight away. See [Backup & Recovery](Backup-Recovery).
- **Phones.** The installed app stays clear of the notch and clock on an iPhone
  or iPad. Edge on Windows can turn on push notifications.

**Screenshots:** 10 more need replacing, 9 are needed and 2 need checking; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 25 – 26, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-25--26-2026).
Before upgrading, read
[`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md):
sign-in credentials saved in old Settings boxes are deleted for good.

- **The dashboard shows your work.** Members whose positions carry department
  work see **Your work as (position)** on the **Personal** tab: what is waiting
  on them, most urgent first. **Choose areas** changes the order or hides an
  area.
- **Dashboard totals that asked for nothing are gone**, such as active members,
  upcoming events, cash flow, Today's Staffing and Workload Balance.
- **A bounced dues check can be reversed.** Open the member's **Payment
  history**, select **Reverse payment** and give a reason. The balance is owed
  again. The member sees it on **My Dues** but is not emailed. See
  [Finance](Module-Finance).
- **Retiring a dues schedule now stops its late fees and emails**, as well as
  its billing. Dues already billed are still owed.
- **Your own requests no longer appear in your Approvals list**, because
  somebody else has to decide them.
- **Zeffy payments can be marked as handled**, with a note, once a treasurer has
  dealt with them by hand. See [Zeffy](Integration-Zeffy).
- **Single sign-on comes first.** If your department uses Google, Microsoft or
  Authentik, the sign-in page opens with that button. **Sign in with a
  password** is under it. See [Authentication](Security-Authentication).
- **Medical supplies:** a spot on a truck that a crew has counted as empty is no
  longer listed as expiring.
- **Release candidate:** the version is now 1.0.0-rc.2. Its
  [release notes](https://github.com/thegspiro/the-logbook/blob/main/docs/release-notes/1.0.0-rc.2.md)
  say what the pilot covers and what has to be true before 1.0.

**Screenshots:** 38 need replacing, 6 are needed and 5 need checking; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 24 – 25, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-24--25-2026).
Nothing in the app changed. Two security reviews finished, and the guides now
state two limits on private meetings that are not fixed yet:

- **The Audit Log shows a private meeting's title** to anyone who can read the
  log, invited or not. As installed, that includes the Captain, Lieutenant, Vice
  President, Treasurer and Board of Directors positions. Until it is settled,
  give a sensitive meeting a plain title, such as "Executive session". See
  [Audit Logging](Security-Audit-Logging#titles-of-private-meetings).
- **The list of who was left out** of a private meeting is not on any screen
  that invited members see, but it is in the data their browser receives. See
  [Events](Module-Events#restricted-events).

**Screenshots:** none new; the list from December 23 – 24 is still open.

## Recent changes: December 23 – 24, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-23--24-2026).
Before upgrading, read
[`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md):
one kind of duplicate dues record stops the upgrade until the treasurer settles
it.

- **Private meetings.** The event form now asks where the final minutes
  publish: nowhere (the default), the members' library, the public page, or
  both. Members who are not invited see only a **Private meeting** block for the
  room. These meetings no longer count toward voting attendance. See
  [Events](Module-Events).
- **Event check-in codes change every minute.** Show the code on a screen; a
  printed one stops working.
- **Reimbursement requests.** A type can ask for a service commitment and say
  what a member repays if they leave early. The finance office is emailed and
  records the repayment. A type can also name a training course, which goes on
  the member's record as scheduled when the request is approved. See
  [Finance](Module-Finance).
- **Dues and clinic bills.** A treasurer can mark a member's dues exempt, and
  one dues schedule can bill each period. **Screening Invoices** matches a
  clinic's bill to the visits it covers.
- **Leave of absence lowers admin hours targets**, as it does for training. See
  [Admin Hours](Module-Admin-Hours).
- **Members.** Officers can bring back a former member who had more access than
  they do; the member returns without the old rank and positions. Ranks can be
  retired. The Chief and the President can assign most other offices. See
  [Roles](Role-System).
- **Settings → Authentication** now shows whether the server is set up for
  Google, Microsoft or Authentik sign-in. The old boxes for keys are gone.
- **Critical security alerts are emailed** as they are raised.
- **Inventory.** Low-stock emails go out when something changes, not every day.
  Return reminders now include issued uniforms. The quartermaster is emailed
  about new gear requests. End a part-delivered order with **Close short**.
- **Scheduling.** Dashboard staffing tiles open a filtered list with a **Clear**
  button. Members are told when they are taken off a shift. An intact seal also
  clears a bag's **Present** and **Function** lines. See
  [Scheduling](Module-Scheduling).
- **Training.** There is a **Categories** screen for training categories.
  Certificate reminders are retried, and start again when the expiry date
  changes. See [Training](Module-Training).
- **Videos.** Series for treasurers, historians, event managers, quartermasters,
  inventory managers and others are filmed; many older guides were filmed again.

**Screenshots:** 11 need replacing, 9 are needed and 6 need checking; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 22 – 23, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-22--23-2026).

- **Templates for private and online meetings.** An event template can now be
  limited to chosen positions and carry how members attend and the meeting link.
  It keeps no names. Existing templates stay open to everyone, so check any you
  use for a private meeting. See [Events](Module-Events#event-templates).
- **Finance Administration.** Finance officers' pages now share one header with
  area cards: Overview, Budgets, Approvals, Dues, Reports and Settings. Finance
  managers also see headline figures and what needs attention. Links and
  permissions are unchanged. See [Administration Pages](Administration-Pages).
- **Dues are overdue the day after the due date**, not on it, and the late fee
  comes a day later too. If you set due dates a day late to allow for that, set
  them back.
- **Budgets.** Fiscal years cannot overlap, and a request must use a budget line
  from its own year. See [Finance](Module-Finance).
- **Grants.** Compliance tasks are also created for a grant entered as Awarded,
  and when dates are added later. The closeout report is due 120 days after the
  grant ends (it was 90) unless you enter a date. Hand corrections to a Zeffy
  donation now stay. See [Grants](Module-Grants-Fundraising).
- **Store stock is what is on your shelf.** Each order lowers it and a
  cancellation puts it back, across every order window. **Check each item's
  number once.** Members can no longer cancel an order that has money on it.
- **Elections.** A tied motion always fails. A failed quorum no longer creates a
  runoff. Emailed ballot links check who may vote at the moment of voting. No
  candidate can be added once nominations close. See
  [Elections](Module-Elections).
- **Applicants.** An interview stage counts different interviewers, withdrawing
  an applicant takes them off the ballot, and moving one back clears later
  sign-offs. See [Prospective Members](Module-Prospective-Members).
- **Minutes.** Approved minutes take no new action items, and the meeting's
  attendance is locked. **Reopen for Correction** unlocks both.
- **Forms.** A form an applicant stage uses cannot be archived.
- **Inventory.** The CSV import button counts only the rows that will import,
  and amounts no longer show two dollar signs.
- **ID cards and NFC tags.** You can change more than 200 at once.
- **Email recipients.** The Recipients tab now lists event and department message
  titles, except for restricted events and messages not sent to everyone.
- **AWS.** There is a ready-made way to run The Logbook on AWS. See
  [Installation](Installation).

**Screenshots:** 5 are needed and 6 need replacing, counting those open from the
last pass; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 21 – 22, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-21--22-2026).

- **Invite only some members to an event.** On **Create Event** or **Edit
  Event**, tick **Only invited members** under **Who Can See It**, then choose
  positions, add members, or leave someone out. Nobody else sees the event.
  Officers who can manage events can do this. Templates do not carry it yet, so
  set it on each new event. See [Events](Module-Events#restricted-events).
- **Virtual and hybrid meetings.** **How members attend** offers **In person**,
  **Virtual** and **Both**, with a meeting link. Members select **Join the
  meeting** on the event page. See [Events](Module-Events#attendance-mode).
- **Seats at a restricted event follow who is invited.** A member taken off the
  list gives up their seat to the next person on the waitlist. An event with
  applicants linked to it cannot be restricted.
- **Last-day waiver requests.** The Chief (and the President, for a business
  meeting) hears about one five minutes after it is filed. Withdrawing and
  asking again restarts the wait, so they hear once. See
  [Training](Module-Training).
- **Training history files are limited to 5,000 rows.** Split a longer CSV
  before using **Import History**.
- **Screening costs report.** A requirement whose billing changed now shows one
  row for each way it is billed. Totals are the same. See
  [Finance](Module-Finance).
- **On phones,** checkboxes and choices line up on the left, and the expiry
  label on My Training sits under the item's name.
- **The Member Feedback Survey starter no longer says it is anonymous.** A
  signed-in member's name is saved with their answers. Use a suggestion box for
  feedback without names.
- **Videos.** Five new scripts are written and not yet filmed: Treasurer,
  Historian, Quartermaster, Inventory Manager and Communications.

**Screenshots:** 4 new ones are needed and 3 need replacing; see
[`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 20 – 21, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-20--21-2026).

- **Cover a grant overrun from a second budget line.** When a purchase or
  check request costs more than its grant line has left, the requester can
  pick another budget line under **Cover the difference from**. That line's
  owner approves or denies the cover on **Approvals** (they are emailed
  "Cover requested"), and only then does the request go on to final approval.
  The grant line records what it had left and the cover line the rest, and
  exports and QuickBooks carry both parts. Expense reports and advances cannot
  name a cover. See [Finance](Module-Finance).
- **Restricted events.** An event can now be limited to chosen positions and
  members. Everyone else does not see it anywhere: not in lists, calendars,
  reminders, the public calendar, room tablets or chat posts. It still holds
  its room, and shows as **Private meeting** where a booking must be named.
  Events can also be marked virtual or hybrid with a meeting link. **There is
  no screen for either yet**; they are set through the API for now. See
  [Events](Module-Events#restricted-events).
- **The member roster shows current members.** **Total Members** and the
  list count only current members. Membership managers also see a **Former**
  tile for dropped and retired members, and nobody else is sent former
  members in pickers or the directory. Roster filters are kept for the rest of
  the day in this browser; search is not kept.
- **Imports read files in the department's time zone.** Both Historical Data
  Import and Shift History Import now read every file in the department's
  time zone, and the zone picker is gone: export the file in that zone. A
  shift history draft uploaded before the department's zone was corrected
  warns and offers **Re-read in** _zone_. Business meetings from one evening
  make one meeting. See [Shift History Import](Scheduling-History-Import) and
  [Historical Data Import](Integration-Historical-Data-Import).
- **What each screening visit cost.** Once a screening visit has happened, the
  screening officer can record **This visit's cost** and **Who paid the
  clinic** on the record. The finance forecast now prices held visits from
  what they actually cost. See [Medical Screening](Module-Medical-Screening).
- **Audit exports leave out medical entries** for anyone without View medical
  screening, as the Audit Log screen already did.
- **Elections.** A ranked-choice template can no longer be applied to a race
  that needs a supermajority, since instant runoff ignores the bar. Long
  sections in the election PDFs repeat their heading with "(continued)".
- **Videos.** Nine more guides are uploaded and linked, and the videos have
  new thumbnails, playlist covers and title and end cards.

**Screenshots:** 7 new ones are needed, 5 need replacing and 4 need checking;
see [`docs/training/SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 18 – 20, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-18--20-2026).

- **Require attendance at a number of events.** A compliance profile can now
  require members to attend a set number of events of chosen types each
  month, quarter, half year or year, set under **Required Event Attendance** in the
  profile form. Members see their progress on their profile, officers who
  can view compliance records see everyone's, a new **Event Attendance
  Requirements** report lists the figures, annual reviews can use them, and
  members can get a quarterly reminder email, which they can turn off unless
  the department makes it required. Drafts and an RSVP
  alone do not count. See
  [Compliance Configuration](Compliance-Configuration).
- **Reimbursement requests now go all the way to payment.** Approving a
  request holds the money on its budget line. The member then sends a
  completion claim with their proof, a finance manager checks it, and each
  payout stage is paid through an expense report or check request. A request
  with an Ends date lapses if no claim is sent in time, with an email 14 days
  before. Pay or cancel approved requests before locking a year. See
  [Finance](Module-Finance#reimbursement-requests).
- **Closing years still take requests.** A year in its closing period is
  listed as "FY 2026 (Closing)" and takes late requests; everything must be
  decided and paid or cancelled before it is locked. Suspended members can
  still read their own finance requests but change nothing.
- **Red error notices stay until you close them.** Select the X ("Close this
  notice"). Long ones scroll, the X can be reached with Tab from inside a
  dialog, and signing out clears them. Green notices still close on their
  own. See [Troubleshooting](Troubleshooting).
- **Election attendance rules count business meetings.** A new attendance
  rule starts with **Business meeting** ticked, and older tiers' percentages
  count business meetings only. See [Elections](Module-Elections).
- **Evaluations.** A grade the evaluator confirmed now says "Confirmed by the
  evaluator." Long sections of a signed PDF continue onto the next page with
  "(continued)" headings. See [Evaluations](Module-Evaluations).
- **Events and scheduling.** Volunteer reminders name the setup arrival time.
  Edit Times refuses a check-out before the check-in. A link to a week or
  month on the schedule opens with that day selected. See
  [Events](Module-Events) and [Scheduling](Module-Scheduling).
- **Smaller fixes.** A donor marked anonymous now reads "Anonymous" on every one of their
  gifts for members who can only view fundraising.
  The public website shows minutes statuses in words. A cancelled store order
  no longer shows a balance due. The ID Cards menu appears for a member who
  holds only the card permission. The requirement card again warns when no
  certificate is on file.

## Recent changes: December 17 – 18, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-17--18-2026).

- **Knowledge tests got a lot bigger.** Officers can share questions between
  tests through question banks, draw a different paper for each member by
  topic and question type, build scenario blocks that reveal one question at
  a time, and use 19 question types. Open-ended answers and uploaded photos or
  videos wait in a **Grading Queue** for an officer, and one test can count
  toward several requirements. See [Training](Module-Training#knowledge-tests).
- **Pay for grant purchases through Finance.** Choose **Paid from grant** on a
  purchase request, check request or expense line. Approval reserves the money
  on the grant line and payment records it on the grant, so the grant and the
  books match. Recording grant spending by hand is for money spent outside
  Finance and needs the Finance manager permission. See
  [Finance](Module-Finance#paying-from-a-grant) and
  [Grants & Fundraising](Module-Grants-Fundraising).
- **Ask before you spend: reimbursement requests.** Members can ask the
  department to approve a cost, such as EMT school, before paying it, under
  **Finance > Reimbursement Requests**. The treasurer sets up the types, with
  their documents, limits and approval route. Approving a request does not pay
  it yet. See [Finance](Module-Finance#reimbursement-requests).
- **What physicals will cost.** A screening requirement can carry a cost per
  visit, prices for particular positions and how the clinic bills.
  **Finance > Reports > Screening costs** turns those prices into a
  month-by-month forecast against a budget category. No names or results
  reach Finance. See [Medical Screening](Module-Medical-Screening).
- **Administration menu names match their pages.** The rows now read
  **Members Administration**, **Events Administration**, **Training
  Administration**, **Scheduling Administration** and **Inventory
  Administration**; Store Admin is **Department Store** under Administration,
  and the member link is **My Admin Hours**. Several review buttons now read
  **Deny**. See [Administration Pages](Administration-Pages).
- **Menus follow the real permission.** Integrations opens for the
  integrations permissions rather than full settings access, editing an
  apparatus also needs permission to view apparatus, **Add Facility** needs
  permission to create facilities, and **Add Member** is its own page for
  anyone who can create members. Old notification buttons no longer lead into
  a switched-off module. See [Role System](Role-System).
- **Inventory Status report matches the Inventory pages.** Supplies kept in
  lots count their in-date units, low stock follows the category's threshold
  and **Total Value** multiplies by the units on hand. Fulfilling a gear
  request accepts any item of the size and style asked for, and a failed
  fulfilment leaves the request **Approved** with nothing issued. See
  [Inventory](Module-Inventory).
- **Room kiosks keep Window events until check-in really closes.** A
  Window-type event stays on the room's display, NFC tag and ID-card reader
  for its minutes after the end. An event whose attendance has been finalized
  leaves the room. See [Events](Module-Events).
- **Volunteer setup time is credited.** At an outreach event with a setup
  time, a volunteer from the signup sheet is credited from the arrival time,
  not the public start. Other attendees are credited from the start, and the
  setup time is locked once attendance is finalized. See
  [Events](Module-Events).
- **A training manager cannot move an event that came from a public
  request.** Changing its date, time or volunteer setup time, or postponing
  it, also reschedules the request, which needs an event manager. Other edits
  are unaffected. See [Events](Module-Events).
- **Smaller fixes.** A waiver request filed on its last day alerts the Chief
  as soon as it is filed. Evaluation forms list every band of the scoring rule
  under a suggested rating. Attendance Trends counts the whole last day of its
  period, and dashboard event counts leave out drafts. The Learning Center's
  **Continue** opens your next unfinished task.

## Documentation QA follow-up: December 18, 2026

See the [engineering audit](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#documentation-qa-follow-up-december-18-2026).

- [Onboarding](Onboarding) now shows the required encryption-key step, which
  modules are always on, and the current communication choices.
- The guides now point to **My Account → Security** for personal MFA and to
  **Categories** for [Admin Hours](Module-Admin-Hours) QR printing. The
  Notifications and Admin Hours tab lists match the app.
- The setup guides now list the required MySQL root password for Docker
  Compose and explain how to point Vite at a different backend port.

## Recent changes: December 16 – 17, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-16--17-2026).

- **Volunteer setup time on outreach events.** An outreach event, a public
  request being scheduled and an outreach template can set **Volunteer
  Setup**: how long before the start volunteers are told to arrive. The
  public and the requester are still told the start; the volunteer signup
  sheet, the event page and the volunteer call email give the arrival time.
  Editing a request's calendar entry now also moves the request's confirmed
  date and its signup sheet. See
  [Events](Module-Events) and [Scheduling](Module-Scheduling).
- **Hours Board (new).** A department can switch on a board of each member's
  hours and calls for the year, for awards, under Members Admin → Settings →
  **Hours Board**. Officers set up lists by rank or position and choose which
  are leadership only. See [Hours Board](Module-Hours-Board).
- **Accessibility.** Screen readers now announce the new page after a link
  is followed.
- **Elections.** A tied Approve/Deny motion fails under the default tie
  policy, and a membership vote stage's pass rule (such as two-thirds) now
  reaches its ballot item. Paper ballots need the number of ballots when a
  share bar applies. A ranked-choice race cannot carry its own winning rule.
  The ballot builder puts the saved ballot back when a save is refused. A
  runoff keeps a candidate credited with merged write-ins. See
  [Elections](Module-Elections).
- **Scheduling.** A shift with attendance cannot be cancelled. A shift
  officer who leaves the crew stops being the officer. A copied address gets
  one roster per shift. A shift closed out late still sends its summary. See
  [Scheduling](Module-Scheduling).
- **Events and admin hours.** An apparatus night's hours category now
  credits only its seated crew. A custom event category's hour mapping is
  now used. Fundraisers, ceremonies and social events appear on every public
  surface, not only the website. The RSVP deadline moves with a moved start.
  See [Events](Module-Events) and [Admin Hours](Module-Admin-Hours).
- **Attendance waivers.** A request made on its last open day, or on the
  morning it closes early, is still escalated to the deciders.
- **Deployment.** Several departments can each have their own install on one
  host, and two migration runs can no longer start at once. See
  [Docker Deployment](Deployment-Docker) and the upgrade notes.
- **Owner decisions.** About twenty more items the guides called "open" now
  say what was decided and that it is not built yet.

## Recent changes: December 15 – 16, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-15--16-2026).

- **Suspension.** A department can now choose what a suspension blocks:
  signing in (read-only), attending training and events, and working shifts,
  each switched on its own under Members Admin → Settings → **Suspension**.
  A suspended member never acts as an officer. See
  [Role System](Role-System).
- **Members and administration.** **Reporting Lines** draws an org chart from
  supervisor assignments. A notice points out positions missing a permission
  they need. Officer emails now go to the members who hold the duty, such as
  the Quartermaster for low stock, instead of the IT Manager.
- **Elections.** A new **Two-thirds** winner rule. Members see their own
  election eligibility on their profile. Paper ballots are counted as votes,
  a nominee can decline after accepting, a refused ballot email is logged as
  failed, and a ranked-choice tie for last place with no winner is handled.
  See [Elections](Module-Elections).
- **Training and compliance.** A department chooses whether training done in
  an excluded month counts now or waits until the month closes. Exempt
  members are graded and labelled, and former members are graded through
  their last day. Historical import understands more hour formats and flags
  duplicates for review. See [Training](Module-Training) and
  [Compliance Configuration](Compliance-Configuration).
- **Medical screening.** Medical officers get a daily clearance digest email.
  See [Medical Screening](Module-Medical-Screening).
- **Events and meetings.** Edit, cancel and postpone notices reach the
  waitlist; raising or removing Max Attendees promotes waitlisted members;
  checking in makes the answer **Going**; notices are only sent to members
  they are true of, and the Messages tab stays after finalize. Attendance
  waivers can be withdrawn for a whole series, and officers get warnings
  before a request closes undecided and a waiver report. See
  [Events](Module-Events) and [Meeting Minutes](Module-Meeting-Minutes).
- **Scheduling.** Who can open a shift is now enforced on its crew,
  attendance and calls. Approving time off no longer cancels a seat on a
  shift before today. Ending a standing series is saved before its dates are
  released. Summary counts leave out cancelled shifts. See
  [Scheduling](Module-Scheduling).
- **Store, integrations and deployment.** Store sales tax keeps three
  decimals. Salesforce updates must carry a signed timestamp. The backup's
  restore drill now runs inside the backup container, and MySQL reports
  healthy only once the application user can connect; see
  [Backup and Recovery](Backup-Recovery) and the upgrade notes.
- **Owner decisions.** Many items the guides called "open" have been decided;
  they now say what was decided and that it is not built yet.

## Recent changes: December 14 – 15, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-14--15-2026).

- **Medical screening.** A requirement can be marked **Required for duty**,
  and a member who is overdue on one is not cleared for duty. **Start from a
  standard** adds the NFPA 1582 components in one step. A department chooses
  how much of their own screening record members see. See
  [Medical Screening](Module-Medical-Screening).
- **Scheduling.** Seats can require medical clearance (Scheduling Settings,
  **General**), warning or blocking a member who is not cleared; a scheduling
  manager can override with a reason that goes to the audit log only. The
  automatic-generation skip notice now reaches schedulers by rank, and the
  Shift Compliance percentage matches the hours shown. See
  [Scheduling](Module-Scheduling).
- **Administration header.** Officer pages inside Events, Inventory, Finance,
  Training and Skills Testing now use the Administration header and trail, and
  header buttons lay out on a phone like every other page header. See
  [Administration Pages](Administration-Pages).
- **Email history.** Every email The Logbook sends is now in Message History.
  Test ballots are no longer counted as real sends. See
  [Communications](Module-Communications).
- **Events and meetings.** An annual "fifth Tuesday" series skips years
  without one; a check-in window can close as the event ends; **End Event**
  is refused before the event starts; the waitlist follows the order members
  joined it. Approved minutes keep the quorum bar they were graded on. The
  Event Attendance report now agrees with the events dashboard. See
  [Events](Module-Events) and [Meeting Minutes](Module-Meeting-Minutes).
- **Training.** Hours show on the quarter hour they are graded on, a
  year-crossing requirement is prorated over its own months, certificate
  expiry is checked against today, and historical import refuses negative
  hours. See [Training](Module-Training) and
  [Training Compliance Calculations](Training-Compliance-Calculations).
- **Elections, finance, grants, store and apparatus.** Ranked-choice ties for
  last place are broken by earlier rounds, and shares show to two decimals.
  The budget summary counts committed money; the grant report counts past-due
  open tasks as overdue; store tax rounds a half cent up, as the checkout
  preview does; a fuel log never moves the odometer back. Inventory's
  **Below par** figure matches the low-stock list.

## Recent changes: December 13 – 14, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-13--14-2026).

- **Administration pages.** Every administration page now has the same
  header. Its trail starts at **Administration**, and a record's page shows the
  record's name in the title instead of a **Back to …** link. The shift history
  import review now opens inside the Scheduling Administration header. See
  [Administration Pages](Administration-Pages).
- **Elections.** Proxy votes are set up by choosing both members by name. A
  member who can vote only for an office no ballot item covers now gets a
  ballot, and **Preview Ballot** shows every race. See
  [Elections](Module-Elections).
- **Training.** The expiring-certificates screen covers the whole window you
  pick, and renewed cards and former members are no longer listed as expired.
  The forecast's last card counts certificates expiring in 90 days. The hours
  box appears only on hours-based requirements, two-year requirements read
  **Every 2 years**, the two review-notification checkboxes now work, and
  expiry emails stop when Training is switched off. See
  [Training](Module-Training).
- **Skills testing.** Officers are no longer offered buttons to decide their
  own results, and the void dialog says correctly when a member never sees the
  reason. See [Skills Testing](Module-Skills-Testing).
- **Public forms.** A form or outreach request sent twice by a double tap or a
  dropped connection is saved once; the visitor sees the same thank-you.
- **Apparatus.** The fleet list shows each unit's next expiration date, red
  when expired and amber within 60 days. See [Apparatus](Module-Apparatus).
- **Administration and security.** Role Management shows module-wide and
  full-access positions correctly. Three modules that do nothing yet say
  **Not in effect yet**. The setup checklist counts current members only, and
  its integrations step can be finished. Security alerts name the member, the
  Audit Log says "no matching account" for unknown sign-in names, and Error
  Monitor names the scheduled task. **Check for updates** says it compares
  with your server.
- **Backups.** Administrators see a red notice when the nightly backup or its
  restore check fails, or when no backup has run for two days. See
  [Backup and Recovery](Backup-Recovery).
- **Members, events and other screens.** Imported probationary members stay
  Probationary, and statuses are spelled the same everywhere. Tapping
  **Going** on a session ahead of your training phase asks **RSVP anyway?**.
  Past events say how many replied going. Returned minutes read **Returned for
  changes**. **Receive Stock** is available on a phone, and store email
  previews show the email again.
- **Installation guides.** Memory guidance now agrees everywhere: about 3 GB at
  minimum, and 2 GB is not enough. The Raspberry Pi command includes the
  production file.

## Recent changes: December 12 – 13, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-12--13-2026).

- **Outreach reminders.** Three days before an outreach event, the organizers
  and Community Outreach Managers are emailed if essential volunteer roles are
  still open. The morning after, one close-out reminder asks for whatever is
  missing: the headcount, "How it went", or both. Both are under **Manage
  Events → Settings → Outreach Reminders**. See [Events](Module-Events).
- **Outreach requests and volunteers.** **Email status link** on a request's
  page sends the requester their private status page, with an optional note. A
  volunteer can **Offer to someone…** to hand their seat to a named colleague; a
  full role has a waiting list; and an event whose photos were taken without
  consent shows **Do not publish photos**. The Community Outreach Manager can
  fill signup sheets but no longer duty shifts, and a sheet's time moves only
  with its event.
- **Training.** An officer can withdraw a qualification that came from
  training; it stays on the profile marked **Withdrawn** until restored. A
  waiver series can be approved at once with **Approve all**. Hours
  requirements are graded on the hours shown (training programs still need the
  full hours), and **Required** on the monthly training emails now saves with
  **Save Configuration**. See [Training](Module-Training).
- **Email.** **Email Templates → Footers** can make every email always light,
  and the preview has a Light/Dark switch. Store emails carry the whole order
  in plain text. See [Communications](Module-Communications).
- **Administration.** The Audit Log has an **Export** button for officers
  allowed to export it, and downloads of applicant documents and training
  attachments are logged. A report can be sent to **Google Sheets** in a
  department Shared Drive. A ranked-choice race whose final two finish level
  is now a tie.
- **Smaller changes.** An apparatus night's crew card has **Message crew**. A
  store window can be cancelled (**Cancel window**) or, with no orders,
  deleted. Grant compliance tasks and mistaken campaigns can be deleted; grant
  opportunities and applications cannot. Apparatus custom fields, which no
  screen showed, are gone. On Unraid, the backend's folders and the new audit
  archive folder are owned correctly.

## Recent changes: December 11 – 12, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-11--12-2026).

- **Department qualifications.** A training officer can define the
  department's own qualifications (a rescue swimmer, a tiller operator) under
  **Training Admin → Curriculum → Qualifications**, record them on members, and
  require them for seats the department created. Built-in qualifications are
  still entered by whoever can manage member profiles. A course can certify a
  department qualification; pointing a course at a built-in one also needs
  **Manage member profiles**. A card an officer entered keeps its own dates,
  and the profile shows when completed training also supports it. See
  [Training](Module-Training).
- **Trainers for any seat.** **Scheduling Settings → General → Seat trainers**
  names the trainer card for any seat, including the department's own. Once a
  shift has a training seat for that seat, only a member with the card can sign
  into it; an officer can still assign someone else, with a warning. A training
  program can now target a department seat. See [Scheduling](Module-Scheduling).
- **Waivers for a whole series.** Declining a recurring series and asking to be
  excused sends every request in one go: all are made or none is, and each
  decider gets one notice and one email for the series.
- **Outreach events.** Event templates keep the volunteer signup sheet, and
  five ready-made outreach templates can be added from **Starter templates**.
  Members see **Volunteers needed · N open** on the events list. The Community
  Outreach Manager can now seat members on the signup sheets (and on no
  other shift), and a Recruitment event can open a signup sheet. See
  [Events](Module-Events).
- **Who receives what.** **Email Templates → Recipients** shows who received
  each automated email and notification over a period, by message or by
  position, with a link to the setting that changes it. See
  [Communications](Module-Communications).
- **Smaller changes.** Skill sheets marked **Assigned Members Only** are now
  visible to the member a test names; the equipment request queue calls a
  returnable fulfilment a **Temporary loan**; a qualification's edit and remove
  buttons stay on its row. Unused code, types, styles and API client methods
  were removed, with no visible effect.

## Recent changes: December 10 – 11, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-10--11-2026).

- **Training shifts.** An officer can make a shift a training shift: a driver
  or officer candidate rides in a **(training)** seat beside a designated
  **Driver Trainer** or **Officer Trainer**, does not count toward the crew, and
  their shift report is filed against their program. The trainer can be made
  the evaluator for that report. See [Scheduling](Module-Scheduling).
- **Monthly training emails.** Departments can switch on three: a summary for
  every member, a report for the training officer, and an escalation to the
  chief for anyone out of compliance longer than a requirement's
  **Tell the chief after this many days out of compliance**. They are on the
  **Thresholds** tab of **Compliance Settings**. See
  [Compliance](Module-Compliance).
- **Waivers.** An officer deciding a session waiver now sees **Waivers used**
  for that member, and a warning before an approval that would go past the
  department's limit.
- **Public website.** **Preview website** shows the site as last saved, even
  before it is published, and a draft or scheduled news post can be previewed on
  its own. Once a website address is set, the news has an RSS feed residents can
  follow. See [Public website](Public-Website).
- **Events and outreach.** A low-rating follow-up note can be edited without
  changing who followed up or when; a member who says Not Going no longer shows
  **Has a request**. A rare "This link has no voting token" on a good ballot
  link, mostly in Safari, is fixed. See [Events](Module-Events) and
  [Elections](Module-Elections).
- **For administrators.** A server restart re-runs every daily task whose time
  has already passed that day, so the low-stock email can arrive twice; restart
  between midnight and 00:30 to avoid it (CI2-11, still open). Slack, Discord
  and Teams posts now show times in the department's time zone. Footer edits
  are in the audit log. On a shared station computer, the store cart and
  **My Orders** are cleared when one member signs out and another signs in.
- **Reviews of 21 more modules** fixed many smaller problems. The ones you may
  notice: Member ID Cards, Member Audit History, My Checklists history, the
  QuickBooks chart of accounts and document folder positions say when they
  failed to load and offer **Try again** instead of looking empty; starter form
  templates now arrive with their answer options; the documents list fits
  tablets; applicants from another pipeline get the right stage buttons; and a
  scheduled email with too many addresses gets a clear message instead of a
  server error.
- **Videos** now end with **TheLogbook.us/help**, which opens the video
  library.
- **Training guides** were updated for all of the above. Seventeen new
  screenshots are needed and two existing ones need replacing; the list is in
  [`SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 9 – 10, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-9--10-2026).

- **Every fundraising campaign has its own page on the public website**, at
  `/support/<address>`, linked from its card on the Support page with
  **More about …**. **Approved donor names have moved off the Support page**
  onto each campaign's page, under **With thanks to**; tell whoever looks after
  the website. A gift can also carry the **Name to show publicly** the donor
  asked for; it is reviewed like any other name, and changing it after approval
  sends it back for review. See [Grants & Fundraising](Module-Grants-Fundraising)
  and [Public website](Public-Website).
- **News posts can be scheduled.** Choose **Appears on the website** when
  publishing, and the post stays off the site until then; **Publish now**
  brings it forward. See [Public website](Public-Website).
- **Reports download as Excel**, beside CSV and PDF. The workbook has real
  numbers and dates under a frozen, filterable header.
- **iPhone photos (HEIC) are accepted on nearly every upload**: training
  records, Documents, event and minutes files, prospect documents, apparatus
  and facility files, and finance receipts. They are kept as JPEGs with the
  location and other hidden details removed, so `IMG_1234.HEIC` becomes
  `IMG_1234.jpg`. WebP and GIF images now lose their hidden details too.
  Profile photos, equipment checks, the store and logos still refuse HEIC. See
  [Security & privacy](Security-Privacy).
- **Automatic jobs run at their set times** on the department's timezone
  (Settings → Organization → Profile) instead of whenever the server last
  restarted. Daily emails therefore arrive at predictable hours. See
  [Scheduling](Module-Scheduling).
- **Compliance thresholds.** Saving a department threshold that would leave a
  profile's at-risk mark above its compliant mark is refused, and the message
  names the profile to change first.
- **Events.** The Feedback list always keeps the low ratings nobody has
  followed up; CRR **Edit** now warns about repeat visits; a request postponed
  as TBD and then re-scheduled gets its apparatus crew back (seats open, nobody
  emailed). A youth firesetter case's child age is now encrypted. See
  [Events](Module-Events).
- **Reviews of six modules** (medical screening, apparatus, facilities,
  inventory, elections, meeting minutes) fixed dozens of smaller problems. The
  ones you may notice: a list that fails to load now says so and offers
  **Try again** instead of looking empty; **a kit is now issued whole or not at
  all**; gear still with a member cannot be returned to service; facility
  uploads take 50 MB documents and 20 MB photos; physicals reminders go out
  between 06:00 and noon; nominations cannot be made after they close. See
  [Medical screening](Module-Medical-Screening), [Apparatus](Module-Apparatus),
  [Inventory](Module-Inventory), [Elections](Module-Elections) and
  [Meeting minutes](Module-Meeting-Minutes).
- **Training guides** were updated for all of the above. Thirteen new
  screenshots are needed and four existing ones need replacing; the list is in
  [`SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 8 – 9, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-8--9-2026).
Nothing in the application changed in this period; members and officers will
see no difference.

- **Installing on AWS.** The
  [AWS guide](https://github.com/thegspiro/the-logbook/blob/main/docs/deployment/aws.md)
  was walked through on a brand-new AWS account and corrected. It now explains
  that newer accounts work in one Region chosen by AWS, warns against the
  Ubuntu image that bills for SQL Server, asks for an encrypted disk and an
  Elastic IP, and tells you to **save the keys in `.env` before the first
  start** and to **run the setup wizard straight away**, since anyone who
  reaches the address can start it until it is finished. Updating no longer
  asks you to run migrations by hand: the backend does it as it starts. The
  Synology guide's update steps now say the same. See
  [Production deployment](Deployment-Production).
- **Security reviews.** Two more review passes (permissions and roles; the
  public website and webhooks) found nothing new.

## Recent changes: December 7 – 8, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-7--8-2026).

- **History now keeps the department's stations.** Each firehouse gets its own
  page: address, opening and closing dates, earlier names, and the apparatus,
  photos, documents and articles linked to it. **Stations already on the list
  became drafts after the upgrade**, so the historian must publish each one
  before members can open it. See [History](Module-History).
- **Physicals.** Members can book their own appointment and mark it done from
  **Your physicals** on the Physicals page. If the department picks a
  category on the Info Page, members can claim the time as admin hours, which
  still need approval. An appointment booked too late for the day-before
  reminder now gets one on the morning. See
  [Medical Screening](Module-Medical-Screening).
- **Evaluations.** A member can throw away a saved draft response with
  **Discard draft**. Beside a suggested rating the evaluator sees the range
  that produced it. Very long answers no longer stop the signed PDF being
  made. See [Evaluations](Module-Evaluations).
- **Training.** Every Training page shows the same Training links strip. A
  skills test template's **View** icon opens a read-only page with **Print**,
  so reading a published sheet can no longer change it. A passed online
  knowledge test now counts toward department requirements, and the attempt
  limit holds there too. Many Training and Skills screens say "could not be
  loaded" with **Try again** instead of looking empty. See
  [Training](Module-Training) and [Skills Testing](Module-Skills-Testing).
- **Events.** The public website no longer shows who asked for an outreach
  visit: those events read **Community outreach event**. An event says
  **Check-in open** before it starts and **Happening now** once it is under
  way, and **You're checked out** after you leave. Organizers can filter the
  attendance list to members with dietary or accessibility requests. Emails
  about volunteering at an outreach event now say "event", and arrive once.
  See [Events](Module-Events).
- **Elections.** Anonymous votes now keep only the hour they were cast.
  Officers can void a vote from a member's receipt while voting is open. See
  [Elections](Module-Elections).
- **Finance and fundraising.** Changing a purchase request's fiscal year now
  clears its budget line, so check any request whose year you changed
  earlier. Fundraising managers are told, on the Campaigns page and by a daily
  email, when donor names are waiting for review. See
  [Finance](Module-Finance) and
  [Grants & Fundraising](Module-Grants-Fundraising).
- **Reports and security screens.** **Compare** explains when it cannot run.
  A scheduled report is never emailed twice. Security lists say when they show
  only the newest or oldest entries. Website API keys say **Copied!** only
  when the copy worked, and closing the key window asks first.
- **For the IT manager.** The Logbook **1.0.0-rc.1** is the first release
  candidate. Ready-built images can now be pulled and pinned with
  `docker-compose.release.yml` and `LOGBOOK_VERSION`; see
  [Docker deployment](Deployment-Docker). After a 30-minute pause in the setup
  wizard only the organization, stations and units are kept, so press
  **Continue** on the other steps again. If you edited a shift email
  template, it still says "shift" for outreach events. See
  [UPGRADING.md](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md).
- **Videos.** Three scripts said something no longer true: the installation
  video (release images), the setup video (what a pause keeps) and the
  elections video (what anonymity protects). Those beats need re-recording.

**Screenshots to take:** 14 new (among them a station page, **Your physicals**,
the read-only skills template, the attendance requests filter, the
names-waiting badge) and about nine to replace (Training Administration
without the new strip, two History pages, the attendance list). The list is in
[`SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Recent changes: December 6 – 7, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-6--7-2026).

- **Donors on the public website.** A fundraising campaign can now say
  nothing about donors (the default), show how many gifts it has had, or
  thank donors by name. A name appears only after a fundraising manager
  approves it, never with an amount, and several can be approved or declined
  at once. See [Grants & Fundraising](Module-Grants-Fundraising) and
  [Public Website](Public-Website).
- **Forms.** A published form has an **Unpublish** button. **Export CSV** now
  exports every submission, not just the page you are looking at. Dates and
  times are checked, and there is an **Other** category. See the
  [Documents & Forms guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/07-documents-forms.md).
- **Published minutes in Documents** open in place and can be downloaded,
  and count toward the folder's total size. See
  [Meeting Minutes](Module-Meeting-Minutes).
- **Shifts.** Once a shift is closed out, nobody can change its crew, not
  even a scheduling administrator. Reopen it to fix a mistake. Rooms whose
  building matches no station now show on Locations. See
  [Scheduling](Module-Scheduling).
- **Admin hours.** A list that fails to load now says so, with **Try again**,
  instead of looking empty. See [Admin Hours](Module-Admin-Hours).
- **Evaluations.** A grade the evaluator picks by name is kept, and the work
  of a deleted evaluator can be handed over. See
  [Evaluations](Module-Evaluations).
- **Training.** The cohort **Add member** button opens a name search. An
  inactive provider no longer offers **Sync Now**. See
  [Training](Module-Training).
- **Members and inventory.** The **Scan Member ID** page has a box to type a
  member's ID code when the camera will not work. **Assign Item →
  Temporary** creates a proper temporary loan. The dashboard hides buttons for
  modules that are switched off. See [Member ID Cards](Member-ID-Cards) and
  [Inventory](Module-Inventory).
- **Physicals.** Applicants, not just members, now get the day-before
  screening reminder. See [Medical Screening](Module-Medical-Screening).
- **Guest sign-in at a kiosk** locks an internet address out for 10 minutes
  after too many tries in a minute. On a busy venue's shared wi-fi, add guests
  by hand with **Add guest**. See [Events](Module-Events).
- **For the IT manager.** Stored sign-in tokens are now hashed. Upgrading
  keeps everyone signed in, but **restoring a backup now signs everyone
  out**, and older backup files can hold live tokens, so keep them locked
  down. If an upgrade fails, do **not** run `docker compose down -v`, which
  deletes your data; follow
  [Backup & Recovery](Backup-Recovery). Scheduled tasks now run once
  straight after each restart. See
  [UPGRADING.md](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md).
- **Videos.** Two training-officer videos showed a **Reverse Approval**
  button the app does not have. Their scripts now void the record instead,
  and those beats need re-recording.

**Screenshots to take:** five new (donor name review, manual ID entry, a
Locations building card, the Documents preview, the Unpublish dialog) and
four to replace (the forms list, a finalized shift, the camera-refused scan
page, the rejoin dialog). The list is in
[`SCREENSHOT_CURRENCY.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/training/SCREENSHOT_CURRENCY.md).

## Training guide review: December 6, 2026

The [Training & Certification guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/02-training.md#find-the-right-training-workflow)
now points you straight to the steps for logging your own training, recording
a crew drill, managing a cohort, or importing outside completions. The
instructions also explain who approves crew credit and which providers award
credit automatically. No app behavior changed.

## Recent changes: December 5 – 6, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-5--6-2026).

- **Physicals.** A screening appointment can have a time, and the
  confirmation email carries a calendar invite titled only "Medical
  appointment", so a shared calendar never names the screening. An **Email
  the member a confirmation** box lets you skip that email for an
  appointment the member booked themselves. Members get a reminder the day
  before. The "due soon" reminder is now the **Medical Screening Due
  Reminder** template, which links to the physicals page. The physicals page
  can use bold, headings, lists and links, and shows when it was last
  updated. See [Medical Screening](Module-Medical-Screening).
- **Asking to be excused from a whole series.** Declining every future
  session with **Ask to be excused** ticked sends one request per session,
  and the form says how many and which it leaves out. Officers see where
  each decliner's request stands on the attendance roster. See
  [Events](Module-Events) and [Training](Module-Training).
- **Admin hours.** Bulk approval now says when some of the selection was
  your own and was left for another approver. See
  [Admin Hours](Module-Admin-Hours).
- **Prospective members.** An applicant on the last stage offers **Convert
  to Member** instead of **Advance**, and saving a Pipeline Settings switch
  no longer wipes other unsaved edits. See
  [Prospective Members](Module-Prospective-Members).
- **Grants and fundraising.** Deadlines count your department's days, so
  "Due today" means today. Editing a donation no longer undoes a refund.
  Lists that fail to load say so and offer **Try again**. See
  [Grants & Fundraising](Module-Grants-Fundraising).
- **Integrations.** Webhooks carry a delivery id that stays the same on a
  retry. Salesforce errors bring you back to the Integrations page. See
  [Salesforce](Integration-Salesforce).
- **Smaller fixes.** The shift board's **Next** and **Previous** move the
  selected day with them. Training Admin's pending count updates after you
  approve. Anonymizing a member removes their push-notification devices.
- **For whoever runs the server.** `/health` now answers 503 when the
  database is lost, so point monitors at any code other than 200. Production
  MySQL now writes every commit to disk and keeps a week of binary logs;
  check free disk. Document uploads failing with a 500 on an older install
  mean the uploads volume is owned by root; see
  [Deployment (Docker)](Deployment-Docker). Read `docs/UPGRADING.md` before
  upgrading.

## Recent changes: December 4 – 5, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-4--5-2026).

- **Declining a drill or meeting that counts is one form.** **Not Going**
  adds an **Ask to be excused** section to the RSVP form, ticked to start.
  One **Submit RSVP** saves the answer and sends the request, and untick it if
  you don't want to ask. Changing to **Going** or joining the waitlist takes
  back a request still waiting; an approved one is left alone. See
  [Events](Module-Events) and [Training](Module-Training).
- **Applicants are told where to go for their physical.** When a screening
  date is saved for an applicant, they get the **Medical Screening Scheduled**
  email with a private link to the department's "where to go and what to
  bring" page, good for 90 days. Members get a **Physicals: where to go and
  what to bring** link on the dashboard. See
  [Medical Screening](Module-Medical-Screening).
- **Recruitment can be paused.** **Pipeline Settings → Pause Recruitment**
  either keeps new applications on file or closes the form, can put
  applicants already in the pipeline on hold, and can re-open on a set date.
  Applicants are emailed when it re-opens. See
  [Prospective Members](Module-Prospective-Members).
- **The public Support page can show fundraising goals.** Turn on **List
  fundraising goals** in the website settings, then choose on each campaign's
  **Public website** dialog whether to show the goal, the amount raised and a
  progress bar. See [Public Website](Public-Website).
- **Evaluations.** **Amend** now asks the manager to confirm who they are.
  The template preview shows the chosen member's own goals from last time.
  The preview PDF no longer leaves half-empty pages. See
  [Evaluations](Module-Evaluations).
- **Outreach sheets say "event", not "shift".** **Event lead**, **Cancel
  event**, **Sign Up for Event** and the rest. Duty shifts are unchanged. See
  [Scheduling](Module-Scheduling).
- **Elections.** A refused vote keeps your choices. A tie with no quorum
  says no winner is declared. A motion's results email says **Motion
  passed** or **Motion failed** instead of "Elected". See
  [Elections](Module-Elections).
- **Fewer screens say "nothing here" when they could not load.** Facilities,
  four inventory lists, medical screening lists, the minutes **Adopt** dialog
  and document permissions now say the load failed and offer **Try again**.
- **Smaller fixes.** **Edit this night** warns before removing a seat
  members asked for. The inventory CSV dry run catches values that are too
  long. The printed check sheet has no tick box on headings and prints each
  item's expiry date. Downloads keep the document's own file name.
- **Short Links** now has a section in Training guide 08 and a glossary
  entry.
- **Open questions for the owner**, in `docs/KNOWN_LIMITATIONS.md`:
  - **Maybe** warns that it takes back an excuse request, but it doesn't.
  - An applicant's Physicals link can't be sent again.
  - Three equipment-check tasks can repeat a notice after a failure.
- **Before upgrading:** three migrations, all additive. Nothing blocks a
  restart. A host that runs tasks from cron needs the new hourly
  `membership_recruitment_reopen` line. See `docs/UPGRADING.md`.

## Recent changes: Short Links, December 4 – 5, 2026

One new feature, filed on its own ahead of the next regular pass. The
engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-short-links-december-4--5-2026).

- **The department can run its own link shortener.** The new **Short Links**
  module turns a long address into a short one on the department's own site,
  such as `/go/open-house`, for a flyer, a sign or a social post. Each link
  has a QR code to download, can be pointed somewhere new without reprinting
  it, and can be switched off or given an expiry. Nothing is sent to an
  outside shortening service. See [Short Links](Module-Short-Links).
- **Each link counts its clicks.** The click report shows clicks per day, an
  estimate of distinct visitors, and which sites, devices, browsers and
  systems the clicks came from, with a CSV export. Link previews and crawlers
  are counted apart as **Automated visits**.
- **No visitor's address is stored.** A click keeps the time, the referring
  site's host name and a device, browser and system family. Click detail is
  deleted after 365 days; each link's lifetime total is kept. See
  [Privacy & Data Rights](Security-Privacy).
- **It is off until you switch it on.** Go to **Settings → Modules → Short
  Links**. `links.view` and `links.manage` are granted to the seeded Chief,
  Deputy Chief, Assistant Chief, President, Community Outreach Manager and
  Communications Officer positions; grant them by hand to positions the
  department created. See [Role System](Role-System).
- **Before upgrading:** two migrations, neither changing an existing table.
  If you serve the frontend from your own nginx, add the `location ^~ /go/`
  block from `frontend/nginx.conf`, as "Short Links: a new module…" in
  `docs/UPGRADING.md` describes. Without it a short address opens the app's
  "page not found" screen.

## Recent changes: December 3 – 4, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-3--4-2026).

- **Organizers can now see members' requests.** On an event's Attendance
  tab, a member who entered a dietary or accessibility need shows **Has a
  request**; the text is in that row's **⋮** menu. The event's organizer and
  alternate, anyone with `events.manage`, and training officers on a Training
  event see it. **Export CSV** asks first when the file would include
  requests; **Print Roster** leaves them out. Members are told who sees what
  they enter. See [Events](Module-Events).
- **Reopening an RSVP no longer wipes a request.** Before this fix, a member
  with nothing saved under **Event Needs** who reopened **Update RSVP** could
  erase the request stored on that RSVP. Requests already lost are not
  restored; ask members to check theirs.
- **Equipment checks say when something failed to load.** My Checklists,
  Fleet Readiness, Check Reports, the template list and an apparatus's
  **Findings** tab now show an error with **Try again** instead of an empty
  screen. A retried check is not filed twice, and shift reminders for units
  set up in the setup wizard name only their own checklists. See
  [Inventory](Module-Inventory).
- **Report figures count the right members.** **Program Progress by
  Requirement** grades only current, non-exempt members; **Training
  Progress** leaves out deleted members; Platform Analytics adoption counts
  Active and Probationary members. Figures can read lower than before.
- **Evaluation builder.** A rank that was deleted shows **(no longer
  defined)** so it can be unticked, an approval step whose position was
  deleted reads **Choose a position…**, and a refresh asks before discarding
  unsaved edits. See [Evaluations](Module-Evaluations).
- **Public portal API keys** show **Last Used** and **Expires**.
- **Validation patterns on forms.** Avoid patterns with nested repetition
  such as `(a+)+$`: one public submission against one can stall the server.
  The owner has still to decide on a fix (FORM2-37, now rated medium).
- **Post-quantum TLS.** The bundled production nginx now offers hybrid
  post-quantum key exchange, and the nginx images are pinned to
  `nginx:1.30-alpine`. See [Security Encryption](Security-Encryption).
- **Before upgrading:** no migrations. If you run `docker.conf` in an nginx
  image of your own, it needs OpenSSL 3.5 or later; run `nginx -t` first, as
  "The nginx images are pinned…" in `docs/UPGRADING.md` describes.

## Recent changes: December 2 – 3, 2026

The engineering audit is
[`docs/CHANGE_AUDIT_2026-12.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/CHANGE_AUDIT_2026-12.md#change-audit-december-2--3-2026).

- **Food questions only where food is served.** The RSVP form asks about
  dietary restrictions only on an event with **Ask about dietary restrictions
  (food will be served)** ticked. Events that were already collecting answers
  keep asking; every other event and every template starts with it off.
  Members can save their needs once under **My Account → Event Needs**, and
  each RSVP starts with them. **Organizers cannot see these answers on any
  screen yet**; the owner has to decide where they go. See
  [Events](Module-Events).
- **A Physicals page, and an email when a screening is scheduled.** Medical
  Screening has a fourth tab, **Info Page**, for where to go, the hours and
  what to bring. Members read it on a **Physicals** page. A member is emailed
  when an officer schedules their screening. Change or switch off the email
  under **Medical Screening Scheduled** in Email Templates. Departments set up
  before 2026-12-02 have no **Medical Screening** documents folder, so the page
  shows no forms there (a known gap). See
  [Medical Screening](Module-Medical-Screening).
- **The public website gains History, Minutes and Support.** Each is off until
  you turn it on. Minutes shows only minutes you already post publicly, and
  History only what History has made public. Support links to your own
  PayPal, Venmo or Zeffy page; the website takes no payment. See
  [Public Website](Public-Website).
- **IP exceptions.** An approved exception lets that exact address past a
  country block until it expires. Earlier wiki text said it did not. A lapsed
  one now reads **Expired**. See [Security Overview](Security-Overview).
- **Settings that could not load are not saved over.** Organization Email,
  Storage and Sign-in, and the shift settings, say so and turn saving off
  until **Try again** works, instead of writing the defaults over yours.
- **Ten review passes** fixed load failures, double taps and wording across
  elections, minutes, messaging, integrations, grants, admin hours, training,
  scheduling, roles and security. The monthly tier advancement now holds back
  your only administrator. The Microsoft 365 client ID no longer has to be
  re-entered on every save.
- **Photos.** Location data is stripped from every member photo upload, and
  HEIC waiver photos are decoded with pillow-heif.
- **Before upgrading:** five migrations, all additive. Nothing to do first;
  read "Dietary questions, a new screening email and three website pages" in
  `docs/UPGRADING.md` for what changes after.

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
