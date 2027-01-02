# Administration, Reports & Settings

<!-- video: 03-admin-10-quick-reference.mp4 -->

> **Video:** [Common Admin Tasks Quick Reference](https://www.youtube.com/watch?v=GVueRh6tDGk)

<!-- /video -->

This guide is for the officers who run The Logbook for the department: the
first setup, department settings, modules, roles, reports, email, the audit
log and the other administration screens.

## Lesson at a Glance

|                     |                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| **Who this is for** | Officers who set up and run The Logbook: the IT Manager, the Chief, and officers given admin screens |
| **What you need**   | A position that opens the screen you need. Most of this guide needs full settings access             |
| **Essential path**  | About 60 minutes for a new administrator                                                             |
| **Full guide**      | About 3 hours                                                                                        |
| **Last verified**   | 2026-10-14                                                                                           |
| **Owner**           | Your department's IT Manager                                                                         |

**New administrators:** read [Department Setup Checklist](#department-setup-checklist),
[Organization Settings](#organization-settings),
[Module Management](#module-management) and
[Role and Permission Management](#role-and-permission-management) first.

**Officers who run reports:** read [Reports](#reports) and the
[annual training example](#realistic-example-generating-the-annual-training-summary-report).

**Whoever looks after email:** read [Email Settings](#email-settings) and
[Email Templates](#email-templates).

**About permissions in this guide.** What you can open depends on the
positions you hold. Where a screen needs a particular permission, this guide
names it the way the **Role Management** screen lists it; for example
**settings.manage** ("Full settings and admin management"). The
[Glossary](./GLOSSARY.md) explains _position_, _rank_ and _module_.

---

## Table of Contents

1. [Department Setup Checklist](#department-setup-checklist)
2. [Organization Settings](#organization-settings)
3. [Module Management](#module-management)
4. [Role and Permission Management](#role-and-permission-management)
5. [Administration Hubs](#administration-hubs)
6. [Reports](#reports)
7. [The Dashboard for Administrators](#the-dashboard-for-administrators)
8. [QR Code Analytics](#qr-code-analytics)
9. [Short Links](#short-links-2026-12-04)
10. [Public Portal Configuration](#public-portal-configuration)

- [The Public Website](#the-public-website)

11. [Integrations](#integrations)
12. [Admin Hours](#admin-hours)
13. [Notifications and Department Messages](#notifications-and-department-messages)
14. [Email Settings](#email-settings)
15. [Email Templates](#email-templates)
16. [Audit Log](#audit-log)
17. [Error Monitoring](#error-monitoring)
18. [Privacy, Retention & Data Rights](#privacy-retention--data-rights)
19. [Security and Compliance](#security-and-compliance)
    - [Shared Stations](#shared-stations-2026-12-29)
20. [Scheduled Tasks](#scheduled-tasks)
21. [Governance: Legal Documents](#governance-legal-documents)
22. [Governance: Organizational Chart](#governance-organizational-chart)
23. [Testing Checklist Module](#testing-checklist-module)
24. [Compliance Settings](#compliance-settings)
25. [Medical Screening and Equipment Checks](#medical-screening-and-equipment-checks)
26. [Realistic Example: Generating the Annual Training Summary Report](#realistic-example-generating-the-annual-training-summary-report)
27. [Realistic Example: First-Time Department Setup](#realistic-example-first-time-department-setup)
28. [Troubleshooting](#troubleshooting)
29. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Department Setup Checklist

**Who can open it:** officers with **settings.manage**.

Open **Administration > Department Setup**. The page lists the steps that get
a new department running, with a progress bar and a link from each step to the
screen that does it.

Every department sees these steps:

- **Add Department Members**
- **Review Roles & Permissions**
- **Set Up Apparatus & Vehicles**
- **Set Up Stations & Locations**
- **Review Organization Settings**
- **Review Enabled Modules**
- **Get Members Signed In**
- **Upload SOPs & Policies**
- **Schedule Your First Event**
- **Enable Multi-Factor Authentication**

More steps appear for the modules you have turned on, for example **Create
Shift Templates**, **Set Up Training Courses & Requirements**, **Add Training
Requirements**, **Set Up Inventory Categories**, **Create Custom Forms**,
**Configure & Verify Email Delivery**, **Configure Prospective Members
Pipeline** and **Set Up Integrations**.

Most steps tick themselves once the work is done (for example, once members
exist). The member, sign-in and two-step sign-in counts include current
members only, so members who have left, died or been removed do not count
_(2026-12-13)_. **Enable Multi-Factor Authentication** ticks once every
administrator has two-step sign-in, not just one member _(2026-12-23)_.
**Set Up Integrations** counts the integrations shown as active
on the **Integrations** page; before, it could never be completed. The three "Review" steps, for roles, organization settings and modules, have a
**Mark as reviewed** button instead; select it again (**Mark as not reviewed**)
to reopen the step. When every step is done the page reads **All done**:
"Every step is complete. Come back here any time to review your setup."

The shift-templates step opens **Scheduling Administration → Planning → Templates**,
and the email step opens **Settings → Email**.

![Department setup checklist with each step and its completion state](./images/08-01-setup-checklist.png)

> **Tip.** The checklist stays available after setup. Use it to check that
> nothing was missed.

**To work from paper,** select **Paper checklist (PDF)** at the top of the page
and print it. It covers more than this page does: what to gather before the
install, protecting the server, a trial with a small group, going live and the
first month. The same link is on **Setup Prerequisites**, before setup starts.

### What the department type decides

The department type you choose during setup decides which ranks and positions
are created:

- Every type gets the same officer ladder and administrative positions.
- A fire department or a combined fire and EMS department also gets
  Firefighter, Engineer and EMT.
- An EMS-only department gets no Firefighter rank or position. It gets EMT, and
  the Engineer rung is labelled **Driver / Operator**.

The EMT rank and position carry the same everyday member permissions as
Firefighter, so an EMT-only member can use the app on day one.

### The installation wizard

<!-- video: 02-setup-01-organization.mp4 -->

> **Video:** [Your Organization and Administrator](https://www.youtube.com/watch?v=wje9jjwgBbI)

<!-- /video -->

Before anyone can sign in, the one-time **installation wizard** creates the
department, its first administrator (the System Owner), and optionally its
stations, apparatus and IT contacts. The Department Setup Checklist comes
after it.

The wizard opens on **Setup Prerequisites**. It collects nothing. It lists what
setup will ask for, split into what is required and what can be skipped (such
as email server details, a sign-in provider's secret and a file-storage key),
so you can gather them first.

![Setup Prerequisites, with its two lists: what setup requires, and what it will ask for but can skip](./images/20-01-onboarding-prepare.png)

Twelve steps follow. **Only the first three are required.** The progress strip
marks the optional ones from the start.

| #   | Step                  | Required?    |
| --- | --------------------- | ------------ |
| 1   | Organization Setup    | **Required** |
| 2   | Administrator Account | **Required** |
| 3   | Encryption Key        | **Required** |
| 4   | Modules               | Optional     |
| 5   | Ranks & Positions     | Optional     |
| 6   | Stations              | Optional     |
| 7   | Apparatus             | Optional     |
| 8   | IT & Backup Contacts  | Optional     |
| 9   | Email                 | Optional     |
| 10  | File Storage          | Optional     |
| 11  | Sign-In Method        | Optional     |
| 12  | Navigation Layout     | Optional     |

The order is deliberate:

1. **Who you are** comes second, so everything after it belongs to a real,
   signed-in account. **The encryption key** follows, because setup cannot
   finish until that account confirms it is stored safely.
2. **What the department uses** comes next: modules, ranks, stations,
   apparatus.
3. **Outside services** come last: email, file storage, sign-in. These are the
   steps that send you off to find passwords, and every one can be skipped.

![The setup progress strip on Step 4 of 12: Modules, with the step before it ticked and the optional steps marked](./images/20-02-onboarding-progress-order.png)

#### The encryption key (step 3)

Documents, attachments and sensitive fields are stored encrypted, with a key
kept only on the server. If the server is lost and nobody kept the key, none of
them can be read again, from any backup. Ask whoever runs the server to keep a
copy of `ENCRYPTION_KEY` and `ENCRYPTION_SALT` somewhere else, such as a
password manager, and not in the same place as the backups. Then tick the box
and select **Confirm and Continue**. This step cannot be skipped. The page
shows the key's fingerprint, never the key.

#### Three settings worth answering during setup

**How you number members (step 1).** Automatic numbering only numbers members
created **after** it is switched on. The wizard creates your administrator in
step 2 and your IT team in step 8. If you switch numbering on later, those
first accounts have no number, and a roster import starts at the number they
should have had.

![Step 1's member-numbering block: the switch on, a prefix of FD- and numbering starting at 100](./images/20-08-onboarding-member-numbering.png)

**Your rank ladder (step 5).** Rename ranks to your own words, reorder them,
remove ranks you do not have, add your own, and set which shift seats each rank
can fill, including a seat your department invented.

![Step 5's rank ladder: each rank with the shift seats it may fill, an Edit control per rank, and Add Rank](./images/20-03-onboarding-rank-ladder.png)

**Your membership tier ladder (step 5).** This is the same editor as **Members
Administration → Settings → Membership Tiers**.

![Step 5's tier ladder: the automatic-advancement switch, what happens when a former member rejoins, and Active Member open to show that it can hold elected office, with a pointer to Election Settings for voting](./images/20-09-onboarding-tier-rights.png)

Step 5's position permissions **show rows only for the modules you turned on in
step 4**. That is why Modules comes first. **Show all modules** shows the rest.
Every box grants a real permission, and unticking one on a built-in position
removes it.

![Step 5's permission rows for Chief, with 13 unenabled modules hidden and a Show all modules control](./images/20-10-onboarding-permission-rows.png)

> **What step 5 will not save.**
>
> - A built-in position keeps the rank order the system gives it.
> - A custom position you add is always ranked below the IT Manager (the
>   System Owner's position).
> - A custom position's **Position Name** stops at 100 characters and its
>   **Description** at 500, and spaces at either end are dropped
>   _(2026-12-03)_, so " Safety Officer " and "Safety Officer" are the same
>   name and the second is refused as already existing.
> - A custom position cannot use the name of a built-in one ("Fire Chief" when
>   Chief exists, or "Member"), because it would take that position over. Tick
>   the built-in position instead, or choose a different name.
>
> A refused save names the position, and nothing from that save is stored.

**Keep IT & Backup Contacts current (step 8).** Everyone listed is emailed
whenever a member asks for a password reset. After setup, open **Organization
Settings → IT & Backup Contacts** to add, change or remove them, then **Save**
_(2026-12-22)_. Remove anyone who has left. Adding someone there does not give
them an account, and with nobody listed, nobody is told. The backup email and
phone below the list are kept on record only; nothing is sent to them.

**Coming back to File Storage.** Once credentials are saved, the step says
**Credentials already saved**. **Keep saved credentials** moves on and changes
nothing; **Replace them** opens the form _(2026-12-22)_.

**Testing an email server (step 9).** When you test **SMTP (any provider)** and
no mail server answers (a wrong address, a closed port, a server that does not
exist, or something that is not a mail server), the wizard gives one message:
_Could not reach an SMTP server with these settings_, with the port and
encryption to check. It does not say which it was, because during setup the
test could be pointed at any address on your network. The exact cause is in the
server's log. Once a mail server answers, a wrong password or an encryption
mismatch is reported in detail. After setup, **Settings → Email → Test
Connection** gives detailed messages.

![Setup step IT & Backup Contacts: the line that the step is optional and Skip for now is the choice for a department with no IT contact, one made-up IT contact filled in as the primary, the Recovery contacts note, and Continue to Email with Skip for now below it](./images/08-116-onboarding-it-team.png)

![The apparatus setup step with Engine 1: riding positions Officer, Driver, Firefighter, Firefighter and EMT as chips with a remove button each, and the add chips below, + EMT among them](./images/08-117-onboarding-apparatus-seats.png)

#### Run the wizard in one tab

The wizard works in the browser tab that started it. Your typed answers are
saved as you go, so if you leave, the form comes back filled in.

| What you do                                            | What happens                                                                                                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Finish the wizard in one tab without closing it        | The normal path                                                                                                |
| Open the wizard in a **second tab** to check something | That tab starts its own session, and the step you were on in the first tab will refuse to save                 |
| **Close the browser** partway through and come back    | You can carry on. Once the administrator account exists, **only that account may carry on**                    |
| Leave it for **more than 30 minutes**                  | You can carry on. Reopening the wizard starts a fresh session with your saved answers                          |
| Keep setup open for **more than 24 hours**             | You can carry on. A session ends 24 hours after it began, however active it is. Refresh the page to pick it up |
| See "Onboarding has already been completed"            | Your session has not expired. A department already exists: sign in instead of starting setup                   |
| See "you are not the System Owner"                     | Setup got as far as creating the administrator account. Sign in as that account and carry on                   |

> **Why only the administrator may carry on.** Before step 2 creates the
> administrator account, anyone who reaches the wizard can carry on: there is
> no account yet to sign in with. After step 2, only that System Owner can, so a
> half-finished install cannot be taken over by whoever finds it. If accounts
> exist but none of them is the System Owner, setup refuses to continue rather
> than promoting someone at random.

Practically: gather the department's address, station list, apparatus list
and the first administrator's details _before_ you begin. One sitting is
calmer, and the Setup Prerequisites screen lists what to have ready. But
stepping away to find an email password does not cost you the install.

---

## Organization Settings

<!-- video: 03-admin-01-organization.mp4 -->

> **Video:** [Organization Settings](https://www.youtube.com/watch?v=al1b9Uet-lM)

<!-- /video -->

**Who can open it:** officers with **settings.manage**.

Open **Administration > Organization Settings > Organization**. These are
department-wide settings.

> **Note.** These are not your own account settings. Each member manages their
> own profile, password and preferences at **My Account**.

The screen has these sections: **General** (Profile, Contact, Addresses),
**Modules**, **Email**, **Department Email**, **Storage**, **Label Printers**,
**Authentication** (Sign-in, MFA Policy, Security Report), **IT & Backup
Contacts** and **Forms**. MFA Policy also holds the
**Allow passkeys** switch _(2026-10-26)_; see
[Using a passkey](./00-getting-started.md#using-a-passkey-for-two-step-sign-in-2026-10-26).

**If the department's settings do not load** _(2026-12-01)_, the **Email**,
**Storage** and **Authentication → Sign-in** sections show _"The department's
settings could not be loaded, so these are not shown and cannot be saved:
saving now would replace them with the defaults."_ with a **Try again**
button, instead of their forms. While they load, they say _"Loading the
department's settings..."_. Before, a failed load left the built-in defaults
on screen (no email, local storage, password sign-in), and one **Save** of
Sign-in could switch the department off its single sign-on provider. If you
see the notice, select **Try again**; do not work around it. **General** and
**Modules** have a notice and a **Try again** button too _(2026-12-23)_.

The box at the top of **Storage** that says where new files go has its own
check. If that check fails, it says "Could not check where files are stored."
with a **Try again** button _(2026-12-11)_. On a phone, the eye buttons that
show or hide a password, secret or key in **Email** and **Storage** are now full-size touch targets, and the field leaves room
so the text does not run under them. So are the edit (pencil) and remove
(bin) icons on each label printer.

**Authentication → Sign-in** chooses the sign-in provider and, for Google,
Microsoft and Authentik, says whether this server is set up for it
_(2026-12-24)_. If it is not, the page lists the settings the server
administrator needs to add to the server's `.env` file. The credentials are
never entered here: the Client ID and Client Secret boxes this page used to
have were not used to sign anyone in, and have been removed. When the server is
ready the page says **The server is set up for Google** (or the provider you
chose). That means its settings are filled in, not that they were tested, so
**Save** and then try the button on the sign-in page.

![Settings → Authentication → MFA Policy: the Require two-factor authentication switch, off, and the Allow passkeys switch, on by default, each with its explanation](./images/08-118-mfa-policy-passkeys.png)

![The Reset MFA dialog for a member who has a passkey: Passkeys, with Lost one phone? Remove just that passkey, My phone listed with its Remove link, then what Reset MFA removes, and Cancel / Reset MFA](./images/08-119-reset-mfa-passkeys.png)

> **MFA Policy is a floor, not the whole rule.** Members holding administration
> or health-record permissions must use two-step sign-in even when the policy is
> off for everyone else, with a 14-day grace period that starts the first time
> the server sees them without it (`MFA_GRACE_DAYS`). Before upgrading, make sure
> the IT manager has saved their recovery codes. Sensitive actions (log exports,
> role and position changes, security and integration settings, administrator
> resets, deleting a member) also ask for a fresh second-step check (an
> authenticator code or a passkey), valid 10 minutes (`STEPUP_WINDOW_MINUTES`).
> Anything calling those endpoints directly must `POST /auth/step-up` first or
> receives `403 LB-AUTH-013`. Details:
> [`UPGRADING.md`](../UPGRADING.md) and the Security-Authentication wiki page.

### How settings screens are laid out

Every settings screen (Organization, Events, Scheduling, Elections, My
Account, Email Templates and the others) works the same way:

- A **list of sections** down the side on a computer, and a **strip of tabs**
  you scroll sideways on a phone.
- The section you are in is part of the page address, so a link opens on the
  right section.
- **Save** and **Reset** appear only on sections they actually save.

### General Settings

The **Profile**, **Contact** and **Addresses** sections hold:

- **Department Name** and **Slug** (the short name used in links)
- **Short Name** _(2026-11-20)_, up to 20 characters, for example "FCVFD".
  It is used where the full name will not fit; today, that is the label
  beside the department's own shifts in a member's **My Hours** list, where
  they sit among shifts worked for other departments. Leave it blank to use
  the full name. Emails still name the department in full.

  ![Settings, General, Profile: the Short Name box under the department's name, with its example FCVFD and the hint that it is used where the full name will not fit, such as beside the department's own shifts in a member's hours, and that left blank the full name is used](./images/08-125-profile-short-name.png)

- **Department Type** and **Identifiers** (FDID, State ID)
- **Timezone**: the department's clock. See
  [The department's timezone is the clock](#the-departments-timezone-is-the-clock).
- **Contact information** (phone, fax, email, website)
- **Mailing and physical addresses**, with a **Same as mailing address** option
- **Logo**: upload a PNG or JPG of up to 5 MB, or **Remove logo** (shown
  only while a logo is set). WebP and SVG are refused _(2026-12-13)_
- **Navigation Layout** (under **Profile**): **Left sidebar**, the default, or
  **Top bar**

**Navigation Layout** applies to every member from their next page load.
Nobody chooses their own. The top bar holds one entry per menu group, so the
more modules a department has on, the wider the screen needs to be. Groups that
do not fit on a member's screen move under **More** at the right.

![Organization Settings page with department name, timezone and contact details](./images/08-02-organization-settings.png)

**Profile fields save as you type, and stop at their limit.** Each name,
contact and address field stops accepting characters at the longest value the
department record can hold. Two values are kept as an **unsaved draft with a
message** instead of being saved:

- an empty department name;
- a badly formed email address. That address prints in every email footer, so
  a typo would go out on every notice.

A blank email address is allowed; it clears the field. The **Footers** tab on
Email Templates uses the same limits for its department contact card.

![The Navigation Layout control in Settings → General → Profile, noting that it applies to everyone in the department](./images/20-04-org-profile-navigation-layout.png)

### The department's timezone is the clock

**Check one setting: Settings → Organization → Profile → Timezone.**

The department's timezone decides much more than how a page looks. The Logbook
uses it for:

| Area                          | What uses the department's date and time                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Emails**                    | Every time printed in an email (event requests, inventory and property-return notices, the membership pipeline, store windows, training reminders) and date-only fields such as a due date. An email has no browser to convert the time for the reader, so this is the only conversion it gets                                                                                                                                         |
| **PDFs**                      | Equipment check PDFs print local dates and times. The impact-plan PDF's "generated" stamp names its timezone                                                                                                                                                                                                                                                                                                                           |
| **Spreadsheet (CSV) exports** | Admin hours (Date, Clock In, Clock Out), the Finance QuickBooks export's Date, the equipment-check compliance and failure exports, the store orders export and the inventory last-seen export (labelled with the timezone). The skills-testing export stays in UTC on purpose, for its auditors                                                                                                                                        |
| **"Today"**                   | Certification and retirement alerts, expiring-supplies emails, the whole training compliance engine (matrix, dashboard percentage, member status, My Training), program deadlines and recertification, qualifications and driver certification for shift sign-up, equipment checks and stock expiry, apparatus and facility maintenance due dates, scheduling, medical screening, grants, meetings, documents, forms and the dashboard |
| **Dates cut from a time**     | A training record created from an evening event, monthly event counts, report dates, cohort end dates, donor first and last donation dates, and a member's last day of service all fall on the department's day                                                                                                                                                                                                                        |
| **Automatic jobs**            | The time of day each daily, weekly and monthly [scheduled task](#scheduled-tasks) runs, such as the 06:00 certification alerts _(2026-12-09)_                                                                                                                                                                                                                                                                                          |

**If no timezone is set** (or it is invalid), The Logbook uses
**America/New_York**, the default scheduling has always used, so no shift
times move. **Reports are the exception:** with no timezone set, a report's date
range is read in UTC.

> **What if an old training record shows the next day's date?** Training
> records created from an evening session before the department clock was used
> everywhere may be filed under the next day. They were deliberately left as
> they are, because changing them would change past compliance results. The
> Logbook still matches them to their event, so nothing is duplicated. An
> officer can correct a single record's date where it matters.

The year in order and request numbers (for example "ORD-2026-…") still follows
UTC, so it can differ on the evening of December 31. See
[Known Limitations](../KNOWN_LIMITATIONS.md#today-is-the-departments-date--what-still-reads-utc-2026-09-26).

![Settings → Organization → Profile at laptop width: the department name beside the Timezone select, focused on the department's zone](./images/08-113-organization-timezone.png)

### Contact Info Visibility

This setting lives with the roster, at **Members > Administration > Settings >
Contact Visibility**.

**Who can change it:** officers with **settings.manage**,
**settings.manage_contact_visibility** ("Manage contact info visibility") or
**organization.update_settings** ("Update organization settings"). Managing
members alone is not enough. An officer who runs the roster but holds none of
these can see the setting and is told who can change it.

The setting controls which contact fields members can see:

- Turn **email**, **phone** and **mobile** on or off.
- Members see only the fields you turn on, on every screen that shows a member:
  the roster and the profile page alike.
- Officers who manage members always see every field, whatever this setting
  says. Members always see their own record in full.

Some fields have no switch:

| Field                                 | Who can see it                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Home address, personal email          | Officers who manage members only, never ordinary members                                                           |
| **Date of birth, emergency contacts** | Officers who manage members, and the member themselves. There is deliberately no setting that shows them to others |

Emergency contacts are hidden because they name people outside the department
(a member's spouse or parent, with their phone number) who never agreed to
appear in it. When leadership opens those fields, it is recorded in the audit
log.

### Membership ID Settings

This lives at **Members > Administration > Settings > Membership IDs**.

**Who can change it:** officers with **settings.edit** ("Edit settings") or
**organization.update_settings** ("Update organization settings").

Here you:

- turn automatic membership numbers on or off;
- set the number format (a prefix and a number pattern);
- see and manage the next number to be given out.

![Membership ID Number settings: numbering and auto-generation on, the Year and number pattern {YYYY}-{SEQ} with three digits, the count restarting each year on a fiscal year starting in July, how that fiscal year is named, and the number the next member will receive](./images/08-88-membership-id-fiscal-year.png)

### The rest of Members Administration → Settings

Contact Visibility and Membership IDs are two of **nine** sections on one
screen at **Members → Administration → Settings**. The other seven:

| Section               | What it sets                                                                                                                  | Who can save it                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Operational Ranks** | The rank ladder, and which shift seats each rank may fill                                                                     | Officers with **settings.manage** or who manage members                                      |
| **Membership Tiers**  | The membership ladder, and what each tier gives                                                                               | Officers who manage members                                                                  |
| **Leave of Absence**  | Leave-ending reminders and leave requests                                                                                     | Officers who manage members                                                                  |
| **Suspension**        | What a suspended member may still do _(2026-12-16)_. See [Membership](./01-membership.md#what-a-suspension-blocks-2026-12-16) | Officers with **settings.manage** or **organization.update_settings**, or who manage members |
| **Leaving Members**   | Who is copied when a member is dropped _(2026-12-23)_. See [Membership](./01-membership.md#property-return-process)           | Officers with **settings.manage** or **organization.update_settings**, or who manage members |
| **Hours Board**       | The page showing each member's hours and calls _(2026-12-16)_                                                                 | Officers with **settings.manage** or who manage members                                      |
| **EVOC Levels**       | The driver certification ladder                                                                                               | Officers with **apparatus.manage** (apparatus managers)                                      |

Each section has its own page address, so you can send an officer straight to
the one they need.

![Members Administration → Settings with its sections across the top and Operational Ranks open](./images/20-05-members-settings-ranks.png)

> **Important.** Opening the screen needs permission to manage members, but
> that does not save every section. Contact Visibility and Membership IDs need
> a settings permission. **EVOC Levels** needs permission to manage apparatus,
> because those levels belong to the Apparatus module. An officer who can only
> manage members can open all nine sections and save **six**: Operational
> Ranks, Membership Tiers, Leave of Absence, Suspension, Leaving Members and
> Hours Board.

**Operational Ranks** is the ladder itself. Rename a rank to your own words,
reorder it, remove ranks you do not have, add your own, and set which shift
seats each rank may fill, including a seat your department invented.

Renaming a custom rank's **code** moves every place that stored the old one:
members, org-chart seats, a training requirement's required ranks and inventory
impact-plan rank filters, in one step, with an audit entry naming both codes.
Historical records (rank at completion, audit data) keep what was recorded. A
**built-in** rank (Chief, Captain, Firefighter and the rest of the seeded
ladder) keeps its code, because its default permissions are tied to it: the
code field is read-only, and you rename it by changing its display name.

> A rank says where someone sits and which seats they can fill. What they can
> **do** comes from their position. A rank you add yourself is marked **No
> default permissions** for that reason: those members need a position too.

**The rank list is the department's vocabulary.** Once your department has any
ranks, only those ranks can be given to members, through the member form, a
spreadsheet import or converting an applicant. A built-in rank such as
"firefighter" that you deleted during setup is refused. Members who already
hold such a rank keep it, but to give it to someone new, add it back in this
editor first.

**Retire a rank you no longer give out.** A rank members hold cannot be deleted
until they are reassigned, so retire it instead: select its pencil, turn on
**Retired** and save. A retired rank is marked **Retired** in the ladder and
leaves every list you choose a member's rank from. The member form, an import
and converting an applicant all refuse it. Members who already hold it keep it,
with its name, its permissions and the shift seats it can fill. To use the rank
again, edit it and turn **Retired** off.

A rank also cannot be deleted while an org chart seat, a training requirement,
an inventory plan or an Hours Board list names it _(2026-12-23)_. The refusal
lists them. Take the rank out of those first, or retire it.

![The Operational Ranks section: the rank ladder with each rank's fillable shift seats](./images/08-79-members-settings-ranks.png)

![The Delete rank confirmation for Probationary Firefighter, a rank nobody holds, over the Operational Ranks ladder: its warning that the rank's place and eligible positions go with it, and the Keep it and Delete buttons](./images/08-89-rank-delete-confirm.png)

**Membership Tiers** is the progression ladder: the stages a member moves
through and what each one gives:

- whether they may hold elected office (**Can hold elected office**);
- whether they are excused from training (**Exempt from training
  requirements**);
- for a tier your department added, which built-in status it **Counts as**
  _(2026-10-29)_. A tier you add starts unset, and the Senior tier a new
  department starts with counts as Regular _(2026-12-26)_; see
  [Member class and member status](./01-membership.md#member-class-and-member-status).

Automatic advancement is **on by default**, and a monthly job acts on it. Turn
it off if your department promotes by vote, by application, or on its own
date.

**Two rights added** _(2026-12-26)_. **An officer confirms each member** keeps
the monthly job from moving anyone onto that tier; they wait under
[Tier Confirmations](./01-membership.md#tiers-an-officer-confirms) instead. It is
ticked for Life from the start. **No dues** marks that tier's members **Exempt**
when dues are generated; changing it also takes permission to manage finances.

Who may vote, and the meeting attendance it takes, is not set here. It is set
for each member type in **Election Settings → Voter Eligibility**. See
[Elections](./14-elections.md#voter-rules-by-member-type-2026-11-13).

> **Important: check this against your bylaws.** The yellow box at the top
> reads **Check this ladder against your bylaws**. The built-in tiers are a
> common arrangement, not a recommendation.

It is the same editor the setup wizard shows at step 5, so a department that
set its ladder during setup sees its own answers here.

![The Membership Tiers section: the tier ladder and what each tier confers](./images/08-80-members-settings-tiers.png)

---

### Label Printers

**Settings → Label Printers** registers the department's network barcode label
printers. Once one is registered, every label page in the app (inventory,
apparatus, facilities, members, applicants) gains a **Send to Printer**
button. It prints without a print dialog, so nothing can resize a barcode and
stop it scanning.

Two kinds of printer are supported:

- **ZPL** printers: Zebra, and the many other brands with a Zebra emulation
  mode (TSC, Godex, Honeywell, Citizen, SATO). Turn emulation on at the printer
  and they work with no other change.
- **ESC/POS** printers: receipt-style printers such as the Epson TM and Star
  units often found at watch desks. Loaded with linerless label roll, they print
  asset tags well.

**The server must allow the printer's network first.** The section now says
so under its introduction _(2026-12-13)_: the server prints only to networks
listed in its `LABEL_PRINTER_ALLOWED_NETWORKS` setting, which starts empty. Until
whoever runs the server adds the printer's network there, every printer is
refused. It cannot be set from this screen.

Each printer records its network address, resolution, and the label stock
loaded in it.

- **Test connection** checks an address before you save it. The printer is
  asked to identify itself, and its resolution fills in.
- **Check status** asks a saved printer whether it can print now, and reports
  problems such as out of labels or the printhead open. This check also runs
  after every direct print, so a job sent to an empty printer says so instead
  of reporting success.

Printers are shared by the whole department. The _label size_ and _barcode
style_ each person prefers are saved per position.

If the list cannot be loaded, the section says so, with **Try again**, rather
than reading **No label printers yet**. **Use as the default printer** is
pre-ticked on a new printer only when the list loaded and is empty, so adding
one never moves the default off an existing printer by accident
_(2026-12-07)_.

Full walkthrough: [Direct printing to a network label
printer](./05-inventory.md#direct-printing-to-a-network-label-printer).

---

## Module Management

<!-- video: 03-admin-05-modules.mp4 -->

> **Video:** [Module Configuration](https://www.youtube.com/watch?v=cxsIM4mP8gg)

<!-- /video -->

**Who can change modules:** officers with **settings.manage**.

Open **Administration > Organization Settings > Organization** and choose
**Modules**. Modules are in two groups, each with its own page. Every row has
an **Enable** or **Disable** button and an **Enabled** / **Disabled** label.
_(2026-12-07)_ Switching a module on or off changes your own sidebar and top
bar as soon as it saves; other members see the change on their next page load.

**Core modules are always on and are not listed:** Members, Events and
Documents. The Standard Modules page says so: "Members, Events and Documents
are core and always active."

### Standard Modules (on by default)

These are on for every new department. Turn off any you do not use.

- Training & Certification
- Inventory Management
- Scheduling
- Apparatus Management
- Meeting Minutes
- Reports & Analytics
- In-App Notifications (the bell, push and notification rules; email is sent
  either way)
- Custom Forms
- External Integrations
- Facilities Management
- Prospective Members
- Public Information

### Additional Modules (off by default)

Turn these on when your department needs them:

- Communications _(not in effect yet)_
- Elections & Voting
- Incidents & Reports _(not in effect yet)_
- HR & Payroll _(not in effect yet)_
- Grants & Fundraising
- Department Store
- Finance
- History
- Short Links _(2026-12-04; see [Short Links](#short-links-2026-12-04))_
- Medical Screening
- Medical Supplies
- Testing Checklist

**Communications**, **Incidents & Reports** and **HR & Payroll** say **Not in
effect yet** _(2026-12-13)_. You can switch them on, but nothing in The Logbook
reads the switch yet, so turning one on adds no pages or features.

![Module management with a toggle for each optional feature](./images/08-32-module-management.png)

> **Tip.** Turning a module off hides it from the menus and stops its pages
> from opening. It does not delete any data. Turn it back on and everything
> entered before is there again.

---

## Role and Permission Management

<!-- video: 03-admin-03-positions.mp4 -->

> **Video:** [Positions & Permissions](https://www.youtube.com/watch?v=w7dJYOBiTbA)

<!-- /video -->

**Who can open it:** officers with **positions.manage_permissions** ("Manage
position permissions").

Open **Administration > Organization Settings > Role Management**: "Create
custom roles and choose what each role can do".

### Understanding Roles

The Logbook gives access through **positions** (the screen calls them roles):

- A member can hold **several positions** (for example, Treasurer and Safety
  Officer).
- Each position grants a set of **permissions**.
- The **IT Manager** position has full access to everything.
- Every member holds the **Member** position, which carries the everyday access
  they need.

A member's **rank** (Captain, Firefighter …) says where they sit and which
shift seats they can fill. A rank also carries access of its own. Ranks such
as Captain have a matching position, marked **Mirrors a rank**, and editing
that position changes what the rank grants _(2026-12-22)_.

### Default Positions

Setup creates 39 built-in positions (fewer for an EMS-only department; see
[What the department type decides](#what-the-department-type-decides)). You can
edit them, and add your own. The full list, with each position's description
and permissions, is on the **Role Management** screen.

| Group                    | Positions                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Operational ladder**   | Chief, Deputy Chief, Assistant Chief, Captain, Lieutenant, Engineer / Driver Operator, Firefighter, EMT                                                                                                                                                                                                                                                                                 |
| **System**               | IT Manager (the System Owner, with full access), Member (held by everyone)                                                                                                                                                                                                                                                                                                              |
| **Leadership and board** | President, Vice President, Treasurer, Secretary, Assistant Secretary, Administrative Aide to the Chief, Administrative Aide to the President, Board of Directors                                                                                                                                                                                                                        |
| **Officer roles**        | Quartermaster, EMS Supply Officer, Apparatus Officer, Facilities Manager, Safety Officer, Compliance Officer, Training Officer, Scheduling Officer, Membership Coordinator, Assistant Membership Coordinator, Communications Officer / PIO, Community Outreach Manager, Youth Firesetter Interventionist, Physicals Coordinator, Fundraising Chair, Historian, Meeting Hall Coordinator |
| **Committees**           | Community Outreach Team, History Committee, Fundraising Committee, Membership Committee                                                                                                                                                                                                                                                                                                 |

**Who can assign what** _(2026-12-23)_. You can only give a member a position
whose every permission you hold yourself. As built in, the **Chief** and the
**President** can assign every other office except three: **IT Manager** (full
access), **Treasurer** (the department's money) and **Physicals Coordinator**
(medical screenings). The President also cannot assign **Youth Firesetter
Interventionist**. Ask the IT Manager to assign those. To make this possible
both offices now also hold the History permissions, and the President sees
sensitive facility details such as access codes. A rank is given in the
member's **Rank** field, not as a position.

**Aides to the Chief and the President** _(2026-12-28)_. Two built-in positions
are for someone who does office work for the Chief or the President and is not
operational. Each starts with what every member has, plus:

| They can                                                                                                                   | They can't                                                                      |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Run events, meetings, minutes, documents and forms, including minutes of closed sessions and folders limited to leadership | Change member records or give out positions                                     |
| See members' contact details                                                                                               | See or approve the department's money                                           |
| Read reports and members' compliance. The Chief's aide can also read apparatus and facility records                        | Assign crews or shifts, see medical screenings, or change organization settings |

Setup creates both positions, and an update adds them to a department that is
already running. Nobody holds either until you give it to someone.

1. Open the member, and set their **Member class** to **Administrative** if they
   are not operational. The position does not do this for you, and it does not
   check it.
2. Give them **Administrative Aide to the Chief** or **Administrative Aide to
   the President**.

Running events and meetings includes their own settings: like anyone else who
runs them, an aide can change the event settings and the rules for excusing
members from business meetings.

An aide is asked to decide a member's request to be excused from a business
meeting only when the department has nobody else set to decide it, such as a
Secretary.

**To give an aide more or less access,** edit the position under **Role
Management**, as in [Managing Permissions](#managing-permissions). The change
applies to everyone who holds it. You can only add a permission you hold
yourself, so ask the IT Manager to add one you do not have.

**A rank counts as the position of the same name** _(2026-12-23)_. Where The
Logbook looks for the holder of a position, a member with the matching rank
counts. So a member whose **Rank** is Chief decides the leave and waiver
requests that go to the Chief, gets the Chief's notices, and is named as Chief
on letters and the organization chart. They do not need a Chief position too.

### Managing Permissions

1. Select a position to see its permissions. Each permission shows its name
   (for example **members.view**) with a short description under it.
2. Tick or untick permissions.
3. Save. If the save is refused, the reason appears inside the dialog.

> **Two safeguards stop a department locking itself out.**
>
> - **You can only edit a position at or below your own access.** If a position
>   holds a permission you do not have (for example, only the IT Manager has
>   full access), you cannot edit its permissions. This stops another
>   administrator weakening or emptying the System Owner's position. Ask the IT
>   Manager, or anyone whose own access covers that position.
> - **You cannot remove the last administrator.** A change that would leave no
>   active member able to manage members is refused. Give another position
>   permission to manage members first, then try again.

> **Position names must be different.** A new or renamed position cannot use a
> name another position already has. Capital letters and spaces at either end
> do not make a name different. If two positions already share a name, they
> are marked **Same name as another position**, with the internal name shown
> underneath. Rename one of them.

![Create New Role refused: the dialog's message says a position named captain already exists and asks for a name no other position uses](./images/08-111-role-duplicate-name.png)

> **Changing the Member position asks first.** Every member holds the
> **Member** position, so adding or removing one of its permissions changes what
> the whole department can do at once. Saving such a change opens a
> confirmation that names the permissions being added or removed and how many
> members hold the position (**Apply to 42 members** / **Keep editing**).
> Renaming it or changing its description does not ask.

![Changing the Member position's permissions: the confirmation naming the permission being removed and how many members hold the position, with Apply to members and Keep editing](./images/08-110-member-position-confirm.png)

> **Review position permissions** _(2026-12-16)_. A department set up before
> some defaults were added may be missing them. Role Management then shows a
> **Review position permissions** notice above the list, naming the missing
> permissions for each position:
>
> - **Member** without **storefront.view** or **storefront.order** (the
>   department store);
> - **Membership Coordinator** without those two or **training.configure**.
>
> The notice says the omission may be intentional. **Review permissions**
> beside a position opens its editor; nothing changes until you save, and a
> change to the **Member** position still asks first. A position that holds
> the permission through "all of a module" or full access is not listed, and
> nor is any position your department made.
>
> If the department had both a **Membership Committee Chair** and a
> **Membership Coordinator** position, a second notice, **Review two
> membership positions**, names both with how many members hold each. The old
> chair position could not be renamed to the coordinator because the
> coordinator already existed. Decide who should hold which, and move members
> and permissions by hand.

![Role Management with the Review position permissions notice above the list: Member: storefront.view, storefront.order, with Review permissions beside it](./images/08-205-review-position-permissions.png)

> **Positions with "all of a module" access.** A position can hold access to
> everything (the IT Manager), or everything in one module: the kind of grant
> the setup wizard's **Manage** checkbox gives. These positions save normally.
> If a save is refused, the message names up to five of the permissions it
> objected to. You still cannot give out, or edit a position holding, a
> permission you do not hold yourself.
>
> _(2026-12-13)_ The boxes now show such a position correctly. A position with
> all of a module has every box in that module ticked. Untick one box and the
> position keeps the module's other permissions; untick the whole module and
> the "all of a module" grant is removed. A position with full access (the IT
> Manager) shows every box ticked and locked, with the note _"This position
> holds every permission, including any added later, so each box is ticked
> and cannot be changed here."_ Before, these positions opened with empty
> boxes, and unticking could not remove the grant.
>
> **A rank's matching position sets the rank's access** _(2026-12-22)_. A
> position such as Captain that matches a rank says that members get this
> access from their **Rank** field. Editing it here changes what everyone with
> that rank can do, and clearing every box leaves the rank granting nothing.
> Before, the edit was saved and changed nothing for them.

![The Event Venue Coordinator position has every Locations permission checked, but only View forms and submissions under Forms](./images/08-189-role-wildcard-boxes.png)

![The IT Manager position's permissions are all checked and locked, with a note explaining why](./images/08-190-role-full-access-locked.png)

![The Inventory Coordinator position, which holds all of Inventory (inventory.*), after a save in Role Management: its card now lists the events.view permission just added](./images/08-04b-role-save-wildcard.png)

> **A permission means exactly what it says.** Permission to _manage_ something
> does not include permission to _view_ it. A position gets exactly the
> permissions ticked on it; "all of a module" covers everything in that module;
> full access covers everything. Screens a manager needs to read accept the
> manage permission too, but on a position you build yourself, tick both if its
> holder should read and manage.

> **Department-wide shift-report totals** (Scheduling → **Shift Reports**,
> **Department** view) need **training.view_analytics** ("View department-wide
> shift report analytics"). It is given to the Chief, Deputy Chief and
> Assistant Chief ranks and the President and Training Officer positions.
> Captains and lieutenants see only their own reports under **Written by me**.
> Permission to manage training does not show department totals on its own.
> Tick it on any position you build that should.

> **Reports are not for every member.** **reports.view** ("View and generate
> reports") opens department-wide reporting: every member's hours, training
> and roster data, and the Administration section with it. No everyday member
> position has it. If your department wants its members to have Reports, add it
> to the right positions here.

Permissions are grouped by area: members, training, scheduling, events,
elections, inventory, apparatus, facilities, documents, forms, reports,
settings, analytics and others. A position given everything in an area holds
that area's full set.

![Role Management page listing positions and their permissions](./images/08-04-role-management.png)

### Assigning Positions to Members

1. Open **Administration > Members > Members Administration** (the **Member
   Management** tab).
2. On the member's row, select **Manage Positions**.
3. Tick or untick positions ("Select the positions to assign to this member").
4. Select **Save Changes**.

If a change is refused, the message gives the real reason, for example, that
the position carries more access than you hold.

> **The Member position stays on.** Every current member holds **Member**. Its
> box stays ticked and cannot be removed. It can only be removed from
> an archived member.

> **Ranks are not positions.** The list leaves out Chief, Captain,
> Firefighter and the other ranks; a rank is set from the member's profile
> and carries its own access. A member given one of those positions before
> this version still sees it in the list, marked **Rank**, so it can be
> unticked.

> **What if a member's menus have not changed after you changed their
> positions?** The Logbook applies new permissions at once, but the member's
> screen may still show old buttons and menu items until they reload the page.

---

## Administration Hubs

The **Members**, **Training**, **Events**, **Inventory**, **Scheduling** and
_(2026-12-22)_ **Finance** administration pages, and the **Department Store** admin page, all open the
same way:

1. The module's name, with the **headline metrics** on one line under it.
2. A red **needs attention** button at the end of that line, when there is
   something to act on. Select it to open the list, and again to close it.
3. The module's areas, as a row of tabs. The pages of the open area are in a
   second row.
4. One line under the tabs that says what the open page is for.

_(2026-12-26)_ Before, the metrics were four large boxes, the list was always
open and the areas were cards, so the page itself often started below the first
screen. The same tabs and line are now on every administration page that has
sections, such as **Forms**, **ID Cards**, **Medical Screening** and
**Organization Settings**.

### Choosing the metrics

<!-- video: 04-chief-18-admin-numbers.mp4 -->
<!-- /video -->

There are four numbers. Three are the department's choice. **The
fourth is always the count behind the needs attention button**, so a page can
never hide the number its own list is measuring.

| Page      | Built-in three                                   |
| --------- | ------------------------------------------------ |
| Members   | Active, Probationary, Not cleared                |
| Training  | Compliance, Hours this quarter, Active programs  |
| Inventory | Items tracked, Issued to members, Out for repair |
| Events    | Upcoming, RSVPs this week, Check-ins logged      |

Scheduling's metrics include **To close out**, **Short-staffed**, **Hours this
month**, **Shifts ahead** and **Requests waiting**. On Inventory and Scheduling
the metrics are set on the **Headline Metrics** tab.

There are two levels of choice: a **department default** everyone sees, and,
if the department allows it, each officer's **personal** choice. Turn personal
choices off and every administrator sees the same numbers. A department that
changes nothing keeps the built-in metrics.

Finance starts with **Total budgeted**, **Total spent** and **Pending
approvals**; **Dues collection**, **Encumbered** and **Remaining** can be chosen
instead, under **Overview > Headline Metrics**. The budget figures are for the
active fiscal year.

On a phone the line shows the two metrics set for **phone**, and the needs
attention button.

![Members metrics settings at department scope: three chooseable slots with one cleared for a swap, the applies-to-everyone switch, and slot four shown as fixed](./images/19-39-admin-metrics-settings.png)

> **What if a metric says "unknown"?** A number that cannot be worked out shows
> as unknown. The rest of the page still works.

### Sections are tabs

On a computer, point at any tab to read what it holds (for example "Payments to
match by hand") on the line under the tabs, before you open it. Move the mouse
away and the line describes the open page again. The Tab and arrow keys do the
same. A tab with a red count uses the same numbers as the needs attention list,
so the two never disagree. Training's many pages are grouped into seven areas:
Overview, Records, Curriculum, Evaluations, Program Management, Compliance
Reporting, and Settings & Data.

On a computer every tab is on screen, on two lines when there are many. On a
phone each row scrolls sideways. A fade and a round arrow on an edge mean there
is more that way; tap the arrow to move along. The line describes the page that
is open.

Pages that appear only as a tab inside a hub do not repeat a back link, a second
large title or (on Members) a second **Add Member** button. Screen readers still
land on each tab's heading.

**Search finds hub sections.** Open the command palette and type: every
Training, Events, Members and Store section you are allowed to see is offered.

![Training Administration on a laptop: the headline metrics, Needs attention with its queues, and the seven area cards](./images/08-90-training-admin-hub.png)

![Members Administration on a phone: the sections as one sideways-scrolling row of chips, with the fade and arrow on the edge that has more, and the chosen section's description under it](./images/08-91-members-admin-hub-phone.png)

![The command palette with Compliance typed: Training Administration's matching sections, among them Compliance Matrix, Annual Report and ISO Readiness, listed under Training Admin](./images/08-112-command-palette-hub-section.png)

### Who can see the Needs attention list

The list names people, so it needs the module's own manage permission, not a
general administrator permission:

| Page      | Needs                           | Also needs                                                                                      |
| --------- | ------------------------------- | ----------------------------------------------------------------------------------------------- |
| Members   | Permission to manage members    | **medical_screening.view** ("View member medical screenings") for the screening rows and metric |
| Training  | Permission to manage training   | The Training module turned on                                                                   |
| Inventory | Permission to manage inventory  | The Inventory module turned on                                                                  |
| Events    | Permission to manage all events | —                                                                                               |
| Finance   | Permission to manage finance    | The Finance module turned on. Each row shows only if you can also open the page it leads to     |

**Medical screening is health information.** An officer who manages members but
cannot view medical screenings sees the screening metric read **unknown**, and
no screening rows in the list. They still see applications waiting over the
time limit _(2026-12-23; before, the whole list was empty for them)_. The
metric does not disappear, because a missing number makes people hunt for it. If
officers report that number as broken, check who has
**medical_screening.view**.

The Members screening count counts a member and screening type only where
nothing current covers it, so a member who renewed is not counted as lapsed.

Needs attention also shows:

- **Training:** skills tests waiting for an officer to validate them (opens
  **Skills Test Records** on **Needs Validation**), and shift reports waiting
  for review or flagged.
- **Events:** members' "I was there" requests from across the department (opens
  **All events**).
- **Store:** order windows still open more than an hour after they were meant
  to close, and _(2026-12-22)_ cancelled orders still holding a member's money.
- **Finance** _(2026-12-22)_: requests waiting for you on **Approvals**, budget
  amendments waiting for a second officer, submitted budget requests for next
  year, and members overdue on dues. The approvals row counts only what **you**
  can decide, so it can be lower than the department-wide **Pending approvals**
  metric above it.

### Scheduling Administration

**Scheduling Administration** sits beside Training Administration and
Inventory Administration in the Administration section. **One permission runs it all:** **scheduling.manage**
("Manage schedules") opens the hub, every page behind it and its menu rows. It
also opens the Administration section itself, so a scheduling officer with no
other admin access still sees the section. That does not widen what anyone can
do inside it; each card and page still checks its own permission.

Scheduling's numbers count what officers expect:

- **Short-staffed** matches each **required** seat against someone qualified
  for it. A three-seat truck with one person on it is short; a shift needing an
  officer and a driver but carrying two firefighters is short. Optional seats
  are not counted.
- A shift is counted as staffed only by assigned and confirmed members, not
  pending ones.
- **To close out** treats a shift with no set end as running until the
  department's open-ended allowance has passed, and dates how overdue it is
  from then.
- **Hours this month** counts this month only.

### Inventory Administration

Handing gear out and taking it back are on the separate **Quartermaster** page
_(2026-12-27)_; see [Quartermaster](./05-inventory.md#quartermaster).

The Inventory Administration hub links to the equipment-check console and the department
store. It opens for officers who manage inventory, who create and edit
equipment check templates (**inventory.check_manage**), or who manage the store.
Each card still checks its own permission. The **Inventory Administration** menu
row shows for the first two; store managers use their own **Department Store**
row under Administration.

### Breadcrumbs

Each hub, and the pages beneath it, shows a breadcrumb trail above the heading,
for example "⌂ > Finance > Expenses".

- **On a hub, the trail stops at the parent.** It does not repeat the page's own
  heading.
- **A crumb you cannot open is plain text, not a link**: either because there
  is no page at that level, or because you do not have permission for it.
- **The record itself is not a crumb.** On a detail page the trail ends at the
  list it came from (for example _Applications_ on a grant application), and the
  record's name is the heading beneath.

**Every administration page has the same header** _(2026-12-14)_. Every page in
the **Administration** menu, and every page you open from one, shows, top to
bottom:

1. A trail that starts **⌂ > Administration**, for example
   "⌂ > Administration > Members > Members Administration" on **Edit Member**.
   **Administration** is plain text: there is no page by that name to open.
2. The page title, with any description and headline numbers beneath it and the
   page's buttons on the right.
3. The page's sections as tabs, when it has more than one, with a line saying
   what the open one is for.

A page about one record names it in the title, for example **Edit Member:**
_name_, **Departure clearance — _name_**, an integration's name, or a
historical import's file name. The trail above it leads back to the list.
These pages no longer have a **Back to …** link or a back arrow; use the trail.
On a phone, a long trail wraps onto a second line.

Three kinds of page keep their own layout: the full-screen equipment
checklist builder, print pages (community outreach print and prospect
labels), and pages opened by members who are not administrators (such as a
board member's applicant sign-offs, or an evaluator conducting an evaluation).

**Officer pages inside member areas follow the same rule** _(2026-12-14)_.
Some officer-only pages sit in the Events, Training, Inventory, Finance and
Evaluations areas rather than under the **Administration** menu: for example
Event Templates, Attendance Trends, an event's edit and check-in monitoring
pages, Storage Areas, Training Cohorts, training credit approval, the skills
test and evaluation template builders, and the Finance dashboard, budgets,
approvals, reports and dues. Each now shows the same trail starting **⌂ >
Administration** and the title. Pages in an area
with a row of sections keep that row, between the trail and the title. Pages
that members also use keep their area's own header: attendance requests, CRR
activities, purchase, expense and check requests, equipment checklists, and
a member's own evaluations.

- The evaluation template builder's **Templates & periods** back link is gone;
  use the trail.
- On training credit approval, the title is the event's name as plain text,
  and **Open the event** beside "Approve training credit" opens the event.

**Header buttons on a phone** _(2026-12-14)_. When an administration page's
buttons do not fit beside the title, they move to their own row beneath it
and share that row's width equally, as on every other page. A single icon
button (such as **Scan a member ID** on **Members Administration**) stays
beside the title. From
tablet width up, buttons that wrap line up on the right.

Pages outside Administration that have no trail have a **Back to …** link
instead. Back links always go to the parent page, not to wherever you came
from, so they work the same from an emailed link or a bookmark.

![Edit Member at laptop width, with the Administration breadcrumb trail, section label and the member's name](./images/08-200-admin-page-header.png)

![A breadcrumb trail at the top of an expense report detail page](./images/08-59-breadcrumbs.png)

---

## Reports

<!-- video: 04-chief-07-reports.mp4 -->
<!-- /video -->

**Who can open it:** officers with **reports.view** ("View and generate
reports"), with the **Reports & Analytics** module turned on.

Open **Administration > Reports**. The page reads "Run department reports and
export them to CSV, Excel or PDF" _(2026-12-13; it said "CSV or PDF", and its
help spoke of printing to PDF; the PDF is built by the server)_.

### Available Report Types

Each card says what the report contains. Cards marked **Date Range** cover the
reporting period set at the top of the page; the others show things as they are
now.

| Report                                  | Category   | Date Range | What it contains                                                                                                                                            |
| --------------------------------------- | ---------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Member Roster**                       | Member     |            | Every member, current and former, with email, rank, station, and roles                                                                                      |
| **Training & Program Progress Summary** | Training   | ✓          | Training hours and course completion by member and course, and training-program progress by requirement — not requirement compliance                        |
| **Event Attendance**                    | Events     | ✓          | RSVPs, Going, check-ins and attendance rate for each event in the reporting period (see below)                                                              |
| **Training Progress**                   | Training   |            | Each member's progress through their training programs and requirements                                                                                     |
| **Annual Training Report**              | Training   | ✓          | Training hours, shift experience, calls, performance ratings and leave of absence for each member serving in the period                                     |
| **Admin Hours Report**                  | Admin      | ✓          | Administrative hours logged by members, broken down by category                                                                                             |
| **Event Attendance Requirements**       | Compliance | ✓          | Members' check-ins against event attendance requirements, period by period, with the events that counted                                                    |
| **Department Overview**                 | Compliance | ✓          | Department totals for members, training, events, and open action items                                                                                      |
| **Certification Expiration**            | Compliance |            | Every member's certifications and expiration dates, flagging expired and expiring ones                                                                      |
| **Program Requirement Progress**        | Compliance |            | Each member's progress on training requirements through their training programs, with outstanding items and upcoming deadlines — not requirement compliance |
| **Fleet / Apparatus Status**            | Operations |            | Vehicle status, inspection due dates, mileage, and open work orders                                                                                         |
| **Inventory Status**                    | Operations |            | Stock levels, assigned equipment, and low-stock alerts                                                                                                      |
| **Hours by Position**                   | Operations | ✓          | Each member's credited shift hours, shifts, and calls by the seat they held, with time on other departments' apparatus                                      |
| **Incident / Call Volume**              | Operations | ✓          | Call volume trends, incident type breakdown, and peak activity. Calls taken from shift reports count once the report is approved                            |
| **Pipeline Overview**                   | Member     | ✓          | Applicants in the prospective member pipeline, by stage, year, and referral source                                                                          |

**Fleet / Apparatus Status counts as the Apparatus pages do.** **Out of
Service** is the apparatus that are out of service or in maintenance; reserve,
on-order and other statuses are counted under **Other Status**. **Maintenance
Due** is the open maintenance overdue or due within 30 days, and
**Inspections Due** the vehicle inspections expired or expiring within 30 days.
**Last Inspection** is the newest completed maintenance record of an
inspection type.

**Event Attendance grades attendance as the events dashboard does**
_(2026-12-15)_. Each event's **Attendance Rate** is the members checked in ÷
the members who answered **Going**, the same rule as **Avg Attendance Rate**
on Attendance Trends (see
[Attendance Trends](./04-events-meetings.md#attendance-trends)), so the two
screens agree.

- An event has a rate only once it has **ended** and at least one member
  answered **Going**. Otherwise its rate reads **-**. **Avg Attendance Rate**
  averages only the events that have one.
- **Not Going**, **Maybe** and waitlisted answers are not no-shows, and an
  event still to come cannot have been missed, so neither lowers the figure.
- A walk-in who checked in without answering **Going** still counts as
  checked in, so an event can read above 100%.
- Cancelled and draft events are left out.
- A new **Going** column sits between **RSVPs** and **Attended**, on screen
  and in every download.

Before, the report divided check-ins by every RSVP, counted events still to
come and events nobody answered as 0%, and listed cancelled and draft events,
so it could read "2 events at 25%" where the dashboard read "1 event at
100%".

![Event Attendance shows the Going count and attendance rate for a past drill, and no rate yet for an upcoming class](./images/08-201-event-attendance-report-going.png)

**Hours by Position** lists one row per member per seat (Driver/Operator,
Officer, the department's own seats) for credited shifts that start in the
period: finalized shifts only, with approved pre-shift work under the seat held.
Shifts with no seat recorded read **No position recorded**, and time logged on
another department's apparatus is one **Other departments** row. The figures
are the same ones each member sees on **My Shifts > Hours** for the same days.
The **Position** list narrows the table to one seat and states its total; the
CSV and PDF carry every row. Because it lists every member's hours, it also
needs **scheduling.report**, the permission that shows one member another's
hours history; without it the card is not shown. The four cards above the
table are **Total Hours**, **Shifts**, **Calls** and **Members**, and a period
with nothing credited reads "No credited shifts in this period."

![Hours by Position filters to Driver/Operator, with that position's total and member rows](./images/08-128-report-hours-by-position.png)

**Event Attendance Requirements** _(2026-12-19)_ lists one row per member,
requirement and period: **Member**, **Requirement**, **Period**, **Attended**
("2 of 3"), **Status** (**Met**, **In progress**, **Not met** or **Not
required**) and **Events that counted**. The figures are the ones each member's
profile shows (see
[Event Attendance Requirements](#event-attendance-requirements-2026-12-19)).
Every period that shares a day with the reporting period is listed, so a year
of a quarterly requirement gives four rows per member; with no dates set it
shows the period each requirement is in today. When there is more than one
requirement, the **Requirement** list narrows the table to one. The cards above
it are **Requirements**, **Members**, **Met** and **Not Met**; the CSV and PDF
add a **Target** column. Because it lists every member's attendance, the card
appears only for officers with **View compliance records** or **Manage
compliance records**.

![The Event Attendance Requirements report for the year: the Requirements, Members, Met and Not Met cards, and rows for members on Community outreach, such as 1 of 3 In progress and 3 of 3 Met, each with the events that counted](./images/08-209-event-attendance-requirements-report.png)

> **Important: two reports measure training-program progress, not
> compliance.** **Program Requirement Progress** and the **Program Progress by
> Requirement** tab of the **Training & Program Progress Summary** count a
> requirement as met when the member's **training-program enrollment** marked
> it complete. The **Training dashboard** and the **compliance matrix** answer
> a different question: they look at the member's training records in each
> requirement's time window. The two can disagree, and for a department that
> does not run its annual requirements through training programs, they will.
> **For requirement compliance, use the Training dashboard** or the
> [compliance matrix](./02-training.md#compliance-matrix).

On **Program Requirement Progress** the groups read **All Requirements Met**,
**Some Met** and **None Met**; the percentage column is **Program Progress**;
and the overdue column is **Outstanding**.

Its **Leave** column _(2026-11-14)_ lists each member's leaves of absence in
the past year and reads **On leave** for a member on leave today, so an
officer chasing an outstanding item can see the member was away. Leave changes
none of this report's figures: it measures program progress, and a program
step is either marked complete or not. The CSV has **On Leave Now** and
**Leave in Past Year** columns.

The summary's **Program Progress by Requirement** tab leaves out members a
requirement does not apply to, including someone who joined before the
requirement's cut-off date, or who is still inside its catch-up period.
_(2026-12-03)_ It also grades only current members (Active or Probationary)
who are not compliance-exempt, the same members **Compliance Status** grades.
Before, a member who had left, or one marked exempt, still counted if they had
an enrollment, so their completed requirements raised the percentages.

**Members who left during the period** _(2026-12-15)_. The **Annual
Training Report**, the **Training & Program Progress Summary** and the
**Annual** and **Monthly Compliance Reports** list a member who left during
the period, with "(former member)" after their name. Their hours, and on the
compliance reports their requirements, count only what they did through their
last day of service, so a member who returns finds what they left with. A
member who left before the period began is not listed. The report's
department figures (member count, **Avg Hours/Member**, the compliance
percentage, the at-risk and non-compliant counts and the per-requirement
analysis) count the members serving at the end of the period, or today for a
period still running; the totals add up every row listed. Exempt members are
still left out of these reports.

**Training Progress** is about training programs, not applicants. With no
enrollments it reads "No training program enrollments found." The
certification and apparatus reports show **Days Left**, and the apparatus
report shows **Open Work Orders**. _(2026-12-03)_ A deleted member's
enrollments are left out of **Training Progress** along with the member. They
used to be listed under the name "Unknown" and counted in the status totals.

**What four reports count** _(2026-11-28)_. These figures changed; a report
run again for an earlier period can read differently from a copy you kept.

- **Annual Training Report** and **Training & Program Progress Summary**:
  training hours are the hours of **completed** training records only. The
  summary's per-course **Total Hours** column follows the same rule
  _(2026-12-05; until then it still added every record, and could read higher
  than the members' hours beside it)_. Hours
  on failed, cancelled and scheduled records used to be added in, so totals
  read high (in one test, 4 completed hours read as 14). The figures now agree
  with the Department Overview and each member's training stats.
- **Annual Training Report**: **Shift Hours**, **Shifts Completed**, **Calls
  Responded** and **Avg Rating** come from **approved** shift reports only.
  Draft, pending and flagged shift reports used to count. Deleted members are
  no longer listed, so they no longer lower **Avg Hours/Member**.
- _(2026-12-15)_ **Training & Program Progress Summary**: the per-course
  table counts only the members listed in the member table, so departed and
  exempt members no longer add to a course's totals. **Annual Training
  Report**: **By Training Type** counts completed records of current members
  only, so it adds up to **Completions**. **Department Overview**: **Total
  Hours** is shown to the quarter hour (12.75 used to read as 13).
- _(2026-12-18)_ **Department Overview**: **Total Events** and **Total
  Check-ins** leave out draft events as well as cancelled ones, as Event
  Attendance does. A draft used to be counted.
- **Inventory Status**: **Available** is the number on hand, and **Total**
  (**Total Qty** in a download) is on hand plus issued. Before, issued units
  were taken off the on-hand count a second time (6 on hand with 4 issued read
  as 2 available), and an item with none on hand read as a total of one.
  Retired items are no longer listed. _(2026-12-18)_ The report now reads
  stock the way the Inventory module does:
  - An item stocked in lots counts the units in its in-date lots that are not
    recalled, so an item whose lots have all expired or been recalled reads 0.
    Before, any item stocked in lots read 0 available, and was marked low,
    however many units its lots held.
  - An individual item assigned to a member reads **Assigned** 1 and
    **Available** 0. It used to read as available.
  - **Low Stock** follows the category's low-stock threshold, the rule
    **Waiting for action** on **Inventory Administration** uses: a category is
    low when its items together hold the threshold or fewer, and then every
    item in it is marked. A category exactly at its threshold now counts. The
    **Low Stock** card counts the items marked, not the categories. The **Low
    Stock Alerts** card on **Pool Items** uses each item's own reorder point
    instead, so it can give a different number.
  - **Total Value** is each item's value times its units on hand; for a
    medical supply that includes the in-date units aboard the apparatus. It
    used to add each item's value once, whatever the quantity.
- **Member Roster**: **Joined** is the member's hire date, or the day the
  account was created when no hire date is recorded. It used to be the
  account's creation date always, so an imported roster showed the import day
  for everyone.

![The Inventory Status report: the Total Items, Low Stock, Assigned and Total Value cards above rows that include Bag Valve Mask, stocked in lots, and Bunker Coat, an assigned item reading Assigned 1 and Available 0](./images/08-206-inventory-status-report.png)

On **Certification Expiration**, the colour of **Days Left** now follows the
status beside it (expired, expiring soon), which uses the department's
expiring-soon window. It used to turn amber at a fixed 30 days whatever the
department's setting.

**How two figures are counted** _(2026-12-03)_:

- **Certification Expiration** lists each member's current certificates only
  _(2026-12-22)_. A renewed certificate's old record is left out, and an
  ordinary class with no expiry date is not counted as a certificate. Member
  statistics count the same way. Before, a member who renewed CPR was counted
  in **Expired** although current.
- ~~**Department Overview**'s **Avg Hrs/Member** adds the hours of members who
  have since left and divides by current members only, so it reads high when
  people have left during the period. (RPT2-60.)~~ _(Fixed 2026-12-15.)_
  **Avg Hrs/Member** is now the hours of current members who are not
  compliance-exempt, divided by how many there are.

### Generating a Report

1. Filter the cards by category: **All Reports**, **Member**, **Training**,
   **Events**, **Admin**, **Compliance** or **Operations**.
2. For a **Date Range** report, set the reporting period with a preset (**This
   Year**, **Last Year**, **This Quarter**, **Last Quarter**, **Last 90 Days**,
   **Last 30 Days**) or **Custom**. The presets count from the department's
   date, not your computer's _(2026-11-28)_, so a laptop set to another time
   zone no longer asks for a quarter shifted by a day or the wrong year
   around New Year.
3. Select **Generate Report** on a card. Selecting the card itself does nothing.
4. The report opens on screen:
   - **CSV** downloads it for a spreadsheet; accented names open correctly in
     Excel _(2026-12-27)_;
   - _(2026-12-09)_ **Excel** downloads it as an Excel workbook (`.xlsx`) that
     opens in Excel or imports into Google Sheets;
   - **PDF** downloads a PDF with the department's letterhead, page numbers and
     a header row on every page, ready to print or attach;
   - _(2026-12-13)_ **Google Sheets** appears only when an administrator has
     set a reports folder on the department's Google Workspace integration
     (see [Sending a report to Google Sheets](#sending-a-report-to-google-sheets-2026-12-13));
   - all of them are built by the server and recorded in the audit log, and all
     cover the report on screen even if you have since changed the
     dates;
   - **Compare** shows the previous period of the same length below the
     report. On a report opened with **Run** from Saved reports
     _(2026-12-22)_ it compares with the period before the one that run
     covered, keeping the saved report's own filters;
     _(2026-12-05)_ Compare uses the period the open report was run for. A
     report run with the start or end date left blank has no previous period
     of the same length, so **Compare** is greyed out with the note "Compare
     needs a report run with both a start and an end date." While it runs the
     button reads **Comparing…**. In a department east of UTC (Europe, for
     example), January is now compared with December, not with 2 December –
     1 January. If the comparison fails, the error shows inside the open
     report, not behind it.
   - If you ask for one report and then another before the first has loaded,
     the screen shows the one you asked for last _(2026-12-05)_.

     ![A report run without an end date with Compare disabled and an explanation that both dates are needed](./images/08-165-report-compare-unavailable.png)

**The downloads** _(2026-11-15)_. The **CSV** has the same columns as before,
so a spreadsheet built on it keeps working. The **PDF**:

- turns sideways for a wide report, and prints call volume's call types in
  bands, each labelled, for example "Call types 1–9 of 14";
- repeats a short header on every page after the first, with the
  department's logo and name, the report and its period _(2026-11-16)_;
- shows times in the department's time zone, and who made it;
- _(2026-12-06)_ opens with the same summary figures as the tiles on screen,
  under the same labels. Before, the PDF left out the figures the page adds up
  from its rows, such as **Total Hours** on the Annual Training and Admin
  Hours reports, **Total Attended** on Event Attendance and **Members
  Tracked** on the training summary, and some of the tiles on Program
  Requirement Progress (**Overall Program Progress**, **Not Applicable**) and
  Pipeline Overview (**Rejected**, **Withdrawn**, **On Hold**, **Avg Days to
  Convert**);
- on a report that lists members, prints _"Confidential: contains member
  records. Do not post or forward."_, since 2026-11-23 at the top of every
  page as well as in the footer;
- _(2026-11-23)_ sets the department's mailing address, phone and FDID under
  its name, from **Organization Settings**, and opens with a block of
  **Report No.**, **Prepared by** (your name and rank), **Data as of** and the
  report's settings, such as its period.

**The Excel download** _(2026-12-09)_. The workbook has the same columns as
the CSV, on one sheet named after the report. Numbers, yes/no values and the
report's date columns are real number, true/false and date cells, so you can sum, sort and filter
them without converting text first. The header row is bold, stays in view as
you scroll, and has filter arrows. Like the CSV, it carries the rows only, not
the summary figures above the table, and it has no report number. A value that
starts with `=`, `+`, `-` or `@` is kept as plain text, so a name typed to
look like a formula can never run as one. _(2026-12-10)_ A saved report whose
name or a column heading contains a stray control character (often pasted in
from another program) now downloads, with the character left out; before,
**Excel** failed with an error. A number that cannot be written (not a number,
or infinite) is left as a blank cell rather than one Excel reports as damaged.
To use it in Google Sheets without the button below, upload
the file to Drive and open it, or use **File → Import**. Sending a report
to OneDrive is not built.

#### Sending a report to Google Sheets _(2026-12-13)_

<!-- video: 8dd-report-to-google-sheets-vertical.mp4 -->

> **Short:** [Send a Report to Google Sheets](https://www.youtube.com/shorts/VLHtKgFQB_s)

<!-- /video -->

When your department's Google Workspace integration has a **Reports folder for
Google Sheets** (set by an administrator; see
[Integrations → Google Workspace](./16-integrations.md#google-workspace-member-accounts)), open reports show a
**Google Sheets** button after **CSV**, **Excel** and **PDF**.

1. Open the report.
2. Select **Google Sheets**. Nothing downloads. The report is sent to the
   department's Shared Drive folder as a Google Sheet, named after the report
   and the date, with the same rows and columns as the Excel download.
3. A message reads "Report saved to the department's Google Drive", and an
   **Open the sheet** link appears beside the buttons. It opens the sheet in
   a new tab. Opening another report clears the link.

Things to know:

- **Anyone with access to that Shared Drive can read the sheet**, whatever
  their permissions in The Logbook. A roster sent there is no longer behind
  **members.view**. Send only what the drive's members may see.
- The button needs the same permissions as a download. A report you could not
  download is refused here too, and nothing is sent.
- Each select makes a new sheet. If the page reports an error, check the
  folder before trying again: a sheet may already have been made.
  The Logbook does not update or delete sheets later.
- Every sheet is recorded in the audit log as `report_exported`, with its
  Drive file id. You can send at most 10 a minute.
- If it fails, the message says what to do, for example "Google Drive
  refused the report. Ask an administrator to run Test on the Google
  Workspace integration."

![Member Roster report with CSV, Excel, PDF and Google Sheets export controls, and an Open the sheet link after sending](./images/08-188-report-google-sheets-button.png)

![The open Member Roster report offers CSV, Excel and PDF downloads](./images/08-177-report-excel-workbook.png)

![The downloaded Member Roster workbook open in LibreOffice Calc, with bold column headers, filter arrows and right-aligned Joined dates](./images/08-177-report-excel-workbook-calc.png)

**Report numbers** _(2026-11-23)_. Every PDF download gets its own number,
such as `RPT-20261123-7K2Q`: the department's date and four characters. It
is printed on page 1 and at the right of every later page's header, and the
audit log records it with who downloaded the report and when. A loose page
found later can be traced to the download it came from. Downloading the same
report again gives a new number. The numbers are not a running sequence. A
CSV has none.

**Signature lines** _(2026-11-23)_. Tick **Add signature lines to PDF**
beside the download buttons before you select **PDF**, and the report ends
with **Prepared by**, **Reviewed by** and **Approved by** lines, each with a
**Date** line, kept together on the last page. Your name and rank are printed
under **Prepared by**; whoever reviews and approves signs the other two. Use
it for a report going up the chain to be signed on paper. It starts unticked
every time, because most downloads are working copies nobody signs, and the
**CSV** and **Excel** downloads ignore it. The same tick-box sits beside the PDF download on a
member's training history, the training **Member Records** export and the
equipment-check compliance and failure reports.

![The report's Add signature lines to PDF checkbox is checked alongside the CSV, Excel and PDF export buttons](./images/08-130-report-signature-lines.png)

![The report PDF shows Prepared by, Reviewed by and Approved by signature and date lines](./images/08-126-report-pdf-signature-block.png)

The download needs the same permissions as **Generate Report**. If the
server refuses it, a message says why. A saved report downloads exactly what
**Run** shows.

**Report results show as cards** _(2026-11-17)_. The report window is never
wider than about 970 pixels, and most reports have more columns than fit, so
the results used to scroll sideways with no sign there was more: on a phone
only two of eight columns showed. Each row is now a labelled card, with the
first column (usually the member's name) at the top. Nothing is hidden or
shortened. The **Training Summary** tabs and **Event Attendance** are narrow
enough to stay a table from tablet width up and become cards only on a phone.
CSV and PDF downloads are unchanged.

_Corrected 2026-11-24._ **On a computer or tablet, wide reports are a table
again** _(since 2026-11-21)_. Cards hide the column headers, and sorting lives
in the headers, so a report shown as cards at every width could not be sorted
at all. Now every report shows as cards on a phone only. From tablet width up
it is a table, and a wide one, such as **Certification Expiration** or
**Member Roster**, scrolls sideways inside the report window. To scroll it
with the keyboard, Tab to the results and use the arrow keys.

**Sorting a report** _(2026-11-23)_. Select a column heading to sort by it:
the first press sorts ascending, the second descending, and the third returns
the rows to the report's own order. An arrow beside the heading shows the
current order. The headings are now buttons, so you can also Tab to one and
press **Enter** or **Space**, and a screen reader announces which column the
report is sorted by. Before, only a mouse could sort, and pressing a heading a
third time just flipped the order again.

_Corrected 2026-11-24._ **On a phone, sort with Sort by.** Where the results
are cards, the column headings are hidden, so a **Sort by** list appears above
the cards instead. It offers **Default order** and each column the report can
be sorted by, named as its heading is. The arrow button beside it switches
between ascending and descending; it is greyed out while **Default order** is
chosen. Picking another column keeps the direction you had. Before, a report
could not be sorted on a phone at all.

![On a phone, the Hours by Position report cards are sorted by hours in descending order](./images/08-129-report-card-sort.png)

**A Source column where rows can come from an import** _(2026-11-19)_. Two
reports say where each row came from in their **CSV** and **PDF** downloads
(the on-screen results are unchanged): **Certification Expiration** (the training provider's name for a
synced record, **Imported** for one the Historical Data Import or, since
2026-11-15, a training CSV import wrote, otherwise **The Logbook**) and **Admin Hours** (**Imported** or **The Logbook**). The
same column is added at the end of the **Export CSV** on Admin Hours' **All
Entries** tab, of the training record exports (see
[Training, Bulk and Reporting Exports](./02-training.md#bulk-and-reporting-exports-reports-tab))
and of the event exports (see
[Events and Meetings](./04-events-meetings.md#selecting-several-events)).
**Source** is not the same as Admin Hours' **Method** column, which says how
an entry was logged (clock in, manual, QR). Reports whose rows cannot be told
apart this way have no Source column, by the owner's decision of 2026-11-16.

**"Today" in a report is the department's date.** The certification report's
expiring and expired flags, apparatus inspection due dates and the call-volume
year-to-date all follow the department's clock. A custom range is read the same
way: "June 1 to June 15" means from midnight on June 1 to the end of June 15 on
the department's clock, in every report and in the grant and fundraising
reports. A department with no timezone set reads its ranges in UTC.

![The Reports page: category filters and the grid of report cards, Hours by Position among them](./images/08-06-reports.png)

> **Tip.** Run important reports, such as the annual training report, at the
> end of each year and keep a copy for your records. Use
> [saved reports](#saved-and-scheduled-reports) for the ones you run often.

### Saved and Scheduled Reports

**Who can use it:** **reports.view** to see and run saved reports;
**reports.manage** ("Create, edit, and delete saved reports") to save,
schedule, edit or delete them.

Open **Reports > Saved reports**. To return to Reports, use **Reports** in the
trail above the title _(2026-12-14; it replaces the back-arrow link)_. Each
saved report shows its report, its
reporting period, its schedule, the date of the next email and when it last
ran. If the list cannot be loaded, the page says _"Could not load saved
reports: ..."_ with **Retry** _(2026-11-28)_; it used to read "No saved
reports yet", as if they were gone.

- **Run** opens the report on the Reports page with the saved settings, like
  **Generate Report**. A saved report of a type your permissions do not cover is
  listed but has no **Run** button.
- **New saved report** / **Edit**: give it a name, choose the report (only
  reports you can run are offered) and a **Reporting period**: _Last 30 days_,
  _Previous month_, _Previous quarter_, _Year to date_ or _Previous year_. The
  period is worked out on the day the report runs, so a monthly email always
  covers the month just ended. A report that shows things as they are now, such
  as Member Roster or Inventory Status, has no reporting period to choose.
- Tick **Email this report on a schedule** and choose:
  - **Daily**;
  - **Weekly**, and the day;
  - **Monthly** or **Quarterly**, and the day of the month (29–31 fall on a
    shorter month's last day; quarterly sends in January, April, July and
    October);
  - up to 25 email addresses.
- **Delete** asks first, and stops the schedule.

![Saved Reports: a monthly call-volume report and a quarterly apparatus report, each with its period, schedule and next email, and an unscheduled year-to-date training summary, with Run and Edit on each](./images/08-107-saved-reports.png)

![Editing a saved report: its name, report and reporting period, with Email this report on a schedule ticked, Quarterly on day 5 and two recipients](./images/08-108-saved-report-schedule.png)

A scheduled report is emailed once per due date, even when an
administrator runs the scheduled task by hand while the automatic run is
going _(2026-12-05)_; before, it could arrive twice.

**If an email fails** _(2026-12-22)_, the people it did not reach are sent it
again every hour, up to three times. Those who already have it are not sent a
second copy. After that it waits for its next scheduled date. A report that
can never send (its owner lost access, no allowed recipient) is settled rather
than retried. A compliance report that was stored but never emailed goes out on a
rerun the same day. When you email a compliance report by hand and nothing goes
out, the dialog now says why (nobody reached, or no recipient) instead of a
generic "Failed to email report".

**Last 30 days** covers 30 whole days, today included. Before 2026-12-22 a
scheduled report covered 31.

**What the email contains:** a summary: the report's totals and figures and an
**Open saved reports** link. It never contains a list of members. The full
report opens in the app, where the reader's own access applies.

**Reports that list member data can only be emailed to members allowed to see
that data.** The roster, the applicant pipeline, the training reports and the
admin-hours report each need the permission that protects the same records
(viewing members, viewing prospective members, managing training, managing
admin hours), and the event attendance requirements report needs viewing or
managing compliance records. Every recipient must be an active member who holds it. An outside
address, or a member without it, is refused when you save, and the refused
addresses are named. Other reports (fleet, inventory, events, call volume, the
department overview) may go to outside addresses; each such send is recorded in
the audit log.

> **What if the scheduled emails stop?** If the person who scheduled a
> member-data report later loses the permission it needs, its emails stop until
> someone who holds it saves the schedule again. A recipient who loses the
> permission is left off the next email.

### Pipeline Overview Report

The **Pipeline Overview** report shows how many applicants are at each stage of
the membership process. You can group stages together for the report.

**To set up stage groups:**

1. Open **Administration > Members > Pipeline Settings**.
2. Pick the pipeline, then scroll to **Report Stage Groups**.
3. Select **Add Group**. Type the group's name straight into its name field.
4. Use **+ Add a stage to this group…** to add stages. This list appears only
   while some stage is still ungrouped, and it offers only ungrouped stages, so
   a stage can never be in two groups.
5. Select **Save**. Nothing is stored until you do.

Each stage in a group has its own **Remove**, which returns it to the ungrouped
pool. The bin icon beside a group's name removes the whole group.

![The Report Stage Groups editor: three named groups, the stages in each, and the controls that add and remove them](./images/08-72-report-stage-groups.png)

Groups with no applicants still appear in the report. Ungrouped stages appear on
their own.

### Hours for Year-End Awards: the Hours Board _(2026-12-16)_

<!-- video: 8bw-hours-board-vertical.mp4 -->

> **Short:** [Who Ran the Most Calls This Year?](https://www.youtube.com/shorts/Dgt0RJ3uFHE)

<!-- /video -->

For awards, a department can turn on the **Hours Board** instead of running a
report. It is a page every member can open, ranking each member's shift,
training and admin hours, calls, events and meetings for the year (or a half,
quarter or month), in lists you set up, such as officers and firefighters. A
list can be kept to **Leadership only**: members with **settings.manage**,
**members.manage** or **reports.view**.

Officers with **members.manage** or **settings.manage** set it up under
**Members Admin → Settings → Hours Board**. Its figures are the ones an
evaluation shows for the same dates. The board has no download; for a file,
use the **Annual Training Report** or **Hours by Position** above. The full
walkthrough is in
[Membership: Hours Board](./01-membership.md#hours-board-2026-12-16).

---

## The Dashboard for Administrators

<!-- video: 04-chief-01-dashboard.mp4 -->
<!-- /video -->

The dashboard is described for everyone in
[Getting Started](./00-getting-started.md). This section covers the parts that
depend on administrator permissions.

### Department pulse

The dashboard's **My Department** view has a **Department pulse** section,
"Summaries for the areas you can access", followed by the period it covers.
Its period picker is the **Reporting period**. _(2026-11-04)_ The period is
named once, under the section title, rather than on every card. _(2026-12-26)_
A member whose positions reach the pulse (for example a treasurer holding only
**finance.manage**) has a **My Department** tab, and the section is there. It is
no longer shown on **Personal**.

**Each part of Department pulse checks its own permission**, so what you see
depends on your positions. A section you cannot see is not broken; your
positions do not reach it.

When assigning positions, note that **full settings access is not money
access**:

- the money cards (dues, budget) need **finance.manage**
  ("Manage budgets, fiscal years, categories, and process payments");
- fundraising needs **fundraising.view** ("View fundraising data");
- outreach needs permission to manage all events.

_(2026-12-26)_ Every card is something to follow up or progress against a
target. **Dues** shows how many are overdue, and **Grant deadlines** and
**Public requests** count what is waiting; each appears only when there is
something. **Budget threshold** appears when there is a budget and **Campaign
progress** when a campaign has a goal. The Cash flow, Application stages and
Community engagement cards were removed; those figures are on the Finance, Grants
and Outreach Impact pages. The pulse leaves out a card that **Your work**
already lists above it. **Dues** stays, and shows how much of the period's dues
is paid instead of the overdue count.
**Campaign progress** counts only campaigns that are active during the period,
for both the money and the goals.

The **Dues** and **Budget threshold** cards link to Finance only if you also
hold **finance.view**. With **finance.manage** alone they show their figures but
are not links.

Under **Assets & operations**, cards show counts and links only, never facility
codes, accounts, budgets or leases. _(2026-12-26)_ Only a count above zero gets a
card. The rest are named on one line that starts **Clear:**. The **Inventory**
card, a total of all items, was removed.

**Overdue Action Items** _(2026-12-26)_ replaces the **Action Items** card. It
counts only items past their due date, and opens that list.

![The dashboard's Department pulse as an administrator holding finance.manage: dues, budget and grant cards among the operational ones](./images/08-75-org-dashboard-with-finance.png)

![The same dashboard as a member holding none of finance.manage, fundraising.view or events.manage: Department pulse is not rendered at all, rather than shown with empty money cards](./images/08-76-org-dashboard-without-finance.png)

Read the two pictures together. The member's dashboard has no empty Department
pulse: the section is not there. An empty money card would tell a
member the department holds finance information they are not trusted with.

Each of the three blocks (money, fundraising, outreach) is checked on its own
permission and its own module. The section disappears only when **all three**
are empty. A member without finance access but with fundraising or events
access still sees Department pulse, without the money cards.

#### Customizing Department pulse

**Customize** (top right of the section) lets you choose which cards show,
their order, their titles and the period the section opens on. There are two
levels:

- **Save for me** keeps the layout for you only. **Use department layout** (or
  **Use built-in layout** when the department has no default) removes it.
- **Save as department default** (shown only to those who may set it) is what
  everyone without their own layout sees. **Clear department default** removes
  it.

A layout only arranges cards. The Logbook still decides which cards you may
see, so saving a card you do not have access to shows you nothing new. If you
hide every card, the section says "All cards are hidden. Choose Customize to
show some."

![Customize Department pulse open above the cards: Grant deadlines moved above Budget threshold and Dues retitled Member dues, with Save for me, Save as department default and Close](./images/08-105-pulse-customize.png)

![Department pulse with every card hidden: All cards are hidden. Choose Customize to show some.](./images/08-106-pulse-all-hidden.png)

### Scheduling Operations tiles

Officers with **scheduling.manage**, with the Scheduling module on, see a
**Scheduling Operations** group on the **My Department** view. It has four
tiles: Future Coverage Gaps, Open Slots, Pending Changes and Incomplete
Closeouts.

Each tile opens its scheduling tab **already filtered to what it counted**: the
tile's platoon and number of days. _(2026-12-22; before, the tab opened unfiltered.)_ A label reads, for
example, **Filtered to Platoon A, next 14 days**. **Clear** shows
everything again. The filter stays as you move between the scheduling tabs. See
[On the dashboard](./03-scheduling.md#on-the-dashboard) for what each tab
filters. Each tile keeps
its own time range and filters, saved per person: pick the tile under
**Widget**, set its filters, and select **Save defaults**. _(2026-11-04)_ The
**Platoon** filter lists the platoons your shifts actually carry, with **All
platoons** first, and is not shown when there are none. _(2026-12-23)_ There is
no Special Operations tile or **Station** filter any more: no shift records
either.

### My Hours and the Next 30 Days list

- **My Hours** on the dashboard is always your own hours, even if you can manage
  everyone's admin hours. A member with no administrative time this month sees
  **0**. The month follows the department's clock.
- The **Next 30 Days** list shows your shifts, events and drills for the coming
  month. **All Shifts** opens the month view.

![The personal dashboard: the timeline card titled Next 30 Days with its All Shifts control in the main column, and in the side column the My Hours card showing Administrative hours as a figure, with no hours chip in the page header](./images/08-87-dashboard-next-30-days.png)

Notifications and department messages on the dashboard are covered under
[Notifications and Department Messages](#notifications-and-department-messages).

---

## QR Code Analytics

**Who can open it:** officers with **analytics.view** ("View analytics and
dashboards"). The menu entry sits under **Administration > Organization
Settings**, which also needs **settings.manage**. Officers who manage events
and hold **analytics.view** can open the same charts from the **QR Code
Analytics** tab in Events administration. _(2026-12-22)_ Without
**analytics.view** the tab is not shown.

**QR Code Analytics** shows how members check in to events by scanning a QR
code: "Check-in scans across all events". Opened from an event, it shows that
event only. It shows:

- **Total Scans**, **Successful Check-Ins**, **Success Rate** and **Avg Time to
  Check-In**;
- **Device Breakdown**: the kinds of device used to scan;
- **Error Breakdown**: why check-ins were refused ("No scan errors recorded" when none
  did);
- **Activity by Hour**: scans and check-ins by hour of the day, in the
  department's time zone.

**Export Data** downloads the figures as a file, named with the department's
date. If the export fails, a message says so and nothing is saved
_(2026-11-28)_; before, a stand-in file with no data was saved.

_(2026-11-28)_ If the figures cannot be loaded, or you do not hold
**analytics.view**, the page says why (or _"Could not load analytics."_) with
**Retry**. It used to show zeros, which read as "no scans". The
**QR Code Analytics** tab in Events administration is shown only to officers
who hold **analytics.view** _(2026-12-22)_.

The figures refresh every ten seconds. _(2026-12-03)_ If a refresh fails
after the figures have loaded, they stay on screen with a note: _"The figures
could not be refreshed, so they may be out of date. The next refresh will try
again."_ The note goes once a refresh succeeds. Before, one failed refresh
replaced the whole page with the error.

_(2026-12-10)_ Each refresh now asks the server. Before, the browser kept a
copy for 30 seconds and answered two refreshes in three from it, so the
figures could be up to half a minute behind.

It does not show member, training or event attendance figures. For those, use
[Reports](#reports) and Department pulse.

![Analytics dashboard with metric cards and trend charts](./images/08-07-analytics-dashboard.png)

---

## Short Links _(2026-12-04)_

<!-- video: 8cb-short-links-vertical.mp4 -->

> **Short:** [One Short Link for the Open House Flyer](https://www.youtube.com/shorts/y1JPBoCq66k)

<!-- /video -->

<!-- video: 26-communications-18-links.mp4 -->
<!-- /video -->

**Who can use it:** officers with **View the department's short links and
their click counts** (`links.view`) read the links and their clicks; **Create,
change and delete short links** (`links.manage`) also makes and changes them.
Both are given to the Chief, Deputy Chief, Assistant Chief, President,
Community Outreach Manager and Communications Officer / PIO positions. The
module is off until it is turned on under
[Module Management](#module-management).

**Short Links** is your department's own link shortener. A long address, such
as a sign-up form or a news post, becomes a short one on your department's own
site, such as `https://your-department.example/go/open-house`, for a flyer, a
sign or a social post. You then see how often it is used. Nothing is sent to
an outside shortening service, and the address is on your own domain, so
people can see who it belongs to.

Open **Administration → Forms & Comms → Short Links** in the menu (`/links`).

### Making a link

1. Select **New link**.
2. Fill in **Goes to**: "The full address visitors are sent to. You can change
   it later without reprinting the short link." It must start with `http://`
   or `https://`, have no spaces, and no name or password inside it.
3. Optionally type a **Label** (only your department sees it), such as "Open
   house flyer", up to 200 characters.
4. Optionally type a **Short name**, the part after `/go/`: 3 to 64 letters,
   numbers and hyphens, not starting or ending with a hyphen. The box shows
   the finished address as you type. Leave it blank and a six-character one is
   made for you, leaving out characters people misread on paper (`0`, `o`,
   `1`, `i`, `l`). **The short name cannot be changed later.**
5. Optionally set **Expires**: "After this time the link stops redirecting.
   Leave it blank to keep the link going." It must be in the future.
6. Select **Create link**. The message **Link created** confirms it.

A short name is stored in lower case and must be unique across the whole
installation; one already taken is refused with "That short name is already in
use. Choose another."

### The list

Each link shows its label (or short name), its state, its lifetime number of
clicks and where it goes. The search box matches a short name, a label or an
address.

| State       | Meaning                                                    |
| ----------- | ---------------------------------------------------------- |
| **On**      | Visitors are sent to the address                           |
| **Off**     | Switched off with **Link is on** in Edit. Visitors are not |
| **Expired** | Its **Expires** time has passed. Visitors are not          |

The buttons on each link are **Copy short link**, **QR code** (with
**Download PNG**, for a flyer), **Clicks** (the click report), and, with
`links.manage`, **Edit** and **Delete**.

- **To send a printed link somewhere new**, edit **Goes to**. The short
  address stays the same, so nothing needs reprinting.
- **To pause a link**, edit it and untick **Link is on**: "Off, the link shows
  visitors a "not available" page. Its clicks and settings are kept."
- **To bring back an expired link**, edit it and clear or move **Expires**.
- **Delete** asks first: "The link stops working at once, including anywhere
  it is already printed or posted, and its click history is deleted. To pause
  it instead, edit the link and switch it off." **Delete link** confirms;
  **Keep link** backs out.

### What a visitor sees

Opening a short address sends the visitor straight to the link's address. No
sign-in is needed. A short name that does not exist, a link that is off or
expired, and a department with the module turned off all show the same plain
**Link not available** page: "This link does not exist, has expired, or has
been turned off." More than 120 visits a minute from one network address get a
**Too many requests** page for a minute.

### The click report

**Clicks** on a link opens its report. Choose **Last 7 days**, **Last 30
days**, **Last 90 days** or **Last 12 months**.

- **Clicks** counts visits by people. **Visitors** is an estimate: the same
  person on the same device counts once a day. **Automated visits** are link
  previews from chat and social apps, and crawlers; they are left out of every
  other figure, so sharing a link in a chat app does not inflate it.
- **Clicks per day** is a chart; **Show the figures** under it opens the same
  numbers as a table. Days are your department's days.
- **Where clicks came from** lists the sites that sent visitors. Someone who
  typed the address or scanned the QR code counts as **Direct or unknown**.
- **Devices** (Phone, Tablet, Computer), **Browsers** and **Systems**.
- **Export clicks (CSV)** downloads every stored click on the link.

**What is kept about a visitor.** The time, the site they came from (its name
only, such as `facebook.com`), and the kind of device, browser and system. No
IP address, location or name is stored. Click detail is deleted after 365
days; each link's lifetime total is kept.

**Your web server must pass `/go/` on.** The standard installation does this.
If a short address opens the app's "page not found" screen instead, ask your
IT administrator; see
[UPGRADING.md](../UPGRADING.md#short-links-a-new-module-a-go-location-and-a-daily-clean-up-task-2026-12-04).

Every create, edit and delete is written to the audit log.

![Short Links lists an active, disabled and expired demo link with click counts and management actions](./images/08-161-short-links-list.png)

![New short link with a destination, a label, the custom name open-house and its resulting address, and no expiry](./images/08-162-short-link-form.png)

![A short link's 30-day click report shows visitors, automated visits, daily clicks, and referrers](./images/08-163-short-link-clicks.png)

---

## Public Portal Configuration

<!-- video: 07-secretary-07-elections.mp4 -->

> **Video:** [Elections, Messages and the Public Portal](https://www.youtube.com/watch?v=1P4TIulu64Q)

<!-- /video -->

**Who can use it:** officers with **settings.manage**, with the **Public
Information** module turned on.

Open **Administration > Organization Settings > Public Portal**. It controls
what your department's own website can read from The Logbook: public education
events, department information and statistics.

### Configuration Options

**Enable Portal** / **Disable Portal** is in the page header. Below it are five
tabs:

- **Configuration**: under **Rate Limiting**, the hourly limit for every key that
  does not set its own. Which websites may read the portal from a browser is
  set by whoever runs the server.
- **API Keys**: "Websites and apps use these keys to read your public data."
  A new key is shown once (**API Key Created**). That dialog opens even if
  the key list then fails to reload _(2026-11-30)_, so copy the key before
  you close it. **Copy** changes to **Copied!** only once the key is really on
  your clipboard _(2026-12-05)_. If the browser refuses (it can, and it always
  does when The Logbook is opened over plain `http://`), the dialog says
  "Couldn't copy the key. Select it above and copy it yourself before closing
  this." Pressing Escape or the **X** asks **Close without saving the key?**
  (**Keep it open** / **Close**), because a closed dialog cannot show the key
  again; **I've Saved the Key** closes at once. Revoking a key cuts off whatever uses it immediately. While
  the revoke runs the button reads **Revoking...**; if it fails, the dialog
  stays open so you can try again or keep the key.
  Each key shows **Last Used** and **Expires** beside **Created** (on a phone,
  **Last used:** and **Expires:** under the key's name) _(2026-12-03)_. Both
  read **Never** when unset: a key with no expiry never lapses, and a key
  nothing has called yet has no last use. Check **Expires** before a key the
  website depends on runs out.

  ![API Keys lists one demo key that has never been used and has an expiration date](./images/08-160-portal-api-keys-expires-column.png)

- **Access Logs**: every request to the portal, refused ones included, newest
  first. Filter by **IP Address**, **Endpoint**, **Status Code** and
  **Suspicious Activity** (**All**, **Flagged Only** or **Not Flagged**). A
  request using one of **your** keys that has been revoked or has
  expired is listed as refused ("Revoked API key", "Expired API key"). A
  request with a key that belongs to no department (a guess, a typo, a key
  from another system) is recorded where only the server's operator can see
  it. It still counts towards the suspicious-activity check, so a run of failed
  keys from one address is flagged.

  ![Public Portal Access Logs with the Suspicious Activity filter set to Not Flagged](./images/08-140-portal-access-logs-not-flagged.png)

- **Statistics**: traffic over the last 24 hours and 7 days, error rate,
  rate-limit hits and suspicious requests. An **Attention Required** banner
  appears when one crosses its limit. With no traffic the error rate reads "—",
  "No requests in 24h".
- **Data Control**: which fields the portal shares. Every field is listed and
  off until you turn it on. Fields holding personal information carry a **PII**
  badge.
  The three statistics that used to come back empty now carry figures
  _(2026-10-28)_: stations counts the Fire Station facilities that are not
  archived, calls counts calls in call tracking since 1 January, and volunteer
  hours totals this calendar year's approved admin hours, completed training and
  shift and event attendance, each hour counted once. Both yearly figures follow
  the department's time zone.

**Nothing is shared until all three are done:** the portal enabled, a key
created, and the fields turned on under Data Control.

Only officers with **settings.manage** can change any of it.

If the portal's settings cannot be loaded, the header says **Couldn't load the
portal status** and the **Configuration** tab says **Couldn't load the portal
configuration**, each with **Try again** _(2026-11-30)_. Neither means the
portal is off, and there is nothing to save until it loads.

![Public Portal page on the Configuration tab, with the Enable Portal button and the default rate limit](./images/08-08-public-portal.png)

![The Create API Key dialog with Department website typed as the key name and the rate limit and expiry left blank](./images/08-92-portal-create-api-key.png)

![The Public Portal Statistics tab on a department whose portal has had no traffic: every count at zero and Error Rate reading No requests in 24h](./images/08-93-portal-statistics.png)

![The Public Portal Data Control tab: the Events, Organization and Stats fields all switched off, PII badges on phone, email and both addresses, and the Sensitive (PII) count at 0](./images/08-94-portal-data-control.png)

### The Public Website

<!-- video: 26-communications-16-website.mp4 -->
<!-- /video -->

_(2026-11-26)_ **Who can use it:** officers with **settings.manage**, with the
**Public Information** module turned on.

The Public Portal above feeds a website your department hosts somewhere else.
The **Public Website** is different: The Logbook draws the pages itself and
serves them for your community. It has nine pages: **Home**, **About**,
**History**, **Events**, **News**, **Minutes**, **Join us**, **Support us**
and **Contact** _(Events, News and Join us added 2026-11-30; Minutes, Support
and History 2026-12-02)_. Each page except Home has its own switch, and the
menu lists them in that order.

Open **Administration > Organization Settings > Public Website**. Everything
is off until you turn it on.

_(2026-12-28)_ Each page of the website is edited on a screen of its own. The
editor has three tabs: **Overview**, **Look** and **Pages**. **Pages** lists
the website's pages down the side (across the top on a phone), each saying
whether it is on. Before, every section was on one long page, with the photos
at its end.

**The Overview shows each page as a picture**, drawn the way visitors will see
it. Under each one is whether it is on, its switch and **Edit**. A page that is
off has no picture. **No photo yet** marks a page with room for a photo that
does not have one.

| Where                             | What it controls                                                                                                                                                                                                                                                                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview**                      | **Publish the website**: the master switch. Until it is on, every page answers "Not found" and names nobody                                                                                                                                                                                                                               |
| **Overview**, **Pages**           | A switch for each page, and **Edit** to open it. **On, with nothing to show** means the page is switched on and still left off the website, because the Minutes settings or History have made nothing public                                                                                                                              |
| **Overview**, **Website address** | Optional. The address the public reaches the website at, such as `https://www.yourdepartment.org`, with nothing after the domain name. See below                                                                                                                                                                                          |
| **Look**                          | **Classic** (white pages under a deep red header), **Modern** (cool greys under a navy header), **Heritage** (cream pages, serif headings, a dark green header) or **Fire station** (the front of your station, with **Your apparatus colors** and a **Name on the cab**). See [The Fire station look](#the-fire-station-look-2026-12-26) |
| **Pages**, **Home**               | **Tagline** (one line under the name), **Welcome text** and the large photo at the top                                                                                                                                                                                                                                                    |
| **Pages**, **About**              | **Show the About page**, its text and its photo. The founding year and county from the department's record are shown above the text                                                                                                                                                                                                       |
| **Pages**, **History**            | **Show the History pages**. Shows only what History has made public. See [The History pages](#the-history-pages-2026-12-02)                                                                                                                                                                                                               |
| **Pages**, **Events**             | **Show the Events page**, an optional **Program request form** and the photo beside the visit request                                                                                                                                                                                                                                     |
| **Pages**, **News**               | **Show the News page**, and **Write and manage posts**                                                                                                                                                                                                                                                                                    |
| **Pages**, **Minutes**            | **Show the Minutes page**. Shows only minutes the department already posts publicly. See [The Minutes page](#the-minutes-page-2026-12-02)                                                                                                                                                                                                 |
| **Pages**, **Join**               | **Show the Join page**, its **Join text**, an optional **Membership interest form** and its photo                                                                                                                                                                                                                                         |
| **Pages**, **Support**            | **Show the Support page**, **Support text**, three donation links, **List fundraising goals** and its photo. See [The Support page](#the-support-page-2026-12-02)                                                                                                                                                                         |
| **Pages**, **Contact**            | **Show the Contact page**, **Contact text**, and one box each for **Phone number**, **Email address** and **Address**                                                                                                                                                                                                                     |
| **Pages**, **Every page**         | **Emergency notice** (a band at the top of every page, such as "In an emergency, call 911.") and **Member sign-in link** (a footer link to the address members sign in at; leave it off to keep that address off the public website)                                                                                                      |

**One save covers every screen.** Move between them as you like: what you
changed is kept, and a bar at the bottom of the window names the screens with
changes that are not saved. **Save changes** saves them all together, and
**Discard** puts back what was last saved. A photo is the exception: it is
saved as soon as you add it. See
[Photos on the website](#photos-on-the-website-2026-12-26).

**You can see a page change as you edit it.** Beside the boxes is a **Preview**
of the page with the changes you have made, saved or not. It catches up when
you stop typing. Select **Phone** or **Computer** to see it at either width. On
a phone, select **See the page with your changes** instead. The public sees
none of it until you save. A page that is off is previewed too, so you can
write it before you switch it on.

#### Forms, photos and buttons on a page _(2026-12-28)_

You can put a form in the text of a page, and visitors fill it in right there.
You can also put in a photo, or a button that opens another page or a web address. News
posts take all three too.

1. Open the page under **Pages** and click in its text, where the form should go.
2. Select **Insert a form, photo or button** under the box.
3. Choose **Form** and pick one of your public forms. Or choose **Photo**, pick
   the file and describe it for people who cannot see it. Or choose **Button**,
   type its words and say where it goes.
4. Select **Insert**. It appears as a card between two boxes of text. Use the
   arrows to move it up or down, the pencil to change it and the bin to remove it.
5. Check the **Preview**, then select **Save changes**.

![The Contact page in the editor: a box of text, a card reading Form: Ask us to visit with move, change and remove buttons, a second box of text, and the preview beside them](./images/08-192-public-website-insert-form.png)

Answers arrive in the Forms module like any others.

**The website shows a button instead of the form.** Either the **Website
address** on the Overview is empty or does not start with `https://`, or the
form is one people must sign in to send. The card in the editor says which.

**The form is missing from the page.** It has been unpublished or is no longer
public. Publish it again, or remove its card.

Turning **Publish the website** on
asks **Publish the website?** first; turning it off asks **Take the website
down?**, and **Take it down** stops every page at once. Your text and choices
are kept either way. Each save is written to the audit log.

**Contact details are not typed here.** They come from the department's own
record under Organization Settings. Beside each switch the page shows what the
record holds, or "Nothing on record, so nothing is shown".

**All text is plain text.** Leave a blank line between paragraphs. Headings,
links and bold are not available.

**The website has its own address.** It is not served at the address members
sign in at. Whoever runs the server points your public address (for example
`www.yourdepartment.org`) at the installation's public website port. Ask them
for the address once it is set up. To see the pages before then, or while
the website is switched off, use **Preview website** (below). The steps for
the server are in [`docs/PUBLIC_WEBSITE.md`](../PUBLIC_WEBSITE.md).
_(Corrected 2026-12-10: this used to say there is no preview inside The
Logbook.)_

#### The Fire station look _(2026-12-26)_

The home page is drawn as the front of a fire station: an open bay door with an
engine in it, then one bay each for joining, asking for a visit and supporting
the department. Where you have no photo there is a drawing, so the page never
looks unfinished.

Choose **Fire station** under **Look**, and more choices appear:

1. Pick one of the eight starting color sets, or set **Engine body**, **Engine
   cab**, **Stripe** and **Bay door** yourself. The drawing of the engine changes
   as you choose.
2. Fill in **Name on the cab** if you want one: up to 16 characters, such as your
   town or company.
3. Press **Save changes**, then **Preview website**.

Any color is safe to choose. The website darkens the door color where it is used
for words, and picks lettering that can be read on the cab. A website that
keeps its current look does not change.

#### Photos on the website _(2026-12-26)_

Every look can show your own photos. There is one place for a photo on each of
five screens under **Pages**: **Home**, **About**, **Events** (beside the visit
request), **Join** and **Support**. With **Fire station**, the Events, Join and
Support photos are also on the home page.

1. Under **Pages**, open the page, and select **Add photo** under **Photo**.
2. Choose a JPEG, PNG or WebP file, up to 15 MB.
3. Fill in **Describe the photo**. It is required, and is read aloud to people
   who cannot see the picture. For example: "Two members in air packs at a
   training door."
4. Set **Part to keep in view** if the picture gets trimmed in the wrong place.
5. Save. The photo is on the website at once if the website and its page are on.

- **Get permission first.** Use a photo your department may publish, with the
  agreement of anyone who can be recognized.
- **Where it was taken is removed.** The file is checked for viruses and redrawn,
  which drops what the camera wrote into it. Your original is not kept, so keep
  your own copy.
- **Remove photo** takes it off the website at once and cannot be undone.
- A page that is switched off, and a post that is still a draft, do not show
  their photos to the public.

#### Previewing the website _(2026-12-10)_

<!-- video: 8cn-preview-website-vertical.mp4 -->

> **Short:** [Preview Your Website Before It Goes Live](https://www.youtube.com/shorts/xsGVuW0_Bww)

<!-- /video -->

**Preview website** is at the top right of the editor, on every screen. It
opens the website in a new browser tab, whether or not it is published, so
you can check how it looks before the public sees it. _(2026-12-28)_ On the
screen of a page that is on the website it reads **Preview this page** and
opens that page.

- **It shows the settings as they were last saved.** Press **Save changes**
  first. To see changes you have not saved, use the **Preview** beside the
  boxes.
- A band across the top of every previewed page says it is a preview, and
  whether the public can see the website at all: "The website is switched
  off, so the public cannot see any of it." while **Publish the website** is
  off.
- Links between pages stay inside the preview.
- Only **Publish the website** is set aside. A page that is switched off is
  not in the preview either, and a draft or scheduled news post is on no page
  of it. To check one of those, use its own **Preview** button (see
  [News posts](#news-posts-2026-11-30)).
- Only members with **settings.manage** can open a preview, and only for
  their own department. Opening it changes nothing the public sees.
- If your browser blocks the new tab, the screen says "Your browser blocked
  the new tab. Allow pop-ups for this address and try again."
- A preview tab left open for more than about half an hour shows "Could not
  validate credentials" when you follow a link. Close it and select
  **Preview website** again.

![The About page being edited, with the new text in the preview beside it and the bar at the bottom naming About as not saved yet](./images/08-179-public-website-preview-button.png)

![The public website home preview with a banner explaining that the switched-off website is not visible to the public](./images/08-180-public-website-preview-band.png)

If the installation holds more than one department, the page says the website
is not served for any of them.

#### The Events page _(2026-11-30)_

<!-- video: 8fg-website-events-page-vertical.mp4 -->

> **Short:** [Your Events on the Public Website](https://www.youtube.com/shorts/T4qHDp8sO04)

<!-- /video -->

The Events page lists your upcoming events of four types: **public
education**, **fundraiser**, **ceremony** and **social**. There is nothing to
tick on each event: an event of one of those types is on the website as soon as
it is saved, unless it is a draft or cancelled. Training, business meetings and
every other type are never shown. Each event shows its title, when it runs (in
the department's time zone), where, its type and its description. The home
page shows the next three. An event leaves both once it has started.

To hold an event of a public type back, leave it a draft until you want it
seen.

**An event scheduled from an outreach request is listed without its
details** _(2026-12-07)_. Scheduling a request creates a **Public Education**
event whose title and description name the requester and repeat what they
wrote on the request form. On the Events page, the home page preview and the
public calendar feed, such an event reads only **Community outreach event**,
with its date and time and no description or location. A copy made with
**Duplicate Event** before this date, whose description still begins "Public
outreach event request from …", is held back the same way; a copy made now
starts as a draft titled **Community outreach event** with no description or
location, for you to fill in. Inside The Logbook the event is
unchanged. Before this date a signed-out visitor could read the requester's
full name and their intake text there. To list a visit publicly under its
own name, create a separate event for it.

![The public Events page shows the outreach event without its name, location or description, next to a fundraiser with details](./images/08-153-public-events-outreach-generic.png)

**Program request form** is optional. Choose one of your published public forms
(for example a copy of the **Community Event Request** starter template) and
the page gains a **Request a visit or program** button under the list.

#### The Minutes page _(2026-12-02)_

<!-- video: 8ek-public-minutes-page-vertical.mp4 -->

> **Short:** [Put Your Minutes on the Website](https://www.youtube.com/shorts/zoqdgDnBv7E)

<!-- /video -->

The Minutes page, headed **Meeting minutes**, lists the minutes your
department has **posted publicly**, newest first, twenty to a page. Each set
has its own page with what the public copy holds: attendance, sections,
motions, action items, closed sessions (their reason, the authority for
closing and the times only), election results and the adoption record.
A motion's result and an action item's status read in words, as in the
minutes PDF: "Passed · Vote 19-2", "— In progress" _(2026-12-20)_. Before,
the page printed the stored codes, such as "passed" and "in_progress".

Two switches must both be on. The website's **Show the Minutes page** can
hide minutes from the website; it cannot show any the department holds back.
Whether minutes are posted publicly is decided in the Minutes settings, under
public posting. While that is off, the page's screen says: "Your department does
not post its minutes publicly, so this page is not on the website whatever
this switch says." Withdrawing a public copy, or turning public posting off,
takes it off the website at once. Executive-session minutes follow their own
rules there as well.

![The Minutes page's screen shows the public-posting warning, and the list beside it says On, with nothing to show](./images/08-142-public-website-minutes-history-support.png)

![The public Meeting minutes page lists three posted meetings and marks one as being corrected](./images/08-143-public-website-minutes-list.png)

#### The History pages _(2026-12-02)_

<!-- video: 8el-public-history-pages-vertical.mp4 -->

> **Short:** [Put Your History on the Website](https://www.youtube.com/shorts/40KRgVZ5hC0)

<!-- /video -->

**Show the History pages** opens the website's **Our history** pages: a
"Today in history" landing page and a page for each part of History that is
public. Those are the timeline, the honor roll, people, articles, events, photos,
documents, apparatus and _(2026-12-07)_ stations. What each shows is decided
in **History → Titles, lists and clearance → Public website**, the same
switches the portal uses. The website does not need the Public Portal to be on
_(2026-12-19)_. The website's switch can hide History; it cannot show a part
History has off. While History has no part on, this section says so.

Only each record's cleared public copy is shown. A draft, a withdrawn
record, a member-only field or an edit still on the clearance list never
reaches the website. Recordings and films are listed but not played.

![The public Our history page shows a station anniversary and links to the timeline, honor roll and photos](./images/08-145-public-website-history.png)

#### The Support page _(2026-12-02)_

<!-- video: 8ck-support-page-vertical.mp4 -->

> **Short:** [Turn On the Support Page](https://www.youtube.com/shorts/vzyK5yAjEAI)

<!-- /video -->

1. Turn on **Show the Support page**.
2. Type the **Support text**: what gifts pay for, and any other way to give.
3. Paste the address of your department's own page at any of **PayPal**,
   **Venmo** and **Zeffy**. Leave a box empty to show no button for it.
4. Press **Save changes**.

The page shows a **Give with PayPal**, **Give with Venmo** or **Give with
Zeffy** button for each link. The website takes no payment and holds no
payment details: each button opens your page at that service.

A link must start with `https://` and be on that service's own domain
(`paypal.com` or `paypal.me`, `venmo.com`, `zeffy.com`), so a button named
for PayPal cannot lead anywhere else. A wrong address is refused on its box
with "Enter the address of your PayPal page, starting with
https://paypal.com" (Venmo and Zeffy likewise), and nothing is saved.

![The public Support page explains what gifts fund and shows the PayPal and Zeffy buttons](./images/08-144-public-website-support.png)

##### Fundraising goals on the Support page _(2026-12-05)_

The Support page can also list what your department is raising money for,
under **What we are raising for**, above the buttons. It lists a campaign only
while all four of these are true:

1. The **Grants & Fundraising** module is on.
2. Under **Pages**, **Support**, **Fundraising goals**, the **List fundraising
   goals** switch is on.
3. The campaign is marked for the website: on its card in **Grants &
   Fundraising → Campaigns**, select **Public website** and tick **Show this
   campaign on the public website**. See
   [Grants & Fundraising → Showing a campaign on the public website](./12-grants-fundraising.md#showing-a-campaign-on-the-public-website-2026-12-05).
4. The campaign's status is **Active**.

Each listed campaign shows its name and description, and only the figures
chosen on that campaign: the goal ("Goal: $25,000"), the amount raised
("$18,400 raised so far", or "$18,400 raised of $25,000" with the goal), and a
progress bar ("73% of the goal"). _(2026-12-06)_ Each campaign also chooses
what is said about donors: nothing (the default), a count of gifts, or names a
fundraising manager has approved, never with an amount. See
[Approving donor names](./12-grants-fundraising.md#approving-donor-names-2026-12-06).
Campaigns are listed soonest to end first, up to 24.

_(2026-12-09)_ **Each listed campaign has a page of its own.** Its name on
the Support page is a link, and its card ends with **More about** and the
campaign's name. The campaign's page, at `/support/` followed by words from
its name (or the address chosen before it was first listed), repeats the name, description and chosen figures, shows the
**Give with …** buttons, and is the only place approved donor names are
printed (under **With thanks to**). The Support page itself no longer lists
names; a count of gifts still shows on both. The page's address is fixed when
the campaign is created and does not change if it is renamed. It follows the
same four rules above: when any stops being true, the address shows "Page not
found", and it drops out of the sitemap. See
[Grants & Fundraising → Each campaign has a page of its own](./12-grants-fundraising.md#showing-a-campaign-on-the-public-website-2026-12-05).

- The switch can hide every goal at once, but it cannot list a campaign that
  is not marked.
- While no active campaign is marked, the settings screen warns: "No active
  campaign is marked for the public website, so no goal is listed whatever
  this switch says. That is chosen on each campaign, in Fundraising."
- The goals are part of the Support page, so they show only while **Show the
  Support page** is on.
- Turning on the switch after an upgrade lists nothing by itself: every
  campaign starts unmarked, with no figures chosen.

![The public Support page shows two funds, one with progress figures and one without](./images/08-164-public-website-fundraising-goals.png)

#### The Join page _(2026-11-30)_

<!-- video: 8fl-website-join-page-vertical.mp4 -->

> **Short:** [A Join Page on Your Public Website](https://www.youtube.com/shorts/iyIc8wONjpI)

<!-- /video -->

1. Turn on **Show the Join page**.
2. Type the **Join text**: who can join, what is expected, how to start. It
   is optional; with no text and no form, the page says details will be posted
   soon.
3. Optionally choose a **Membership interest form**. The page then shows a
   **Tell us you are interested** button that opens the form.
4. Press **Save changes**.

The website collects nothing itself; the form does. If the form you link has
the **Membership Interest** integration (as the **Membership Interest Form**
starter template does), each submission becomes an applicant in
**Prospective Members**. See
[Prospective Members → Creating an Applicant](./15-prospective-members.md#creating-an-applicant).
_(2026-12-04)_ While recruitment is paused on that pipeline, the form either
keeps applications on file or says applications are closed; the Join page
itself does not change. See
[Pausing Recruitment](./15-prospective-members.md#pausing-recruitment-2026-12-04).

**About the two form pickers.** They offer only your own forms that are published
and public, not the starter templates themselves. A public form opens at the address members sign in at, so linking one
makes that address public; the hint under each picker says so. When the Forms
module is off, or the members' address is not a web address the public can
reach, the pickers are greyed out and say no form can be linked right now. A
form that is later unpublished or made private loses its button.

#### News posts _(2026-11-30)_

<!-- video: 8fj-website-news-posts-vertical.mp4 -->

> **Short:** [News Posts on Your Public Website](https://www.youtube.com/shorts/w9PTjfgpqKw)

<!-- /video -->

<!-- video: 26-communications-17-news.mp4 -->
<!-- /video -->

1. Turn on **Show the News page** and press **Save changes**.
2. Select **Write and manage posts**. The **Website News** page opens.
3. Select **New post**. Type a **Title** and the **Text** (plain text; leave a
   blank line between paragraphs).
4. Leave **Status** on **Draft** to keep working on it, or choose **Published**
   to put it on the website. Select **Save**.

Each post in the list shows whether it is published or a draft, the date it was
first published, and its address (`/news/` followed by words from the title).
Use **Edit** to change it, **Publish** or **Take back to draft** to put it on or
off the website, and **Delete** to remove it for good (you are asked first).

**Choosing when a post appears** _(2026-12-09)_. With **Status** set to
**Published**, the editor shows **Appears on the website (optional)**. Leave it
empty to publish straight away, or set a date and time to keep the post off
the website until then. Times are in your department's time zone, which the
hint names. A time that has already passed is refused with "Choose a time that
is still to come, or leave this empty to publish now".

- Saving a timed post says **Saved. It will appear on** and the date and time.
  In the list it reads **Scheduled for** that time, "Not on the website until
  then."
- Until its time it is on no public page: not the News page, not the home
  page's latest three, not its own address, not the sitemap. At that time it
  appears by itself; nobody has to do anything.
- A waiting post can be given a new time with **Edit**, put on the website at
  once with **Publish now**, or taken back with **Take back to draft**, which
  forgets the time.
- **A post that has already been on the website cannot be timed.** It keeps
  its first-published date, so the field is not offered when you edit it.
- There is no time to take a post down; use **Take back to draft** when it
  should come off.
- **Reload the page after a post's time has passed** (PP9-F1, open). If the
  screen was left open past that time, editing the post still offers the old
  time, and **Save** answers "Choose a time that is still to come…" although
  the post is already on the website. Reload **Website News**, or empty the
  field, and save again.

**Previewing a post** _(2026-12-10)_. A draft or a scheduled post has a
**Preview** button in the list. It opens that one post in a new tab, as its
page will look on the website, with a band across the top: "Preview of a
draft. This post is not on the website." or "Preview of a scheduled post. It
is not on the website until its date." A post that is already on the website
has no **Preview** button; see it on the website, or in **Preview website**.

![A draft Station 1 news post preview with a banner explaining that the post is not on the website](./images/08-181-public-website-news-post-preview.png)

![A scheduled Website News post with Edit, Take back to draft, Publish now and Delete actions](./images/08-176-public-website-news-scheduled.png)

![The Edit post dialog shows the scheduled publication date and the department time zone](./images/08-176-public-website-news-scheduled-editor.png)

- **The address never changes.** It is made from the title the first time the
  post is saved. Correcting the title later keeps the old address, so a link
  someone has shared keeps working.
- **The date is the first time it was published.** Taking a post back to draft
  and publishing it again keeps that date.
- **A post is on the website only while it is published and the News page is
  switched on.** If either the website or the News page is off, **Website
  News** says no post is on the website.
- The News page lists posts newest first, ten to a page, each on a page of its
  own. The home page shows the latest three.
- **A post can have one photo** _(2026-12-26)_. Save the post first, then select
  **Add photo** on it in the list. The rules are those in
  [Photos on the website](#photos-on-the-website-2026-12-26). Posts have no
  formatting.
- **Website News lists the 50 most recently written posts first.** Select **Load
  more** for the older ones _(2026-12-22)_.

#### The website's address _(2026-11-30)_

<!-- video: 8fp-website-address-vertical.mp4 -->

> **Short:** [Your Public Website's Address](https://www.youtube.com/shorts/evDUwbP6TkE)

<!-- /video -->

The Logbook cannot tell what address the public uses to reach the website.
Once whoever runs the server has pointed your public address at it, type that
address into **Website address** (for example `https://www.yourdepartment.org`,
with nothing after the domain name) and press **Save changes**. Each page then
tells search engines its own address, and the website publishes a sitemap for
them. Leaving it empty does not stop the website working; it only leaves those
out. Typing the address here does not change where the website is served.

**The news feed** _(2026-12-10)_. With **Website address** set and the News
page on, the website also publishes an RSS feed of the news at `/news/feed.xml`
(for example `https://www.yourdepartment.org/news/feed.xml`). It holds the
twenty newest posts that are on the website, each with its title, date, link
and opening lines, never the whole post. Drafts and posts whose time has not
come are never in it. The News page gains a link, **Follow the news in a feed
reader (RSS)**, so residents can follow your news in a feed reader or app.
There is nothing to switch on: while **Website address** is empty, or the News
page is off, there is no feed and no link to one.

![The public News page shows its RSS feed link below the list of posts](./images/08-182-public-website-news-feed-link.png)

![The Public Website Overview shows publishing off and a picture of each page, with an Edit button and a switch under it](./images/08-131-public-website-settings.png)

![The Classic public home page shows the emergency notice, tagline and welcome text](./images/08-132-public-website-home.png)

![The Join page's screen shows its text and the selected Membership interest form beside a preview of the page](./images/08-133-public-website-events-join-settings.png)

![The public Events page lists a fire safety class and a fundraiser and offers a link to request a program](./images/08-134-public-website-events.png)

![The public Join page shows the department's invitation and membership interest button](./images/08-135-public-website-join.png)

![Website News shows one published post and a draft, with their addresses and actions](./images/08-136-public-website-news-list.png)

![The New post dialog with a demo title and two paragraphs, the address hint and Draft status](./images/08-137-public-website-news-editor.png)

![The public News page shows two dated posts, newest first, with their opening lines](./images/08-138-public-website-news-page.png)

---

## Integrations

<!-- video: 03-admin-06-integrations.mp4 -->

> **Video:** [External Integrations](https://www.youtube.com/watch?v=xOMvtWkndOA)

<!-- /video -->

**Who can open it:** officers with **integrations.manage** ("Manage third-party
integrations"), with the **External Integrations** module turned on.

Open **Administration > Organization Settings > Integrations** to connect The Logbook
to other systems. Each integration is covered in
[Integrations](./16-integrations.md).

The **Salesforce CRM** card connects The Logbook to a Salesforce account to
sync members, training records and events. You choose the sync direction and
which kinds of record sync; how fields match up is fixed. Setup, sign-in
options, syncing and what happens on errors are in
[Integrations → Salesforce CRM](./16-integrations.md#salesforce-crm).

---

## Admin Hours

Admin hours are the time members log for administrative work (meetings,
paperwork, station duties) by clocking in and out against a category.

### My Admin Hours

<!-- video: 8bc-hours-resubmit-vertical.mp4 -->

> **Short:** [Hours Sent Back? Fix and Resubmit](https://www.youtube.com/shorts/K1wI5mJg7mU)

<!-- /video -->

Every member's **My Admin Hours** page shows **their own hours only**, even
for officers who can manage everyone's hours. It has:

- **A reporting period**: this month, last 30 days, this year, all time. It
  sets both the totals **and** the entry list, so the two always cover the same
  dates. It starts on **This month**. "This year" means January 1 to today.
- **Three totals:** approved, awaiting review, and logged this period, with the
  number of entries under each.
- **My requirements**, where the department has set requirements for the
  member's profile. Each category shows its required hours for its own period
  ("this quarter" or "this year"), marked **On track**, **At risk** or
  **Behind**, with the hours still needed and the date the period ends. Only
  approved hours count. _(2026-11-28)_ **Requirement met** appears only when
  the status says so; before, 7 hours 53 minutes of 8 was rounded up and read
  **Requirement met** beside a badge that said behind. **period ends** is the
  last day of the period (December 31 for a year), where it used to show the
  day after. _(2026-12-24)_ **A leave of absence lowers the target**, the way
  it lowers a training requirement: with three months of a year on leave, a
  10-hour requirement asks for 7.5, and the line under the bar reads
  **Reduced from 10 hrs for 3 months on leave**. A period spent entirely on
  leave reads **Excused** and asks for nothing. The member's profile shows the
  same under **Yearly Requirements**. A member marked **Exempt from Compliance**
  has no requirements here _(2026-12-23)_.
- **A ranked list of categories** with bars showing each one's share, and one
  line naming the categories with nothing logged in the period.
- **A message that says what to do** when nothing is logged yet.

**On a shared station computer** _(2026-12-01)_, signing out clears the page.
The next member to sign in no longer sees the last member's totals or entries,
including any rejection reasons, while their own load.

**When something can't load** _(2026-12-06)_, the page says so, with a
**Try again** button, instead of reading as empty. My Admin Hours shows
_"Your totals could not be loaded."_ or _"Your entries could not be
loaded."_. An officer's tabs show _"The entries awaiting review could not be
loaded."_ (**Pending Review**), _"The entries could not be loaded."_ (**All
Entries**), _"The active sessions could not be loaded."_ (**Active
Sessions**) and _"The summary could not be loaded."_ (**Summary**, which used
to say "Loading…" for ever). Before, a failed load read "No hours logged this
month" or "No entries pending review".

**After you clock out or add an entry by hand**, **My requirements** updates
straight away _(2026-12-06)_. Changing the reporting period no longer makes
the clocked-in card disappear for a moment.

> **What if My requirements is missing?** If it can't load, the section is
> left out, so it can look as if your department set no requirements. Reload
> the page before you rely on that.

![My Admin Hours for this month: the category breakdown with share bars, the requirement-progress section with a target reduced for a month on leave, and the muted line naming the categories with nothing logged](./images/19-41-my-admin-hours.png)

**NFC tags.** A category's QR code page (from the QR link on the
**Categories** tab) can also write that link to a blank NFC tag or sticker. A
member taps the tag with a phone to open that category's clock-in, no camera
needed. With the app already open, **Tap Tag** in the My Admin Hours header
reads a tag directly. Both need Chrome on Android on a secure (https) address.
Elsewhere, a line says which of the two is missing, **Tap Tag** does not
appear, and the QR code still works.

### Hours from a member's own physical _(2026-12-07)_

<!-- video: 8dl-hours-for-your-physical-vertical.mp4 -->

> **Short:** [Admin Hours for Your Physical](https://www.youtube.com/shorts/gWuEUt-aDIU)

<!-- /video -->

If your department wants members credited for time at their physicals, open
**Administration → Members → Medical Screening → Info Page** and choose a
category under **Credit physicals to**. A member who then marks their own
screening done on the **Physicals** page can tick **Claim the time as admin
hours** and enter when it **Started** and **Finished**.

- The entry lands in **Pending Review** like any hours a member types in, and
  is never approved automatically.
- Its description reads only "Department physical", so the approver never
  learns which screening it was or how it went.
- The usual checks apply: no overlap with another entry, no more than 24
  hours, nothing in the future.

See [Medical Screening → Booking and marking done your own physical](./13-medical-screening.md#booking-and-marking-done-your-own-physical-2026-12-07).

### The Admin Hours summary

**Who can open it:** officers with **admin_hours.manage** ("Manage admin hours
categories, approve/reject entries, view all members").

Open **Administration > Admin Hours** and choose the **Summary** tab. It totals
the whole department's completed sessions, grouped by each entry's current
category.

The **Reporting period** is All time (the default), Last 30 days, **This
calendar year** or a custom range. The dates it covers are shown beside the
heading. **This calendar year** runs from January 1 to today, not the last 365
days. _(2026-12-06)_ "Today" is the department's date, not the date on the
computer you are using, so a summary opened from another timezone covers the
same days.

![The Admin Hours Summary on This calendar year: counted, approved and needs-review totals over a year of logged time, ranked by the category it was logged against](./images/19-22-admin-hours-summary-year.png)

- **Counted hours** includes approved hours and hours still awaiting review. Use
  **Approved** for final reporting. When entries are waiting, **Review now**
  under **Needs review** opens the **Pending Review** tab.
- **Where the hours came from** ranks categories by hours logged, with each
  one's share. Active sessions, rejected entries and deleted entries are left
  out.
- **Category limits are set elsewhere.** **Auto-approve under (hours)** and
  **Max hours per session** are set on each category in the **Categories** tab.
- **Export CSV** on the **All Entries** tab ends with a **Source** column
  _(2026-11-19)_: **Imported** for an entry the Historical Data Import wrote,
  **The Logbook** for the rest. After it come **System Note** and
  **Times Changed By Member** _(2026-12-22)_, described below.

> **What if a member forgets to clock out?** A session that runs past its
> category's **Max hours per session** is closed for the member. Every 30
> minutes, The Logbook caps a forgotten clock-in at the limit, sets it to
> **Pending Review** and notes "Auto-closed: exceeded \_N_h session limit" on the
> entry. The note is kept apart from the description, so the member cannot edit
> or remove it _(2026-12-22)_. Each one is recorded in the audit log (the member, the entry, the
> capped times, and whether the regular check or an officer's **Close Stale
> Sessions** (Categories tab) closed it), so a disputed session can be looked
> up.
>
> _(2026-11-28)_ The same happens when the member clocks out late themselves:
> the entry is credited the limit, carries the same note and goes to **Pending
> Review**, and the audit log says the member's clock-out closed it. Before,
> clocking out ahead of the 30-minute check kept every hour, and on a category
> that needs no approval the hours were approved outright.
>
> _(2026-12-22)_ A category with no **Max hours per session** has no limit to
> cap at. A session on one that ran longer than 24 hours now goes to **Pending
> Review** when the member clocks out, even where the category needs no
> approval. Before, three days left clocked in were approved in full.

![Admin Hours Categories: Administrative Work reading Approval: Required, Auto-approved under 4h and Manual entries: always reviewed, beside categories reading Approval: Not required and Manual entries: always reviewed](./images/08-95-admin-hours-categories.png)

![My Hours for this month: a pending manual entry with Edit and Withdraw, and a rejected one with its red Rejected line asking the member to edit and resubmit it or withdraw it, and its Edit & resubmit button](./images/08-96-my-hours-pending-rejected.png)

![The inline edit form open on a rejected entry: Returned with and the reason, the Category, Start Time, End Time and Description fields, and Resubmit and Cancel](./images/08-97-my-hours-resubmit-form.png)

### Admin Hours review rules

**Where:** **Admin Hours → Review Rules** tab. **Who:** officers who manage
admin hours can read them; changing them needs **settings.manage**.

Two department-wide rules decide how approvals work:

- **Let an approver approve their own entries.** Off by default: an officer's
  own entry must be approved by someone else, and bulk approval skips it.
  _(2026-12-06)_ The message after a bulk approval now says so: _"Approved 1
  entry (1 of your own left for another approver)"_. Before, it said only
  "Approved 1 entry", so your own entries looked lost. A
  department with only one officer who reviews admin hours can turn it on. A
  self-approved entry still records who approved it.
- **Send a corrected event entry back for review when it grows by more than
  _N_ percent** (default **25**). When a reopened event's check-out time is
  corrected, attendance hours already approved are updated in place. If the
  correction makes an entry longer than the threshold allows, and its category
  would not have approved the new length automatically, the entry goes back to
  **Pending Review**. `0` sends back any increase at all.

Only a settings administrator can change these, because the first rule relaxes
a check on the very people who review admin hours.

_(2026-12-06)_ Switching the first rule on or off no longer resets a
percentage you have typed but not yet saved. If the rules cannot be loaded,
the tab shows the error with **Try again**.

![Admin Hours Review Rules: Let an approver approve their own entries, off, and the percentage a corrected event entry may grow before it goes back for review, 25](./images/08-109-admin-hours-review-rules.png)

**What The Logbook did to an entry** _(2026-12-22)_. **Pending Review**, **All
Entries** and the member's own list show, apart from the description:

- how a session was closed for the member: at its category's limit, or
  "Session ended by admin" when an officer ended it
- **Times changed by member**, when the member changed the start or end of a
  session they did not type in by hand (a QR code or an ID card station, for example).
  Its hours are then the member's statement, not the clock's. The mark stays
  even if the times are put back. An officer's own correction does not set it.

Notes written into a description before this update stay where they are.

**Reviewing entries on Pending Review** _(2026-12-06)_:

- _(2026-12-22)_ When approvers may not approve their own entries, **Approve**
  and the selection box are switched off on yours, with the note "This is your
  own entry. Another approver must approve it." **Select all** leaves them out.
- Each entry has **Edit**, **Approve** and **Deny**. **Deny** opens a **Reason
  for rejecting** box; select **Deny** again to send it, or **Cancel**.
- After you approve, reject, edit or bulk-approve, the list stays on the page
  you were on, with your filters. Before, it jumped back to page 1. If the
  page is now empty, it steps back one page.
- When you edit an entry, **Category** lists only categories still in use,
  plus the entry's own category marked **(retired)** if it has been retired.
- Bulk approve counts and sends only the selected entries still on screen.
  _(2026-12-11)_ Its message also says how many of them were no longer
  pending, because another officer reviewed them or the member withdrew them
  since the page loaded, for example "Approved 3 entries (1 of your own left
  for another approver; 2 no longer pending)".
- Only one review runs at a time, so a double tap does not approve an entry
  twice.
- Saving an edit to the description alone leaves the start and end times
  exactly as they were. Before, every save re-sent both times rounded to the
  minute, so a QR clock-in lost its seconds. The same applies when members
  edit their own entries.

**Ending someone's session from Active Sessions** _(2026-12-06)_. When you
select **End Session** on a session that has run past its category's **Max
hours per session**, the member is credited the limit, with the same note and
**Pending Review** as the 30-minute check, and the audit log says an officer
closed it. Before, they were credited every hour since they clocked in.

_(2026-12-11)_ A session started before today, in your department's time zone,
shows its date as well as its time after **Started**, so a session left
running overnight no longer reads as this afternoon's. **End Session** is
greyed out while an ending is being sent, so it cannot be sent twice.

> **What if a clock-in or entry is refused?**
>
> | Message or problem                                                          | What it means / what to do                                                                                                                                                                                                                                                                 |
> | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | "Already clocked in"                                                        | You have an open session in this category. Clock out first                                                                                                                                                                                                                                 |
> | Clock-in refused for an "active session"                                    | You have an open session in another category. Only one clock-in at a time is allowed. _(2026-11-06)_ The clock-in page names the running session (category, start time, elapsed) and offers **Clock out of _category_**; use it, then **Clock In**. A scan never switches sessions for you |
> | Category "no longer active"                                                 | An administrator turned the category off. You cannot clock in to it. Ask your administrator                                                                                                                                                                                                |
> | Manual entry refused                                                        | The clock-out must be after the clock-in, the clock-in cannot be in the future, and the session must be at least one minute                                                                                                                                                                |
> | Rejecting an entry                                                          | A reason is required. _(2026-12-06)_ A reason made only of spaces is refused too                                                                                                                                                                                                           |
> | The QR clock-in page shows **Started At**                                   | _(2026-12-06)_ The time the server recorded the clock-in, in your department's timezone. Before, it was your phone's clock. If a second clock-in is refused and the page cannot check what is running, it now says why instead of nothing                                                  |
> | "This time range overlaps with an existing entry. Please adjust the times." | The hours overlap another of your entries. _(2026-11-28)_ A session you are still clocked in to counts from its start, so clock out first, or log time outside it                                                                                                                          |
> | **Clock Out** fails and the clocked-in card goes away                       | _(2026-11-28)_ The session had already been ended by an officer, the 30-minute check or another device. The card clears itself and your entry is in the list                                                                                                                               |
> | "That session had already ended, so there was nothing to clock out."        | _(2026-12-01)_ The same case on a category's QR or NFC clock-in page. The page checks what is still running and offers **Clock In** again. Before, every later **Clock Out** was refused until you reloaded                                                                                |
> | The **Categories** tab says "The categories could not be loaded."           | _(2026-12-01)_ Select **Try again**. The tab no longer offers **Load Default Categories** after a failed load: that button matches by name, so it would re-create every default your department had renamed                                                                                |
> | **Deny** opens with a reason already typed                                  | It no longer does _(2026-12-01)_. Each entry's rejection starts empty, so a reason typed for one member cannot be filed against the next                                                                                                                                                   |

---

## Notifications and Department Messages

### Dashboard Notification Management

The dashboard's **My Updates** panel puts your notifications and department
messages in one list. An amber dot marks each unread row, and the header counts
them. Opening a row marks it read and takes you to what it is about: the
notification's own screen, or the message's own page.

The list holds unread items only, in this order:

1. **pinned** department messages;
2. **persistent** department messages;
3. everything else, newest first.

Five rows show. **Older Items** at the foot opens the full notifications inbox,
where you can mark everything read. Two or more notifications of the same kind
(a weekend's attendance validations, say) show as one row ("5 attendance
validations", with the newest as **Latest:**). It opens the inbox, where the
group expands. See
[Notification Rules & Logs → Four tabs](./07-documents-forms.md#four-tabs).

Pinning and persistence do different jobs:

- **Pinning** sorts a message to the top, so a pinned notice stays above newer
  notifications instead of being pushed off the five rows. A pinned message
  that is not persistent still drops off once the member has read it.
- **Persistence** keeps a message in the list after it has been read. It stays
  until the member clears it with the ✕ beside it _(2026-12-22)_. That clears
  it from their own dashboard and nobody else's; it stays on their **Messages**
  page. Before, only officers who manage notification rules had the ✕, and it
  took the message down for everyone. To do that now, delete the message under
  **Department Messages**.

A message that needs acknowledging is not in this list while it waits. It sits
in the dashboard's **Needs you** panel with an **Acknowledge** button.

![My Updates on the dashboard: a pinned announcement and a standing order badged Persistent above the unread notifications, with the ✕ that clears it from your own dashboard](./images/19-28-station-board-messages.png)

![The dashboard's My Updates feed: unread rows dotted amber, the unread count in the header, and Older Items linking to the full inbox](./images/08-60-dashboard-notification-cards.png)

![My Updates with a stacked row, 2 attendance validations and the latest one under it, among ordinary notification and message rows](./images/08-98-my-updates-stacked-row.png)

### Department Messages

Officers who manage notification rules (**notifications.manage**) post
department announcements from **Administration > Forms & Comms > Department Messages**.
Messages can be escalated by email or text message according to priority, can
require acknowledgement with a report of who has not acknowledged, can be
scheduled, and can be edited after posting.

1. Open **Department Messages** and select **New message**.
2. Enter the title and body, and set the priority and audience. _(2026-10-18)_ An audience of **By status → Probationary** matches a member on either their membership status or their account status, so a new member added as a probationary member is included without an admin changing the account status. **Active** matches the account status only.
3. Optionally tick **Keep in inbox after it is read** (persistent) or **Require
   acknowledgment**, or set a send time.
4. Members see it in the app, and **every message is also emailed**. A member
   cannot turn that email off. An urgent message also goes by text message
   where texting is set up.

For acknowledgement reports, scheduling, choosing the audience and members'
own notification settings, see
[Documents, Forms & Communications → Department Messages](./07-documents-forms.md#department-messages).

### The notifications inbox

<!-- video: 07-secretary-10-prompts-clear.mp4 -->
<!-- /video -->

The bell in the top bar and the **Notifications** link in the side menu show
how many notifications you have not read. The count updates on its own while
the tab is open, pauses while the tab is hidden, and refreshes as soon as you
come back.

![The top navigation bar with the bell icon carrying its unread-count badge](./images/08-62-topnav-bell-badge.png)

![Sidebar navigation with the unread notification badge](./images/08-31-sidebar-notification-badge.png)

The **My Notifications** tab of the Notifications page is your inbox:

- **Show read**, a checkbox beside the unread count, ticked by default.
  Untick it to see unread notifications only.
- **Mark all as read**, top right, appears only while something is unread.
- **Load more**, at the foot of the list, loads the next 20. It disappears once
  everything is on screen.

Read notifications are shown in muted text without the coloured left edge.
Unread ones keep both.

![Notifications inbox with the mark-all-as-read action](./images/08-33-notifications-inbox.png)

![The notifications inbox with its Show read checkbox, unread count and Load more button](./images/08-63-inbox-show-read.png)

**A prompt to act clears itself once the action is done.** Approving or
rejecting a training submission, validating a shift's or an event's
attendance, and deciding an attendance waiver or petition each archive the
in-app prompts about **that one item**, for every officer who received them.
Prompts about other items, and unrelated notifications such as event
reminders, stay where they are. Several prompts of the same kind fold into one
stack ("2 training submissions awaiting approval"); open it to see each.

### Notification Channel Filter

The **Send Log** tab lists **your own** deliveries: emails and in-app
notifications sent to you. Its **channel filter** narrows the list:

| Filter | Shows                                |
| ------ | ------------------------------------ |
| All    | Every delivery, whatever the channel |
| Email  | Only emails                          |
| In-App | Only in-app notifications (the bell) |

An email is listed for every member it was sent or copied to. If your email
address changes later, the emails you were already sent stay in your log.
Medical screening notices are left out on purpose, as they are from the
department's email history. The department's email history also leaves out
staffing clearance messages, unless you may confirm clearance or manage
members. The member still sees their own here.

The dashboard's **Notification failures** figure counts deliveries that failed
in the last 30 days _(2026-12-23)_, and opens this tab on exactly those, for
every member. Older failures leave the figure but stay in the log.

Text messages are not recorded in the Send Log, so there is no text-message
filter.

Each row shows the subject, channel, send time and a delivery status: a green
tick for delivered, or a red mark with the error when you point at it. An
in-app notification counts as delivered as soon as it is created, because the
notification is what the member reads.

![The delivery-log channel filter: All, Email and In-App, with In-App selected](./images/08-61-notification-channel-filter.png)

### Linking Someone to a Tab

The Notifications page has four tabs, and each has its own link, so you can send
a colleague straight to one:

| Tab                    | Who sees it                                                                                                    |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| **My Notifications**   | Everyone                                                                                                       |
| **Notification Rules** | Officers who can view notification rules                                                                       |
| **Email Templates**    | Officers with **settings.manage** or **organization.update_settings**. It points to the Email Templates screen |
| **Send Log**           | Everyone (each member sees their own deliveries)                                                               |

A link to a tab you do not have permission for opens a tab you can see instead.

---

## Email Settings

<!-- video: 26-communications-07-email.mp4 -->
<!-- /video -->

**Who can open it:** officers with **settings.manage**.

Open **Administration > Organization Settings > Organization** and choose
**Email**. For the email server and domain side of things (SPF, DKIM, DMARC),
see the [Email Deliverability Guide](../EMAIL_DELIVERABILITY.md).

**Changing the mail server or sending account needs:**
**system.manage_mail_server** ("Change the mail server or account that sends the
department's email"). Only the IT Manager has it by default, through full
access. Every password-reset link and ballot travels through that server, so
whoever chooses it could read them. Everyone else who can open the section sees
the platform and its connection details without being able to change them, and
can still change the **From name**, switch email on or off, and save a new
password for the same account.

### The email link address

<!-- video: 8aw-email-links-vertical.mp4 -->

> **Short:** [Your Emailed Links Open Localhost](https://www.youtube.com/shorts/7xxLlhhooAg)

<!-- /video -->

**Changing it needs:** **system.manage_link_domain** ("Change the address links
in outgoing email use"). Only the IT Manager has it by default, through full
access.

The Email section opens with the **Email link address** card. This is the
address every emailed link (password resets, ballots, approvals, reminders)
starts with, for the whole installation. The line under it says where the
address comes from:

- **Set by the FRONTEND_URL setting**: the server's own configuration;
- **Picked automatically from ALLOWED_ORIGINS**: because the server's own
  setting is not set, or was left at an address only the server itself can
  open (the card says which);
- **Set on this screen by an IT administrator**.

A **red** warning means the address only works on the server itself. **Amber**
warnings mean it does not use https, it only works inside the station's
network, or it differs from the address you are using. Check the card once
after an upgrade.

**To change it:**

1. Type a new address under **Change address**, or select **Use the address I'm
   on now**.
2. Select **Save**.
3. Confirm with **Change address** (or back out with **Keep current address**).

It takes effect without a restart. It must be one of the addresses the server
already accepts, listed under the field; anything else is refused with the
reason. **Go back to the server setting** removes the saved address. Emails
already sent keep the old address, so re-send ballots and ask members to request
a new password reset.

Everyone else sees the card read-only. **Changing it on the server instead**
explains how to change it with Docker Compose and on Unraid. On a cloud virtual
machine (AWS, Azure, Google Cloud, DigitalOcean) the Docker Compose steps apply.

| What happens                                   | Result                                                               |
| ---------------------------------------------- | -------------------------------------------------------------------- |
| A department other than the server's own saves | Refused. Only the department the server was set up for can change it |
| A saved address the server no longer serves    | Ignored. Links use the server's own address                          |
| Any change                                     | Recorded in the audit log                                            |

![The Email link address card for a department served at https://logbook.oakvillefd.example.org: the address with its copy button, Set by the FRONTEND_URL setting, and the Change address field with Save and the hosts it accepts. Opened from a different address, so the You are viewing this site at warning and Use the address I'm on now also show](./images/08-99-email-link-domain.png)

![The Change the email link address? confirmation: every email from now on, including password resets and ballots, will link to the new address, with Change address and Keep current address](./images/08-100-email-link-domain-confirm.png)

### Choosing an email platform

Under **Email Platform**, choose one of five buttons:

| Platform                | What it is                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------- |
| **Gmail**               | Sends through Google with an app password                                               |
| **Microsoft 365**       | Sends through Microsoft, with an app registration or an app password                    |
| **SMTP (any provider)** | Any mail server you can name: your own, or a provider such as Yahoo, iCloud or SendGrid |
| **Cloudflare**          | Sends through Cloudflare's email service                                                |
| **Not configured**      | Records that email has not been set up. It cannot send anything                         |

**Test Connection** signs in to the provider with what is on the form, without
saving it. To send a real test message, use **Send Test to Me** in the email
template editor; it uses whatever platform is saved here.

![Email configuration with the sending platform and credentials](./images/08-38-email-configuration.png)

#### Gmail and Microsoft 365

<!-- video: 03-admin-18-email-methods.mp4 -->

> **Video:** [Gmail Service Account and Cloudflare Email](https://www.youtube.com/watch?v=lcYTQzl9XwE)

<!-- /video -->

<!-- video: 03-admin-20-microsoft-365.mp4 -->

> **Video:** [Microsoft 365: Moving Off the App Password](https://www.youtube.com/watch?v=8DUIVb5DEoY)

<!-- /video -->

**Gmail** and **Microsoft 365** with **App Password** need only the From
address and an app password. The server address, port and encryption come from a
fixed preset that both sending and **Test Connection** use.

Three things stop **Gmail** from sending without anything in The Logbook
changing. The form lists them too:

- **Send from a dedicated account**, such as `notifications@yourdepartment.org`,
  not a member's own. A personal account stops sending when its owner leaves
  and the account is suspended.
- **Changing that account's password revokes all of its App Passwords.** Email
  stops until a new App Password is entered here. Run **Test Connection** after
  any password change.
- **On your own domain, turn on DKIM** in the Google Admin console (**Apps →
  Google Workspace → Gmail → Authenticate email**) and publish SPF and DMARC
  records. Without them, Gmail, Outlook and Yahoo may send department mail to
  spam or reject it.

![Settings → Email with Gmail chosen and App Password selected: the From address and app password fields, and the notes on a dedicated sending account, a password change revoking app passwords, and DKIM on your own domain](./images/08-122-gmail-app-password.png)

**Gmail** on Google Workspace also offers **Service account**, which a
password change does not affect. Choosing it needs **admin.access** (the Fire
Chief, President and IT Manager positions hold it by default); anyone else sees
the option disabled. It sends through the Gmail API instead of signing in to
`smtp.gmail.com`:

1. In Google Cloud, enable the **Gmail API**, create a service account and
   download a JSON key for it.
2. On the form, choose **Service account** and upload the key. The form shows
   the key's **client ID**.
3. In the Google Admin console, open **Security → API controls → Domain-wide
   delegation**, add that client ID, and authorize only the scope
   `https://www.googleapis.com/auth/gmail.send`.
4. Use an active user in your Workspace domain as the account email address,
   save, and select **Test Connection**. It checks that Google will let the key
   send as that address, and sends nothing.

![Settings → Email with Gmail and Service account chosen and a key file picked: Key chosen for client ID 104857392018475629301, the three setup steps naming that client ID and the gmail.send scope, and the warning that the key can send as anyone in the domain. The key is made up for the picture](./images/08-123-gmail-service-account.png)

The key can send as anyone in the domain; Google cannot limit it to one
mailbox. Keep it in a Google Cloud project used only for this. Changing the
account email address later clears the saved key, so upload it again.

**Microsoft 365** also offers **App registration (OAuth)**. It asks for the
directory (tenant) ID, application (client) ID and client secret. In Microsoft,
the app registration needs the **SMTP.SendAsApp** application permission and
**SendAs** rights on the sending mailbox. If Microsoft refuses the sign-in, The
Logbook reports it as a mailbox permission problem rather than wrong details,
because the two are fixed in different places. Choosing Microsoft 365 fresh
selects OAuth; a setup already using an app password keeps it.

> **Important: Microsoft is retiring app passwords for sending mail.** They
> keep working through December 2026. After that they are off by default for
> existing Microsoft accounts and unavailable to new ones, and they are removed
> in the second half of 2027. Plan the move to **App registration (OAuth)**
> before then.

![Settings → Email with Microsoft 365 selected: the App registration (OAuth) and App Password choice with App Password chosen, the notice that Microsoft disables it by default at the end of December 2026, and a Test Connection toast reading SMTP connection successful, a simulated result, since the demo has no Microsoft 365 tenant](./images/20-18-email-test-connection.png)

_The success message in this picture is simulated. The demo department has no
Microsoft 365 account, so the test was answered with the message a real app
password test returns when it succeeds, **SMTP connection successful**.
Everything else is the real screen, and nothing on it was saved._

**Gmail** and **Microsoft 365** each limit how many messages one account sends
in a day. Ballot emails go out as one batch. If the account reaches its daily
limit partway through, The Logbook stops there instead of trying every
remaining member, and the send reports the members not yet emailed as failed.
If the provider only asks it to wait, The Logbook tries that message once more
before counting it as failed.

#### SMTP (any provider) and the quick-fill presets

Choosing **SMTP (any provider)** offers a list of providers: **Yahoo, iCloud,
Zoho, Fastmail, AOL, GMX, SendGrid, Amazon SES, Mailgun, Postmark, Brevo** and
**Mailjet**. Picking one fills in the server address, port and encryption that
provider publishes, and says what its username and password fields expect. You
can still edit all three.

**Most of them want an app password, not your account password.** You create
one in the provider's own security settings once two-step sign-in is on. This is
the most common reason a correct server and port still fail to sign in.

The provider list is a one-time helper, not a saved setting. It goes back to
_Choose a provider…_ as soon as it has filled the fields, and the line naming
your provider sits underneath it.

> **Proton Mail Bridge is not on the list on purpose.** It uses a self-signed
> certificate on the local machine, which The Logbook will not trust, so it
> cannot connect.

![Settings → Email with SMTP (any provider) selected and the Fastmail preset applied: the credential line naming the provider, and the host, port and encryption it filled in](./images/20-11-settings-email-smtp-preset.png)

#### Cloudflare

<!-- video: 03-admin-18-email-methods.mp4 -->

> **Video:** [Gmail Service Account and Cloudflare Email](https://www.youtube.com/watch?v=lcYTQzl9XwE)

<!-- /video -->

Choose **Cloudflare**, then enter:

- **Account ID**: the 32-character code (letters a–f and digits) from your
  Cloudflare dashboard, not the account name;
- **API Token**: a Cloudflare email token with permission to send.

Save, then use **Test Connection**. Sending through Cloudflare retries after a
short wait when Cloudflare is busy or slow, and spreads large sends out so
Cloudflare does not turn them away. A failure is recorded in Message History
with the error. Cloudflare sends carry the same one-click unsubscribe
information as other platforms, which Gmail and Yahoo require for bulk mail.

If the server has a department-wide Cloudflare account set up, it is used only
by departments that have not set up their own email.

### An email section that cannot send is refused

**Read this if your department's email has ever gone quiet for no reason you
could find.**

When your department's email section is **turned on**, The Logbook sends only
through it. It does not fall back to the server's own email settings behind it.
So a section that is turned on but cannot send stops **all** email, even email
that the server's own settings could deliver.

To prevent that, Save refuses a section that is turned on but cannot work, and
names what is missing on the screen:

| What you try to save                                             | What happens                                         |
| ---------------------------------------------------------------- | ---------------------------------------------------- |
| Cloudflare turned on, with no Account ID or API Token            | Refused, naming the missing field                    |
| A Cloudflare Account ID that is not 32 characters of 0–9 and a–f | Refused, with the expected format                    |
| **Not configured** chosen, with email turned on                  | Refused: this choice cannot send                     |
| The section **turned off**                                       | Sending goes back to the server's own email settings |

**If email stops, check here first.** Open **Settings → Email** and either
complete the section or **turn it off**. Turning it off hands sending back to the
server's own configuration.

---

## Email Templates

<!-- video: 07-secretary-08-email-templates.mp4 -->

> **Video:** [Email Templates](https://www.youtube.com/watch?v=i8m9ubMJ-qA)

<!-- /video -->

**Who can open it:** officers with **settings.manage**.

Open **Administration > Forms & Comms > Email Templates**. The screen has six
tabs: **Templates**, **Footers**, **Officers**, **Scheduled** (messages queued
to send later), **History** (what has been sent, and to whom) and
**Recipients** (who received each automated message; see
[The Recipients tab](#the-recipients-tab-2026-12-11)).

**History lists every email The Logbook sends** _(2026-12-15)_. Some emails
used to go out with no row in **History**, among them the daily low-stock
alert, the other inventory reminders (shelf audits due, overdue loans, gear
reaching its NFPA retirement date, expiring supplies, automatic reorders,
inventory change digests, property return reminders), election ballots, the
finance approval link, skills test results, certification escalations,
attendance requests and waivers, event organizer transfers, outreach request
assignments and messages, apparatus seat requests and shift generation
notices. Each now has a row, and its **Type** column names what it was. A
send that failed is recorded as failed. Three things to know:

- **The medical screening notices are still left out on purpose.** A History
  row keeps the subject unencrypted, and their subjects can name a member's
  screening.
- **A link in a subject is stored as `[link]`**, and a very long subject is
  cut to 500 characters. A ballot subject can carry the voter's own link, and
  History is readable by everyone who manages settings.
- **A ballot the mail server refused is recorded as failed** _(2026-12-15)_,
  even when the proxy holder's copy of it was accepted; the row names the
  proxy holder. If the server refuses the sign-in itself (a wrong mail
  password, say), every ballot in that send is recorded as failed, where
  before none was recorded at all.

![Email Templates History lists a daily inventory low-stock alert and an election ballot, each with its message type](./images/08-202-email-history-inventory-rows.png)

If the **Scheduled** list cannot be loaded, it says "The scheduled emails
could not be loaded, so any still queued are not shown." with **Try again**.
Do not schedule a message again until it loads: the first may still be
queued _(2026-12-02)_.

A scheduled email can carry a very long address list, but not an unlimited
one. If **To (comma-separated emails)**, **CC (comma-separated)** or
**BCC (comma-separated)** holds more addresses than can be stored, the form
says "Too many addresses for one scheduled email. Split the recipients across
more than one." under that field, and nothing is queued. Schedule the same
email twice, each with half the list _(2026-12-11)_.

Some emails cannot be scheduled: those carrying a password, a sign-in link, a
ballot or an applicant's status link. Send them from the screen they belong to,
which makes a fresh link each time _(2026-12-27)_.

A scheduled email goes out at most once _(2026-12-22)_. While it is being sent
it reads **Sending** and can no longer be cancelled. If the server stops in the
middle, it is marked **Failed** about an hour later with a note that it may or
may not have gone out. Check with a recipient before you schedule another.

### The email design

Every email uses one design:

- the department's logo and name centred at the top, on a light grey page;
- a **solid tab** in the notice's accent colour naming its category on the
  left, and on the right the one piece of urgency it carries: a deadline or
  time limit such as "Due March 16";
- the title on a card tinted with the accent colour, sometimes with the key
  facts in it;
- the white message card, with any extra cards under it;
- a centred footer.

Buttons run the width of the card. Apple Mail and Outlook.com show a dark
version when the reader's device is in dark mode, unless your department
chose **Always light** (see
[Light and dark mode](#light-and-dark-mode-2026-12-13)). Every email uses the
built-in style; a template cannot carry its own.

Three settings on each template shape it:

- **Layout**: **Notice** (text, a details panel and a button), **Receipt** (a
  wide table of items) or **Digest** (a run of headings and lists).
- **Header accent**: one of a fixed set of colours, used for the tab, the
  tinted title card and the button. Changing only the colour does not count as
  editing the template.
- **Status chip**: the category the tab names, shown in capitals. Leave it
  empty and the tab is a plain band of colour.

### The Templates tab

On a wide screen the **Templates** tab is three columns: the template list, the
editor, and a live preview, so you see a change as you type. On a narrower
screen the editor and preview stack, with an **Edit** / **Preview** strip to
switch between them.

**The template list:**

- **Search** filters as you type, by template name and type. With no matches it
  reads "No matching templates".
- Templates are grouped into **categories** you can open and close, each with a
  count: **Members & Accounts**, **Prospective Members**, **Events &
  Scheduling**, **Training & Certifications**, **Meetings & Minutes**
  _(2026-11-14; was **Business Meetings**)_, **Elections & Voting**,
  **Inventory & Property**, **Performance Evaluations**, **Suggestion
  Boxes**, **Department Store** and **Other**. Searching opens every group,
  and the group holding the template you are editing stays open. Within a
  group, templates are listed in a fixed order, then by name. _(2026-11-14)_
  **Evaluation Amended**, **Evaluation Response** and **Evaluation Deleted**
  now sit under **Performance Evaluations** rather than **Other**.
- **Prospective Members** holds the emails applicants receive: **Application
  Step Completed**, **Application Status Link**, **Application Going
  Inactive**, **Application Withdrawn**, **Duplicate Application Notice**,
  **Application Follow-up Form**, **Application Contact Details Changed** and
  **Application Follow-up Form Reminder** _(2026-10-29)_, **Application
  Received While Recruitment Is Paused** and **Recruitment Re-opened**
  _(2026-12-04)_, and the
  coordinators' **Prospect Inactivity Warning** and **Application Follow-up
  Form Submitted** _(2026-10-29)_.
  _(2026-10-26)_ When
  each is sent, and its variables, is in
  [Prospective Members → Emails to Applicants](./15-prospective-members.md#emails-to-applicants).
- **Training & Certifications** holds three medical screening emails:
  **Medical Screening Scheduled** _(2026-12-02)_, **Medical Screening
  Appointment Reminder** (the day before the appointment) and **Medical
  Screening Due Reminder** (90, 60, 30 and 7 days before a screening falls
  due) _(2026-12-05)_. All three name a member's screening, so they are never
  copied to anyone. When each is sent is in
  [Medical Screening → The Email a Member Gets](./13-medical-screening.md#the-email-a-member-gets-when-you-schedule-a-screening).
- Each entry says whether your department has changed it and how much it is
  used, for example "Edited · sent 1,204 times" or "Default · never sent",
  counted from your department's Message History.
- **All**, **Active**, **Off** and **Edited** filter the list. **Edited** shows
  only templates you have changed.

![Email Templates on the Off filter: the list holds one template, Event Reminder, under Events & Scheduling, its subtitle reading Off and its dot grey](./images/08-120-email-templates-off-filter.png)

![Email template categories in the editor sidebar](./images/08-34-email-templates.png)

![Email template sidebar filtered to templates matching welcome](./images/08-36-template-search.png)

**Election and minutes emails are templates** _(2026-11-14)_. Ten emails that
used to be fixed in the code can now be reworded, previewed, test-sent and
switched off like any other:

| Category               | Templates                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Elections & Voting** | **Nominations Open**, **You've Been Nominated**, **Nomination Accepted for You**, **Proxy Authorized**, **Pre-Meeting Package**                                |
| **Meetings & Minutes** | **Minutes Ready for Review**, **Action Items Assigned**, **Action Item Reminder (Minutes)**, **Open Action Items Digest**, **Action Item Reminder (Meetings)** |

- Switching **Pre-Meeting Package** off stops the hand send: the election
  says why rather than building the package.
- A switched-off **Nominations Open** is reported as switched off, not as a
  failed send.
- The minutes emails now use your department's mail settings, logo and
  footer, as every other email does.
- The three warnings that tell election managers mail did not go out
  (ballots, the announcement, an automatic reminder) stay built in and cannot
  be switched off, because they report mail failing.

**Off means off** _(2026-10-27)_. Switching a template **Off** stops that email
from being sent at all; before this release it only fell back to the built-in
wording and the email kept going out. The editor says what Off does. Eight
emails cannot be switched off, because their recipient could not get the
content any other way: **Password Reset**, **IT Password Notification**,
**Welcome**, **Ballot Notification**, **Application Status Link**, **Event
Request Status Link**, and _(2026-10-29)_ **Application Follow-up Form** and **Application Contact
Details Changed** (their switch is disabled). A department that never opened Email Templates keeps every
email. Operators: check the **Off** filter before upgrading
([`UPGRADING.md`](../UPGRADING.md)).

![The Password Reset template open in the editor: its header reads Always sent and the switch beside it is on and dimmed, because this email cannot be switched off](./images/08-121-template-always-sent.png)

Five templates that used to be stored but never used are now sent, in your
wording: **Cert Expiration** (it now says "expires today" or "tomorrow" rather
than "0 days left"), **Post-Event Validation**, **Post-Shift Validation**,
**Member Archived** and **Prospect Inactivity Warning**. A new **Application
Going Inactive** template carries the applicant notice
([guide 15](./15-prospective-members.md#inactivity-timeout)). The **Member
Dropped** email now includes the template's attachments (a return form), which
it ignored before.

A blue note above the list reads "Every email uses the current design,
including templates your department had edited — there is nothing to adopt." It
points to **Previous version** for wording the redesign replaced, and explains
that **Reset** replaces a template's wording with the default.

**If the email link address only works at the station**, a warning at the top
of Email Templates says that links and the logo in these emails will not open
for members reading elsewhere, with a link to **Change the email link address**.
See [The email link address](#the-email-link-address) and
[Email Deliverability → Links inside emails](../EMAIL_DELIVERABILITY.md#links-inside-emails-2026-09-24).

### Editing a template

<!-- video: 26-communications-08-wording.mp4 -->
<!-- /video -->

- **Ctrl+S** (or **Cmd+S** on a Mac) saves, from the editor or the subject line.
  Pressing it with no changes does nothing.
- **Discard** appears when you have unsaved changes. It puts the editor back to
  the last saved version.
- **A refused field does not block the rest** _(2026-11-20)_. **Save** is no
  longer greyed out while a CC or BCC list holds a bad address. A refused
  subject, body or copy list is named under its field and left unsaved, still
  holding what you typed, so you can correct it; everything else saves. Before,
  one bad address held back the whole template without saying which box was
  wrong.

![The template editor with unsaved changes, showing Discard beside Save](./images/08-56-template-discard.png)

#### Reset to Default

1. Open the template.
2. Select **Reset** in the template's header. The dialog is titled "Reset to
   Default".
3. Confirm.

The subject, message, plain-text version, closing footer, layout, header accent
and status chip go back to the built-in defaults. Your CC and BCC recipients
are **kept**. You cannot undo a reset. A template with no built-in default
cannot be reset.

![The Reset to Default confirmation, naming what it restores and what it keeps](./images/08-57-template-reset-dialog.png)

#### Previous version (wording from before the redesign)

<!-- video: 8av-old-wording-vertical.mp4 -->

> **Short:** [Your Old Email Wording Is Still There](https://www.youtube.com/shorts/T10kKq0Cm5o)

<!-- /video -->

When every template moved to the current design, each template's earlier
wording was saved first, including templates your department had edited. To
bring your wording back:

1. Select the template on the **Templates** tab. A template with saved wording
   shows a **Previous version (before the redesign)** panel above the editor.
2. **Show the old wording** to read it, or **Load this wording** to put the old
   subject, message and plain-text version into the editor in the current
   design. If you have unsaved edits it asks first (**Load previous version** /
   **Keep editing**).
3. Check the preview, then **Save** to keep it or **Discard** to drop it.

The old header, colours and style are not brought back. A template created
after the redesign has no panel. See
[Upgrading](../UPGRADING.md#every-email-template-is-reset-to-the-new-design-2026-09-27).

![The Previous version (before the redesign) panel above the template editor, with Load this wording and the old wording shown, beside the solid-tab preview](./images/08-101-template-previous-version.png)

### Send Test Email

<!-- video: 26-communications-10-history.mp4 -->
<!-- /video -->

1. Open the template and select **Save** if you have changed it. **Send Test to
   Me** is beside Save at the top, and is off while you have unsaved changes.
2. Select **Send Test to Me**.
3. The Logbook sends the **saved** template to **your own** address. You cannot
   choose another recipient.
4. Check your inbox: the layout, the links and the footer.

**A test reads like the real email:**

- **Links** point at your own installation, on the page the real notice uses.
- **The footer** carries your department's phone, address and other contact
  details, or leaves out what you have not set.
- **The greeting names you.** Names that belong to someone else (the member a
  notice is about, a person who sent a request) stay as sample names.
- **Dates** are set around today on your department's calendar, written the way
  the real notice writes them.
- **Your department's next real record** fills the event reminder (the next
  event that is not cancelled or a draft), the series-end reminder, and the
  shift reminder, assignment and decline notices (the next shift, with its
  apparatus). If there is none, sample values are used.
- **Attachments** on the template are attached.

The preview uses the same values. Anything you type into the preview's
**Sample data** fields wins. The two small icons beside **Refresh** switch the
preview between computer and phone width. The event reminder opens with a
**date tile** (month over day) beside its title.

**Light and dark preview** _(2026-12-13)_. Above the subject line,
**Appearance:** has **Light** and **Dark** buttons. The preview starts on the
theme you use The Logbook in, whatever your computer or phone is set to, and
a button you pick stays chosen even if you then change the app's theme. Members see whichever
rendering their own mail app is set to, so check both. Before, anyone whose
device was in dark mode always saw the dark rendering, even while using the
app in Light. The switch is not shown on the plain-text view, or when your
department sends mail **Always light**, because then there is no dark
rendering to look at.

![The Shift Assignment email preview with Dark selected above the subject and the email rendered in dark colors](./images/08-185-email-preview-appearance-dark.png)

Sending needs working email settings. If they are not set up, or wrong, the
button reports the failure and the reason instead of claiming success.

![Send Test to Me, under the rendered preview it sends](./images/08-58-template-send-test.png)

![The rendered Shift Assignment preview: the accent tab naming the category with its right-hand note, the title on a tinted card, and the message card](./images/08-67-email-preview-design.png)

![The Email Templates notice for a LAN link address: Emails link to http://192.168.1.50:7880, which only works on your station's network, with its Change the email link address link and the Save bar beneath](./images/08-102-email-link-lan-notice.png)

### Light and dark mode _(2026-12-13)_

<!-- video: 8bz-dark-mode-email-vertical.mp4 -->

> **Short:** [Your Emails Follow Dark Mode](https://www.youtube.com/shorts/YFS3YzUdqG0)

<!-- /video -->

The **Footers** tab opens with a **Light and dark mode** card. It decides how
every email your department sends looks in a mail app set to dark mode:

| Choice                                       | What members see                                                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Follow the reader's device** (recommended) | A member whose phone or mail app is in dark mode sees the email dark; everyone else sees it light. This is the default |
| **Always light**                             | Every member sees the light design, whatever their device is set to                                                    |

- The choice saves as soon as you pick it ("Email appearance saved"); there is
  no **Save** button.
- Changing it needs **settings.manage** or **organization.update_settings**, the
  same as opening the Email Templates page.
- It applies to every email, test sends and the template preview included.
  Under **Always light** the preview has no **Light** / **Dark** switch. An
  open template's preview renders again as soon as the choice saves, so you
  do not need to press **Refresh** to see it _(2026-12-19)_.
- Gmail's apps and older Outlook recolour mail themselves, whichever you
  choose. The card says so.
- Each change is recorded in the audit log as `email_appearance_updated`, with
  the choice before and after.

The app's own Light/Dark theme cannot decide this: it is kept in each
member's browser, and the server sending a reminder never sees it.

![Email Templates Footers tab with Follow the reader's device selected above Always light and the footer library](./images/08-186-email-appearance-card.png)

### Email footers

<!-- video: 8aa-email-footer-vertical.mp4 -->

> **Short:** [Change Your Email Footer Once, Not Thirty-Five Times](https://www.youtube.com/shorts/6uERbmK--_I)

<!-- /video -->

<!-- video: 26-communications-09-footers.mp4 -->
<!-- /video -->

Each template ends with a footer chosen from a **library your department edits
once**. Three footers are built in, so you can speak differently to different
readers:

| Footer              | Who it is for                                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Internal**        | Members. The everyday "This is an automated message from …" close. **This is the default.** Replies go to the department's own contact email                                      |
| **Public**          | People outside the department. It **invites a reply** and carries the mailing address, which mail to the public is expected to have. Event requesters and applicants get this one |
| **Official notice** | Notices on the record: separations, property return, election results. It also carries lines such as "Please retain this email for your records"                                  |

You can rename, reword, add and delete footers. Each footer has its own lines
and switches for **Phone**, **Email**, **Website** and **Mailing address**.
Beside each switch the editor shows the value it would print, or "Not set, so it
will not appear". A footer line can use template variables.

**Department contact details.** A card above the footer list edits the phone,
email, website and mailing address the footers print. They are your department's
own details (the same ones as on Organization Settings), so a change here
changes them everywhere, and clearing a field clears it. Changing them needs
**settings.manage**; with only **organization.update_settings** the card is
read-only.

**To edit footers** (needs **settings.manage** or
**organization.update_settings**):

1. Go to **Email Templates**.
2. Open the **Footers** tab.
3. Edit a footer, or add one.
4. Mark one as the department default.
5. Save. The whole library saves together.

_(2026-12-02)_ If the library cannot be loaded, the tab says "The footers
could not be loaded, so they cannot be edited yet." with **Try again**, and
shows no editor. Because a save replaces the whole library, editing a half
loaded one would erase the footers it missed.

If someone else saves the footers while you are editing them, your save is
refused and the tab says so _(#5573)_. Your changes stay on the screen. Copy
any wording you want to keep, press **Load the latest**, and make your changes
again.

Every footer save is recorded in the audit log as `email_footers_updated`,
with which footers existed and which was the default before and after. The
footer wording itself is not copied into the log _(2026-12-11)_.

![The Footers tab: the seeded library, the default marked, and a per-footer usage count](./images/08-64-email-footers-tab.png)

**To give a template a particular footer**, open the template and choose it in
**Closes with**. The hint under the control is the chosen footer's own
description.

![The template editor's Closes with selector, set to the Public footer, with that footer's own description under it](./images/08-65-template-footer-selector.png)

**Closes with always takes effect.** The footer goes wherever the message has
the `{{footer_html}}` variable. If the message does not have it (for example,
one your department rewrote), the footer is added at the end of the message
card, and the plain-text version gets the text footer. If you rewrote a
template to close its own way, remove your own closing, or put
`{{footer_html}}` where you want the footer.

| What if …?                                    | What happens                                                                                       |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A template has no footer chosen               | It uses **the default**. Change the default and every such template follows at once                |
| You delete a footer that templates were using | Those templates use the **default**, never no footer at all                                        |
| You are about to delete a footer              | The screen tells you **how many templates use it**                                                 |
| Your department never opened the Footers tab  | The built-in footers are created the first time it is opened, and emails already use the right one |
| No contact details are set                    | Those lines are left out rather than showing sample text                                           |

### Variables you can use in templates

Variables are placeholders in double braces that are replaced when the email is
sent. The **Available Variables** list in the editor shows every variable for
the template you have open, in one list, and the preview fills them with sample
data. A misspelled variable comes out empty.

Department details available in **every template and footer line** include:

| Variable                                                          | What it is for                                                                                                       |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `{{organization_website}}`                                        | The department's website from settings                                                                               |
| `{{login_url}}`                                                   | A direct link to The Logbook's sign-in page                                                                          |
| `{{organization_tax_id}}`                                         | The tax ID (EIN), which a nonprofit asking for money is expected to state                                            |
| `{{organization_identifier}}` `{{organization_identifier_label}}` | Whichever of FDID, state ID or department ID your department chose, **and its name**, so a notice reads "FDID 12345" |
| `{{organization_founded_year}}` `{{organization_county}}`         | For a "Serving Fairfax County since 1923" line                                                                       |
| `{{organization_fax}}`                                            | Still expected on official letters by some agencies                                                                  |
| `{{organization_description}}` `{{organization_type}}`            | The department's description and type                                                                                |

Addresses outside the US keep their country line. "USA" is left off US
addresses.

![The Available Variables palette expanded, the organization variables among the rest](./images/08-66-template-variable-palette.png)

### Signing notices with an officer's name

<!-- video: 8w-officer-signature-vertical.mp4 -->

> **Short:** [Sign Your Notices With the Right Officer's Name](https://www.youtube.com/shorts/UT454SM2vOM)

<!-- /video -->

A notice sent by a clerk (or by an automatic nightly job) can carry the name
of the officer it should come from. For each office, four variables work in
any template:

```
{{president_name}}       {{president_title}}
{{president_email}}      {{president_phone}}
```

The offices are: **President, Vice President, Chief, Deputy Chief, Assistant
Chief, Secretary, Assistant Secretary, Treasurer, Safety Officer, Training
Officer, Quartermaster, Compliance Officer** and **EMS Supply Officer** (for
example `{{compliance_officer_name}}`). Officer variables have their own panel
under the variable list, because they work in every template.

**Who holds an office** is worked out in this order:

1. **A name typed in on the office** by an administrator (name, title, email,
   phone).
2. **The member linked to the office.** The details follow that member's
   profile, so a new phone number flows through without editing a template. A
   linked member who has left (deactivated, dropped or deceased) is skipped, and the
   office falls to step 3 _(2026-12-02; before, they kept signing emails with
   their own email and phone)_. A title, email or phone typed for that member
   is dropped with them _(2026-12-23)_.
3. **Automatic detection** from members holding the matching position, or the
   rank of the same name, such as Chief. With
   nobody assigned, Compliance Officer is found from the built-in Compliance
   Officer position.

> **Tip.** A department that never opens the **Officers** tab still signs its
> notices correctly, because of step 3. Visit the tab only if automatic
> detection gets it wrong or an office has no matching position.

The names refresh when an office is edited, when the **Officers** tab is
opened, and **every night**, which catches a change to the member behind an
office.

![Officers tab listing each office and the member holding it](./images/08-37-email-officers.png)

See [Department Officers](../DEPARTMENT_OFFICERS.md) for the full list of
variables.

### Department Store templates

<!-- video: 13m-rewrite-store-email-vertical.mp4 -->

> **Short:** [Rewrite What Your Store Emails Say](https://www.youtube.com/shorts/1XtYeuFNrw8)

<!-- /video -->

If your department uses the **Department Store** module, ten more templates
appear, all named **Store —**. They are the store's emails: order confirmations,
status changes, payment receipts and reminders, the new-order alert to store
managers, and four order-window announcements. You edit them like any other
template.

**Each store notice has an on/off switch** in **Department Store → Store
Settings → Notifications**. Editing a template does not switch its notice on. If you reword
one and nobody receives it, check the switch. Nine switches cover ten
templates: the cancellation notice has its own template but shares the "status
changes" switch, so "your order is ready" and "your order is cancelled" can be
worded differently but are turned on and off together.

**Some parts arrive as a variable.** An ordered-items table and pay buttons
cannot be typed into a template, so the store fills them in:

| Variable                  | What appears there                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| `{{items_table_html}}`    | The ordered items with sizes, embroidery text and prices                                   |
| `{{payment_block_html}}`  | Balance due, a pay button for each method the department accepts, and payment instructions |
| `{{receipt_footer_html}}` | The receipt footer from the store settings                                                 |
| `{{window_extra_html}}`   | Whatever that notice adds: a closing time, a vendor, a delivery date                       |

**Removing one removes that part of the email.** Take `{{payment_block_html}}`
out of the confirmation and members are no longer told how to pay.

**Each one has a plain-text twin** _(2026-12-13)_: `{{items_table_text}}`,
`{{payment_block_text}}`, `{{receipt_footer_text}}`, `{{window_extra_text}}`
and so on, listed with the variables in the editor. Use the `_text` one in the
plain-text version. A pay button becomes its label followed by its link. A
stored plain-text version your department never edited was moved onto the new
wording; one you edited was left alone, so if you rewrote it, add the `_text`
variables yourself.

**Until you edit one, nothing changes.** A department that never opens these
keeps receiving the wording the store has always sent. The store's own
**Preview** and **Send this to me** buttons (in its Settings → Notifications)
show whichever version is in use, so edit here, then check there.

| What if …?                                                  | What happens                                                                                                                                                                                                                                       |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| You reworded a template, but its switch is off              | Nothing is sent. The switch decides, not the template                                                                                                                                                                                              |
| You delete a store template                                 | The store uses its built-in wording. Next time the page loads, the template is recreated from the **built-in default**                                                                                                                             |
| You set a store template to inactive                        | The store uses its built-in wording, and your edit is kept. This is the undoable way to go back                                                                                                                                                    |
| You leave the subject blank                                 | The built-in subject is used                                                                                                                                                                                                                       |
| You edit the message but leave the plain-text version blank | The built-in plain-text version is used, so text-only email readers get the old wording. Edit both or neither                                                                                                                                      |
| A member reads the plain-text version                       | _(2026-12-13)_ It carries the whole notice: the items, the balance, each pay link with its address, a window's closing time and pickup, a cancellation reason. Before, it was one sentence, such as "Order ORD-2026-0042 has a balance of $53.00." |
| You want to schedule a store email by hand                  | Not offered. Each one needs a specific order                                                                                                                                                                                                       |
| You edit a template while a send is running                 | The change applies from the next send                                                                                                                                                                                                              |
| The store module is off                                     | The ten templates still exist and can be edited, but nothing sends them                                                                                                                                                                            |

### The Recipients tab _(2026-12-11)_

<!-- video: 03-admin-19-recipients.mp4 -->

> **Video:** [Who Is Getting What: The Recipients Tab](https://www.youtube.com/watch?v=0uuQxCBBcdY)

<!-- /video -->

**Who can open it:** officers with **settings.manage**, like the rest of Email
Templates.

The **Recipients** tab answers "why is the Chief getting so many messages?".
It lists who received each automated message over a period, and links to the
screen that changes who gets it. It changes nothing itself. Its counts come
from the delivery log, so it shows what was actually sent, not what a setting
says should be.

Across the top:

- **Email** or **In-app notifications**. Email groups by template. In-app
  groups by category, with the subject lines inside each category.
- **By message** or **By position**. By message lists each message with how
  many were sent, the members who received it and **Positions that received
  it**. By position lists each position with its current holders (or
  **Nobody holds it now**) and everything sent to them.
- **Period**: **Last 7 days** up to **Last 365 days**, never longer than your
  department keeps the log (Organization Settings, data retention). The line
  above the list gives the dates it covers.
- **Search** for a message, position or member name.

Select a row to open it. Under it, **Change it in:** links to the template
(**Template and copies (CC)**), **Scheduling notification settings** for shift
messages, or **Member Emails & Texts**. A template link opens that template
on the **Templates** tab. A message whose recipients are fixed in the
application has no link: nothing in settings changes who gets it.

What it counts:

- **A member in To, CC or BCC.** Counted once per email. A CC on a send to 40
  members is 40 emails to that CC.
- **An address that is not a member** (an applicant, a vendor) is one **Not
  matched to a member** count. The address is never shown.
- **Not counted:** failed sends, test emails sent with **Send Test to Me**,
  and _(2026-12-13)_ the store's **Send this to me**, which used to be counted
  as a real store notice.
- **A bulk email the mail server partly refused** _(2026-12-13)_ counts only
  the members it was sent to. **History** shows it as two rows: one sent,
  naming the addresses that went, and one failed, reading "Failed to deliver
  to N of M recipient(s)". Before, the refused members (and the positions
  they hold) were counted as recipients.
- **The weekly security report and the admin-only folder digest** are counted
  _(2026-12-13)_. They are now sent with your department's own mail settings
  and appear in History; before, they were missing from both.
- **Evaluation, medical screening, leave, waiver and staffing clearance
  messages** are counted in the totals but show no names, positions or
  subjects: "Recipients are not shown for evaluation, medical screening,
  leave, waiver and staffing clearance messages."
- **A position** is credited only with what was sent while each member held
  it, including messages sent to them as an ordinary member. The report
  shows who received a message, not why.
- **In-app subject lines** are listed only for notifications whose subject is
  fixed wording, a count or a date, such as shift and stock reminders, and for
  those that carry an event's or a department message's title. The title of a
  restricted event, of an event that is now a draft, or of a message sent only
  to chosen members, is left out and counted in a note. _(2026-12-27)_ Requests
  for attendance credit are listed too: the notice to the organizer names the
  member who asked, and the answer says whether it was approved. So anyone who
  can open this tab can read those. Where a
  subject can name a member or quote a record (an archived member, an action
  item, a training submission), the notification still shows its count,
  recipients and positions, and reads "Subject lines are not shown for this
  notification because they can name a member or quote a record."

Opening the tab is recorded in the audit log (`recipient_report_viewed`).

![Email recipients by message, showing two members, positions, settings links and a sensitive message without recipients](./images/08-183-email-recipients-by-message.png)

![Email recipients by position, with the Fire Chief row open to show messages received by its holder](./images/08-184-email-recipients-by-position.png)

![Recipients on In-app notifications, By message: a Shift Reminder row above an open Member Archived row, which shows its count, position and recipient and says its subject lines are not shown because they can name a member or quote a record](./images/08-210-inapp-recipients-subjects-hidden.png)

| What if …?                                                  | What happens                                                                                                                                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A message you know was sent is not listed                   | It was not sent in the period, or the send failed. Choose a longer period                                                                                                        |
| The longest period offered is less than 365 days            | Your department keeps the log for less time than that. The page says how long                                                                                                    |
| The in-app view shows a category but no subjects            | Its subject can name a member or quote a record, so it is hidden for everyone (since 2026-12-18). The note under it says so; the count, recipients and positions are still shown |
| A position's count is more than its current holder received | It includes what earlier holders received while they held it. The opened row names them: "Includes … sent to earlier holders while they held it"                                 |
| The report cannot load                                      | "The recipient report could not be loaded." with **Try again**                                                                                                                   |

_(2026-12-15)_ Because every email is now recorded in **History** (see
[Email Templates](#email-templates)), this tab now also counts the emails that
used to be missing, election ballots and the finance approval request among
them. A test ballot records the officer who asked for it, so it is left out
like **Send Test to Me**; before, it counted as a real ballot.

What it still cannot show is listed under "Email Recipients Tab" in
[`KNOWN_LIMITATIONS.md`](../KNOWN_LIMITATIONS.md): an email sent before a
member changed their address counts as **Not matched to a member**.

---

## Audit Log

**Who can open it:** officers with **audit.view** ("View audit logs").

Open **Administration > Organization Settings > Audit Log**. It lists the
department's administrative and security events. Every entry is added to a
chain that shows if any entry is later changed or removed.

### What the audit log records

The log records significant actions, including:

- member changes: creation, status changes, position changes;
- training record changes;
- document uploads (with the file name, type and size) and deletions;
- settings changes;
- sign-ins and sign-outs;
- medical screening requirements and records being created, changed or
  deleted;
- the membership pipeline: pipelines created or deleted, applicants created,
  advanced or transferred;
- department messages created or deleted;
- shift completion reports created, updated, reviewed, acknowledged by the
  trainee, or submitted in bulk;
- leadership opening members' emergency contacts or date of birth;
- officers listing leaves of absence; and _(2026-11-30)_ listing other
  members' training waivers, or opening the session waiver requests they
  decide, when the page shows another member's reason or notes. A waiver
  entry names the records read, never their text;
- forgotten admin-hours sessions closed automatically;
- scheduled report emails sent to outside addresses;
- changes to the email link address and the retention schedule;
- _(2026-12-13)_ downloads of an applicant's uploaded documents
  (`prospect_document_downloaded`), a training record's attachments
  (`training_attachment_downloaded`) and a self-reported training
  submission's attachments (`training_submission_attachment_downloaded`).
  The entry names the records by id only, never the file name or the
  person's name. A refused download writes nothing;
- reports sent to Google Sheets (`report_exported`, with the sheet's Drive
  file id) _(2026-12-13)_.

> **Private meetings are named here** _(noted 2026-12-25)_. Entries about a
> [restricted event](./04-events-meetings.md#restricted-events-who-can-see-an-event-2026-12-20),
> its meeting record and its minutes can show the real title, to anyone who can
> open this page, invited or not. Think about this before giving someone **View
> audit logs**.

### Reading the log

1. Open **Audit Log**. Cards at the top show **Total events** and the number of
   **Critical**, **Warnings** and **Info** entries.
2. Narrow the list:
   - Type in the search box ("Search username or event type"), then press
     **Enter** or select **Apply**. While the box holds a search you have not
     applied, a note reads "Not applied yet — press Enter or Apply to search."
   - **Severity** and **Category** take effect as soon as you change them.
   - **Reset** clears the filters.
3. Select a row to open it and see the full details of the event, for example
   the report, the review status, the member affected, and the old and new
   values.
4. Use the page controls at the bottom to see older entries, and choose how
   many rows show on a page. Pages stay put while you read: events recorded
   since you opened the list appear after **Refresh** or a new filter, not by
   pushing entries from one page to the next _(2026-12-22)_.

If the log cannot be loaded, the red message now has a **Try again** button
beside it, and screen readers announce it _(2026-12-01)_.

On **Security Alerts**, the four count tiles show a dash (**—**) until the
alerts have loaded, and again if a reload fails _(2026-12-01)_. Before, they
read 0, which looks like nothing is open.

_(2026-12-05)_ A failed load on **Security Alerts** now has a **Try again**
button. The list holds the newest 200 alerts; when more match, a line under it
says so, for example "Showing the newest 200 of 340 open alerts." Changing
**Show** (or a filter on the **Audit Log**) while an earlier load is still
running no longer lets that older answer replace the list you asked for.

The columns are **When** (in your timezone), **Severity** (Info, Warning or
Critical), **Event** (the technical name of the event, such as
"shift_report_reviewed"), **Category**, **User** and **IP**.

_(2026-12-13)_ When an entry has no member, **User** reads _system_ for the
server's own work. A failed sign-in whose name matched no account reads _no
matching account_ instead, so it is not mistaken for the server trying to sign
in.

On **Security Alerts**, an alert about one member's account (for example
repeated failed sign-ins) now shows **Member:** with their username. The
description no longer carries an internal id; it reads, for example, _"One
member's account keeps failing to sign in"_.

_(2026-12-22)_ A repeated problem is now one alert with a **Seen:** count
instead of a new alert each time. When several open alerts share a type, member
and address, **Resolve all … from this incident** closes them together with one
note, which is optional. A **Session hijack** alert shows the **Address in
question**, the **Earlier address** and, when they differ, the two browsers. A
member only changing network (Wi-Fi to cellular, or a VPN) no longer raises
one; the change is in the **Audit Log**.

_(2026-12-23)_ Everyday mistakes no longer raise alerts. A member who mistypes
their password, even until the account locks, is only in the **Audit Log**, and
so is an officer refused one permission change above their own access. An alert
means a pattern: one address failing on several members' accounts, one account
failing on through its lockouts, or one member refused again and again. A
**Critical** alert is also emailed, usually within a minute, to whoever holds the **IT
Manager** position (the administrators if nobody does), with a bell entry.

![A brute-force sign-in alert showing the targeted demo member's username on its Member line](./images/08-191-security-alert-member.png)

_(2026-11-08)_ Connecting, changing or disconnecting an integration records
the **IP** of the person who did it, and their browser in the expanded row, as
other security events do. Before, those three rows showed who but not from
where.

![Audit Log page with summary stat cards and the filter bar](./images/08-19-audit-log.png)

![The audit log with a row expanded to its JSON event metadata](./images/08-53-audit-log-expanded.png)

**Example:** to see shift report activity, search for `shift_report`.

![The audit log searched for shift_report, listing review and update events](./images/08-54-audit-shift-reports.png)

![The audit log filtered to the medical screening category](./images/08-55-audit-medical.png)

### Exporting the audit log _(2026-12-13)_

<!-- video: 8cz-export-audit-log-vertical.mp4 -->

> **Short:** [Export the Audit Log](https://www.youtube.com/shorts/Xac4h9ZApNc)

<!-- /video -->

**Who sees it:** officers with **audit.export** ("Export audit logs") as well
as **audit.view**. Without it the button is not shown.

1. Open **Audit Log** and set **Severity** and **Category**, or search and
   select **Apply**, if you want only part of the log.
2. Select **Export** at the top right, beside **Refresh**. It reads
   **Exporting…** while the file is built.
3. If you have not confirmed it is you in the last 10 minutes, the
   **Confirm it's you** box asks for your code or password first (see
   [Getting Started](./00-getting-started.md)).
4. The browser saves `audit-log-<date>.json`, and a message reads "Audit log
   exported."

Things to know:

- **The file holds what the list shows** _(2026-12-27)_: severity, category
  and the applied search all count. Before, the search was left out of the
  file.
- **To check the whole chain, export with no filter or search.** A filtered
  file leaves entries out, so it cannot show that none were removed.
- **The file is for checking the log, not for reading.** It is JSON, with each
  entry's tamper-check values, so your IT administrator or an auditor can
  verify offline that nothing was changed or removed. It covers every entry
  sealed into the chain up to the moment of the export, with no row limit.
  An entry made in the last moments may not be sealed yet; it is in the next
  export.
- **One export at a time per department.** A second one started while the
  first is still running is refused: "An audit log export is already running
  for this department. Try again when it finishes."
- **The export is itself recorded** in the audit log (`audit_log_exported`).

![Audit Log with Export next to Refresh and the Audit log exported confirmation](./images/08-187-audit-log-export-button.png)

> **Note: what the log shows.** It shows every event recorded for your
> department. That includes events with no member behind them (a kiosk guest
> sign-in, or an automatic job) shown with **system** in italics in the User
> column. It never shows another department's events, or events that belong to
> the whole installation rather than a department.

> **What else to watch for.** In production, The Logbook watches signed-in
> activity. A session whose network address changes within 5 minutes of its last
> use, and a single export over 50 MB (or more than 250 MB of exports by one
> member in 24 hours), are recorded at **Critical** severity. The Logbook only
> records these; it does not block them.

---

## Error Monitoring

<!-- video: 03-admin-07-monitoring.mp4 -->

> **Video:** [Platform Analytics & Monitoring](https://www.youtube.com/watch?v=A4VYBnnM5yw)

<!-- /video -->

**Who can open it:** officers with **audit.view**. Before 2026-12-22 the page
needed **settings.manage** to open and **audit.view** to show anything.

Open **Administration > Organization Settings > Error Monitor**. It lists
failures members ran into, so you can investigate "the site is broken for Dave"
without asking Dave.

The page shows:

- **Total Errors**, and the three most common error types;
- a filter by error type (**All Errors** or one type);
- **Export Errors**, to download the list, for officers who also hold
  **audit.export** ("Export audit logs"); without it the button is not shown
  _(2026-11-30)_;
- **Clear All**, for officers with **audit.manage** ("Manage and clear diagnostic
  error logs"). It asks for your password or authenticator code if you have not
  given it recently _(2026-12-22)_.

Each row shows the **Timestamp**, **Error Type**, **Source**, **Message** (what
the member was told, beside the technical message), **Page & Action** and
**Error ID**. Repeats are counted (for example "×3"), not hidden. The list
holds the newest 100 errors; when more match, a line says "Showing the newest
100 of N errors." _(2026-12-05)_. The page refreshes itself every 10 seconds,
and that refresh no longer undoes the error type you just picked. Open
**Details** for the request that failed (method, address and result), the member
affected, the number of occurrences and, for server failures, the server's
technical trace. A production server leaves the trace off and keeps it in the
server log instead; ask your IT administrator to look there at the entry's time
_(2026-12-13)_. An entry that ran no request shows **Scheduled task:** and the
task's name under **Page & Action**, or **Not recorded**.

![Error Monitor page listing recent application errors](./images/08-11-error-monitor.png)

**Finding the failure a member quotes** _(2026-11-23)_. An unexpected server
failure now ends its message with a code and a reference, for example
"(Error code: LB-SYS-001, reference 3f2a9c1e44aa0b12)". The code says what
kind of failure it was; the reference names that one request. Open the
server's row with **Details** and the reference is under **Reference**
_(2026-11-25)_. It is also in the file **Export Errors** downloads, as
`reference` in that row's `context`. Your IT administrator can also find it
in the backend log, on the "Unhandled …" line
and as `request_id` on every log line of that request. See
[Error codes](../ERROR_CODES.md).

### What reaches this page

| Source             | What is recorded                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| **Server**         | Every failure on the server's side                                                                                    |
| **Client**         | Requests that failed in the member's browser: server failures, lost connections, timeouts, and "not allowed" refusals |
| **Client**         | Unexpected errors in the page itself                                                                                  |
| **Client**         | Pages that failed to load after an update, as their own error type                                                    |
| **Scheduled task** | A failed automatic job for your department (reminders, reports, syncs and so on), with the job's name                 |

Not recorded, on purpose: expired sign-ins, pages not found, and forms
refused because something was filled in wrong. They are routine and would bury
the real failures. A failure in one department's scheduled job does not stop the
others.

> **A page that failed to load after an update** means a new version was
> installed while a member had The Logbook open. The member reloads and it is
> gone. It has its own type so you can tell it from a real fault.

> **One failure often shows as two rows**: one from the server, with the
> technical detail, and one from the member's browser, with the member and the
> page. Neither is a duplicate. The **Source** column tells them apart.

### The reports are reliable

The failures most worth knowing about can block their own delivery: a report
about a network outage has to travel over the network that is down. So:

- Reports are **queued and retried** (four attempts), one at a time.
- They are **sent when the page is hidden**, so a member who hits an error and
  closes the tab still reports it.
- Errors **before sign-in** are held and sent at the next sign-in.
- **Nothing is dropped silently.** If too many reports arrive at once, a row
  says how many were held back: "20 reports plus 340 suppressed", not a quiet
  minute.

### Privacy and how long errors are kept

- **Personal details are removed in the browser before an error is sent**:
  email addresses, phone numbers, Social Security numbers and sign-in codes.
- **Errors are kept 180 days by default** (30 days at least).
- **Each member can send up to 120 error reports a minute.** The limit is per
  member, not per network address, because members at a station share one
  address.

Some background jobs still report only to the server's own log. See
[Known Limitations](../KNOWN_LIMITATIONS.md#error-monitoring-coverage-2026-08-07).

---

## Privacy, Retention & Data Rights

<!-- video: 03-admin-09-privacy.mp4 -->

> **Video:** [Privacy, Retention & Member Data Rights](https://www.youtube.com/watch?v=ICzorcv8PaY)

<!-- /video -->

The full walkthrough, including what members see, is in
[Privacy & Your Data](./17-privacy-data-rights.md). This is the administrator's
summary.

### Records Retention Schedules

How long each kind of record is kept is a department decision, because legal
retention rules for fire-service records vary by state.

| Record class                                             | Default      | Shortest allowed |
| -------------------------------------------------------- | ------------ | ---------------- |
| Message history (email and text delivery records)        | 90 days      | 30 days          |
| Notification logs                                        | Keep forever | 30 days          |
| Error Monitor entries                                    | 180 days     | 30 days          |
| Form submissions (may hold applicants' personal details) | Keep forever | 90 days          |
| Guest check-ins and public sign-ins at events            | Keep forever | 90 days          |
| Practice skills tests (never official results)           | 365 days     | 30 days          |

A daily job applies the schedule, and every change to it is recorded in the
audit log. There is no screen for changing the schedule in The Logbook; ask
whoever runs your server. A value below the shortest allowed is refused, so a
typo such as `3` for `30` cannot wipe records.

> **Note.** **Documents and meeting minutes are never deleted automatically.**
> They are official records. Disposing of them is a decision for a person under
> your own records schedule.

### Anonymizing a Departed Member

**Who can do it:** officers who manage members.

Once a member has been dropped or archived and their departure clearance is
complete, **Anonymize** on their profile removes their personal information
while keeping the history the department needs.

| Removed                                                                                                                                                                                                                                                        | Kept                                                                                                                                                                                         | Never touched                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Name, contact details, address, date of birth, photo, emergency contacts, sign-in details, body measurements, medical screening details, free-text reasons on leaves and waivers, and the original application with its interview notes and uploaded documents | Training completions and certifications, attendance and service hours, property and clearance records, dues, and medical screening _status and dates_, so past compliance can still be shown | The audit log and election records |

> **Important.** Anonymizing **cannot be undone**. It is refused for active
> members, for your own account, and for a member already anonymized. Encourage
> departing members to download their own data first.

> **What if a backup from before an anonymization is restored?** The personal
> details come back with it. Anonymize the member again after restoring.

### Audit Log Retention

Audit entries are kept for **seven years**. Once a week, older entries are saved
to compressed archive files and then removed from the live log.

> **Important.** After that, the archive files are the only copy of your oldest
> audit history. Make sure they are backed up. The production backup service
> includes them.

A department that uses a security monitoring system can also have audit entries
copied off the server as they happen. The chain shows tampering, but only a copy
kept elsewhere survives everything being deleted. Ask whoever runs your server.

---

## Security and Compliance

<!-- video: 03-admin-04-security.mp4 -->

> **Video:** [Security Configuration](https://www.youtube.com/watch?v=aZjwE28XlFI)

<!-- /video -->

Most of the controls in this section are set by **whoever runs the server**,
not on a screen in The Logbook. They are described here so you know what
members will meet. The operator's reference is
[Configuration → Security](../../wiki/Configuration-Security.md).

### Sessions and passwords

- Sign-ins end after a period of inactivity, and members are then signed out.
- Changing a password signs that member out everywhere else.
- Passwords must be at least 12 characters by default, and recent passwords
  cannot be reused.
- **Account lockout:** 5 wrong passwords in a row lock the account for 15
  minutes by default. A successful sign-in or a password reset clears the count.
- **Known-breached passwords** can be refused (off by default). Only a small,
  scrambled part of the password is ever checked against the outside breach
  list. If that list cannot be reached, the password change goes through;
  the other rules still apply.

### The weekly security report

Every department gets a weekly email of **counts**: security alerts by severity
and type, application errors by type, and whether the audit log's tamper-check
chain verified. It links to **Security Alerts** and the **Audit Log** and names
no member, username or event. A quiet week sends a short all-clear, so a missing
email means the scheduler or mail is broken, not that the week was calm. The next
report that does go out covers the days of any that did not.

- **On by default, Monday 07:00** on the department's clock. Change the day and
  hour, or turn it off, under **Organization Settings → Authentication →
  Security Report**, then **Save**. A department that has never saved the page
  still receives it. If the settings cannot be loaded, the card says _"The
  security report settings could not be loaded."_ with **Try again**, rather
  than showing a schedule _(2026-11-30)_.
- **Who gets it:** active members who hold the **IT Manager** position. If no one
  does, active full administrators receive it, and the page says so and shows how
  many people it goes to and when it last went. It is a required email, so a
  recipient cannot switch it off in their own preferences.
- **It needs the scheduler.** A server that does not run scheduled tasks sends
  nothing. After an upgrade the first report waits for the next scheduled day and
  hour.
- **Changing the schedule** takes effect at the next occurrence of the new day
  and hour. Saving a time that has already passed this week no longer sends a
  report at once _(2026-12-22)_.

![Settings → Authentication → Security Report with the weekday and hour pickers, the recipient line naming administrators, the notice that no one holds the IT Manager position, and Last sent](./images/08-114-security-report-fallback.png)

![The same Security Report settings once a member holds the IT Manager position: the recipient line names them and the administrator notice is gone](./images/08-115-security-report-it-manager.png)

### Too many sign-in attempts

<!-- video: 03-admin-14-brute-force.mp4 -->

> **Video:** [Brute-Force Protection](https://www.youtube.com/watch?v=vBaZBBmyrXs)

<!-- /video -->

Sign-in, registration, password reset and staying signed in are each limited to
a few attempts in a short time from one place. When a member hits the limit,
the sign-in screen counts down the real wait: "Too many failed attempts. Try
again in N seconds." A password-reset link that hits the limit says **Too Many
Attempts** with the wait in minutes.

> **Tip: a member says they are locked out.** There are two separate locks:
>
> - the attempt limit, which ends on its own after the countdown;
> - the account lockout above, which ends after its time, or at once when you
>   reset the member's password.

Three more protections:

- **Lockout messages do not say "locked" by default.** A locked account gets
  "Incorrect username or password", the same as a wrong password, because
  "this account is locked" would confirm the account exists. Expect members to
  report "my password stopped working". The server can be set to name the lock
  instead.
- **Failed sign-ins from one address are counted across all accounts** (on by
  default): 50 in an hour blocks that address for 15 minutes. This catches one
  password tried against many accounts, which account lockout does not. A
  completed sign-in from the address resets its count, but never lifts a block
  already in force.
- **A "prove you are human" check** (off by default) can be required on Forgot
  Password, public forms and public event requests. If the check's provider
  cannot be reached, the form is **refused**.

> **What if several members at one station are refused at sign-in?** Each limit
> counts the member first, so one person's wrong tries do not stop the others.
> The whole address has a much higher limit of its own. Session renewal and
> password links work this way too _(2026-12-30)_. If a whole station is
> refused, ask them to wait for the countdown.

### Sign-in: what if …?

| What happened                                                                      | What it means / what to do                                                                                                                                                                   |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A member asked for two password resets within 30 minutes                           | No second email is sent, and the page tells them to use the first link. Reset links last 30 minutes. A member who gets no email can ask again after that, or you can set a password for them |
| You reset a member's password with "force change"                                  | They may see a password-expiry warning at their next sign-in, before the change-password form. It goes away once they change it                                                              |
| A member has several tabs open when their sign-in renews                           | Nothing to do. The tabs share one sign-in, and working in any of them keeps the member signed in on all of them                                                                              |
| You change a member's email address _(2026-12-30)_                                 | A password link already sent to the old address stops working. They can ask for a new one                                                                                                    |
| You reset the password of a member who uses Claude with The Logbook _(2026-12-30)_ | Their Claude connection is ended along with their other sessions. They connect it again                                                                                                      |
| A member with two-step sign-in is locked at the code screen _(2026-12-30)_         | The screen says the account is locked and for how long. Their count is kept until they complete a sign-in or you reset their password                                                        |
| A member was deleted                                                               | Their next action is refused and they are signed out                                                                                                                                         |
| The Logbook was briefly unavailable                                                | Members who refreshed a page during the outage are signed out and sign in again afterwards                                                                                                   |
| A member signs in on many devices                                                  | There is no limit. More than three at once is flagged for review but not blocked                                                                                                             |
| Emailed links open "localhost" or will not load                                    | The email link address is wrong. See [The email link address](#the-email-link-address). Links already sent keep the old address, so re-send anything still needed                            |

### Shared Stations _(2026-12-29)_

A shared station is a touchscreen the department owns, such as a Raspberry Pi in
the quartermaster's office. Members sign in to it with their phone, or with their
ID card and a PIN _(2026-12-31)_. What they see is in
[Signing in at a Shared Station](./00-getting-started.md#signing-in-at-a-shared-station-2026-12-29).

**Who can do this:** the IT Manager, or anyone given **Set up shared stations and
choose what each can open** (`system.manage_stations`). No other built-in position
has it. The Logbook must be on an `https://` address.

> **Not yet tried on a real Raspberry Pi.** Go through
> [What to test first](../../wiki/Shared-Stations.md#what-to-test-first) before
> relying on a station.

**To add one:**

1. Set up the device. For a Raspberry Pi, follow
   [Setting one up](../../wiki/Shared-Stations.md#setting-one-up). On any other
   computer, open `/station` on your department's address and keep the browser full
   screen. Either way the screen shows a setup code.
2. Open **Administration → Organization Settings → Shared Stations**
   (`/admin/stations`) and select **Add a station**.
3. Type the setup code. Give the station a name members will recognize, and choose
   its room.
4. Under **What it opens**, tick the areas: Inventory, Medical supplies, Events,
   Scheduling, Apparatus or Training. Tick only what that room needs.
5. Check the two options below the areas _(2026-12-31)_:
   - **Also take an ID card and PIN** is on to begin with. It needs a barcode or NFC
     reader at the station, and each member
     [sets their own PIN](./00-getting-started.md#without-your-phone-id-card-and-pin-2026-12-31).
     Untick it for a station that should open only by phone.
   - **Show the room's event check-in** is off to begin with, and needs a room. It
     puts the check-in code of an event open in that room beside the sign-in code.
6. Select **Add station**. The screen changes to its sign-in code by itself.

**To change one later:**

| Button             | What it does                                                                        |
| ------------------ | ----------------------------------------------------------------------------------- |
| **Edit**           | Changes the name, room, areas and the two options above. New areas apply at once    |
| **Switch off**     | Signs out whoever is there and stops the station. **Switch on** brings it back      |
| **Replace screen** | Moves the station to another device. The old screen stops working                   |
| **Remove**         | Deletes the station and signs out whoever is there. The audit log keeps its history |

An area never gives a member more than their positions do. A module that is turned
off does not open at a station.

> **What if a station is stolen?** Select **Switch off** or **Remove** straight
> away; it stops working at once. It holds no password. Change the Wi-Fi password
> too, because the device remembers it.

> **What if somebody keeps guessing a member's PIN?** Five wrong PINs turn it off,
> and the member is told. The audit log records each card or PIN that was refused.

> **What if members say a station signs them out too soon?** It signs out after 5
> minutes without a touch, and after 4 hours at most. Whoever runs the server can
> change both; see [Time limits](../../wiki/Shared-Stations.md#time-limits).

### Who can read a shift completion report

A shift completion report can be opened only by the trainee it is about, the
officer who filed it, and officers who manage training. A trainee sees only the
parts the department lets trainees see, and never the reviewer's notes.

### IP Security

**IP Security** controls which network addresses can reach The Logbook.

- **Members** can ask for an exception for their own address on **My IP
  Exceptions** with **New Request**: the address, a use case, how many days
  (1–90) and details. Someone else must approve it: the member the exception is
  for, and the officer who filed it, are refused, so a one-administrator
  department grants the permission to a second member.
- **Officers with security.manage** ("Manage IP security and access controls")
  or **settings.manage** approve or reject requests on the **Pending Requests**
  tab, revoke exceptions, and block countries.

**All Exceptions** and **Blocked Attempts** show 50 rows at a time, with page
buttons under the list when there are more _(2026-11-30)_; before, only the
newest 50 could be reached. A tab whose list fails to load says _"This list
could not be loaded."_ with **Try again**, instead of an empty list. An
approval stops counting as current once its end date passes, so a member can
file a new request for the same address straight away rather than the next
day.

![All Exceptions shows the pagination controls below the first 50 rows](./images/08-139-ip-security-paging.png)

**What the status says** _(2026-12-01)_. An approval shows its end date under
its duration: **Expires** and a date while it counts, **Expired** and a date
once that passes. A lapsed approval reads **Expired** straight away, and
**Revoke** is no longer offered on it. Before, it read **Approved** until the
next daily check, with **Revoke** still showing. The daily check also marks
lapsed approvals expired in the stored record and adds an **expired** line to
the exception's history with no member named, because no person did it
_(2026-12-22; it had a fault before and marked none)_. The address is refused
from the moment the end date passes either way.

**My IP Exceptions** _(2026-12-01)_. If a member's list cannot be loaded, the
page says _"Your IP exceptions could not be loaded."_ with the reason and a
**Try again** button. Before, the error flashed up and the page said "You have
no pending or approved IP exceptions", so a member with an approved exception
filed again and was refused. Signing out also clears the page, so the next
member on a shared station computer does not see the last one's addresses,
reasons or rejection notes.

A member cannot have two live or pending requests for the same address, and
since 2026-12-11 the check treats different spellings of one address as the
same address, as the allow decision already did. An IPv4 address written in
its IPv6 form (`::ffff:203.0.113.7`) is refused with _"An active or pending
exception already exists for this IP"_ while `203.0.113.7` is pending or
approved for that member. **Submit Request** on the request form is now a
full-size button on a phone or touch screen.

![My IP Exceptions shows a load failure and Try again instead of a table](./images/08-146-my-ip-exceptions-load-failed.png)

![All Exceptions shows a future expiry date for an approved row and an expired row without a Revoke action](./images/08-141-ip-exception-expiry-line.png)

**A block or unblock applies at once** _(2026-12-01)_. Where your server lets
officers block countries, a change now applies to addresses that have already
visited. Before, an address seen earlier kept its old answer until the server
restarted.

**An exception ends when its member leaves** _(2026-12-22)_. Dropping,
retiring, archiving or deleting a member revokes their approved exceptions and
rejects their waiting requests, and each one's history says so. A request for a
member who is not Active or Probationary cannot be approved; reject it instead.
A member on leave keeps an exception they already have.

The blocked-countries list says: "Countries blocked in the server's
BLOCKED_COUNTRIES setting are not listed." Those are set by whoever runs the
server and apply to the whole installation.

**Add Country** and the unblock button appear only when whoever runs the server
has turned on `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT` _(2026-12-23)_. Otherwise
the tab says "This list can only be changed by whoever runs the server." Before,
both were always offered and always refused. **Blocked Attempts** counts the
requests each country's block has stopped; it used to read 0 for every country.
A code that names no country is refused, so "UK" cannot be entered by mistake
for GB.

On **All Exceptions**, the status filter goes by the status shown on the badge:
an approval that has run out is listed under **Expired**.

**Pending Requests** shows the 50 oldest requests _(2026-12-05)_. When more are
waiting, its badge reads **50+** and a note says "Showing the 50 oldest
requests. More are waiting; refresh after deciding these to see the rest."
Before, the badge read 50 and the list looked complete.

![IP Security shows a 50+ badge on Pending Requests and explains that only the 50 oldest requests are shown](./images/08-175-ip-pending-50-plus.png)

Switching tabs or
filters quickly no longer lets a slower, older answer replace the list you are
looking at, and the unblock button on **Blocked Countries** cannot be pressed
twice while it works.

An approved exception now matches the member's address however the server
reports it _(2026-12-05)_: an exception for `203.0.113.7` also covers the same
address written as `::ffff:203.0.113.7`. It is still one exact address, never a
range.

There is no menu entry for these pages. Ask your administrator for the link.

![My IP Exceptions with the New Request form open: IP address 203.0.113.50, Select a use case, Duration (days, 1–90), Justification and Additional Details, and the Show expired, rejected, and revoked requests checkbox](./images/08-103-ip-exception-request-form.png)

![IP Security on the Pending Requests tab with its count badge: one request from 203.0.113.24 for travel, five days, with its approve (tick) and reject (cross) actions](./images/08-104-ip-pending-requests.png)

---

## Scheduled Tasks

The Logbook runs regular jobs on its own. Examples:

| Task                                  | What it does                                                                                                                                                                                                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Process Certification Alerts**      | Sends notices about certifications about to expire                                                                                                                                                                                                              |
| **Advance Membership Tiers**          | Moves eligible members up a tier, where automatic advancement is on                                                                                                                                                                                             |
| **Process Property Return Reminders** | Sends overdue property-return emails                                                                                                                                                                                                                            |
| **Detect Struggling Members**         | Flags members behind on training                                                                                                                                                                                                                                |
| **Mark Overdue Checkouts**            | Flags inventory checkouts past their return date                                                                                                                                                                                                                |
| **Send Event Reminders**              | Sends event reminders to members who replied to an event                                                                                                                                                                                                        |
| **Clean Up Sessions**                 | Removes expired sign-ins                                                                                                                                                                                                                                        |
| **Clearance Watch**                   | Daily: warns members about a lapse your department watches, and asks an officer to decide when their time runs out. It does nothing until you turn a lapse on; see [What Counts Against Clearance](./01-membership.md#what-counts-against-clearance-2026-12-27) |
| **History position changes**          | Hourly, while the History module is on: tells the Historian when a rank or office they follow has changed hands, so they can confirm the dates _(2026-12-31)_. See [Past Members](./01-membership.md#past-members)                                              |
| **Process Scheduled Emails**          | Sends the membership pipeline's automatic emails (checks every minute)                                                                                                                                                                                          |
| **Generate Compliance Reports**       | Produces the scheduled compliance reports                                                                                                                                                                                                                       |
| **Self-Report Attachment Retention**  | Daily: deletes approved or rejected self-reported certificate files older than the department's retention period, where one is set (see [Training](./02-training.md))                                                                                           |

Others send start-of-shift reminders, clean up old notifications, send overdue
inventory notices, create equipment-check reminders, extend recurring event
series, reset training-program recertifications (daily), expire overdue
training-program enrollments (daily, notifying the member and their training
officers), and send training-program deadline warnings (daily, on each
program's own schedule), and remind training officers of a training session's
sign-off still waiting 7 and 14 days after it was finalized (daily, email
only; _2026-11-23_).

**Detect Struggling Members** tells a member who is falling behind, and alerts
their training officers in the app ("Training Alert: _name_ falling behind").
_(2026-12-01)_ An officer's alert opens the program on its **Enrollments** tab;
before, it opened a "not found" page. Only current members are flagged or
given a deadline warning, and only current training officers are alerted: a
member who has left keeps their enrollment, but is no longer reported as
falling behind.

**There is no Scheduled Tasks page for a department.** The tasks run across
every department on the installation, so starting one by hand is for the
installation's owner only. A department controls what a task does for it
through that feature's own settings (for example, the automatic tier
advancement switch), not by turning the task off.

One department's failure does not stop the others. A task that fails for one
department (a database rollback, a bad integration) is recorded for that
department and the task carries on with the rest, including Salesforce
auto-sync, which now continues past the integration that failed.

**Daily, weekly and monthly tasks run at set times** _(2026-12-09)_. Each one
has its own time of day on the department's clock: the
[department's timezone](#the-departments-timezone-is-the-clock) under
**Settings → Organization → Profile → Timezone**. For example, clearance
warnings go out at 05:50 _(2026-12-27)_, certification alerts at 06:00, medical screening due-date reminders at 06:15, leave
reminders at 07:20, property-return reminders at 07:45, **Detect Struggling
Members** runs on Mondays at 07:00, and tier advancement on the 1st of the
month at 08:00. Retention and clean-up jobs run in the small hours, between
00:30 and 04:15. Changing the timezone moves these times straight away; the
server does not need restarting. Tasks that repeat every few minutes or hours,
such as event and shift reminders or scheduled emails, keep repeating on their
own interval.

Before 2026-12-09 a daily task ran when the server started and then every 24
hours from that moment, so a restart at 15:00 moved the morning reminders to
15:00 until the next restart.

> **What if a task seems not to have run?** After a restart, a daily task
> whose time has already passed that day runs, in case the server was down
> when it was due; one whose time is still to come waits for it. A weekly
> or monthly task waits for its own day, so one that was due while the server
> was down all that day is not sent until the next week (or month). Tasks that
> repeat every few minutes or hours run once straight after a restart
> _(2026-12-06)_. A failed run for your department appears on the
> [Error Monitor](#error-monitoring) as **Scheduled task**.

> **A restart does not repeat a daily task** _(#5573)_. The server records the
> day each daily, weekly and monthly task last ran, so restarting it at 15:00
> no longer sends the 07:00 low-stock email again. A task that has not run yet
> today still catches up. The record is kept in Redis: if Redis is cleared or
> cannot be reached, today's passed tasks run again, as they did before.

---

## Governance: Legal Documents

**Where:** **Administration → Organization Settings → Legal Documents**.
**Who:** officers with **legal.propose** ("View legal documents and propose
revisions") or **legal.publish** ("Publish legal document revisions to the
public pages"), or **settings.manage**.

Your department's public **Privacy** and **Terms** pages do not have to carry
the platform's built-in wording. You can write your own. This matters because
record-keeping rules, volunteer and career status, and state law all differ,
and general wording does not describe what your department actually does with
member information.

![Governance → Legal Documents: the Privacy Notice published with its last-updated line and published history, beside a Terms of Service tab still carrying an unpublished draft](./images/19-09-legal-documents.png)

The two documents are tabs on one screen.

### Drafting and publishing are separate permissions

| You hold            | You can                                                      | You cannot  |
| ------------------- | ------------------------------------------------------------ | ----------- |
| **legal.propose**   | Read both documents; draft, edit and discard your own drafts | **Publish** |
| **legal.publish**   | All of that, plus publish and go back to the built-in text   | —           |
| **settings.manage** | Open the screen and publish                                  | —           |

This gives you "the secretary drafts, an officer approves" inside The Logbook.
A department that does not want two steps gives one person **settings.manage**.

![The revision editor under a propose-only account: the document text, the filled-in change note, and the free-text Effective date printed to members as Last updated](./images/19-16-legal-revision-editor.png)

In the editor, everyone gets **Save draft** and **Cancel**, publishers
included. The difference shows on the saved draft: its writer gets **Edit** and
**Discard**, and only a publisher gets **Publish**. A publisher can edit any
draft. Publishing asks first: "Everyone who visits (page) sees this text
immediately. The version published now is archived, not deleted."

![The secretary's own proposed revision to the Terms: Edit and Discard, and no Publish, beside the administrator's draft, which offers them nothing](./images/08-77-legal-proposal-as-proposer.png)

### What gets recorded

- **A change note is required** on every revision (the bylaw, SOP, law or
  legal advice behind the wording) so someone in two years can see why.
- **"Last updated" is free text** and is shown exactly as typed: "March 3,
  2026", "FY26-Q1" and "Adopted at the 3/3/26 business meeting" all work.
  Leave it empty and that document shows no date; the other document keeps its
  own.
- **A document can be about 65,000 characters long**, some 25 printed pages.
  Longer text is refused with "The document text is too long to save."
- **Old versions are archived, never deleted.** A records request may ask what
  your notice said on the day a member joined.
- **Removing the member who wrote a revision does not remove the revision.**
  Their name is cleared; the wording stays, because it is a department record.

### Legal documents: what if …?

- **A draft is not public.** Nothing changes on the public pages until someone
  publishes.
- **One version is live at a time** for each document.
- **Revert to the built-in text** restores the platform wording. It needs
  permission to publish.
- **There is no approval queue.** Saving a draft notifies nobody. Reviewing
  before publishing is something your department does, not something The
  Logbook enforces.
- **Long lists show ten at a time.** **Proposed revisions** and **Published
  history** each show the newest ten. The heading counts every proposal. Below
  the list, "Showing 10 of _N_" sits beside **Load more proposals** (or **Load
  more versions**). Publishing, editing or discarding goes back to the first
  ten.
- **Ten open drafts per person, per document.** You can have at most ten drafts
  open for the privacy notice and ten for the terms. An eleventh is refused:
  "You already have 10 open proposals for … Publish or withdraw one first."
  Other officers' drafts do not count against you.

![The privacy notice's published history: the live revision above two replaced ones, each with its change note, its publisher and the moment it went out](./images/08-78-legal-revision-history.png)

---

## Governance: Organizational Chart

<!-- video: 8am-org-chart-vertical.mp4 -->

> **Short:** [Who Do I Ask About This?](https://www.youtube.com/shorts/Bgm1Kq13COU)

<!-- /video -->

**Where:** **Governance → Org Chart**. **Reading:** every signed-in member.
**Editing:** officers with **orgchart.manage** ("Maintain the department
organizational chart") or **settings.manage**.

The chart shows your department's chain of command as a tree. You can read it as
an **outline** or as a **diagram**: the same chart, two ways.

**Every member can read it**, because its purpose is to let any member find who
is in charge of an area without asking around. Without editing permission, the
page has no edit controls.

> **Not the same as Reporting Lines** _(2026-12-16)_. This chart is drawn by
> hand from seats and titles. **Administration > Members > Reporting Lines**
> is drawn automatically from each member's **Reports To**, and only officers
> who manage members can see it. See
> [Membership → Member Profiles](./01-membership.md#member-profiles).

### A seat holds more than one person

A box on the chart is a **seat**, and a seat holds however many people fill it.
A department with two deputy chiefs puts both in one box.

### A holder does not have to be a member

A seat can name someone with no Logbook account: your town attorney, a
mutual-aid liaison, the county fire marshal. Type the name and it appears.
Nothing else about that person is stored, and they get no access.

You can add up to 25 people to a seat by hand. A member who has since left stays
listed, marked "(not a current member)" in the editor, until you change it.

### Linking a seat to a position

Linking a seat to a position or rank **fills its holders in from the people
who currently hold it**, so you do not retype a list you already keep.

> **Important: unlinking keeps only the people you typed.** People who appeared
> because of the link are not stored on the seat, so they disappear when you
> remove the link. **A seat whose holders all came from its link becomes empty
> when you unlink it.** Type the names in first if you want to keep them.

The link is a shortcut, not what the box means. Most departments' charts and
permission set-ups do not match, and the chart must be able to show what is
actually true.

### It starts empty

Nothing is guessed from your positions, ranks or members. A guessed chart is one
nobody recognises, and fixing it takes longer than drawing it. Start with your
top seat and work down.

![The org chart as an outline: Fire Chief, the Deputy Chief seat shared by Marcus Bell and Priya Raman with its three captains beneath and a lieutenant under Station 1, the Station 3 captain held by a non-member, and Administration & Records](./images/08-81-org-chart-outline.png)

![The same chart as a diagram: four levels from the Fire Chief down to the Station 1 lieutenant, with the shared Deputy Chief seat and the mutual-aid captain](./images/08-82-org-chart-diagram.png)

![Editing the Administration & Records seat: its responsibility text, the link to the Secretary position that brings Owen Kittredge, Esme Caldwell added as a member holder and Margaret Hale as a non-member holder](./images/08-83-org-chart-node.png)

---

## Testing Checklist Module

<!-- video: 8ao-testing-module-vertical.mp4 -->

> **Short:** [Where Did the Testing Checklist Go?](https://www.youtube.com/shorts/OJ886z4qXMM)

<!-- /video -->

**Module:** Testing Checklist (an Additional Module, **off by default**).
**Who:** officers with **settings.manage** turn it on; while it is on, any member
can use it.

The **Testing Home** lists every page in The Logbook, with the permission each
page needs, so you can walk through them before going live. Turn it on in
**Settings → Modules → Additional Modules → Testing Checklist**; it then appears
as **Testing Home** in the menu for every member, not only officers, so anyone
can help test _(2026-12-22)_: under **Administration** for those who have that
section, and as its own entry for everyone else. It is not offered during
first-time setup: it is for checking an installation, not a decision to make
while setting one up.

While the module is off, its menu entry, its page and its saved marks are all
unavailable. Marks are kept and come back when it is turned on.

![Settings → Modules with the Testing Checklist module switched off, as it ships](./images/08-84-modules-testing-off.png)

### Runs

A **run** is one named pass through the app, for example "Pre-launch, build
1.4".

- **Starting a new run archives the one before it.** The old marks can still be
  read and exported from the run picker, so you can show what the second pass
  fixed.
- **The first mark starts a run on its own.**
- **Marks record the version they were made on.** After an update, marks made
  on an earlier version are flagged, and **Needs re-test** shows just those.

### Every mark is checked against what should happen

Each page knows whether the account doing the testing should be allowed in:

- **A refusal that was expected counts as a check passed.**
- **A page that opened for an account that should have been refused is
  flagged** where you marked it, counted in the header, and listed in the
  printed report as a **permissions defect**.

This separates "this page is broken" from "this page is visible to the wrong
people".

### Getting results out

- **CSV** of every mark
- **Permission matrix**: page by tester, for whoever signs off
- **Printable report**: coverage, failures with their notes, permission
  mismatches, and coverage by area. Save it as a PDF
- **Markdown**

### Keyboard marking

`j` / `k` move between boxes, `p` / `f` / `b` mark the selected one (pass, fail,
blocked), and `n` jumps to the next page with no mark.

![Testing Home on the September release check: the run picker reading September release check (current), with the archived August release check behind it, and the tally of passed, failed and blocked marks with one gate mismatch flagged](./images/08-85-testing-home-runs.png)

![The printable testing report for the September release check: the failure on Documents with its note, and the gate mismatch where a firefighter opened the finance dashboard](./images/08-86-testing-report.png)

---

## Compliance Settings

<!-- video: 16-compliance-02-configure.mp4 -->
<!-- /video -->

**Who can open it:** officers with **compliance.manage** ("Manage compliance
records"), with the Training module turned on. _(2026-12-22)_ That one
permission covers everything on the page: the settings, the profiles, and
generating, emailing and deleting reports. Before, **settings.manage** also
opened the page, and generating a report needed permission to manage training.
Previewing a monthly email that names members still needs both.

_(2026-11-04)_ Open **Training Administration → Settings & Data → Compliance Settings**
and select **Open compliance settings**. **Compliance Settings** is listed only
for officers who hold **compliance.manage**; a training officer without it does
not see it. The **Configure** button at the top of
each **Compliance Reporting** page opens the same screen, and an officer who
holds **compliance.manage** but not training management goes straight to
`/training/compliance-config`. The page has four tabs: **Thresholds**,
**Profiles**, **Auto Reports** and **Report History**. For how compliance is
worked out and shown to members, see
[Training → Compliance Matrix](./02-training.md#compliance-matrix).

### Configuring Thresholds

1. Choose a **threshold type**:
   - **Percentage**: a member is compliant if they meet a set percentage of
     their requirements;
   - **All Required**: a member must meet every requirement.
2. Set the **compliant threshold** (default 100%) and the **at-risk threshold**
   (default 75%). The at-risk threshold cannot be above the compliant one. That
   also goes for a profile that overrides only one of the two, so if the save
   names a profile, change that profile's override first _(2026-12-10)_.
3. Choose the **Evaluation Period**: whether this month, still in progress,
   counts. See [Training → Evaluation Period](./02-training.md#evaluation-period-current-vs-prior-month).
4. Choose the **Months on leave** rule: how a month that is partly leave reduces
   a target. See [Training → Months on leave](./02-training.md#months-on-leave-the-department-rule-2026-11-02).
5. Select **Save Configuration**.

The **Status Preview** under the fields restates the three bands in the numbers
you entered ("Compliant: ≥ 100% · At Risk: ≥ 75% and < 100% · Non-Compliant: < 75%").
Check it before you save.

![Changing the department’s Compliant threshold to 85% is refused because the Interior Firefighter profile has a 90% At-Risk override](./images/08-178-compliance-threshold-profile-refusal.png)

There is no grace period on this tab. _(The **Grace Period (days)** box was
removed on 2026-12-27; it was saved but never used.)_ To give members time to
fix a lapse before it affects their shifts, see
[What Counts Against Clearance](./01-membership.md#what-counts-against-clearance-2026-12-27).

**Notifications** on the same tab are sent by email once a day:

- **Notify members when they become non-compliant**: a notice listing the
  requirements they have not met.
- **Reminder Days Before Deadline**: for example `30, 14, 7`. A member who has
  not yet met a requirement is emailed that many days before its deadline.
  Leave it empty to send no reminders. An entry that is not a whole number is
  refused when you save, and the message names it.

Members are judged the way the Training dashboard judges them. A member who has
turned off training reminders in their own email settings is not sent these.
A rolling requirement ("72 hours in any 12 months") has no deadline, so it gets
no reminder, and the notice lists it once rather than every day while it stays
short _(2026-11-21; before, both emails repeated daily)_. Details are in
[Training → Compliance Emails to Members](./02-training.md#compliance-emails-to-members).

![Compliance requirements configuration: the Thresholds tab, with its status preview and reminder schedule](./images/08-69-compliance-requirements-config.png)

### Creating Compliance Profiles

Profiles let different groups be held to different standards.

> **Important: save the thresholds first.** Profiles are refused until the
> thresholds have been saved once. The tab says "Save the compliance thresholds
> first before creating profiles". The Thresholds tab _looks_ set up before
> then, because it shows the built-in numbers. Open Thresholds, select **Save
> Configuration**, then come back.

1. Select **Add Profile**.
2. Fill in:
   - **Profile Name**: for example "Line Officers" or "Probationary Members";
   - **Priority**: when a member matches more than one profile, the highest
     priority applies; at equal priority the profile created first applies.
     The form warns when the number you type ties with another active
     profile, and a tied profile's card says so, but the save is allowed;
   - **Description**;
   - **Applies to Membership Types**;
   - **Applies to Members Holding a Position** _(2026-10-29)_: see
     [Scoping a Compliance Profile by Position](./02-training.md#scoping-a-compliance-profile-by-position-2026-10-29);
   - optional **threshold overrides** for this group;
   - **Required Training Requirements**: what must be met;
   - **Optional Requirements**: shown to these members, and to officers, on
     the member's training page, marked Optional. They never count toward
     standing or percentage, and no reminders are sent. Ticking a requirement
     Required takes it out of this list;
   - **Required Admin Hours**: admin-hours categories and the hours required.
   - **Required Event Attendance** _(2026-12-19)_: events of chosen types or
     categories a member must check in to each period ("3 community outreach
     events a year"). See
     [Event Attendance Requirements](#event-attendance-requirements-2026-12-19)
     below.
3. Save.

![A new compliance profile being filled in: Priority 10 with the amber warning that Line Officers also has priority 10 and which profile grades a member who matches both, and the Required and Optional requirement lists with one ticked in each](./images/08-124-profile-priority-tie-warning.png)

How a profile grades the members it matches:

- **The required requirements you tick are the whole list.** A profile with
  none ticked grades its members against nothing, so they read **Not
  applicable** and are left out of the department's percentage. It does not
  fall back to every requirement.
- **A profile with no required list at all grades everything but its optional
  requirements.** Only a profile created through the API can be in this state;
  its card reads **Required: all except optional**. Since 2026-11-21, saving
  such a profile from this screen keeps it that way. Before, an unrelated
  save switched it to grading nothing.
- **Optional requirements never grade.** They appear on the member's training
  page under **Optional** and nowhere in the standing, the percentage, the
  reports or the compliance emails. A requirement in both lists is required.
- **Threshold overrides work on their own.** A profile whose only change is a
  stricter or gentler threshold still applies it.

**Clearing a field and saving clears it.** This applies to the report
recipients, the reminder days, a profile's description, its threshold
overrides, and its membership-type and requirement choices.

> **Requirements are picked by name, and names can repeat.** A department
> running the same requirement under several programs has several entries with
> the same name, and the picker shows only the name. Rename the duplicates if
> it matters which one a profile uses.

![The Profiles tab: each profile with the groups it targets and the requirements it demands](./images/08-70-compliance-profiles.png)

### Event Attendance Requirements _(2026-12-19)_

<!-- video: 8gr-event-attendance-requirements-vertical.mp4 -->
<!-- /video -->

**Who can do this:** officers with **settings.manage** or **compliance.manage**.

A compliance profile can require its members to attend a number of events of
chosen types each period: "3 community outreach events a year", or "1 fundraiser
a quarter". The requirement is its own item. It does not change the member's
training compliance percentage or colour.

**To set one up:**

1. On the **Profiles** tab, select **Add Profile**, or **Edit** on the profile
   for the members who owe it.
2. Under **Required Event Attendance**, select **Add event attendance
   requirement**.
3. Fill in:
   - **Name**: what members will see, for example "Community outreach". Each
     requirement on a profile needs its own name;
   - **Events**: how many, from 1 to 1000;
   - **Period**: **Per year**, **Per half year**, **Per quarter** or **Per
     month**;
   - **Periods start on**: a month and a day from 1 to 28. A fiscal year
     starting July 1 gives periods of July 1 to June 30;
   - **Members who join during a period**: **Scale by the time left in the
     period** (the default: a member who joins with half the year left owes
     half the count, rounded up), **A fixed percentage of the count** (then
     type the **Percentage owed**, 1 to 100), or **No reduction: the full
     count**. A member who owes anything owes at least one event;
   - **Events that count**: tick any of the event types, and any of the
     department's custom event categories (marked "(category)"). At least one
     is needed. A category the department has since removed shows as
     "(retired)" so you can untick it;
   - **Email quarterly reminders**: off unless you tick it. See below.
4. Select **Create Profile** or **Update Profile**.

The profile's card then lists each one under **Required Event Attendance**, for
example "Community outreach: 3 events / year", with ", quarterly reminders"
when they are on. A profile can hold up to 20. The trash button beside one
removes it when you save.

![Edit Profile with Required Event Attendance filled in: Community outreach, 3 events per year from January 1, scaled by the time left in the period, Public Education ticked and Email quarterly reminders ticked. The profile's card below carries the green tag Community outreach: 3 events / year, quarterly reminders](./images/08-207-event-attendance-requirement-editor.png)

**What counts.** A member's validated check-in counts: they checked in, or an
officer recorded their check-in, at an event of a ticked type or category that
was not cancelled, is not a draft, and started inside the period on the
department's calendar. An RSVP alone does not count. Time worked on a community
outreach signup sheet counts through the event the sheet staffs. Each event
counts once.

**Which members owe it.** The members the profile applies to, chosen the same
way as for admin hours: the profile that grades the member's training when it
sets event requirements, otherwise the first matching profile that does. A
member who joined after a period ended owes nothing in it.

**What a member sees.** Their profile page has an **Event Attendance
Requirements** card: each requirement with "2 of 3 events", a progress bar, the
period's dates and a status: **Complete**, **In progress**, **Not met** (the
period is over) or **Not required**. A reduced target adds "Reduced from 3
because you joined during the period." **Events that counted** opens the list,
each event linked. The card shows only when a requirement applies. If it could
not be loaded it says so, with **Try again**. Officers with **View compliance
records** or **Manage compliance records** see the same card on any member's
profile. Other members cannot.

![A member's Event Attendance Requirements card: Community outreach at 2 of 3 events with an amber bar, the period's dates and In progress, and Events that counted (2) open on two linked events](./images/08-208-member-event-attendance-card.png)

**Quarterly reminders.** With **Email quarterly reminders** ticked, in the
first week of each quarter each member who owes the requirement and has not
met it yet gets one email: their count, how many are left, when the period
ends, the events that counted, and a **See my progress** link to their
profile. A member owing several requirements gets one email listing them. A
member who has met it, or owes nothing, gets none. Quarters start on the
requirement's own start month and day, so a year starting July 1 is reminded
in the first week of July, October, January and April. The emails go out daily
at about 09:20 during that week, at most once per member and quarter; a failed
send is tried again the next day. A box ticked partway through a quarter waits
for the next one. Unless the department made it required, a member turns
off **Event attendance requirement reminders** under **My Account →
Notifications → Emails you can turn off**; a required one is listed under
**Always emailed to you** instead.

**In reports and annual reviews.** The **Event Attendance Requirements** report
on **Administration > Reports** lists each member's count against target, period
by period (see [Available Report Types](#available-report-types)). Evaluation
forms can use the same figures, **Event attendance requirements** and **Event
attendance requirements met** (see
[Member Performance Evaluations](./02-training.md#member-performance-evaluations)).

### Automated Reporting

On **Auto Reports**:

1. Set the **report frequency**: **Disabled**, **Monthly**, **Quarterly** or
   **Yearly**.
2. Add the **email recipients**.
3. Set the **day of the month** the report is produced.

### Generating Reports On-Demand

On **Report History**, the form takes a **type** (monthly or yearly), a
**year**, a **month** and an **Email report** switch. A field for extra
recipients appears once the switch is on. Generated reports are listed beneath
it with their period, when they were produced, how long it took, and the
headline compliance figure.

If **Email report** is on and the email does not go out, the report is still
saved and listed, and the message reads _"Report generated, but it was not
emailed. Check the recipients and the email settings."_ Fix the cause, then
select the send icon (**Email report**) on the report's row to send it. If the
report is refused, the message gives the reason. If the server fails, it reads
_"Could not generate the report: the server hit a problem on its end."_ and
asks you to try again.

![Generating a compliance report, and the history it lands in](./images/08-71-compliance-report-history.png)

> **What a monthly report counts.** Training hours, admin hours, exercises,
> course evaluations and record completeness are the month's. Each member's
> standing is the one the compliance screen would have shown on the month's
> last day, counting only training finished by then. So for an annual
> requirement it is the progress made so far that year, and a member who met it
> in March is still compliant in July. A month still in progress is graded as of
> today. ISO readiness stays a figure for the whole year.
>
> _(2026-12-01)_ Admin hours in the annual and monthly reports, and in the
> compliance officer's contributed-hours view, now start and end at your
> department's midnight, as every other admin-hours figure does. Before, they
> used UTC days, so a session started late on December 31 could count in the
> next year's report while the member's own card counted it in the old year.
> The view's per-category breakdown also counts current members only now,
> like its total, so the categories add up to the total above them.

> **0% compliant is not necessarily a fault.** With the compliant threshold at
> 100% (the default), a member missing one requirement counts as
> non-compliant. A department that has not adjusted its thresholds or built
> profiles may read 0%. The **At Risk** band separates "nearly there" from
> "nowhere near".

---

## Medical Screening and Equipment Checks

These have their own guides. This section says where to look.

### Medical Screening

The **Medical Screening** module (an Additional Module, off by default) tracks
physicals, medical clearances, drug screening, vision and hearing tests,
fitness assessments and psychological evaluations for members and applicants.
Turn it on in **Settings → Modules → Additional Modules**. It appears under
**Administration > Members > Medical Screening** for officers with
**medical_screening.view** ("View member medical screenings"); recording and
setting requirements needs **medical_screening.manage**. _(2026-11-04)_ A
record's provider, result summary and notes are shown only with
**medical_screening.view_details** ("View the clinical detail of medical
screenings (provider, results, notes)") or **medical_screening.manage**; the
upgrade gave it to every position that already held the view permission.

![Medical Screening page showing the configured requirements](./images/08-21-medical-screening.png)

![Screening record form with member, requirement and result fields](./images/08-22-screening-record-form.png)

![The medical-screening Compliance tab: the 60-day list, soonest first, under the 30-day count](./images/08-68-compliance-dashboard.png)

> **Who is graded, and until when.** _(2026-11-04)_ A requirement's **Applies
> to Positions** limits it to members who hold one of the positions listed, and
> its **Grace Period** keeps a member compliant that many days after a
> screening falls due. A screening record counts only toward the requirement it
> is linked to. See
> [Medical Screening → Grace Period](./13-medical-screening.md#grace-period).

Full instructions:

- [Creating Requirements](./13-medical-screening.md#creating-requirements)
- [Recording a Screening](./13-medical-screening.md#recording-a-screening),
  including the appointment time, the calendar invite and the day-before
  reminder _(2026-12-05)_
- [The Physicals Page](./13-medical-screening.md#the-physicals-page)
- [Compliance Dashboard](./13-medical-screening.md#compliance-dashboard)

### Equipment check templates

Equipment checklists are built and managed in Inventory. The template builder
has a **preview** that draws the check form inside a phone frame, the way a crew
will see it. Its inputs work, so you can walk through the form, but nothing is
submitted. On a wide screen the preview sits beside the builder under **What the
crew sees**, with a **Before publishing** tab listing what still stops the
template being published. On a narrower screen, **Preview** is in the **Tools**
menu.

![The template builder's Preview: the check form drawn inside a phone frame, as a crew would see it](./images/08-73-template-builder-preview.png)

**Check Reports** (equipment check results) needs **inventory.check_view**
("View equipment check templates and results") and the Inventory module, and
shows results once at least one check has been submitted.

Full instructions:
[Inventory → Equipment Checklists](./05-inventory.md#equipment-checklists).

---

## Realistic Example: Generating the Annual Training Summary Report

This example shows the year-end training figures many departments give their
board, insurer or state fire marshal's office.

### Background

**Chief Barbara Owens** of **Pinecrest Volunteer Fire Company** needs the 2025
training figures for the January board meeting and for the county fire
coordinator. She needs each member's training hours, who met the department's
training requirements, which certifications are about to expire, and a file she
can send to the county.

---

### Step 1: Generating the Report

Chief Owens opens **Administration > Reports**.

1. She selects the **Training** filter.
2. She sets the reporting period to **Last Year** (January 1 – December 31,
   2025).
3. On the **Annual Training Report** card she selects **Generate Report**.

The report opens on screen.

---

### Step 2: Understanding the Report Output

At the top are four totals: **Total Hours**, **Avg Hours/Member**,
**Completions** and **Calls Responded**. Below them is one row per active
member. Training hours count completed training records only, and the shift
columns count approved shift reports only _(2026-11-28)_:

| Member        | Rank         | Training Hours | Courses Completed | Shift Hours | Shifts Completed | Calls Responded | Leave                               | Avg Rating |
| ------------- | ------------ | -------------- | ----------------- | ----------- | ---------------- | --------------- | ----------------------------------- | ---------- |
| Adams, John   | Captain      | 78.5           | 9                 | 412         | 34               | 88              | -                                   | 4.6        |
| Brooks, Sarah | Lieutenant   | 64.0           | 7                 | 380         | 31               | 75              | -                                   | 4.4        |
| Evans, Tom    | Probationary | 88.0           | 11                | 210         | 18               | 40              | -                                   | 3.9        |
| Foster, Amy   | Firefighter  | 28.0           | 3                 | 150         | 12               | 22              | -                                   | 4.1        |
| Grant, Lee    | Firefighter  | 9.0            | 2                 | 24          | 2                | 5               | 9 months, Jul 1, 2024 – Sep 1, 2025 | 4.2        |
| Harris, Ken   | Firefighter  | 31.0           | 4                 | 175         | 15               | 30              | -                                   | 4.0        |
| ...           | ...          | ...            | ...               | ...         | ...              | ...             | ...                                 | ...        |

**The Leave column** _(2026-11-14)_ explains a short year. It lists each leave
of absence that touches the period and how many of the period's months leave
excused, counted by the department's **Months on leave** rule (see
[Training > Months on leave](./02-training.md#months-on-leave-the-department-rule-2026-11-02))
and only up to today, so leave booked for later in the year is listed but not
yet counted. A leave an officer marked as keeping training requirements in
force reads "(requirements stayed in force)" and adds no months. The CSV has
**Months on Leave** and **Leave Periods** columns. The leave's reason and type
are never on the report. Grant's 9 hours are hours he trained during his leave;
they still count.

This report counts hours and activity. It does not say who met each
requirement. For that, she checks two more places:

- **The Training dashboard and the
  [compliance matrix](./02-training.md#compliance-matrix)** show each member's
  standing against the department's requirements, including leaves of absence
  and waivers. She sees that Foster and Harris are short of the 36-hour annual
  minimum.
- **The Certification Expiration report** lists every certification and flags
  the ones expiring soon. She sees that Brooks's CPR certification expires in
  March.

---

### Step 3: Exporting for the County

On the Annual Training Report she selects **CSV**. The download opens in Excel
or Google Sheets with the same columns as the screen, ready to attach to the
county's submission. _(2026-12-09)_ If she wants to total the hours herself,
**Excel** gives her the same columns with the hours already as numbers.
**PDF** gives her a copy for the board packet.

---

### Step 4: Following Up

1. **Foster and Harris**: she sends a department message (**Administration >
   Forms & Comms > Department Messages**) reminding them of the minimum and asking them to
   plan make-up training in the first quarter.
2. **Brooks**: she notes to follow up in February about CPR renewal.
3. She saves the Annual Training Report as a **saved report** with the period
   **Previous year**, so next January it runs with one select.

> **Tip.** Check the compliance matrix every quarter, not just at year end.
> Members who are behind at the six-month mark still have time to catch up.

---

## Realistic Example: First-Time Department Setup

This example follows a new department from the installation wizard to ready to
use.

### Background

**IT Manager Steve Park** is setting up The Logbook for **Valley Creek Fire
Protection District**: 45 members, 2 stations, 5 apparatus, and a combination
career and volunteer model.

---

### Step 1: Department Profile

Steve runs the installation wizard. In step 1 he enters:

| Field                | Value                                         |
| -------------------- | --------------------------------------------- |
| **Department Name**  | Valley Creek Fire Protection District         |
| **Department Type**  | Fire/EMS Combined                             |
| **FDID**             | 29-4521                                       |
| **State ID**         | MO-VCFPD                                      |
| **Timezone**         | America/Chicago                               |
| **Phone**            | (555) 867-5309                                |
| **Email**            | admin@valleycreekfire.org                     |
| **Physical Address** | 100 Fire Station Road, Valley Creek, MO 63001 |

He turns on automatic member numbering before going further, so his own account
gets a number. In step 2 he creates his administrator account, which holds the
**IT Manager** position (full access). After the wizard he signs in and uploads
the department logo (a 512×512 PNG) in **Organization Settings**.

---

### Step 2: Configure Roles

Steve reviews the built-in positions in **Role Management**:

- **Chief**: confirms it already has **settings.manage**, because the Chief
  wants to reach the settings directly.
- **Training Officer**: confirms it can manage training.
- **Quartermaster**: confirms it can manage inventory, and adds
  **apparatus.manage** because in this district the quartermaster also looks
  after the apparatus.
- **Secretary**: confirms it can manage events and elections.
- **Member**: checks the everyday permissions every member gets.

---

### Step 3: Import Members

Rather than adding 45 members one at a time, Steve uses the spreadsheet import:

1. He downloads the template.
2. He fills it in from the district's existing spreadsheet. Only `firstName`,
   `lastName` and `email` are required, so he keeps the columns he has data for
   and deletes the rest:

```csv
firstName,lastName,email,username,primaryPhone,rank,station,membershipNumber,joinDate
John,Adams,jadams@email.com,jadams,(555)111-0001,Captain,Station 1,VCF-001,2008-06-15
Sarah,Brooks,sbrooks@email.com,sbrooks,(555)111-0002,Lieutenant,Station 1,VCF-002,2012-03-20
David,Carter,dcarter@email.com,dcarter,(555)111-0003,Firefighter,Station 1,VCF-003,2018-09-01
...
```

3. He uploads it. It is accepted, with a note listing the optional columns he
   left out.
4. He checks the preview of the first five rows, then confirms the import.
5. One row fails: a mistyped email turned out to match another member's. The
   results name the row number. Steve fixes that row and uploads it on its own.
6. He ticks **Send welcome emails now**, which is **off** by default for an
   import. All 45 members are emailed a temporary password as their record is
   created. Left off, the roster loads quietly and he would set passwords later
   with **Reset Password** in Member Management. If email is not set up yet, the
   box is unavailable and says so: a welcome email that cannot be sent would
   leave 45 accounts with passwords nobody knows. **Add Member** likewise
   requires **Set initial password** when email is off.

> **Tip.** Steve leaves `membershipNumber` blank for three new recruits who have
> no number yet; The Logbook gives them one. He also deletes the `role` column:
> the district's role names do not match the positions he set up, and a name
> that does not match fails the row.

---

### Step 4: Check the Modules

Steve opens **Organization Settings → Modules**:

| Module                   | Group      | Action                                               |
| ------------------------ | ---------- | ---------------------------------------------------- |
| Training & Certification | Standard   | Leaves on (the state requires training records)      |
| Facilities Management    | Standard   | Leaves on (2 stations to manage)                     |
| Prospective Members      | Standard   | Leaves on (active recruiting)                        |
| Incidents & Reports      | Additional | Leaves off (the county's own system holds incidents) |
| HR & Payroll             | Additional | Leaves off (county HR handles it)                    |
| Grants & Fundraising     | Additional | Leaves off for now                                   |

He selects **Mark as reviewed** on the **Review Enabled Modules** step of the
Department Setup Checklist. Turning a module on or off changes the menus
straight away.

---

### Step 5: Stations and Apparatus

He entered both stations and the fleet in the wizard (steps 5 and 6). He checks
them in **Facilities** and **Apparatus**:

| Station        | Address               |
| -------------- | --------------------- |
| Station 1 (HQ) | 100 Fire Station Road |
| Station 2      | 2850 Valley Pike      |

| Unit     | Type    | Year | Make/Model       | Station   |
| -------- | ------- | ---- | ---------------- | --------- |
| Engine 1 | Engine  | 2020 | Pierce Enforcer  | Station 1 |
| Engine 2 | Engine  | 2015 | Pierce Saber     | Station 2 |
| Ladder 1 | Ladder  | 2018 | Pierce Ascendant | Station 1 |
| Rescue 1 | Rescue  | 2021 | Horton 623       | Station 1 |
| Chief 1  | Command | 2023 | Ford Explorer    | Station 1 |

---

### Step 6: Set Up Training Requirements

With the Training Officer, Steve adds the state's training requirements in
Training Administration (see [Training](./02-training.md)):

| Requirement                | What it asks for        | How often           |
| -------------------------- | ----------------------- | ------------------- |
| Annual Training Minimum    | 36 hours                | Every calendar year |
| Probationary Training      | 72 hours                | Every calendar year |
| SCBA Fit Test              | A current certification | Every year          |
| CPR/AED Certification      | A current certification | Every two years     |
| Hazmat Awareness Refresher | A completed course      | Every calendar year |

---

### Step 7: Verify and Go Live

Steve works through the rest of the checklist:

- **Notifications**: he opens the **Notification Rules** tab of
  Notifications. Every notification already goes out with its built-in
  settings, and a rule only switches one off, so he adds none.
- **Email**: he sets up the department's email in **Settings → Email**,
  selects **Test Connection**, then sends himself a test from Email Templates.
- **Shift templates**: in **Scheduling Administration → Planning → Templates** he builds
  the templates for the 24/48 rotation.
- **Documents**: he checks the folders and adds "Mutual Aid Agreements" and
  "Budget".

The checklist reads **All done**. Steve finished in one afternoon; the
spreadsheet import did most of the data entry.

> **Tip.** The Department Setup Checklist stays available. Come back to it
> whenever the department's needs change.

---

## Troubleshooting

| Problem                                                                                                                                                                                        | What to do                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cannot open Organization Settings                                                                                                                                                              | You need **settings.manage**. Only the IT Manager and some officer positions have it by default                                                                                                                                                                                    |
| The Administration section is missing from the menu                                                                                                                                            | None of your positions gives an administration permission. Ask your IT Manager                                                                                                                                                                                                     |
| A module will not turn on or off                                                                                                                                                               | Refresh the page and try again, and read any message that appears                                                                                                                                                                                                                  |
| A module's pages are missing                                                                                                                                                                   | Turn the module on in **Settings → Modules**. Check both **Standard Modules** and **Additional Modules**                                                                                                                                                                           |
| A report shows no data                                                                                                                                                                         | Check that the reporting period covers the dates you want. Some reports need records to exist first (training records, event attendance)                                                                                                                                           |
| A report's figures do not match the Training dashboard                                                                                                                                         | **Program Requirement Progress** and the summary's **Program Progress by Requirement** tab measure training-program progress, not compliance. Use the Training dashboard for compliance                                                                                            |
| The Reports menu is missing                                                                                                                                                                    | You need **reports.view**, and the **Reports & Analytics** module must be on                                                                                                                                                                                                       |
| Cannot assign a position to a member                                                                                                                                                           | You need permission to manage members, and you cannot give a position that carries more access than you hold                                                                                                                                                                       |
| A role change is refused                                                                                                                                                                       | The message names the reason. You cannot edit a position holding access you do not have, or remove the last position that can manage members                                                                                                                                       |
| Email Templates is missing                                                                                                                                                                     | It is under **Administration > Forms & Comms > Email Templates** and needs **settings.manage** or **organization.update_settings**                                                                                                                                                 |
| **Send Test to Me** fails                                                                                                                                                                      | The department's email settings are missing or wrong. The message gives the reason. Check **Settings → Email** and use **Test Connection**                                                                                                                                         |
| Emails stopped going out                                                                                                                                                                       | **First check Settings → Email** for a section that is turned on but incomplete: when turned on, it is the only route email takes. Complete it or turn it off. For Gmail or Microsoft 365, choose that platform, enter an app password, and select **Test Connection**             |
| Emailed links open "localhost" or will not load                                                                                                                                                | Check the [email link address](#the-email-link-address)                                                                                                                                                                                                                            |
| The Error Monitor shows many errors                                                                                                                                                            | Some are routine. Look for repeats (the occurrence count) and for **Server** and **Scheduled task** rows first                                                                                                                                                                     |
| A scheduled task did not run                                                                                                                                                                   | Daily, weekly and monthly tasks run at their set time on the department's clock, not at restart; check the department's **Timezone**. See [Scheduled Tasks](#scheduled-tasks). Look for a **Scheduled task** row on the Error Monitor                                              |
| A red banner says "The last backup failed" or "No backup has run for two days"                                                                                                                 | The nightly backup failed, its restore drill could not load it, or the backup service stopped. Ask whoever runs the server to read `docker compose logs backup` and check `docker compose ps backup`. The banner clears after the next successful run _(2026-12-13)_               |
| The public portal returns nothing                                                                                                                                                              | Check all three: the portal is enabled, a key has been created and is not revoked, and the fields are turned on under **Data Control**                                                                                                                                             |
| A compliance report fails                                                                                                                                                                      | Read the error in the report list. Save the thresholds once first; for an emailed report, check the email settings                                                                                                                                                                 |
| Compliance profiles cannot be created                                                                                                                                                          | Save the compliance thresholds once first                                                                                                                                                                                                                                          |
| Saving the compliance thresholds is refused with a message naming a profile ("…the _name_ profile would grade at-risk from 90% but compliant from 85%. Change that profile's override first.") | That profile overrides only one of the two thresholds and takes the other from the department, so your change would put its at-risk threshold above its compliant one. Change the profile's override on the **Profiles** tab first, then save the thresholds again. _(2026-12-10)_ |
| Medical Screening is missing                                                                                                                                                                   | Turn it on in **Settings → Modules → Additional Modules**. You need **medical_screening.view**                                                                                                                                                                                     |
| Equipment Check Reports are missing                                                                                                                                                            | You need **inventory.check_view** ("View equipment check templates and results") and the Inventory module. At least one check must have been submitted                                                                                                                             |
| A dialog will not close                                                                                                                                                                        | Dialogs close with **Escape** or their close button (✕), not by selecting outside them. This stops a stray tap from throwing away what you typed                                                                                                                                   |
| Times show in the wrong timezone                                                                                                                                                               | Check **Settings → Organization → Profile → Timezone**                                                                                                                                                                                                                             |
| A scheduling admin bookmark shows **Page not found**                                                                                                                                           | Scheduling setup pages are under **Administration > Scheduling Administration**. Open them from there and update the bookmark                                                                                                                                                      |

---

## If You Learned an Older Version

If you are following older notes, an older recording or an SOP, these things
have moved, been renamed or work differently.

### Renamed or moved

- **Finance, Grants & Fundraising, Short Links and Legal Documents** are in the
  **Administration** part of the menu _(2026-12-30)_. Finance setup and approvals are
  under **Finance Administration**; Short Links is under **Forms & Comms**; Legal
  Documents is under **Organization Settings**. The pages' addresses did not change.
- **Integrations** is under **Organization Settings**, not **Forms & Comms**
  _(2027-01-02)_. The page's address did not change.
- **Contact Visibility and Membership IDs** are under **Members →
  Administration → Settings**, not Organization Settings. Old links still arrive
  at them.
- **Scheduling setup**: settings, templates, patterns, reports, platoons and
  qualifications) is under **Administration → Scheduling Administration**. Old addresses
  for those pages show **Page not found**. Open them from the menu
  and update the link.
- **"Analytics"** in Organization Settings is **QR Code Analytics**. It shows
  QR check-in figures only.
- **Email platform buttons:** **Self-Hosted SMTP** is **SMTP (any provider)**,
  and **Other** is **Not configured**. Older pictures show the old names.
- **Report names:** _Compliance Status_ is **Program Requirement Progress**;
  _Training Summary_ is **Training & Program Progress Summary**. Columns read
  **Days Left** (not Days Until) and **Open Work Orders** (not Open WOs).
- **Legal documents:** the button is **Publish** (not Publish to members).
- **Department messages:** the "Persistent" option reads **Keep in inbox after
  it is read**.
- **User Settings** is **My Account**. The phone bottom bar's **Settings** tab
  opens My Account, not Organization Settings.
- **Dashboard:** the seven-day list is **Next 30 Days**, and its button is
  **All Shifts** (not Full Schedule). The old dashboard Notifications panel
  (per-card ✕ and Clear All) is now **My Updates**; mark notifications read in
  the inbox.
- **Inventory and Scheduling hubs:** their Settings tab is **Headline
  Metrics**.
- **Testing Home** is the **Testing Checklist** module, off by default.

### Works differently now

- **Print / PDF is now PDF** _(2026-11-15)_. It downloads a PDF built by the
  server, with page numbers and a header on every page, instead of opening
  the browser's print window. Both downloads are recorded in the audit log.
- **Every email template uses the current design, including ones your
  department edited.** Earlier wording is in each template's **Previous version**
  panel. There is no **CSS Styles** box. If anyone pressed **Reset** expecting to
  "adopt" the design, the old wording is still in that panel.
- **Footers come from one library.** The line "Please do not reply to this
  email." was removed from saved footers; replies go to the department's own
  contact email. "A copy has been placed in your member file" and "Please retain
  this email for your records" are in the notices that need them or the
  **Official notice** footer. **Closes with** now adds the footer even to a
  message without the footer variable; check templates you rewrote.
- **Store emails** have their own templates; a cancellation is recorded in
  Message History separately from other status changes.
- **Reports were removed from everyday member positions.** If your department
  meant its members to have Reports, add **reports.view** back on the positions
  screen.
- **Several built-in grants moved.** Upgrades took **compliance.view** off the
  Member position; **notifications.view** off the basic member and junior-rank
  positions; and **facilities.view** off ordinary members and then operational
  officers (line officers lose Facilities unless you add it back). New:
  **training.configure** (the training member-visibility panel only; every other
  training setting still needs permission to manage training) and
  **users.view_consents** for the Historian, PIO, Community Outreach Manager,
  Chief and President (the photo-use consent list).
  Nothing re-adds the removed grants. Administrative members no longer have a
  rank; see [Membership Management](./01-membership.md#member-class-and-member-status).
- **The members screening metric and the screening rows of the attention list
  need medical_screening.view.** Officers without it see **unknown** for the
  metric.
- **Settings that did nothing were removed:** Public Portal **Allowed Origins**
  and **Caching**, the Elections **Defaults** section, and the Scheduling
  **Require assignment confirmation** switch.
- **Public Portal changes need settings.manage.** In older versions any signed-in
  member could create or revoke portal keys and change which member fields were
  shared. If your department used the portal then, review **Access Logs** and the
  key list.
- **The department timezone is used everywhere**: emails, PDFs, exports and
  "today". Check the setting once.
- **An email section that is turned on but cannot send is refused.** If your
  department's email went quiet in an older version, an incomplete section may
  have been the cause; complete it or turn it off.
- **Departments using Cloudflare** could not send ballot emails in older
  versions; they now send.
- **The Send Log shows each member their own deliveries**, not the whole
  department's.
- **My Admin Hours** showed department-wide totals to admin-hours managers in
  older versions. It always shows your own hours now.
- **Testing Checklist marks kept in the browser** by very old versions were
  never brought into the server. Export a run in progress before upgrading from
  such a version.

### Things to check if your department has used The Logbook for a while

- **Re-export any event attendance file you kept** from an older version. Names
  with a comma ("Smith, John") split across two columns.
- **IP Security exceptions approved in older versions** may have lost a shorter
  duration or the notes. Check what was stored.
- **Monthly compliance reports generated before October 4, 2026** hold the whole
  year's figures under the month's name.
- **Program Progress by Requirement** percentages may have risen where you use
  catch-up periods, because members a requirement does not apply to are left
  out.
- **A saved report scheduled before the Saved reports page existed** sends its
  first email on its next scheduled date.
- **Pictures of right-aligned tables, email previews and settings screens** in
  your own training materials may show older layouts.

---

**Previous:** [Documents & Forms](./07-documents-forms.md) | **Next:** [Skills Testing & Psychomotor Evaluations](./09-skills-testing.md)
