# Script 3: IT Manager / System Admin — Complete Platform Guide

**Video Type:** Role-Based Guide (Long-Form)
**Estimated Length:** 40–45 minutes
**Target Audience:** IT Managers, System Owners, technically responsible personnel
**Role:** IT Manager (wildcard `*` permission — full system access)
**Chapters:** 11 (each designed as a standalone clip)

---

## CHAPTER 1: Introduction — The IT Manager Role (0:00 – 2:00)

### HOOK (0:00 – 0:30)

**[SCREEN: Dashboard with the full sidebar expanded showing every module.
Quick cuts of: Settings page, Role Management, Member Admin, Integrations,
IP Security, Platform Analytics.]**

> "The IT Manager is the most powerful role in The Logbook. You have the wildcard
> permission — full access to everything. Every module, every setting, every
> member's data. That's a lot of responsibility, and in this video, I'm going to
> show you exactly how to wield it."

### WHAT WE'LL COVER (0:30 – 2:00)

> "This is the complete IT Manager guide. We'll cover:"

**[CALLOUT: Numbered chapter list appearing on screen]**

> "System settings and organization configuration. User management — adding
> members, bulk import, and account administration. Position and permission
> management. Security settings — two-factor authentication, IP restrictions,
> session policies. Module configuration and feature flags. Integrations with
> external services. Monitoring, analytics, and error tracking. Backup and
> maintenance routines. Privacy, records retention, and member data rights. And
> common admin tasks you'll do regularly."

> "Even if you're not the 'IT person,' if you've been handed the System Owner
> account, this is your video. Let's dive in."

**[TRANSITION: Cut to dashboard]**

---

## CHAPTER 2: Organization Settings (2:00 – 5:00)

### ACCESSING SETTINGS (2:00 – 2:30)

**[SCREEN: Click "Settings" in the sidebar. The Settings page loads.]**

> "Let's start with the nerve center — Organization Settings. Click Settings in
> the sidebar. This is where you control everything about how the platform
> behaves."

### GENERAL SETTINGS (2:30 – 3:30)

**[SCREEN: Show the General settings tab/section.]**

> "**General settings** let you update everything you entered during onboarding —
> department name, address, contact info, timezone, and logo. The department's
> website sits with the phone and email under Contact."

**[SCREEN: Show editing the organization name, then scrolling through fields]**

> "The timezone setting is especially important. If this is wrong, every event
> time, every shift schedule, every deadline will display incorrectly for your
> members. Make sure it matches your department's physical location."

> "And it's the department's calendar, not just its clock. Expiry and overdue
> checks, compliance grading, alert timing, and the times printed in emails,
> PDFs and CSV exports all follow it. The server's own clock and the `TZ`
> variable in your environment file don't."

**[CALLOUT: "Settings → General → Profile → Timezone — verify this is correct"]**

### MODULE TOGGLES (3:30 – 4:30)

> "From the settings page, you can also enable or disable modules after
> onboarding. Maybe your department just started using the platform and you want
> to introduce modules gradually — start with Members and Events, then add
> Training and Scheduling a month later."

**[SCREEN: Show module toggle switches]**

> "Disabling a module hides it from the sidebar and restricts access, but it
> doesn't delete any data. If you turn Scheduling off and back on three months
> later, all your previous schedules are still there."

**[CALLOUT: "Disabling a module hides it — data is preserved"]**

**[SCREEN: Settings → Modules → Additional Modules, with History switched on]**

> "Some modules are opt-in, under **Additional Modules**. One worth knowing is
> **History**, added in November 2026 — the department's archive of past
> members, the Honor Roll, and published records. It's off until you switch it
> on, and a History record keeps its own copy of a person's details, so it
> isn't touched when you anonymize a member's account. We'll come back to that
> in the privacy chapter."

### BRANDING & APPEARANCE (4:30 – 5:00)

> "Branding is your logo. Upload it under General, Profile — a PNG or JPEG, up
> to five megabytes; SVG is refused — and it's used on the sign-in page, at the
> top of every email, and as the installed app's icon. **Remove logo** takes it
> off again."

**[SCREEN: Show uploading a logo, then My Account → Appearance]**

> "There's no department colour scheme to set. The platform supports light
> mode, dark mode, system-matched, and a high-contrast mode for accessibility,
> and each member picks their own under My Account, Appearance."

### WHERE THE REST OF THE SETTINGS LIVE (ADDED 2026-09-12)

**[SCREEN: Settings → General → Profile, scrolled to Navigation Layout]**

> "Two things are worth knowing before you go hunting for a setting that isn't
> on this screen."

> "**Navigation Layout** is here, under Profile. Top bar or left sidebar, and
> it applies to the **whole department** — there's no per-member override.
> That's newer than it looks; until September eleventh the choice only ever
> reached the browser that made it."

> "With the top bar, groups that don't fit the screen move, in order, into a
> **More** menu at the right-hand end — so on a laptop, some of your menu lives
> under More."

**[SCREEN: Members → Administration → Settings, the five-section strip visible]**

> "And five settings that used to be scattered are now one screen at
> **Members, Administration, Settings** — contact visibility, membership ID
> numbering, the operational rank ladder, the membership tier ladder, and EVOC
> levels. Each one is its own address, so you can send an officer straight to
> the one they need. Membership ID numbering takes your own pattern now — year,
> prefix, running number — and can restart every calendar or fiscal year."

**[CALLOUT: "Five sections, five different permissions — check before you
delegate"]**

> "One trap if you're delegating. Getting **onto** that screen takes the
> members-management grant, but that grant doesn't save every section. Contact
> visibility and membership IDs want a settings grant, and **EVOC levels want
> the apparatus grant**, because those levels belong to Apparatus and moving
> the page deliberately didn't widen that. Hand somebody `members.manage` alone
> and they can open all five and successfully save two."

> "The old addresses for contact visibility and membership IDs redirect, so
> anything you've got bookmarked still lands."

**[TRANSITION: Smooth cut to user management]**

---

## CHAPTER 3: Member Management & Bulk Import (5:00 – 10:00)

### ADDING MEMBERS ONE AT A TIME (5:00 – 6:30)

**[SCREEN: Navigate to Members in the sidebar. Click "Add Member."]**

> "The first real task after setup is getting your roster into the system. There
> are two approaches — individual entry and bulk import."

> "For individual entry, click 'Add Member.' The required fields are marked:
> first and last name, home address, primary phone, email, and one emergency
> contact — plus a membership number, unless your department numbers members
> automatically. Position and rank are optional here — Firefighter, Captain,
> Secretary, whatever applies."

**[SCREEN: Fill in a sample member form. Show the required markers, then the
position dropdown.]**

> "The more data you enter now, the less back-and-forth you'll have later."

**[SCREEN: The Account Password card — "Set initial password" unticked. Save the
member. Show the success confirmation.]**

> "When you save, the system emails a temporary password — if email is
> configured. If it isn't, the form makes you set an initial password yourself,
> so nobody ends up with an account they can't sign in to."

### BULK IMPORT VIA CSV (6:30 – 8:30)

**[SCREEN: Navigate to Members → Import Members]**

> "For departments with more than a handful of members, the CSV import is the
> way to go. Click 'Import Members' to open the bulk import tool."

**[SCREEN: Show the import page with the template download option.]**

> "First, download the CSV template. This gives you the exact column headers the
> system expects."

**[SCREEN: Click to download the template. Open it in a spreadsheet
application briefly to show the columns.]**

> "The template has columns for name, email, membership number, address, phone,
> rank, role, station, platoon, and two emergency contacts — plus **memberClass**
> and **memberStatus**, because a member's standing is two separate questions
> now: Operational, Administrative or Social for the class, and Probationary,
> Regular, Life, or one of your own tiers for the status. Fill
> in both for each member. Now add your department roster. A few tips:"

**[CALLOUT: Tips list]**

> "**Only three columns are required** — first name, last name, and email.
> Everything else is optional. If you don't have addresses yet, delete those
> columns and import anyway; you can fill them in later."

> "**Emails must be unique** — every member needs a different email address."

> "**Leave membership number blank** to have the system assign one — but only
> if membership ID numbers are enabled with **Auto-Generate IDs** on, in
> Members administration → Settings. Otherwise the member is imported without
> one."

> "**Role names must match** — use the exact role name from your Roles page.
> 'Firefighter,' not 'FF' or 'fire fighter.' A name that doesn't match will
> fail that row rather than import the member without a role."

> "**Emergency contacts are all-or-nothing** — if you give a name, give the
> relationship and phone too, or leave all three blank."

> "**Empty optional fields are fine** — just leave them blank, don't put 'N/A.'"

> "**Delete the example rows.** The template ships ten filled-in members, using
> your own ranks, roles and stations, so the columns explain themselves. The
> import catches its own examples and rejects those rows — but delete them
> anyway."

**[SCREEN: Show uploading the completed CSV file]**

> "Upload your CSV and **every row is checked before a single member is
> created.** That ordering is the whole point. It used to validate inside the
> import loop, so row twenty-one's bad date surfaced after rows one through twenty
> had already been created — and then you're fighting duplicates on the
> re-upload."

**[SCREEN: Show the review step — a summary bar and the rejected-rows table,
one row carrying three separate reasons]**

> "Rows that pass import. Rows that fail are reported and skipped. And each bad
> row tells you **everything** wrong with it at once, naming the column and the
> value — not 'invalid.' Bad date, a role matching nothing, and a duplicate email?
> All three, first time."

**[CALLOUT: "Checked up front: required fields · email shape · dates · lengths ·
username minimum · emergency contacts · roles · duplicates in-file AND against
your roster · row width"]**

> "It also checks against your existing roster, so a taken email, username or
> membership number is caught before the import runs — naming who owns it."

> "And it checks each row's width against the header. That catches the ugly one:
> an unquoted comma in a street address shifts every later column one place along,
> so a phone number lands in the email field. A shifted row is rejected, never
> guessed at."

**[SCREEN: A rejected row's columns open for editing; pick the right rank;
"Do the same for 6 other rows"; Check Corrections]**

> "You don't have to go back to the spreadsheet. Fix the value right here. If
> the same mistake is on other rows, fix them all at once. Then select Check
> Corrections, and the rows that pass join the ones ready to import. Do it
> before you import: a correction you haven't checked is left out."

**[SCREEN: The "Send welcome emails now" checkbox, unchecked, in the review step]**

> "Look at this checkbox before you confirm. Creating a member queues a
> temporary-password email immediately, and an import creates them by the dozen —
> loading a roster for testing, or from a list with stale addresses, used to put
> unrecallable mail in front of every one of them. It's **off by default** for
> imports now. Load the roster quietly, check it, then issue credentials from
> Member Management. If your email isn't set up yet, the checkbox is greyed out
> — import quietly and set passwords with **Reset Password**."

**[SCREEN: Click Import; the row counter advances; click Stop part-way]**

> "During the import you get a count, and a Stop button. Rows you didn't reach get
> listed in the error report as stopped — so that download is exactly the work
> left, and you can upload it to finish."

**[SCREEN: Click Download error report; open the CSV showing the leading
errorReason column]**

> "The error report is your rows, with any corrections you checked, and the
> reasons in the first column. It holds **only** the failures, so the corrected file can't
> collide with the members that already imported."

**[SCREEN: Show the completion summary — successful and failed counts]**

### MANAGING MEMBER ACCOUNTS (8:30 – 10:00)

**[SCREEN: Navigate to the Members Admin Hub (MembersAdminHub)]**

> "Once members are imported, the Admin Hub is your command center. It opens
> with four headline numbers and a Needs attention list, then three area cards —
> **Roster**, **Add & Import**, and **Settings** — with a strip of that area's
> pages beneath. In the roster you can see every member, filter by position,
> member class or membership status, and perform bulk actions. Search by name,
> or type a member's complete email address — part of an address no longer
> matches, because email addresses are now stored encrypted."

**[SCREEN: Show the admin hub with filters, search, and member list]**

> "Click on any member to see their full profile — personal info, position
> assignments, training records, attendance history, equipment assignments. On
> the edit page, open the **Membership** tab: **Member class** and **Membership
> status** are two controls in Department Information. That's how you record a probationary treasurer, or a
> life member who still rides. If they've stopped riding, tick **No longer
> rides** there too: they keep their ballots, and come off shift signup."

**[SCREEN: Click into a member profile. Show the detail tabs.]**

> "As IT Manager, you can also reset passwords, force 2FA enrollment, disable
> accounts, and view audit history. The audit history shows every change made to
> a member's record — who changed it, when, and what was modified."

**[SCREEN: Show the audit history tab for a member (MemberAuditHistoryPage)]**

> **Production note:** (2026-12-14) Footage of Audit History and Edit Member
> taken before this date shows a **Back to …** link above the title. Both pages
> now open under the shared Administration header: a trail starting
> "Administration > Members > Members Administration", and the title. (The small
> ADMINISTRATION label was removed on 2026-12-27.) Re-record the shot if the top of the
> page is in frame; the narration is unaffected.

**[CALLOUT: "Audit trail is HIPAA-compliant — every change is logged"]**

**[TRANSITION: Move to positions]**

---

## CHAPTER 4: Position & Permission Management (10:00 – 14:00)

### THE PERMISSION MODEL (10:00 – 11:00)

**[SCREEN: Navigate to Organization Settings → Role Management (RoleManagementPage)]**

> "The Logbook uses a dot-notation permission system. Permissions look like
> 'events.manage,' 'training.view,' 'settings.edit.' Positions are bundles of
> these permissions."

**[CALLOUT: Permission examples: "events.view", "events.create", "events.manage"]**

> "There's a hierarchy: 'view' lets you see data. 'Create' lets you make new
> records. 'Edit' lets you modify existing ones. 'Manage' usually includes all
> of those plus delete and configuration access. And the wildcard `*` — which
> only the IT Manager has — grants everything."

### MODIFYING POSITIONS (11:00 – 12:30)

**[SCREEN: Show the list of positions. Click to edit the "Captain" position.]**

> "Let's say your Captains need to manage training records, not just view them.
> Click on the Captain position and find the Training permissions section."

**[SCREEN: Show the permission toggles. Toggle 'training.manage' on for Captain.]**

> "Toggle 'training.manage' on. Now every member with the Captain position can
> create training sessions, record completions, and manage requirements."

> "Changes take effect immediately — any Captain currently logged in will gain
> the new permission on their next page load."

**[CALLOUT: "Permission changes are immediate — no restart needed"]**

> "One safety rule worth knowing: you can only edit a role that stays at or below
> your own access level. As the IT Manager you hold the wildcard, so you can edit
> anything — but a Chief or Secretary can't blank out or downgrade a role more
> powerful than theirs, like the System Owner role. The system also won't let you
> remove the last administrator, so the department can never lock itself out of
> member management."

**[CALLOUT: "You can't edit a role above your own level · can't remove the last admin"]**

### CREATING CUSTOM POSITIONS (12:30 – 13:30)

**[SCREEN: Scroll to the two Administrative Aide positions, then edit the
Chief's aide and tick Manage notification rules]**

> "Two positions are for people who work in the office, not on the trucks:
> **Administrative Aide to the Chief** and **Administrative Aide to the
> President**. Both run events, meetings, minutes, documents and forms, and can
> read reports. The Chief's aide can also look at apparatus and facilities.
> Closed-session minutes are open to them too, so choose who holds these with
> care."

> "What an aide can do is yours to change. If the Chief's aide also posts
> announcements, open the position, tick **Manage notification rules**, and
> save. Clear a box to take something away. Neither aide starts with money,
> medical records, settings, or any approval that belongs to the Chief or
> President."

**[SCREEN: Click "Create Custom Role" button; the dialog's Priority hint in
view]**

> "Need a custom position? Click **Create Custom Role**. Give it a name and a
> description. **Priority** only sets the order positions are listed in and
> which one counts as a member's main position — it grants nothing, and the
> dialog says so. What a position can do is the permissions you tick."

**[SCREEN: Create a "Social Media Coordinator" position with settings.manage
and events.view permissions]**

> "For example, let's create a 'Social Media Coordinator' position. They need to
> view events so they can post about them, and maybe manage the public portal
> settings. Toggle on the permissions they need, save, and you're done."

> "And that public-portal part really does need **settings.manage**. Until
> late September, the portal's admin screens — API keys, access logs, which
> fields are published — answered any signed-in member. They don't now, so if
> something outside The Logbook was calling them as an ordinary member, expect
> it to start getting refused. The portal's **Configuration** tab is down to
> **Rate Limiting**; the allowed-origins and caching boxes went because nothing
> read them."

**[PRODUCTION NOTE — 2026-10-04. New line (2026-09-29), about 15 seconds;
re-time Chapter 4. No new footage needed unless you cut to the Configuration
tab.]**

### ASSIGNING MULTIPLE POSITIONS (13:30 – 14:00)

> "Remember, members can hold multiple positions. Your Captain might also be the
> Training Officer. The Safety Officer might also be a Lieutenant. Permissions
> from all positions are combined — if Captain gives 'training.view' and Training
> Officer gives 'training.manage,' that member gets 'training.manage.'"

**[CALLOUT: "Multiple positions → permissions are combined (union)"]**

**[TRANSITION: Security section]**

---

## CHAPTER 5: Security Configuration (14:00 – 18:00)

### TWO-FACTOR AUTHENTICATION (14:00 – 15:30)

**[SCREEN: Navigate to Settings → Security settings area]**

> "Security is critical — especially in a HIPAA-compliant platform that may
> store protected health information. Let's go through the security settings."

> "**Two-Factor Authentication.** You can require 2FA for all members, for
> specific positions, or leave it optional. My recommendation: require it for
> all administrative positions at minimum — IT Manager, Chiefs, President,
> Secretary, Training Officer."

**[SCREEN: Show the 2FA policy settings]**

> "One thing changed in October: you no longer have to remember to require it for
> your officers. Anyone holding administration or health-record permissions — the
> chiefs, president, secretary, membership coordinator and you — must turn on
> two-factor, whatever this policy says. After an upgrade they get a 14-day grace
> period, an email, and a countdown banner. Before you upgrade, save your own
> recovery codes: with full permissions, they're your only way back from a lost
> phone."

**[SCREEN: Banner counting down the days left to enroll]**

> "Sensitive actions — exporting the audit log, changing roles or positions,
> security and integration settings, resetting an administrator, deleting a
> member — now ask for a fresh authenticator code. It holds for ten minutes."

**[SCREEN: The verification box that appears over a role change]**

**[CALLOUT: "Best practice: require 2FA for all admin-level positions"]**

> "Members use any TOTP-compatible authenticator app. The setup flow is simple —
> scan a QR code, enter the verification code, done."

**[SCREEN: Settings → Authentication → MFA Policy: the Require two-factor authentication switch and the Allow passkeys switch. Then the sign-in second step showing "Use your passkey" above the 6-digit code field.]**

> "Since October twenty-sixth, a **passkey** works as the second step too —
> Face ID, a fingerprint or a device PIN instead of a six-digit code. Members add
> one under My Account, Security, on the **Passkeys** card, up to three, and at
> sign-in they choose **Use your passkey**. Either method is enough, and a wrong
> passkey counts toward the account lock like a wrong code. In the MFA Policy
> card, **Allow passkeys** is on by default; turn it off and members can't add
> new ones, though existing passkeys keep working until someone removes them."

> "Passkeys reach the sensitive-action prompt as well: where I said a fresh
> authenticator code, it can be **Use your passkey** — and a member whose only
> second step is a passkey must use it there. If a member loses one phone, Reset
> MFA lets you remove just that passkey rather than everything."

### IP SECURITY (15:30 – 16:30)

**[SCREEN: Go to `/ip-security` (IPSecurityAdminPage) — "Review IP exception
requests and manage blocked countries", with the Pending Requests, All
Exceptions, Blocked Attempts and Blocked Countries tabs.]**

> "IP Security is about **country blocking**, and the exceptions to it. There
> are no IP allowlists or blocklists to build here. Neither page is in the
> menus, so bookmark the addresses."

> "A member who needs an exception — somebody travelling, say — files it
> themselves at `/ip-security/my-requests`: the address, the reason, a use case
> and how many days. You review those under **Pending Requests**, see every one
> under **All Exceptions**, and see what was turned away under **Blocked
> Attempts**."

**[CALLOUT: "Someone else must approve it — never the member, never the filer"]**

> "Separation of duties applies here: the member an exception is for, and the
> officer who filed it, are both refused when they try to approve it. In a
> one-administrator department, that means granting the permission to a second
> member before the first exception can be decided."

**[CALLOUT: "An approved exception lets that one address through"]**

> "Once it's approved, the exception lets that exact address past the country
> block until it expires or someone revokes it. It belongs to the address,
> not the member, so revoke it when they leave."

**[PRODUCTION NOTE (2026-12-03): this callout used to say an approved
exception does not lift a country block. It does: the security middleware
lets an exact, in-date excepted address past the block, with up to a minute
for a change to take effect. An approved exception whose end date has passed
now reads **Expired** with its date, and **Revoke** is hidden on it (#4854).
Re-record this callout only.]**

**[SCREEN: The Blocked Countries tab]**

> "**Blocked Countries** blocks every request from a country, for every
> organization on this server — which is why its add and remove controls only
> work when your operator turns on `GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT`.
> Countries your operator set at deploy time with `BLOCKED_COUNTRIES` aren't
> listed on this tab, so an empty list doesn't mean nothing is blocked."

### SESSION & PASSWORD POLICIES (16:30 – 17:30)

> "Session timeouts and password policy aren't on a screen — they're
> deployment settings in your environment file, because they apply to every
> department on the server. An inactive session signs out after fifteen minutes
> by default, which is what HIPAA guidance recommends."

**[SCREEN: `.env` — `HIPAA_SESSION_TIMEOUT_MINUTES`, `PASSWORD_MIN_LENGTH`,
`HIPAA_MAXIMUM_PASSWORD_AGE_DAYS`]**

> "Password policy lives there too — minimum length, twelve by default,
> complexity requirements, and maximum age before forced rotation, ninety days.
> The defaults are HIPAA-compliant, but you can make them stricter."

### BRUTE-FORCE PROTECTION, AND WHICH WAY EACH CONTROL FAILS (17:30 – 18:45) — ADDED 2026-08-19

**[SCREEN: A table on screen — rate limit, account lockout, per-IP throttle,
breached password, CAPTCHA — with the "on failure" column highlighted.]**

> "There are four brute-force controls stacked on top of each other, and they
> cover different gaps. It's worth knowing which is which, because if you tune
> one down thinking it's redundant, it usually isn't."

> "**Rate limiting** counts all attempts in a short window — for sign-in, per
> account at an address, with a looser limit for the whole address so a
> station signing in together at shift change isn't turned away. **Account
> lockout** counts consecutive failures against one user — five, then fifteen
> minutes by default. Both numbers are settings. And for a two-factor account,
> wrong codes count too. Typing the right password again doesn't reset the
> count any more — only a correct code does — so nobody holding a password can
> keep guessing codes. That pair sounds complete, and it isn't."

**[CALLOUT: "Lockout is per-user. Spraying one password across a thousand
accounts never reaches five failures on any of them."]**

> "That's the gap. One password tried against your whole roster never trips
> lockout on anybody. So there's a **per-IP throttle** that counts _failed_
> attempts across **all** accounts over a long window. That's the control that
> catches a spray, and it's the one people delete because it looks like a
> duplicate of rate limiting."

**[SCREEN: Highlight the "on failure" column.]**

> "Now the part I actually want you to remember. Two of these fail in
> **opposite** directions on purpose, and if you ever find yourself
> 'fixing' one to match the other, don't."

> "**Breached-password checking** — optional, off by default — looks a password
> up against known breach corpora. If that lookup times out or the service is
> down, **the password change goes through anyway**. It fails open. It's a
> supplementary check: complexity, history, minimum age, MFA and lockout all
> still applied. An outage must not lock your whole department out of changing
> their passwords."

**[CALLOUT: "Only the first five characters of the hash ever leave your server.
Never the password. Never the full hash."]**

> "**CAPTCHA** is the opposite. If the provider is unreachable, the submission
> is **rejected**. It fails closed. And that's right, because there's nothing
> behind it — accepting unverified traffic during an outage is precisely the
> state an attacker would engineer if they could."

> "One gotcha when you turn CAPTCHA on. It widens the content security policy
> to allow your provider's widget. If you're adding a provider the app doesn't
> know about, it needs an entry in two places in the code — the verification URL
> and the widget origins. Miss the second one and the symptom is not an error;
> it's that **the challenge simply never appears**, which looks like the feature
> didn't turn on."

**[CALLOUT: "Symptom of a missing widget origin: no challenge, no error. Check
the browser console for CSP, not the server log."]**

> "And a small one that bites cross-origin deployments: the challenge token
> travels in an `X-Captcha-Token` header, so that header has to be allowed in
> your CORS configuration or the preflight rejects it and the challenge can
> never be submitted."

**[PRODUCTION NOTE — 2026-12-17. Filmed as `03-admin-14-brute-force`, with
four corrections checked against the code. The sign-in rate limits (5 a
minute per account at an address, 30 for the address) are constants in
`rate_limit_login`, not settings. CAPTCHA guards password-reset requests,
public forms and public event requests, not sign-in. A new provider needs a
third entry, `_CAPTCHA_PROVIDERS` in `config.py`, or the startup warning still
calls it unsupported. And the app's own CORS already allows `X-Captcha-Token`,
so only a proxy in front of it can strip the header.
`ACCOUNT_LOCKOUT_REVEAL=true` makes the lockout message specific.]**

> "Last thing — **lockout messages are generic by default**. The sign-in form
> won't say 'this account is locked,' because that confirms the account exists
> and tells an attacker their spray is landing. The specific reason is in your
> audit log, where it belongs."

### AUDIT LOGS (17:30 – 18:00)

> "Every security-relevant action is logged in the audit trail — logins,
> failed login attempts, permission changes, data access, account modifications.
> As IT Manager, you can review these logs at any time."

**[SCREEN: Show the audit log view with filter options]**

> "This is your paper trail for compliance. If anyone asks 'who accessed this
> record' or 'when was this permission changed,' the audit log has the answer."

**[PRODUCTION NOTE — 2026-12-13. Since #5181 an officer holding Export audit
logs sees **Export** beside **Refresh** on the Audit Log; it confirms it's you,
then saves the whole sealed log as a JSON file for offline verification
(severity and category filters apply, the search box does not). Optional beat:
"Need to hand the log to an auditor? Export saves every entry with its
tamper-check values, so they can verify nothing was changed." Since #5176,
downloads of applicant documents and training attachments are logged too.]**

**[TRANSITION: Module deep dive]**

---

## CHAPTER 6: Module Configuration Deep Dive (18:00 – 22:00)

### EVENTS SETTINGS (18:00 – 19:00)

**[SCREEN: Navigate to Events → Event settings (EventsSettingsTab); show the
section list: Visibility, Categories, Attendance, Hour Tracking, Public
Requests, Headline Metrics]**

> "Each module has its own settings page. Let's walk through the most important
> ones, starting with Events."

> "In **Event settings**, **Visibility** and **Categories** shape how events
> are sorted — which categories members filter by, and your own categories on
> top of the built-in types. **Public Requests** gathers everything about
> event requests from the public in one place: its overview turns intake on,
> and its pages cover the form, the request types, how requests are handled,
> and what's sent."

**[SCREEN: The Attendance section: "Who can see who's going", then the
per-event-type choice of who takes attendance requests]**

> "And **Attendance** answers two questions: who can see who's going, and who
> takes an 'I was there' request when an event's own organizer and alternate
> can't — a position you pick per event type. Leave a type unset and it goes to
> the Secretary."

**[CALLOUT: "QR Check-In is switched on per event, on the event itself"]**

**[PRODUCTION NOTE — 2026-10-04. Rewritten. There are no default RSVP
deadlines and no department-wide QR check-in switch in Event settings —
pre-existing errors. The attendance-request fallback is new (2026-10-02). New
footage needed.]**

### TRAINING SETTINGS (19:00 – 20:00)

**[SCREEN: Navigate to Training → Admin (TrainingAdminPage)]**

> "Training settings control certification categories, expiration warning
> thresholds, and required training programs. You can set how far in advance
> members are warned about expiring certifications — 30 days, 60 days, 90 days."

**[SCREEN: Show training admin with certification categories and warning
thresholds]**

> "Training programs are pre-defined sets of requirements. For example, you
> might create an 'Annual Firefighter I Recertification' program with specific
> courses and skills testing."

**[SCREEN: Show the training programs configuration]**

**[SCREEN: Training Administration → Settings & Data → Compliance, then Compliance Reporting → Configure. Thresholds tab with the Months on leave choice; Profiles tab with "Applies to Members Holding a Position".]**

> "How compliance is graded lives in one place, now listed under **Settings &
> Data** as **Compliance Settings** as well as behind **Configure** in
> Compliance Reporting. Saving needs the settings or compliance-management
> permission; training management alone opens the hub but doesn't show
> Configure."

> "Two rules there are yours to choose. **Months on leave** decides what a
> partly-covered month is worth: **Full month**, the default, excuses the whole
> month if leave touches any day of it; the two 15-day rules excuse it
> proportionally or by half. Before November second, a month was excused only
> at fifteen days, so on upgrade some members' hours, shift and call targets
> drop. Pick a 15-day rule if your policy needs one. And a **compliance
> profile** can now apply to members holding a particular **position**, not
> only to a membership type — useful when two groups share a class and status
> but owe different training."

### SCHEDULING SETTINGS (20:00 – 21:00)

**[SCREEN: Navigate to Scheduling → Shift Templates (ShiftTemplatesPage)]**

> "Scheduling settings let you define shift templates — recurring schedule
> patterns your department uses. Define the shift duration, minimum staffing
> levels, and which positions are required per shift."

**[SCREEN: Show creating or editing a shift template]**

**[SCREEN: Administration → Scheduling → Settings. Show the section list:
General, Apparatus, Platoons, Eligibility, Notifications, Shift Reports,
Outside Apparatus. Open Notifications and hold on the "Not in effect yet"
notice.]**

> "The rest lives under Scheduling **Settings**, in seven sections — General,
> Apparatus, Platoons, Eligibility, Notifications, Shift Reports, and Outside
> Apparatus, the list of other departments' rigs your members ride on. There
> are no swap rules to set: every trade goes to an officer who isn't in it, and
> that isn't configurable. And read the yellow notice on **Notifications** —
> those switches are saved but not in effect yet, so turning one off does not
> stop that notice."

**[PRODUCTION NOTE — 2026-10-04. Rewritten. The previous take promised swap
rules, an advance-notice window and swap blackout dates; none has ever existed
in Scheduling settings. Wrong before this window; found, not caused, by it.
Outside Apparatus is new (2026-09-27). New footage needed.]**

### ELECTIONS SETTINGS (21:00 – 22:00)

**[SCREEN: Navigate to Elections → Settings (ElectionsSettingsPage)]**

> "Elections settings cover proxy voting, the optional election workflows —
> nominations, paper ballots, reminders, scheduled opening — and a test ballot
> so you can preview what members see. Voting method, victory condition and
> ballot secrecy are chosen per election, on the election's own form."

**[SCREEN: Elections → Settings → Voter Eligibility. The four kinds of vote at the top (Regular business meeting, Annual meeting, Bylaws amendment, Special meeting); Rules by member type — one row per type with May vote, Waiting period and meeting-attendance rules.]** **[PRODUCTION NOTE — 2026-11-16. Rewritten for the per-member-type rows of 2026-11-13; re-shoot this cue.]**

> "One section matters most for the secretary's life and yours: **Voter
> Eligibility**. It holds the department's default rules for who may vote — one
> row per member type: may they vote, a waiting period, and any
> meeting-attendance rules they must all meet. The regular business meeting
> has a set, and an annual meeting, a bylaws amendment or a special meeting can
> each be given its own; until then they use the regular set. Each new election copies the defaults when it's created and
> can change its own copy until voting opens. Changing the settings later never
> alters an election that already exists, and a secretary's voter override still
> lets in a member who fails the rules. Each change saves as you make it."

**[TRANSITION: Integrations]**

---

## CHAPTER 7: External Integrations (22:00 – 27:00)

### INTEGRATIONS DASHBOARD (22:00 – 22:30)

**[SCREEN: Navigate to Integrations (IntegrationsPage)]**

> "The Integrations module connects The Logbook with external services.
> The dashboard includes calendar connections, messaging and notification
> providers, Salesforce CRM, document signing, scheduling, payments, weather,
> and other organization-level connections."

**[SCREEN: Show the integrations dashboard with available/connected services]**

**[SCREEN: Try to connect PayPal with the key fields empty — the message "PayPal needs: Client ID, Client Secret"]**

> "One change to know when you connect things. **PayPal, Documenso, Cal.com and
> Salesforce** now ask for their keys first. Leave them blank and it refuses,
> naming what's missing. Before, they connected with empty keys and showed as
> connected until the first test failed. Addresses have to be public ones too —
> a station computer or a home router address is refused."

### HISTORICAL DATA IMPORT (ADDED 2026-11-05)

**[SCREEN: Integrations → the Historical Data Import card, Open. Upload, column mapping, then the sorted-rows check.]**

> **Production note:** (2026-12-14) The import pages lost their **All
> integrations** / **All historical imports** links. They now show the shared
> Administration header, with a trail back to Integrations; an opened import is
> titled with its file name. Re-record if the top of the page is in frame.

> **Production note:** (2026-12-20) The upload form and an import's settings
> form no longer have a **Times in the file are in** picker. Both name the
> department's time zone as text ("Times are read in the department's time
> zone, …"), and a file in any other zone is refused. The narration never
> mentions the zone. The 2026-12-18 recording predates the change, so check
> the upload and settings shots and re-record any that show the picker.

> **Production note:** (2026-12-18) Recorded as
> `03-admin-16-historical-import`, which follows the app, not the narration
> below:
>
> - The card is among the others on the **Integrations** page, under **Data**
>   (2027-01-02; it was a panel at the top), not on the dashboard.
> - Shift and on-call rows do not become one batch a month. They go to review
>   in batches of whole months, packed to about 5,000 rows each, so the demo
>   file's 7,360 rows make two.
> - "Admin Hrs" is not recognised from the header, so the video sets it to
>   administrative hours and selects **Save and re-sort**.
> - The drills step and the undo order are filmed as the app runs them. The
>   training's undo reads "Undo the company drills step first: it builds on
>   the training" until the drills are undone.
> - Undoing the training lists the records it kept by course and date.
>
> Filming found four bugs, all fixed with tests:
>
> - The **Send to shift review** confirmation counted the training and admin
>   rows as shift rows.
> - A step's **Undo this step** did not appear after a commit until the page
>   was reloaded.
> - The row count on the import list and in the upload toast printed without
>   digit grouping.
> - Four confirmations that delete nothing (importing training or
>   administrative hours, sending shifts to review, marking leftovers
>   reviewed) were drawn as deletions, with a red trash-can icon.

> "At the top of the dashboard there's a card you'll use once, and it matters:
> **Historical Data Import**. It brings in the hours members logged in your
> previous system — shifts on a unit, on-call time, training, and administrative
> hours — from one CSV export. By default only the IT Manager can open it."

> "Upload the export and name the source system — use the same name every time,
> so rows already brought in are recognised and skipped. Say how to read it:
> confirm the detected columns, and mark each hours column as shift, on-call,
> training or administrative. Check how the rows sorted, then send shifts to
> review. Shift and on-call rows become monthly review batches where you match
> members, units and crews before you commit."

**[SCREEN: The Training section — subjects mapped to library courses; then the Drills section and the "Create the held drills?" confirmation]**

> "Two additions in November. **Training rows** become completed training
> records in one commit: you map each subject to a library course, or let it
> import as continuing education. And **company drills**: a drill date counts as
> held when enough members logged it — three by default. Each held drill becomes
> one past, finalized training session, linked to the session-attendance
> requirements you choose, so those requirements grade your history correctly.
> A date fewer members logged stays an ordinary record. Running the same file
> twice is safe, and the log tells you what became of every row."

**[SCREEN: Step 8, Business meetings: **Meetings follow a schedule**, second Monday at 7 PM, **Create meetings**; then the yellow notice with **Confirm past meetings**.]**

> "Step eight is for business meetings. A date enough members logged becomes
> a past meeting, with those members marked present. Set it up, look over
> the dates, then select Create meetings. Then have this done before your
> next election. None of these meetings counts toward voting until your
> secretary compares each one with its minutes, and confirms who was there."

**[PRODUCTION NOTE — 2027-01-01. The step now has a **How far back** list: the last 24
months (the start value), 3, 5 or 10 years, or **Everything in the file**. At the next
recording add: "It takes the last twenty-four months. Choose How far back for more,
but only as far as your secretary has minutes to check."]**

**[SCREEN: A committed step's "Undo this step" button; the "Undo the training records?" confirmation with its counts. ADDED 2026-11-20]**

> "And if a step went in wrong — a subject mapped to the wrong course, a member
> matched to the wrong person — every committed step has **Undo this step**. It
> tells you how many records it will remove before it removes anything, keeps
> any record an officer has already corrected, and goes in order: undo the
> drills before the training they're built on. Then fix the decision and commit
> again."

**[EDITOR: The beat above is new (2026-11-20) and adds about 20 seconds; re-time
Chapter 7.]**

### SALESFORCE SERVICE-ACCOUNT SYNC (22:30 – 24:30)

> **Production note:** (2026-12-18) Recorded as `03-admin-17-salesforce`.
> Differences from the script:
>
> - Salesforce Setup's Connected App policies are not filmed, because they are
>   another company's site. The narration names the Run As user and its
>   permissions instead.
> - Readiness and Preview are on the **Sync** panel, which opens from the
>   connected card's **Sync** button, not from the connect form. The video
>   checks readiness twice: first with the `Logbook_*__c` fields missing on
>   Event and Task, then after they were created.
> - Connecting asks for the step-up code first.
> - The org address is `oakvillefd.my.salesforce.com`. The schema accepts only
>   `https://…salesforce.com` hosts, and this one belongs to no org. The
>   connection is mocked, as `SCREENSHOT_CURRENCY.md` explains.

**[SCREEN: Open the Salesforce card. Highlight Instance URL, Client ID, Client
Secret, Refresh Token, sync direction, readiness, and preview controls.]**

> "Salesforce supports two connection methods. **Connect with Salesforce** is
> the interactive choice: an administrator signs in and the encrypted refresh
> token renews access automatically. For unattended scheduled sync, use a
> Salesforce Connected App with **OAuth 2.0 Client Credentials Flow** enabled
> and a dedicated **Run As** integration user."

**[SCREEN: Salesforce Setup → Connected App policies. Highlight Client
Credentials Flow and Run As user, but blur all credentials.]**

> "For the service-account method, enter the org's My Domain URL — something
> like `yourorg.my.salesforce.com` — and the Connected App client ID and secret.
> Leave Refresh Token empty. Never paste the Run As user's password here; The
> Logbook doesn't need or store it."

**[CALLOUT: "Dedicated Run As user · API Enabled · least privilege"]**

> "Give that user API Enabled and only the Contact, Task, Event, and field
> permissions your selected sync types need. Then run **Readiness** and
> **Preview** before the first write. Create the recommended `Logbook_*__c`
> external-ID fields: Contact can fall back to email, but Tasks and Events can
> duplicate without stable external IDs."

**[SCREEN: Set sync direction, then show a successful readiness result and
member preview.]**

> "No scheduled sync runs unless you tick **Sync automatically every 30
> minutes** — then it pushes, pulls, or both, every half hour, and the manual
> sync buttons still work. Webhook updates from Salesforce arrive regardless."

> "Direction is the conflict control: **Push**, **Pull** or **Bidirectional**. There is no separate
> Salesforce-wins or Logbook-wins policy. Rate limits retry with bounded
> backoff, and if a later page of a pull fails, the pull fails rather than
> applying an incomplete result set."

### EMAIL CONFIGURATION (24:30 – 25:30)

> **Production note:** (2026-12-18) Recorded in two videos.
> `03-admin-06-integrations` has the link-address card, the SMTP presets,
> "Not configured" and Test Connection. `03-admin-18-email-methods` has the rest:
>
> - Gmail's **Service account**, with an invented key file, its client ID and
>   the three steps, the master-key warning, Test Connection, and a save. Saving
>   a service account asks for the step-up code first, which the script does
>   not mention.
> - The Cloudflare fields and their Test Connection. The video does not save
>   Cloudflare: Oakville stays on Gmail.
> - "Sending a test email" is Email Templates' **Send Test to Me**. Test
>   Connection on Settings → Email sends nothing on any platform.
> - The Twilio, ballot-email and deployment-wide Cloudflare beats are not
>   filmed: they are environment settings, not on this screen.

> "If you didn't set up email during onboarding, this is where you do it. Go
> to **Administration > Organization Settings**, click the **Email** tab, and
> select your platform."

**[SCREEN: The top of the Email tab — the Email link address card showing a
public https address and its source line.]**

> "At the top of the Email tab is the **Email link address**: the address every
> emailed link starts with, password resets and ballots included, and where it
> came from. Red means it only works on the server itself. As the IT Manager —
> the System Owner — you can change it right here: type the address, Save, and
> confirm **Change address**. No restart. It only accepts an address the server
> already serves, and **Go back to the server setting** undoes it. Other
> admins see it read-only."

> "One more trap on the same card. If that address is a LAN address, a `.local`
> name or a bare hostname, email links and the logo work at the station and fail
> at home. The backend logs a warning at startup, and this card and Email
> Templates both show it. If members read mail outside the station, set the
> public address."

**[SCREEN: Show email settings with platform buttons — Gmail, Microsoft 365, SMTP (any provider), Cloudflare, Not configured]**

> "You can choose Gmail, Microsoft 365, SMTP for any provider, or Cloudflare
> Email Service. For the SMTP-based platforms, enter your server, port, and
> credentials. For Cloudflare, enter your Account ID and API Token — Cloudflare
> handles all the DNS authentication automatically."

> "Two of those buttons were renamed in September 2026, and if you're following
> an older recording you'll notice: **Self-Hosted SMTP** is now **SMTP (any
> provider)**, and **Other** is now **Not configured**. Only the names changed —
> what's underneath each one is the same."

**[SCREEN: Choose SMTP (any provider), then pick Fastmail from "Fill in settings for a known provider" — the Host, Port and Encryption fill themselves in]**

> "If your department runs on something that isn't Gmail or Microsoft — Yahoo,
> Fastmail, Zoho, or a sending service like SendGrid or SES — **that's SMTP
> (any provider)**, and there's a preset for it. Twelve of them, each filling in
> the host, port and encryption that provider documents. That button used to say
> 'Self-Hosted SMTP', which is exactly why departments thought they weren't
> supported: you're giving it an SMTP server, not running one."

> "The provider chooser is a one-shot thing — it snaps back to 'Choose a
> provider' the moment it's filled the three fields. That's why the line naming
> your provider and its credential rule sits underneath it. Nothing stores which
> preset you picked, and nothing needs to."

> "Most of them want an **app password**, not your account password — generated
> in the provider's own security settings once you've got two-factor sign-in
> on. That is far and away the commonest reason a correct host and port still
> won't authenticate."

**[SCREEN: Gmail selected, **Service account** chosen — the key file picked, the client ID shown, the three setup steps]**

> "Gmail on Google Workspace has a second method, **Service account**, and it's
> the better one for an IT manager because a password change doesn't break it.
> Choosing it needs the `admin.access` permission — yours by default — and
> anyone else sees it greyed out. In Google Cloud you enable the Gmail API,
> create a service account and download its JSON key. Upload the key here and
> the form shows its **client ID**. Then, in the Google Admin console, under
> Security, API controls, **Domain-wide delegation**, add that client ID and
> authorize only the `gmail.send` scope. Use an active user in your domain as
> the account email, save, and run **Test Connection** — it checks that Google
> will let the key send as that address, and sends nothing."

**[CALLOUT: "The key can send as anyone in the domain — keep it in a Google Cloud project used only for this"]**

> "Google can't limit that key to one mailbox, so treat it like a master key.
> And if you later change the account email address, the saved key is cleared
> and you upload it again."

**[CALLOUT: "'Other' stores nothing and cannot send — it is not a fallback"]**

> "One trap to call out, because it has bitten departments. The button now
> called **'Not configured'** — it said **'Other'** until September 2026 — is
> not a catch-all. It stores nothing and it cannot send, which is precisely
> what the new name is trying to tell you. And here's the part that
> makes it worse than it sounds: **an enabled email section short-circuits your
> deployment's own SMTP settings.** So a department that was sending perfectly
> well through the server-level configuration, then came in here and
> half-filled a section, stopped sending — with a green 'saved' toast and no
> error anywhere."

> "Since September 2026 that save is refused: an enabled section that's missing
> what it needs tells you which field, right there on the screen. But if your
> mail went quiet before then and you never worked out why, this is the first
> place to look. **Either complete the section, or switch it off** — a disabled
> section hands sending back to the deployment's configuration."

**[SCREEN: Show Cloudflare configuration fields with Account ID and API Token]**

> "Once configured, use the **Test Connection** button to verify everything
> works. For SMTP, this tests the server connection and authentication. For
> Cloudflare, it validates your API token against Cloudflare's servers."

**[SCREEN: Show sending a test email and the success confirmation]**

> "With email enabled, the platform can send: event reminders, training
> expiration warnings, shift schedule notifications, password reset links,
> election announcements, and custom notifications. Important and
> acknowledgment-required department messages are emailed automatically too."

> "And when a member replies to any of them, the reply goes to the department
> contact email on **Settings → General → Contact** — so set that to a mailbox
> somebody reads. Leave it blank and replies go to your sending address, which
> is often a no-reply account."

> "If you also configure Twilio — account SID, auth token, and a sending number
> in the environment settings — the platform can send **SMS** for _urgent_
> department messages, reaching members even when they're off the app. Without
> Twilio, urgent messages still deliver in-app and by email; the text is simply
> skipped. Members choose whether to receive those texts in their own settings,
> and need a mobile number on file."

> "One thing to note: Cloudflare Email Service doesn't support file
> attachments. If your department sends compliance reports or other files
> by email, use one of the SMTP-based platforms instead."

> "Cloudflare departments can send **ballot email** as of September 2026 — the
> election fan-out used to hand Cloudflare a message format its API doesn't
> accept and fall back to an SMTP server those departments don't have. And if
> you've set a deployment-wide Cloudflare account, it's a **default for
> organizations that haven't chosen**, not an override for ones that have."

**[SCREEN: Settings → Email, the "Email link address" card showing the
current address and where it came from; then Change address]**

> "Last card on that page, and check it once: **Email link address**. Every
> link in an outgoing email — password resets, ballots, approvals — starts with
> it. The card says where it came from, `FRONTEND_URL` or your allowed
> origins, and warns you if it only works on the server itself. If it's wrong,
> fix `FRONTEND_URL` — or, if you hold **system.manage_link_domain**, change it
> right here. It applies to the whole installation."

**[PRODUCTION NOTE — 2026-10-04. New beat (2026-09-25), about 20 seconds;
re-time Chapter 7. Out of the box only the IT Manager's wildcard holds
`system.manage_link_domain`. Use a documentation domain on screen.]**

### EMAIL TEMPLATES: OFF MEANS OFF (ADDED 2026-11-05)

**[SCREEN: Communications → Email Templates, the Off filter; then the Password Reset template with its "Always sent" label and the switch dimmed]**

> "Once email works, look at **Communications, Email Templates**. Each template
> can be switched off — and since October twenty-seventh, **off means off**. The
> email is not sent at all. It used to fall back to the built-in wording and keep
> going out, so a department that switched templates off years ago may find
> those emails have stopped. Before you upgrade, open the **Off** filter and
> switch back on anything you still want sent."

> "Seven emails can't be switched off, because their recipient couldn't get the
> content any other way: Password Reset, IT Password Notification, Welcome,
> Ballot Notification, Application Status Link, and the two applicant
> follow-up-form emails. They read **Always sent**, with the switch dimmed."

**[SCREEN: The category list — Prospective Members, then Performance Evaluations opened]**

> "Two groups are new. **Prospective Members** now holds the applicant emails —
> status link, going inactive, withdrawn, follow-up form and the rest — so you
> can edit the wording. And **Performance Evaluations** holds the member
> evaluation emails — Evaluation Waiting on You, Step Due Soon, Step Overdue,
> Finalized, and the amended, response and deleted notices. They name the
> member, period, step and due date, and never a rating or comment."

### WHO IS GETTING WHAT: THE RECIPIENTS TAB (ADDED 2026-12-12)

**[SCREEN: Email Templates → Recipients, Email, By position, Last 30 days;
open the Fire Chief row; then switch to By message and open one message to
show its members and the "Change it in:" links]**

> "When the Chief asks why they get so many emails, open the **Recipients**
> tab. It reads what was actually sent, not what the settings say should be.
> **By position** shows everything the Chief's position received this month;
> **By message** shows who got each one. Under each message, **Change it in**
> takes you to the screen that decides who gets it. Evaluation, medical and
> leave messages are counted but never name anyone."

**[PRODUCTION NOTE — 2026-12-12. New beat, about 25 seconds (#5153); re-time
Chapter 7. Needs a demo department with some sent email in the last 30 days.
In-app subject lines show only if the recording account also has Manage
Notifications.]**

**[PRODUCTION NOTE — 2026-12-15 (#5259). Narration unchanged. Since this date
every email the system sends is recorded in History, so the daily low-stock
alert, the other inventory reminders, election ballots and the finance
approval link now appear here and on Recipients; only the medical screening
notices are left out. A test ballot is no longer counted as a real ballot.
Footage of the By position view recorded before this date may show lower
counts; re-record if the Chief's row is in frame.]**

**[PRODUCTION NOTE 2026-12-18: filmed as `03-admin-19-recipients`, after the
#5259 change, so the Fire Chief's counts include every send. The position is
named "Fire Chief" on screen, as the seeded position is, and the message opened
under By message is Training Approval Request, because the script names no
message. The "Change it in:" line there carries both links: Template and copies
(CC) and Member Emails & Texts.]**

### CALENDAR SYNC (25:30 – 26:00)

> "The calendar sync integration lets members export their events and shifts
> to their personal Google Calendar, Apple Calendar, or Outlook. This is a
> one-way sync — events from The Logbook appear in their external calendar."

### WEB PUSH NOTIFICATIONS (26:00 – 26:30)

**[SCREEN: A `.env` file; `PUSH_ENABLED`, `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.]**

> "This one's a deployment-level switch, not an in-app one. **Web Push** delivers
> notifications to a member's lock screen with the app closed. Set
> `PUSH_ENABLED=true`, generate a VAPID keypair, set a contact address, restart."

**[SCREEN: Terminal — `cd backend && python scripts/generate_vapid_keys.py`,
printing the two `.env` lines.]**

> "Generate the keypair with the script that ships in the backend. **Use the
> script.** Don't improvise a one-liner, and if you have older notes with a
> `py_vapid` one-liner in them, throw those away — that command didn't actually
> run, and we replaced all three copies of it with this on 2026-08-08."

**[CALLOUT: "backend/scripts/generate_vapid_keys.py — use it"]**

> "The reason this matters more than it looks: those two keys are both base64url,
> but they encode **different things**, and neither consumer tolerates the wrong
> one. Get it wrong and the browser cheerfully accepts the subscription — it
> looks like it worked — and then the push service silently rejects every
> delivery with a 401 you never see. You find out weeks later when somebody
> mentions they've never had a notification."

**[CALLOUT: "Generate VAPID keys ONCE. Rotating them kills every subscription."]**

> "Generate the keypair once per deployment and then leave it alone — rotating it
> invalidates every device your members have already registered."

> "It's off by default, and the optional Python dependency is loaded behind a
> guard, so if you don't want push you don't install anything. With it off, the
> app **hides** the toggle rather than offering members a control that would fail
> when they tapped it."

> "It covers every notification the platform already sends — event reminders,
> training expiry, schedule changes, maintenance due, elections. There's nothing
> to configure per category."

**[SCREEN: An iPhone home screen with the installed app.]**

> "One support question you will get: an iPhone member says there's no toggle.
> They're browsing in Safari. The push API only exists once the app is installed
> to the home screen. That's Apple's rule."

**[SCREEN: Two phones side by side — the installed app's icon showing the demo
department's logo on both.]**

> "Related, and new in September 2026: the installed app's icon is now your
> department's logo, drawn by the server into every size the phones ask for. No
> setting — upload a logo and it's used. Two things land on your desk. Members
> who installed before keep the old icon until they reinstall; there's no way to
> push a new one. And if you put your **own** reverse proxy in front of the
> stack, make sure the icon paths — `/pwa-192x192.png`, `/apple-touch-icon.png`,
> the `apple-splash` images and the new maskable icon — go through to the
> frontend container. If your proxy serves the built files straight off disk,
> you'll keep serving the stock icon, because the branded one never exists on
> disk."

**[CALLOUT: "Own reverse proxy? Pass the icon paths to the frontend container"]**

**[SCREEN: `SECURITY_REQUIRE_TLS=true` in the `.env`.]**

> "While you're in that file — `SECURITY_REQUIRE_TLS`. It defaults to **true**:
> in production, a deployment whose database and Redis connections are cleartext
> is a blocking finding, and the app refuses to start. Set it to false only as an
> explicit risk acceptance — a trusted private network, a service mesh, the
> bundled MySQL and Redis on a private Docker network."

**[CALLOUT: "TLS is on offer, not just a refusal — scripts/tls-setup.sh"]**

**[SCREEN: Terminal — `./scripts/tls-setup.sh`, `./scripts/tls-setup.sh --print-env`, then `./scripts/tls-enforce.sh`; `.env` with `DB_REQUIRE_TLS` and `REDIS_REQUIRE_TLS`.]**

> "Since October twenty-fourth you can make the bundled database and Redis
> actually speak TLS. Run `scripts/tls-setup.sh` on the host: it creates a private
> certificate authority plus server and client certificates, and `--print-env`
> gives you the lines to add to `.env`. At first, plaintext still works, so
> nothing breaks while you move over. When you're ready, run
> `scripts/tls-enforce.sh` — it lists any client still connecting without TLS —
> and then set `DB_REQUIRE_TLS=true` and `REDIS_REQUIRE_TLS=true`. Plaintext is
> refused, Redis also requires the client certificate, and a server that can't
> honour the switch refuses to start. Administrators see a banner thirty days
> before a certificate expires. Keep the CA's private key off the server."

### MONITORING WITH SENTRY (26:30 – 27:00)

> "If you want error monitoring and performance tracking, enable the Sentry
> integration. This sends frontend and backend errors to Sentry for analysis.
> It's optional but useful for large deployments."

**[SCREEN: Show Sentry configuration fields]**

**[CALLOUT: "Sentry is optional — useful for diagnosing issues in production"]**

**[PRODUCTION NOTE — 2026-12-18. Web Push and this section are recorded together
as `03-admin-21-push-sentry`, as title cards: none of these settings has a
screen in the app. Two differences from the script. Sentry covers the
**backend only** — the frontend has no Sentry client, so "frontend and backend
errors" is not narrated — and the video adds the BAA rule from
`wiki/Configuration-Environment.md`: keep Sentry off without a signed Business
Associate Agreement. The "we replaced all three copies on 2026-08-08" history of
the VAPID one-liner is left out; the video says to use the script and why. The
two-phones icon shot is a card listing the icon paths instead.]**

**[TRANSITION: Monitoring section]**

---

### NETWORK LABEL PRINTERS (27:00 – 29:00) — ADDED 2026-08-24

**[SCREEN: Settings → Label Printers, empty state]**

> "New in this release, and it lands squarely on your desk: label printers are
> now something you register once, and everything prints straight to them. No
> browser print dialog."

> "That matters more than it sounds. A print dialog is where barcodes go wrong
> — somebody leaves scale on 'Fit to page', the bars shrink three percent, the
> label still looks fine, and the scanner refuses it. Take the dialog out and
> that whole class of ticket disappears."

**[SCREEN: Add a printer. Fill in name, location, host, port 9100, resolution,
label stock, language]**

> "Name it something people will recognise. Hostname or IP, port nine thousand
> one hundred unless the printer says otherwise. Resolution has to match the
> printer — two-oh-three on most desktop units, three hundred on
> high-resolution ones — because the wrong number prints the label at the wrong
> physical size."

**[SCREEN: Highlight the language selector — ZPL / ESC/POS]**

> "And pick the language. ZPL is Zebra's, and it's the one to choose for a
> Zebra — but know that a lot of non-Zebras speak it too. TSC, Godex, Honeywell
> PC42 and PC43, Citizen, SATO all ship a ZPL emulation mode. Turn it on in the
> printer's own settings, register it here as ZPL, and you get the same
> exact-size output a Zebra does."

> "ESC/POS is the receipt-printer language — Epson TM, Star, the generic 58 and
> 80 millimetre units a lot of stations already have at the watch desk. Several
> of those take linerless label roll, which turns one into a perfectly good
> asset-tag printer."

**[CALLOUT: "The choice changes the renderer, the stock sizes offered, and the
status query — not just the bytes"]**

**[SCREEN: THE CRITICAL BEAT — a network diagram or a terminal, showing the
server reaching the printer, not the laptop. Do not stage this as a browser
print.]**

> "Here is the thing to burn into your memory, because it is the support call
> you will get. **The server opens the connection to the printer. Not the
> browser.**"

> "So the address has to be reachable from the machine running The Logbook. If
> your app is in a container on one segment and the printer is on another,
> somebody at a desk can ping that printer all day and it will still fail from
> the app."

> "And before any of it works, the server has to be told it may. Set
> **`LABEL_PRINTER_ALLOWED_NETWORKS`** in the environment to the printers'
> addresses or subnet — `192.0.2.0/24`, say — and restart. **Empty is the
> default, and empty means off**: no printer is ever contacted, however it's
> registered. That's deliberate — it's an operator decision, not something an
> organization admin can switch on, because otherwise the print socket is a way
> to make your server knock on anything it can reach."

**[PRODUCTION NOTE — 2026-10-04. Added. The allowlist has existed since
2026-08-24 and the chapter never said so — the commonest reason a correctly
registered printer never prints. Pre-existing omission. About 15 seconds;
re-time Chapter 7. Use RFC 5737 addresses on screen.]**

> "And nothing checks the address when you save it. Registration succeeds
> either way. The failure shows up at print time, or when somebody hits Check
> status — which is exactly when nobody wants to be discovering it."

**[SCREEN: Test connection, then Send test label]**

> "So test it before you leave. Test connection asks the printer to identify
> itself — you find out straight away whether that address really is a label
> printer, and if it reports its own resolution, the field gets set from that
> instead of from your guess. Then send a test label. It carries the printer's
> name and a scannable barcode, so one label confirms three things: the server
> reached it, the stock size is right, and the code scans."

**[SCREEN: Check status on a saved printer, showing an error and a warning]**

> "Check status is worth knowing properly. A network connection succeeds
> against a printer that is powered on and out of labels — and against whatever
> else has picked up that address — so 'connected' on its own is not good news.
> Status reports the model and any fault the printer names, and it separates
> errors, which mean it cannot print now, from warnings, which mean it can but
> somebody should do something soon."

**[CALLOUT: "One printer failing to answer no longer silences the others"]**

> "One more: label printing isn't only labels now. The shift roster and the
> apparatus check sheet print to the watch-desk printer too."

## CHAPTER 8: Platform Analytics & Monitoring (27:00 – 30:00)

### PLATFORM ANALYTICS (27:00 – 28:00)

**[SCREEN: Navigate to Admin → Platform Analytics (PlatformAnalyticsPage)]**

> "The Platform Analytics page gives you a bird's-eye view of system usage —
> active users, login frequency, most-used modules, storage usage."

**[SCREEN: Show the analytics dashboard with charts and metrics]**

> "This is where you see if the platform is actually being adopted. If you
> notice that the Training module has low usage, maybe it needs more promotion
> or training. If Events has high engagement, you know that module is delivering
> value."

### ERROR MONITORING (28:00 – 29:00)

**[SCREEN: Navigate to Admin → Error Monitoring (ErrorMonitoringPage)]**

> "The Error Monitoring page shows any client-side or server-side errors. Each
> error includes the type, the affected component, the timestamp, and any
> available stack trace."

> "Two exceptions, on purpose: anonymous suggestion-box submissions never show
> up here, and The Logbook's own nginx doesn't log them — a line with an IP and
> a timestamp would name the sender. If you run your own proxy in front — SWAG,
> Nginx Proxy Manager, a load balancer — add the same exclusion; it's in the
> upgrade notes."

**[SCREEN: Show the error list, click into one to show details]**

> "This is your first stop when a member reports something isn't working. Check
> the error log, see what happened, and either fix it or report it to the
> community."

**[SCREEN: Error Monitoring list with a row whose source reads "Scheduled
task", opened to show its action line "Scheduled task: (task name)"]**

> "One more source to know about. When a scheduled job fails for your
> department — a reminder run, an end-of-shift summary, a report, a sync — it
> now lands on this page too, labelled **Scheduled task**, with the task's
> name. On a production server the traceback isn't on the entry; it's in the
> server log, under the task's name at the same time. Before, those failures
> reached the server logs and Sentry and never the page you read."

**[PRODUCTION NOTE — 2026-12-14. Narration corrected (#5151): a production
server leaves the traceback off Error Monitor entries, and the server log now
keeps it. A task entry's action reads "Scheduled task: (name)"; an entry with
no request reads "Not recorded", no longer "Requesting data". Film the action
line, not a traceback; re-shoot if the old footage shows a traceback on a
production entry.]**

**[PRODUCTION NOTE — 2026-10-06. New beat, about 20 seconds (c951388c); needs a
failed task to film — force one in a demo department, don't invent a row.
Rows are per organization. Separately, the end-of-shift summary is now retried
on the next run until its email actually goes out (a failed send used to count
as delivered), so a member can occasionally get the in-app notice twice — the
accepted cost.]**

**[CALLOUT: "As of August 2026 this page actually receives things"]**

> "Be straight with your audience about one thing here: before August 2026 this
> page was close to empty. It only ever received errors that some part of the app
> explicitly chose to report, and the app made exactly one such call. A server
> error became a toast on one member's screen and then it was gone — so
> investigating 'the site is broken for Dave' meant asking Dave."

> "Now it collects, automatically: every server 5xx, failed API requests from the
> browser, uncaught JavaScript errors, unhandled promise rejections, and
> chunk-load failures. Routine things are deliberately excluded — session expiry,
> not-founds, validation errors — so the real failures aren't buried."

**[SCREEN: Point at the Source column, and a row showing method/path/status.]**

> "The **Source** column tells you whether the browser or the server saw it. One
> failure often produces two rows and that's intentional: the server row has the
> traceback and the endpoint, the browser row has the member and the page they
> were on. You get the server row for a failure that never reached the app —
> a gateway error — and the browser row for a failure outside any request."

**[SCREEN: A row showing an occurrence count of 400+; then a REPORTING_THROTTLED
row.]**

> "Repeats are counted rather than collapsed, so 'one error' and 'one error that
> happened four hundred times in a minute' stop looking identical. And when the
> rate cap discards reports, that gets recorded too — a burst reads as truncated,
> not as a quiet minute."

**[SCREEN: An error message with an email address visibly redacted.]**

> "One thing to tell your board if they ask: error text is scrubbed in the browser
> before it's sent — emails, phone numbers, SSNs, tokens. These rows are readable
> by everyone with audit access and downloadable as an export, so an identifier
> landing here would have left every access control that governs it elsewhere.
> Rows are kept a hundred and eighty days."

**[CALLOUT: "Not covered: background task failures — see KNOWN_LIMITATIONS.md"]**

> "The gap worth knowing: scheduled background jobs — nightly emails, report
> generation — don't report here, because a worker has no request to resolve a
> department from. Those are in the server logs."

### DEPARTMENT SETUP & CONFIGURATION (29:00 – 30:00)

**[SCREEN: Navigate to Admin → Department Setup (DepartmentSetupPage)]**

> "The Department Setup page gives you a configuration checklist — what's been
> set up, what's missing, and what could be improved. Think of it as a health
> check for your Logbook instance."

**[SCREEN: Show the checklist with green/yellow/red status indicators]**

> "Green means configured and healthy. Yellow means configured but could be
> improved. Red means missing or not configured. Walk through any yellows and
> reds and address them."

**[PRODUCTION NOTE — 2026-12-14. The checklist has no green/yellow/red: each
step is done or not done, with a progress bar (as the produced chapter,
video-production/guides/03-admin-07-monitoring, shows it). Since #5151 its
member, signed-in and two-step sign-in counts include current members only,
and **Set Up Integrations** counts active integrations, where before it could
never be completed. Re-record this beat as "done or not done".]**

**[TRANSITION: Maintenance section]**

---

## CHAPTER 9: Maintenance & Operations (30:00 – 35:00)

### REGULAR MAINTENANCE TASKS (30:00 – 31:00)

> "Let's talk about what you should be doing regularly as the IT Manager."

**[CALLOUT: Weekly / Monthly / Quarterly checklist]**

> "**Weekly:** Check the error monitoring page for any new issues. Review
> failed login attempts in the audit log. Verify backups are running
> successfully."

> "**Monthly:** Review platform analytics — are all members logging in? Are
> there modules with zero usage that should be disabled or promoted? Check for
> any pending application updates."

> "**Quarterly:** Review and rotate the encryption keys if your security policy
> requires it. Audit the position/permission assignments — has anyone left the
> department who still has an active account? Are there any position changes
> that haven't been reflected?"

**[CALLOUT: "Keep two administrators"]**

### THE AUGUST 24 UPGRADE, AND THE ONE MIGRATION THAT DOES NOT REVERSE (ADDED 2026-08-24)

**[SCREEN: Terminal — backup, `alembic heads`, `alembic upgrade head`]**

> "This release carries twelve migrations. Same drill as always: back up, run
> `alembic heads` and confirm you get exactly one, then upgrade. The head you
> should land on is `e7a41b6d09c2`."

**[CALLOUT: "Head: e7a41b6d09c2 — confirm it, don't assume it"]**

> "One of the twelve does not reverse, and you should know which before you
> need to know."

**[SCREEN: The equipment-check template builder, before and after — nine item
types collapsing to four]**

> "Equipment-check item types collapse from nine to four. Three old names
> become 'function', two become 'level', and nothing anywhere records which one
> a row started as. The downgrade deliberately leaves them collapsed rather
> than guessing — because a wrong guess renders the wrong control on a safety
> checklist, and that is worse than a modern column name."

> "No data is lost either way. You simply cannot get the old names back."

> "That same migration writes an instruction into any check item whose
> description was empty — the sentence its old type used to imply. If somebody
> wrote their own description, it keeps their words. In the preset library that
> shipped with the product, it touched a hundred and eighty-five items out of
> two hundred and thirty-two."

**[SCREEN: A column list showing several new nullable columns, all empty]**

> "Seven of the twelve deliberately backfill nothing, and I want you to hear
> why, because your first instinct on seeing an empty column is going to be
> that the migration failed."

> "No compartment is sealed. No historical check-in gets an early-arrival
> figure — working one out would mean deciding what each event's start time was
> at the moment somebody tapped, and an event whose start was edited since
> would get a number that was never true. No historical scan is rewritten.
> Training submitted before this has no start time recorded, because blank is
> the truth and nine in the morning would be a guess. Existing email templates
> kept their own colours — until the late-September upgrade, which resets every
> template's wording and colours along with it. Nobody's standing shifts are inferred from their past
> assignments. And a department with no metric preferences gets the built-in
> defaults, not a blank administration page."

---

### THE AUGUST 31 UPGRADE: FORTY-FIVE MIGRATIONS, AND SIX THAT MOVE PERMISSIONS (ADDED 2026-08-31)

**[SCREEN: Terminal — backup, `alembic heads`, `alembic upgrade head`]**

> "The week to August 31 carries **forty-five** migrations. Same drill: back
> up, run `alembic heads`, confirm you get exactly one, then upgrade. The head
> you should land on is `f6a7b8c9d0e1`."

**[CALLOUT: "Head: f6a7b8c9d0e1 — confirm it, don't assume it"]**

> "But the migration count is not the thing to brief your chief on. **Six of
> them move permissions on seeded positions — four take grants away and two add
> new ones**, and nothing restores what the four remove. This is the upgrade
> where somebody opens a screen on Monday morning and it isn't there."

**[SCREEN: The permissions table — the six movements, revocations and grants
side by side]**

> "`compliance.view` comes off the Member position — it reads like an innocuous
> view grant, but it's an accepted alternative on two officer-grade checks.
> `notifications.view` comes off the baseline member and junior ranks, because
> one of the tabs it gates is the Send Log. And `facilities.view` comes off
> regular members, and then off the shared operational officer positions — so
> **if your line officers open the Facilities workspace today, they won't
> tomorrow**."

> "Two new ones are granted rather than taken: `training.configure`, which
> splits the training visibility panel away from `training.manage` so a
> membership coordinator can configure training without being able to edit
> anybody's records; and `users.view_consents`, for the photo-use consent
> roster."

**[CALLOUT: "Only seeded positions move. Your own customized positions are
untouched."]**

**[SCREEN: A member record with an administrative class and a cleared rank]**

> "Separately, and this one is not reversible: **every administrative member
> has their operational rank cleared**. An operational rank isn't decoration —
> the permission resolver unions its default grants into the member's effective
> permissions, so an administrative member holding one held chain-of-command
> access that role was never meant to have."

> "Nothing recorded which ranks it cleared. So the downgrade leaves them
> cleared, deliberately — putting them back would also restore ranks an officer
> cleared on purpose."

**[SCREEN: The edit screen refusing the pair — a 400, and the rank control
disabled for an administrative member.]**

> "And you can't just set the rank again. The API refuses that pair outright —
> four hundred — and the edit screen disables the control. That's the same
> boundary, not a bug: a rank carries chain-of-command permissions with it,
> which is exactly what the administrative class is outside of."

> "So if one of your people genuinely holds an operational rank, **their class
> is what's wrong, not their rank.** Move them out of the administrative class
> first, then set it."

**[SCREEN: Settings → Modules, with Testing Checklist switched off]**

> "One more thing that will generate a support call. The Testing Checklist —
> the page at `/testing` that lists every screen so you can walk them before go
> live — is now a **module**, and this upgrade leaves it **off**. Nothing
> recorded is lost; every mark is still in the database and comes back the
> moment you switch it on. But the page is gone until you do, and nobody will
> connect that to a module they didn't know existed."

**[CALLOUT: "/testing missing? Settings → Modules → Testing Checklist."]**

**[SCREEN: Four migration docstrings, each with a no-op downgrade]**

> "**Four migrations don't reverse**, and in three of them a downgrade that
> _did_ put the old values back would be the more destructive choice. The rank
> clearing you just heard. The recovery of membership standing out of
> membership positions — nothing records which members it reclassified, so
> putting them all back would flatten standings your officers set deliberately.
> And the crew-seat name canonicalization, where EMT and EMS really were one
> seat and splitting them again would have to guess."

> "The fourth is a no-op for the opposite reason: it adds a field to every
> stored seat object, and older readers accept the extra field. There's nothing
> to undo."

**[SCREEN: Empty columns again — qualifications, org chart nodes, testing runs]**

> "And the same rule as last time about empty columns. Member qualifications
> start empty — nothing is inferred from rank, because a department that
> recorded somebody as an EMT _rank_ said where they sit, not which card they
> hold or when it expires. The org chart starts empty because you draw your
> own. Testing runs start empty. **An empty result there is the upgrade
> working.**"

**[PRODUCTION NOTE — 2026-08-31. This is a new chapter, not a revision of the
August 24 one, which stays as it is: it documents a different head and a
different irreversible migration and is still correct for anyone upgrading
across that window. The load-bearing beats here are the **four permission
revocations** and the **Testing Checklist being off** — both are "a thing
disappeared" support calls, which is squarely this script's audience. A
delivery pass that compresses this chapter must not drop either.]**

---

**[CALLOUT: "Empty is a decision here, not a failure"]**

> "Three things to do after the upgrade, none of which the upgrade does for
> you."

> "One: if you want ID cards, turn on the NFC ID Cards integration and grant
> `members.manage_id_cards` to whoever issues them, and `members.check_in` to
> whoever runs a station. It ships off, and it is enforced on the server — not
> just by hiding a screen. One grant is already made for you: since October
> 2026 the seeded **Assistant Membership Coordinator** position holds
> `members.manage_id_cards`."

> "Two: register your label printers, and check the address is reachable from
> the server."

**[SCREEN: Members → select several → Print ID Cards: orientation, front only or
front and back, Code 128 or QR; then the "Accept old badges" switch at the
bottom of the page]**

> "And a badge change to know about. A member's badge no longer carries their
> membership number — anyone can read that in the directory, which meant anyone
> could print a badge that scanned as a colleague. Badges now carry a random
> code the server issues, like MB-7KQ2W9HXRT, unique to the member. Labels,
> printed ID cards and the phone card all encode it. Cards you printed before
> keep scanning until you turn off **Accept old badges** — do that once everyone
> has a reprinted card. A lost badge is cancelled with **Reissue badge** on the
> member's ID card page."

> "Printing a badge for someone else now needs `members.manage` or
> `members.manage_id_cards`, the same as opening their ID card — plain
> membership view no longer covers it. And **Print ID Cards** makes plastic-card
> sized pages — 3.375 by 2.125 inches — that print through any card printer's
> normal driver."

**[SCREEN: Members Admin → Member ID cards — the Cards, Coverage, Tap log and Settings tabs. Then the Card Readers page, and Events Admin → Card Check-ins.]**

> "Cards are no longer managed one profile at a time. **Members Admin, Member ID
> cards** lists every card in four tabs: **Cards**, where you can suspend,
> reactivate, report lost or revoke several at once; **Coverage**, which shows
> current members without a working card and cards still held by former members;
> **Tap log**, with every tap — refused ones included — and an Export CSV; and
> **Settings**, where you choose how many months to keep the tap log, three to
> eighty-four, twenty-four by default. When a member becomes inactive, suspended,
> dropped or archived, their active cards suspend themselves, and come back only
> if the member does."

> "For rooms with a kiosk, the **Card Readers** page lists each room, whether its
> reader is on, and the last seven days of taps and refusals; Events Admin has a
> **Card Check-ins** page for taps against events. A tap from a card nobody
> registered is logged as Unknown card, without the card's number."

**[PRODUCTION NOTE — 2026-12-17. Filmed as `03-admin-15-id-cards`, with three
corrections checked against the code. The Members Admin button reads "Member ID
cards" but the page it opens is titled **ID Cards**. Coverage has a third list,
"Active cards not used in N days" (180 by default), each with Revoke. And Card
Check-ins is a tab in Events Admin's Check-ins area, beside QR Code Analytics,
not a page of its own. An Unknown card row shows an eight-character key from
the card's peppered hash, never the serial.]**

**[PRODUCTION NOTE — 2026-10-06. New beat, about 50 seconds; new footage for
Print ID Cards and the Accept old badges switch (0549b7e0, 5273c49a). Never film
a real badge code; reissue one first. Nothing stops scanning on upgrade: every
existing member gets a code and old badges keep working until the switch is
turned off.]**

> "Three: check who holds `medical_screening.view`. Officers who could
> previously see screening compliance on the Members administration page will
> find it reading 'unknown' until somebody grants it — that was health
> information behind a general management permission, and it isn't any more."

**[CALLOUT: "Expect scheduler assignments to start being refused"]**

> "And warn your schedulers. Position eligibility now applies when they assign
> somebody, not only when a member claims their own seat. If your department
> configured which ranks may run a position, that rule has been enforced
> against members and quietly ignored for schedulers. That is fixed, and it
> will look like a new bug the first time it fires."

> "While you're auditing permissions, check that **at least two active people**
> can manage members. The app won't let you remove the last one — it refuses
> the change rather than locking the department out — but you don't want to
> discover that on the day your only admin retires."

**[PRODUCTION NOTE — 2026-12-18. These three beats are current behaviour, not
upgrade history. The screening beat is filmed in `04-chief-18-admin-numbers`:
without `medical_screening.view` the card shows a dash (not "unknown"). The
eligibility rule is filmed in `04-chief-06-scheduling`, where approving an
exchange stops on a member not cleared for the Driver Operator seat. The
last-administrator refusal is filmed in `03-admin-03-positions` (shots
`last-admin`, `last-admin-why`): taking IT Manager off the only member holding
`*` is refused, which `app/services/admin_continuity_service.py` does as well as
refusing to leave nobody with `members.manage`.]**

### THE SEPTEMBER 6 UPGRADE: TWO MODULES CHANGED ADDRESS (ADDED 2026-09-06)

**[SCREEN: Terminal — backup, `alembic heads`, `alembic upgrade head`]**

> "The week to September 6 carries **thirty-four** migrations. Same drill: back
> up, run `alembic heads`, confirm you get exactly one, then upgrade. The head
> you should land on is `d7c1b95e2a40`."

**[CALLOUT: "Head: d7c1b95e2a40 — confirm it, don't assume it"]**

> "Eleven of the thirty-four don't reverse. Unlike last month, **none of them
> destroys data on the way down** — there is nothing to export first. They are
> either dropping something that held nothing worth restoring, or they are data
> repairs where reversing them would re-break what they fixed."

**[BEAT]**

> "But the migrations are not the headline this time. **Fourteen addresses stop
> working, and not one of them redirects.**"

**[SCREEN: Paste an old `/scheduling/equipment` URL. It lands on the dashboard.]**

> "Watch what that looks like. It does not error. It lands on the dashboard,
> because the catch-all redirect succeeds. So the person following your station
> SOP thinks the link worked and is simply looking at the wrong page."

**[PRODUCTION NOTE — 2026-12-17. Not filmed: this is no longer true. Since the
December 7 merge (#5055), `App.tsx` routes an unknown address to `NotFoundPage`
("Page not found"), not to the dashboard, so an old `/scheduling/equipment`
link now says plainly that it is gone. The advice to update SOP links still
stands; the "looks like it worked" warning does not.]**

**[SCREEN: The two before/after tables from the release notes]**

> "Two things moved. **Equipment checklists** went from Scheduling to Inventory
> — that is eight addresses. And **scheduling administration** moved into the
> Administration section under `/scheduling/admin` — six more. Go and find your
> links: station SOPs, pinned tabs, anything you have emailed."

> "One you cannot fix by editing a document: **end-of-shift reminder
> notifications already sitting in members' bells carry the old address**. New
> ones are correct and these age out in a few days, but expect the question."

**[TRANSITION: To the permission steps]**

> "Six upgrade steps take permissions away from seeded positions, and this is
> the part to brief your chief on."

**[SCREEN: The permission table from the release notes]**

> "`reports.view` comes off Member and Firefighter — that is why a regular
> member could open Administration → Reports at all. `apparatus.view` comes off
> the rank and file. And four more come off Member, Firefighter, Engineer and
> EMT."

**[CALLOUT: "Nothing these six steps take away is granted back automatically"]**

> "Two _other_ steps do add grants back — so do not tell your chief the upgrade
> never grants anything. It is the six removals that are one-way."

**[BEAT — this is the beat that cannot be cut]**

> "One of these is different, and you need to understand it before somebody
> asks. **It is revoked unconditionally — including where your department
> granted it on purpose.**"

> "Two earlier attempts tried to tell a deliberate grant apart from the setup
> screen's mistake. The test they used missed every department that had
> switched those modules off during setup — which left the problem in place for
> exactly the smallest departments, the ones least likely to notice. Nothing in
> a stored position row distinguishes the two, and this grant exposes every
> member's aggregated hours, training and roster data. So it comes off wherever
> it is found."

> "If your department deliberately gave members Reports: grant it again on the
> positions screen after upgrading. A position **you** created is never
> touched."

**[SCREEN: The positions screen, a custom position holding `inventory.*`]**

> "One more to check. Equipment checklists moved into Inventory, and their three
> permissions were renamed to sit inside that module. A module wildcard covers
> its whole module — so **any custom position holding `inventory.*` can now
> author and submit equipment checklists.**"

> "No seeded position grants `inventory.*`, so this only reaches positions you
> built yourself. It is deliberate — a checklist is a list of inventory items —
> but if it is wider than you want, replace the wildcard with the specific
> grants. Separately, the seeded **Quartermaster** position has been given the
> checklist-managing permission itself, `inventory.check_manage`, since
> September 30 — where its grants were still as shipped."

**[PRODUCTION NOTE — 2026-12-14 (#5151). "Replace the wildcard" is now done on
the screen itself: Role Management ticks every box a module wildcard covers,
and unticking one swaps the wildcard for the module's other permissions.
Before, a wildcard position opened with empty boxes, so footage of
`inventory.*` with nothing ticked is out of date. Say: "untick the checklist
boxes, and the wildcard becomes the other Inventory permissions".]**

**[PRODUCTION NOTE — 2026-12-18. Filmed as `03-admin-24-wildcard`. The
Inventory group also lists the three `storefront.*` permissions, which
`inventory.*` does not cover, so the group's own box shows a dash rather than a
tick. The capture opens with the step-up already confirmed, so no "Confirm it's
you" dialog is filmed; the Quartermaster's `inventory.check_manage` is shown
without its September 30 date.]**

### GMAIL AND MICROSOFT 365 EMAIL NEVER WORKED (ADDED 2026-09-06)

**[SCREEN: Settings → Email, Gmail selected]**

> "This one is uncomfortable, so I will be direct. If your department is on
> **Gmail or Microsoft 365** for outbound email, **it has never sent a
> message**."

**[BEAT]**

> "The form saved your credentials under one set of keys and the sender read a
> different set, so it resolved no mail host at all. Every message failed —
> after a green 'Email settings saved' toast. And it failed **in preference to**
> a working server-wide SMTP configuration, because the organization's own
> section wins whenever it is switched on."

**[SCREEN: Re-open Settings → Email, confirm From address and app password]**

> "Both work now. Re-open Settings → Email, confirm the From address and app
> password, and use the new **Test Connection** button — it signs in to the
> provider without saving anything."

**[SCREEN: Point at where the OAuth Client ID / Secret fields used to be]**

> "The Gmail and Microsoft **OAuth Client ID and Client Secret** fields are
> gone, and the upgrade deletes what was stored in them. They never did
> anything — no token was ever obtained and there was no send path — and the
> onboarding test reported them 'valid' on string format alone. That step does
> not reverse, which costs nothing, because nothing read those values."

**[CALLOUT: "Microsoft 365: Basic auth for SMTP is being retired"]**

> "And a deadline. Exchange Online is retiring Basic authentication for SMTP
> submission — unchanged through December 2026, disabled by default for existing
> tenants at the end of it, gone in the second half of 2027. An app password
> **is** Basic auth."

**[SCREEN: Microsoft 365 → App registration (OAuth) option]**

> "Settings → Email now offers **App registration** alongside it. You will need
> the tenant ID, the application ID and a client secret, the `SMTP.SendAsApp`
> application permission, and `SendAs` on the sending mailbox. Nothing changes
> for a working app-password setup until you choose to move."

**[PRODUCTION NOTE — 2026-12-18. The Microsoft 365 half is filmed as
`03-admin-20-microsoft-365`, as the form now stands. App registration (OAuth)
is marked Recommended and App Password is marked "Basic auth — retiring". The
form's own warning gives the deadline: disabled by default for existing
tenants at the end of December 2026, and not offered to tenants created after
that. The video adds a step the script leaves out: an Exchange administrator
registers the application's service principal in Exchange Online PowerShell.
It shows Test Connection refused with the backend's message for a token that
Exchange rejected, then passing once SendAs is granted. The Gmail half and the
removed OAuth fields are release history and are not filmed.]**

### CLAUDE (MCP): AN INTEGRATION THAT IS OFF (ADDED 2026-09-06)

**[SCREEN: Integrations → Claude (MCP), disconnected]**

> "New in the integrations catalog: **Claude (MCP)**. It lets Claude answer
> questions about your department's Logbook — the roster, shifts, training,
> inventory, apparatus, meetings."

**[CALLOUT: "Off by default · needs a key · redacts everything personal"]**

> "Three things about it, and they are all deliberate. It is **off on every
> installation** until an administrator connects it. Then it still answers
> nothing until an IT administrator **mints a service key** — those are two
> separate steps on purpose."

**[SCREEN: The connect form with the three data switches visibly off]**

> "And three areas sit behind their own switches, all off: finance totals,
> medical-screening status, and the full duty schedule. Without the schedule
> switch it only sees shifts open to all members — what any member could see
> anyway. Three write tools are behind a fourth switch, also off. **Tools you
> have not switched on are not even listed to the client.**"

**[BEAT]**

> "The part your members will ask about: **personal information never leaves.**
> Phone, email, home address, date of birth, emergency contacts, photo,
> membership and certification numbers, medical results — stripped from every
> answer at every depth. And every piece of free text is scrubbed of email
> addresses and phone numbers, so a note cannot carry them out either."

**[SCREEN: The service key panel, key redacted]**

> "The key is shown **once** and stored only as a digest. Issuing and revoking
> it needs a new permission that only the IT Manager position holds. Every tool
> call, issue and revocation is audit-logged."

> "If you do not want it, do nothing. It is already off."

**[PRODUCTION NOTE — 2026-12-17. Filmed as `03-admin-13-claude`, following the
connect form as it now stands: four data switches, not three (medical supply
inventory was added); an Access setting, Read-only or Read and write, in
place of a separate write switch; and a fifth switch, off, for members
connecting with their own account. The form also says that a personal detail
typed into a published document or note is not detectable, which the
narration repeats.]**

### THE SEPTEMBER 12 UPGRADE: NOTHING MOVED, THREE THINGS CHANGED HANDS (ADDED 2026-09-12)

**[SCREEN: Terminal — backup, `alembic heads`, `alembic upgrade head`]**

> "The week to September twelfth carries **twelve** migrations. Same drill: back
> up, run `alembic heads`, confirm you get exactly one, then upgrade. The head
> you should land on is `0533644945cd`."

**[CALLOUT: "Head: 0533644945cd — confirm it, don't assume it"]**

> "And the first thing to say about this one is what it **doesn't** do. **No
> module changed address. No URL was retired.** Nothing your department has
> bookmarked breaks. After last window, that's worth saying out loud before
> anyone goes hunting."

**[BEAT]**

> "One migration doesn't reverse, and it's a narrow one — it settles event
> request preference values onto the fixed vocabulary the forms and the
> coordinator's board are written against. The original free text isn't
> recoverable, which is why it's one-way. Its scope is deliberately tight:
> **only values outside the vocabulary get touched.** A request that says
> 'specific dates' without naming one is left alone, and outreach types are
> left alone entirely — a type that isn't in today's list might be one the
> department genuinely offered and has since retired."

> "One more reverses and you almost certainly don't want to. I'll come to it."

**[CALLOUT: "3 changes take effect without anyone asking"]**

> "Three things change what a department can do or see, and nobody requested
> any of them. That's what this chapter is for."

#### 1. THE TREASURER CAN NOW APPROVE PURCHASE REQUESTS

**[SCREEN: The Treasurer position's finance permissions, before and after]**

> "Two finance permissions — approve, and configure approvals — were defined,
> and both gated real screens. **No position shipped holding either one.** The
> only account that could reach them was the IT Manager, through its wildcard.
> So the person with the keys to the server was the only person who could sign
> off a purchase."

> "Here's what that actually cost departments. A submitted request waits in
> **Pending Approval** for somebody holding the approve permission — and with
> nobody holding it, **every submitted request sat there with nobody able to
> action it.** A request no chain applied to was stranded the same way."

**[SCREEN: Finance → Approvals: a pending request with Approve and Deny; then a
purchase request's detail page showing the same two buttons]**

> "Since the end of September there's somewhere to do it, too: a **Finance →
> Approvals** screen lists everything waiting, and the request's own page has
> **Approve** and **Deny** for whoever holds the permission — including a
> request no approval chain applies to."

**[SCREEN: Finance → Approvals: "Requests waiting on you.", the Waiting on
column, and a row badged "Not assigned to you" on an admin's screen; click
the row's "Approve as admin" through to the "Approve as approvals admin" dialog
and its Override reason box]**

> "One correction to that, and it matters for how you set the chains up. A step
> in an approval chain names its approver — a position, a permission, a
> specific person or an email address — and **only that approver can act on
> it.** The Approvals screen lists the steps waiting on you, and every pending
> step says who it's waiting on. Someone who holds the configure-approvals
> permission can still act on a step that isn't theirs — but they have to type
> an **override reason**, and the override is logged. A step with no named
> approver falls back to anyone holding the approve permission."

**[SCREEN: Finance → Approval chains: the warning chip on a step nobody can
act on, and the page banner reading "N approval steps have no one who can act
on them…"]**

> "And the chains page now checks your work: a step whose position has nobody
> in it, or whose person has left, gets a warning chip with a count of the
> requests stuck behind it."

**[PRODUCTION NOTE — 2026-10-06. New beat, about 45 seconds; re-time this
chapter and re-record both [SCREEN] cues (finance approvals, backend fbab5716 +
frontend cfa518ca). The earlier take said everyone holding the approve
permission can act on any step; that is no longer true wherever a step names an
approver. SoD still blocks approving your own request. Emailed one-click
approval links stop working once a step is no longer an Email-approver step.
UPGRADING.md carries the operator note; check it before filming.]**

**[PRODUCTION NOTE — 2026-10-04. Rewritten. "With no approval chain configured
at all, requests skip approval entirely" was wrong: such a request waits in
Pending Approval. Until 2026-09-30 nothing in the app could move it; the
Approvals screen arrived 2026-09-29 and approve/deny for chain-less requests on
2026-09-30. New footage needed for the screen cue; about 10 seconds longer,
re-time this chapter.]**

**[CALLOUT: "Gated grant — only where finance is exactly view + manage"]**

> "The upgrade grants both to the Treasurer. And this is the part to pay
> attention to: **it's gated.** It only applies where that position's finance
> permissions are exactly view and manage — the combination that ships. Any
> other shape and it's left alone."

> "Which means: **if you deliberately limited your Treasurer to view and
> manage, meaning 'no approval powers', go and look at that position after you
> upgrade.** Nothing in the stored row distinguishes your decision from the
> untouched default, so it gets treated as the default."

> "It does **not** enable self-approval. That's refused whoever holds the
> permission. Self-_denial_ is allowed on purpose — withdrawing your own
> request isn't a conflict of interest."

#### 2. PROPERTY-RETURN REPORTS WERE READABLE BY THE WHOLE DEPARTMENT

**[SCREEN: The Reports folder's visibility, then the new member-separations
folder]**

> "When a member leaves and the system generates a property-return report, it
> was filed into the **Reports** folder. That folder is visible to the whole
> organization. So anyone with plain document access could read it."

**[BEAT]**

> "And that report names the departed member, quotes the **reason** for the
> separation — involuntary ones included — and prints their home address, so
> the letter can be posted to them."

**[CALLOUT: "Now leadership-only. The migration moves the reports already
written."]**

> "They now go to a leadership-only folder. The migration creates it and
> **moves the reports that are already sitting in Reports.** You don't have to
> do anything."

> "This is the one that reverses and you don't want to reverse. Its downgrade
> puts the reports back in Reports — it restores the disclosure along with the
> schema. That's for a rollback, not a decision."

> "What I'd actually do is tell whoever handles separations where the reports
> live now, and have a think about who's been able to read them until today."

**[PRODUCTION NOTE — 2026-12-18. Filmed as `03-admin-23-folder-rights`,
"Who Opens the Built-in Folders", as the app now stands rather than as an
upgrade. The folder is named Member Separations and opens to members who can
manage member profiles, not to leadership in general: the Treasurer, who
manages documents, does not see it. The video shows the Fire Chief's thirteen
folders, the letter in Member Separations, each folder's read-only Module
rights in Manage folder, the Treasurer's view with Finance and without
Member Separations, and a firefighter's ten. The migration that moved the
reports out of Reports is release history and is not filmed.]**

#### 3. PUBLISHED EVENT-REQUEST FORMS KEEP WORKING

**[SCREEN: Events → Settings → Public Requests → Overview, the accept-public-requests toggle]**

> "There's a setting called 'accept public event requests'. It worked on the
> API path. It was **never read** by the Forms path — which is the one your own
> 'Generate Event Request Form' button produces, and the one the settings
> screen tells you to publish."

> "This release makes both paths read it. Which, left alone, would have
> **silently switched off community requests** at every department with a
> published form — toggle already showing off, no error anywhere, and requests
> just stop arriving."

**[CALLOUT: "The migration writes down what was already true"]**

> "So the migration turns the flag on for every department whose published form
> was genuinely feeding the pipeline. It sets it **unconditionally** for those,
> not only where the key is missing — because a stored 'false' can't have meant
> 'don't take requests from my published form' when the toggle never controlled
> that form in the first place."

> "Departments with no such form are untouched and keep the default, which is
> off."

> "If you publish a request form and you **don't** want public submissions —
> the toggle controls it properly now. Events, Settings, Pipeline."

#### AND ONE THING EVERY MEMBER WILL NOTICE

**[SCREEN: A department loading with the left sidebar]**

> "Last one, and this is the one you'll get asked about on the day. **Everyone's
> navigation moves to the left sidebar.**"

> "Setup has always asked whether the department wants the menu across the top
> or down the side. The answer only ever reached the browser that gave it — it
> was saved in local storage, and the copy sent to the server was read by
> nothing. So the officer who ran setup saw their choice, and every other
> member saw the default, and there was no screen anywhere to change it."

**[CALLOUT: "Settings → General → Profile → Navigation Layout"]**

> "It's a department setting now, which is the fix. But an upgraded install has
> no stored value, so on the first page load **everyone gets the left sidebar**
> — including the officer whose browser was showing the top bar. There was
> nothing to migrate; the old value was never reachable from the server."

> "If your department wants the top bar, set it once: Settings, Organization,
> Profile, Navigation Layout. It applies to everybody from their next page
> load."

### THE LATE-SEPTEMBER UPGRADE: EMAIL, NEW POSITIONS, AND GEAR REMINDERS (ADDED 2026-09-30)

**[SCREEN: Terminal — backup, `alembic heads` printing one line,
`alembic upgrade head`]**

> "Coming from the September twelfth release, this one carries **fifty-two**
> migrations. Same drill: back up, run `alembic heads`, confirm it prints
> exactly one line, then upgrade. The head you should land on is
> `601fdb28ab8c`. And the rule hasn't changed — **never downgrade to fix a
> fork.**"

**[CALLOUT: "Head: 601fdb28ab8c — confirm it, don't assume it"]**

**[BEAT — the one that can stop the restart]**

> "Check `FRONTEND_URL` **before** you restart. In production the backend now
> refuses to start while it points at the machine itself — unless
> `ALLOWED_ORIGINS` names a public address it can use instead. Run the
> preflight check from the next section and it'll tell you."

**[SCREEN: Email Templates → a template with the Previous version (before the
redesign) panel open]**

> "Several migrations rewrite data, and the two that will surprise people are
> about email. One, `b795d1b3401b`, moves every template nobody edited onto the
> current design. The other, `15c5bc7700aa`,
> **resets every template — edited ones included** — wording, footer and
> colours. Nothing is deleted: it saves the old wording first, and **Email
> Templates** shows it in a **Previous version** panel with **Load this
> wording**. Tell whoever looks after your templates before they notice."

**[SCREEN: Positions list — Chief, and the new vacant Compliance Officer]**

> "Three things appear in your positions. The seeded **Fire Chief** is now
> called **Chief** — only where nobody renamed it; permissions and holders don't
> move. There's a new **Assistant Membership Coordinator**, who helps run
> applicants without editing member records. And a new **Compliance
> Officer**, held by nobody."

**[CALLOUT: "The Compliance box is live the moment the upgrade finishes"]**

> "That last one comes with a **Compliance suggestion box that's already
> accepting submissions**. Until somebody holds the position, anything filed
> there waits unread. And appointing someone grants `training.manage` and
> starts copying them on urgent certification alerts. So either appoint before
> you announce the upgrade, or open Administration, Forms and Communications, Suggestion
> Boxes, and untick **Accepting submissions**."

**[SCREEN: `GET /api/v1/users/property-return-reminders/overdue` output, then
the Property Return Reminder email template]**

> "One more that goes out by itself. Dropped members who still have department
> gear now get a reminder email — thirty days after the drop, then ninety —
> copied to your Chief, Quartermaster and IT Manager. **The first run after you
> upgrade reaches your whole backlog at once.** So pull the overdue list first,
> mark returned gear as returned, and fix any wrong drop dates."

> "And if an election is open across the upgrade, re-check its eligibility
> afterwards. The meeting-attendance rule for voting now counts only meetings
> since the member joined, up to today — so some members' percentages move with
> no setting touched."

> "Everything else — and there's a lot of it — is in `docs/UPGRADING.md`. Read
> the entries dated late September before you restart, not after."

**[PRODUCTION NOTE — 2026-09-30. New section. The beats that cannot be cut are
the **FRONTEND_URL refusal**, the **template reset** (edited templates
included), the **live Compliance box**, and the **first-run property-return
backlog**: each is something that happens to a department without anyone
asking. Head and migration count are taken from the code at `f9897a4a`.]**

### ASK BEFORE YOU RESTART (31:00 – 32:15) — ADDED 2026-08-19

> "The next section is about the app refusing to boot. Before we get there —
> there's a way to find out _first_, and it takes under a minute."

**[SCREEN: Run the preflight check against the production compose set.]**

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  run --rm --build backend python -m app.preflight
```

> "Zero means this configuration starts. One means it doesn't, and it lists what
> is blocking. Two means a value is malformed. Run it before every upgrade —
> otherwise the way you discover a configuration problem is by losing the
> service, at whatever hour you chose to deploy."

**[SCREEN: Show a run exiting 1, with the blocking items listed.]**

**[CALLOUT: "--build, and the same -f files. Get either wrong and it's
answering about a different configuration."]**

> "Two details, and both of them will quietly lie to you if you skip them.
> **`--build`** — without it, `run` uses the image that's already sitting there,
> so you'd be checking the version you're replacing rather than the one you're
> deploying. And **pass the same `-f` files your deployment actually uses** — a
> bare `docker compose run` evaluates only the base development configuration,
> which has different HTTPS enforcement and different docs settings, and it will
> cheerfully tell you a stack nobody runs is fine."

**[SCREEN: Run `python -m app.preflight --compose docker-compose.prod.yml`,
showing a list of named dropped settings.]**

> "There's a second mode that's specific to your job. `--compose`, with a path
> to a compose file, tells you which settings that file **drops** — values
> sitting in your `.env` that never reach the container because nothing passes
> them through."

**[CALLOUT: "A dropped setting used to become a default silently. That's how
production ends up running a development value with nothing saying so."]**

> "That's the failure mode this exists for. You set something in `.env`, you
> believe it's in effect, and the container never received it — so it fell back
> to a default and nothing anywhere told you. Now it's named."

### WHEN THE APP REFUSES TO START (31:00 – 31:30)

**[SCREEN: Show a startup log with a CRITICAL security line]**

> "In production, a few misconfigurations stop the app booting instead of
> letting it run in a weakened state. Two you might hit:"

> "**Database or Redis TLS without a CA.** If you turn on `DB_SSL` or
> `REDIS_SSL` but don't point at a CA certificate, the connection is encrypted
> but nobody's identity is checked — which looks secure and isn't. Set
> `DB_SSL_CA` / `REDIS_SSL_CA`. If you genuinely accept the risk on an
> isolated network, `SECURITY_ALLOW_UNVERIFIED_TLS=true` gets you booting, and
> it's logged every single time you start so nobody forgets."

> "**Rate limiting turned off.** `RATE_LIMIT_ENABLED=false` is for load
> testing, not production — it strips brute-force protection off every login
> and public endpoint. Production refuses to start with it disabled."

**[CALLOUT: "The app failing to start IS the safety feature"]**

> "One related thing, if you front The Logbook with your own proxy or you've
> tuned the bundled one. The bundled nginx now allows 400 concurrent requests
> per address, and the API zone is fifty requests a second with a burst of six
> hundred — the first hundred of a burst go straight through and the rest queue
> rather than being refused. The old limit was ten, and one dashboard load makes
> about twenty API calls, so a single member could be refused just opening the
> page, and a station full of people behind one address more so. The sign-in
> limits did **not** change; they're brute-force controls."

**[PRODUCTION NOTE — 2026-10-06. New beat, about 30 seconds, voice-over only
(43582b39). A host-installed copy of the old config keeps the old limits —
tell viewers to compare. The sign-in limits are an open decision in
KNOWN_LIMITATIONS: the sixth member to sign in at one station within a minute
is refused.]**

**[PRODUCTION NOTE — 2026-12-18. "Ask Before You Restart" and this section are
recorded together as `03-admin-22-preflight`, as title cards. The refusal card
is real `python -m app.preflight` output from a production configuration with
rate limiting off. One correction: the `--compose docker-compose.prod.yml` form
above does not work as written — the path is read inside the container, so the
file has to be mounted, and the production override alone does not hold the
backend's `environment:` block. The video uses the mounted form from
`docs/UPGRADING.md` ("Find the gaps before an upgrade gates on them").]**

### UPDATING THE LOGBOOK (31:30 – 33:00)

> "When a new version of The Logbook is released, updating is straightforward
> with Docker."

**[SCREEN: Show terminal commands]**

```bash
cd the-logbook
git pull origin main
docker compose down
docker compose up -d --build
```

> "Pull the latest code, stop the services, rebuild and restart. The backend
> will automatically run any new database migrations on startup."

> "One thing to be aware of on a production box: these bare `docker compose`
> commands only stay in the hardened production configuration if your
> deployment is pinned to it. If you installed with the automated installer, it
> already set a `COMPOSE_FILE` line in your `.env` that includes
> `docker-compose.prod.yml`, so a plain `docker compose up -d --build` keeps the
> production posture — you're fine. If you deployed manually without that line,
> add `-f docker-compose.yml -f docker-compose.prod.yml` to these commands, or
> you'll quietly rebuild in development mode and skip the startup security gate."

**[CALLOUT: "Always back up your database before updating"]**

> "Before any update, I recommend backing up your database."

```bash
docker compose exec mysql mysqldump -u root -p intranet_db > backup_$(date +%Y%m%d).sql
```

> "This creates a timestamped SQL dump. If anything goes wrong with the update,
> you can restore from this backup."

### BACKUP STRATEGY (33:00 – 35:00)

> "Speaking of backups, let's talk strategy. You need to back up two things:
> the database and the uploaded files."

**[CALLOUT: Two-box layout: "Database" and "File Storage"]**

> "**Database:** The MySQL database contains all your members, events, training
> records, meeting minutes — everything. Use `mysqldump` on a schedule or
> configure automated backups."

> "**File Storage:** Uploaded documents, member photos, logos, and attachments
> are stored in the uploads volume. Back this up alongside the database."

> "**Encrypted at rest:** personal phone numbers, postal addresses, email
> addresses, dates of birth, emergency contacts, leave reasons, performance
> evaluations and the notes officers keep about people are stored as ciphertext, and the upgrade encrypts the existing values in place. Screens and
> exports look the same. Two consequences: **backups taken before the upgrade
> still hold the plain values** for as long as you keep them, so expire or
> re-encrypt them on your data-protection schedule; and losing `ENCRYPTION_KEY`
> and `ENCRYPTION_SALT` loses those values."

> "**Departments with their own file store:** if a department moved its files to
> an S3 or MinIO bucket or a Google Shared Drive, the nightly backup does not
> download them. Check with
> `python scripts/migrate_uploads_to_remote.py --stores` — that's the move
> command's new name; the old `--buckets` flag still works. On a Shared Drive, a
> deleted file sits in the drive's trash for thirty days and a drive manager can
> restore it with its id intact, so don't empty that trash by hand."

> "**Audit archives:** One more, and it's easy to miss. When old audit entries
> pass the seven-year retention period, they're exported to archive files and
> removed from the database. Those archives are the _only_ copy of your oldest
> audit history — back up that directory too."

> "Now, the good news: if you're running the production compose file, you don't
> have to wire any of this up yourself. There's a backup service built in."

**[SCREEN: Show the `backup` service in docker-compose.prod.yml]**

> "Every night it snapshots the database, the uploads, and the audit archives
> into a backups volume, and prunes anything older than your retention setting,
> except the first backup of each month, which it keeps for a year. Four
> environment variables control it: `BACKUP_TIME`, which is the run time in
> UTC; `BACKUP_RETENTION_DAYS`; `BACKUP_RETENTION_MONTHS`; and
> `VERIFY_EVERY_N_BACKUPS`."

**[SCREEN: Show BACKUP_TIME, BACKUP_RETENTION_DAYS, BACKUP_RETENTION_MONTHS,
VERIFY_EVERY_N_BACKUPS]**

> "That last one is my favorite feature in the whole platform, and I want to
> explain why it matters."

**[CALLOUT: "A backup you've never restored is a hope, not a plan"]**

> "Every seventh backup, the service takes the dump it just made, starts a
> scratch MySQL server inside the backup container — never your live database —
> loads the dump into it, checks that the tables actually came back, and throws
> the scratch server away. It proves the backup restores. If that check ever
> fails, the run fails, and the drill runs again every night until it passes."

**[PRODUCTION NOTE — 2026-12-16 (#5341). The drill used to load the dump into a
throwaway schema on the live MySQL server, as root, and once ran that server
out of memory while still reporting success. In the production compose it now
runs a private MySQL inside the 1 GiB backup container, and a one-off
`RUN_ONCE=1` run exits nonzero when the drill fails. Narration updated; no new
footage unless the `backup` service on screen still shows
`MYSQL_ROOT_PASSWORD` — it now shows `BACKUP_VERIFY_LOCAL: "1"` and
`mem_limit: 1024M`. The Unraid templates have not changed.]**

**[PRODUCTION NOTE — 2026-12-14 (#5151). A failed run or drill now also shows
every administrator a red "The last backup failed" banner in the app until a
run succeeds, and "No backup has run for two days" appears when the sidecar
has recorded no finished run in 48 hours. Before, a failed drill was recorded
as a successful run and showed only in the logs. Add a line: "and the app tells
your administrators too, with a red banner, until a run succeeds".]**

> "I have seen departments discover their backups were empty at the exact
> moment they needed them. This is the thing that prevents that."

**[SCREEN: `docker compose logs backup` showing a passing verification]**

> "You can also run a drill by hand against any archive:"

```bash
docker compose exec backup bash /scripts/verify_backup.sh \
  /backups/logbook_backup_20260731_020000.tar.gz
```

> "Two things the service can't do for you. First, that backups volume is on
> the same machine — sync it somewhere else. S3, a NAS, another building. A
> backup that dies with the host is not a backup."

**[CALLOUT: "Sync backups OFFSITE — same host is not a backup"]**

> "Second, and this one bites people: your encryption keys are deliberately
> _not_ in the backup, so a leaked archive doesn't leak your credentials. But
> that means a database backup without its `ENCRYPTION_KEY` and
> `ENCRYPTION_SALT` cannot decrypt the encrypted fields. Store those offline,
> in two places, and keep retired keys with the backups from their era."

**[CALLOUT: "No keys = no decryption. Store them offline, separately."]**

> "For HIPAA, ensure backups are encrypted and access-controlled — and write
> your recovery objectives down. How much data can you afford to lose, and how
> long can you be down? The docs walk through setting both."

**[TRANSITION: Common tasks]**

---

## CHAPTER 10: Privacy, Retention & Member Data Rights (35:00 – 39:00)

### RECORDS RETENTION (35:00 – 36:30)

**[SCREEN: Settings → Organization → Retention]**

> "Here's a question most departments have never had a good answer to: how long
> do you actually keep things? Not policy-on-paper — how long does the _system_
> keep them?"

> "Now you set that. Each class of record has its own retention: message
> history, notification logs, form submissions. Message history defaults to
> ninety days. The other two default to keeping everything forever, so nothing
> disappears until you deliberately opt in."

**[SCREEN: Show the retention table with the three record classes]**

> "Every class has a minimum you can't go below. That's not the platform being
> bossy — it's a guard against typing three when you meant thirty and erasing
> last month. The floor is enforced when you save it _and_ again when the job
> runs, so even a value edited straight into the database gets clamped."

**[CALLOUT: "Floors prevent a typo from erasing recent records"]**

> "One deliberate omission, and I want to be clear about it: **documents and
> meeting minutes are never automatically deleted.** Those are official
> records. Destroying them is a decision a person makes under your department's
> records schedule — not something a timer does at three in the morning."

**[CALLOUT: "Documents & minutes: never auto-deleted, by design"]**

### MEMBER DATA RIGHTS (36:30 – 38:00)

**[SCREEN: A member's Settings → Security page showing Privacy Choices and Your Data]**

> "Two things your members can now do without asking you."

> "First, **privacy choices**. Photo use, appearing on the public roster, and
> text-message notifications. None of these are required for membership, and
> here's the part that matters legally: if a member has never answered, the
> system treats it as a no. Silence is never consent. Text messaging especially
> — US telephone rules require express opt-in, and this is where you get it."

**[SCREEN: Show the three consent checkboxes, one labeled "(not answered)"]**

> "Every change lands in the audit log, so you have a permanent record of who
> agreed to what and when. That log can't be edited, which is exactly what
> makes it useful as a consent record."

> "Second, **Download my data**. A member clicks one button and gets everything
> the system holds about them as a file — profile, training, attendance, dues,
> medical screening, all of it. No password hashes, no two-factor secrets, and
> no ability to point it at anyone else's record."

**[CALLOUT: "Members export their own data — you don't assemble it"]**

> "When someone asks 'what do you have on me,' that used to be your afternoon.
> Now it's their thirty seconds."

### ANONYMIZING A DEPARTED MEMBER (38:00 – 39:00)

**[SCREEN: An archived member's profile → Membership tab → Account status,
**Anonymize member** → the dialog's Removed and Kept panels → type the member's
name → **Anonymize** enabled (do not confirm).]**

> "Last one, and it's the one to understand before you use it. When a member
> leaves, you still need their history — training completions, attendance
> percentages, what gear they had. You do _not_ need their home address, date of
> birth, and medical details forever."

> "**Anonymize** splits those apart. It scrubs the identity — name, contacts,
> address, birthdate, photo, emergency contacts, medical findings, even the
> original application with its interview notes and uploaded ID. It keeps the
> operational record: certifications, hours, attendance, property custody, and
> the _fact_ that a medical clearance existed and when it expired."

> "It also deletes the certificates they uploaded with their own training
> reports — the photo of a CPR card, say — and the documents attached to their
> training records, including ones an officer uploaded. The training record
> stays and still counts; the files are gone. So if a sign-in roster or a
> skills sheet on that record is something the department must keep, download
> it first."

> "Same goes for the member's personal folder under **Member Files** in
> Documents: anonymizing deletes it, everything in it. Their property-return
> letter in Member Separations stays, with the items and values, but the home
> address and the reason they left come off it. And where they taught a class,
> the instructor now reads 'Former member'. Excused meetings stay excused."

**[CALLOUT: "Identity removed. History kept."]**

> "Two things it never touches: the audit log, because it's cryptographically
> chained and rewriting it would break integrity verification — the
> anonymization event itself records only an internal ID, never the name. And
> election records, because ballot signatures have to stay intact."

> "You type their name to confirm, and afterwards they leave the roster — they
> can't be reactivated."

> "One more thing it leaves alone: a **History** record. If your department
> keeps one for the member, it holds its own copy of their name and details, and
> anonymizing doesn't touch it. If the request should reach that record too, ask
> your historian to edit or delete it — a published record has to go back to
> draft first."

> "It's irreversible, it only works on members who've already been dropped or
> archived, you can't run it on yourself, and you can't run it on someone who
> still holds permissions you don't — a departed chief keeps their positions.
> Do it _after_ departure clearance
> is finished and after whatever waiting period your retention policy sets."

**[CALLOUT: "Irreversible — run after clearance, per your retention policy"]**

> "And tell people on their way out to download their data first. It saves a
> phone call six months later."

**[TRANSITION: Common tasks]**

---

## CHAPTER 11: Common Admin Tasks Quick Reference (39:00 – 42:00)

### QUICK REFERENCE (39:00 – 42:00)

> "Let me wrap up with a quick-reference of the most common tasks you'll perform
> as IT Manager."

**[SCREEN: Show each task as a quick demonstration — 15-20 seconds each]**

> "**Resetting a member's password:** Members → Administration → Member
> Management → **Reset Password** on the member's row."

**[SCREEN: Quick demo of the flow]**

> "**Disabling an account:** When someone leaves the department, open their
> profile and select **Change status**, at the top. Only
> an active member can sign in, so any other status stops login and keeps their
> historical data."

**[SCREEN: Quick demo]**

> "**Adding a new position:** Organization Settings → Role Management → **Create
> Custom Role**. Name it, set permissions, save."

**[SCREEN: Quick demo]**

> "**Viewing who has access to what:** Organization Settings → Role Management. Click any
> position to see its permissions. Click any member to see their combined
> permissions from all positions."

> "**Checking system health:** Navigate to the admin dashboard. Green = healthy.
> Or from the command line: `curl http://localhost:3001/health`."

> "**Generating reports:** Reports module → choose report type → set date range
> → export as PDF or CSV."

**[SCREEN: Quick demo of report generation]**

> "That's the complete IT Manager guide. You now know how to manage members,
> configure permissions, secure the platform, set up integrations, and maintain
> the system. If you have questions or run into issues, the GitHub community is
> active and helpful."

> "In the next video, we look at The Logbook from the Fire Chief's perspective —
> the operational and leadership view."

**[SCREEN: End card with subscribe, next video link, and playlist link]**

---

## Clip Extraction Guide

| Clip                          | Timecode    | Standalone Title                               |
| ----------------------------- | ----------- | ---------------------------------------------- |
| Adding a New Member           | 5:00–6:30   | "How to Add a Member to The Logbook"           |
| Bulk CSV Import               | 6:30–8:30   | "Importing Your Roster via CSV"                |
| Customizing Permissions       | 10:00–14:00 | "Position & Permission Management Explained"   |
| Setting Up 2FA                | 14:00–15:30 | "Enabling Two-Factor Authentication"           |
| IP Security Setup             | 15:30–16:30 | "Restricting Access with IP Security"          |
| Salesforce Service Account    | 22:30–24:30 | "Secure Salesforce Service-Account Sync"       |
| Email Configuration           | 24:30–25:30 | "Setting Up Email Notifications"               |
| Updating The Logbook          | 31:30–33:00 | "How to Update The Logbook (Docker)"           |
| Backup Strategy               | 33:00–35:00 | "Backing Up Your Logbook Data"                 |
| Records Retention             | 35:00–36:30 | "How Long Does The Logbook Keep Your Records?" |
| Member Data Rights            | 36:30–38:00 | "Privacy Choices & Data Export for Members"    |
| Anonymizing a Departed Member | 38:00–39:00 | "Removing a Former Member's Personal Data"     |
| Admin Quick Reference         | 39:00–42:00 | "IT Manager Quick Reference Guide"             |

## AUGUST 14 RELEASE INSERTS — OPERATIONS, PERMISSIONS, AND PRIVACY

### Insert in Security Configuration — 1:15

**[SCREEN: audit archive directory modes, then a personal export with officer-only training fields absent.]**

> "New audit archive directories are owner-only—zero-seven-zero-zero—and files
> are zero-six-zero-zero from the instant they are created. Existing archives
> are not changed automatically, so audit the historical path during upgrade.
> Personal-data exports also honor Training result visibility: hiding an
> officer-only shift evaluation in the app hides it from a newly generated
> trainee export. Existing downloaded files are not recalled."

### Insert in Position & Permission Management — 0:45

**[SCREEN: `members.view` role sees Directory but not Scanner; add `users.view`, refresh, show Scanner.]**

> "Directory access and scanning are intentionally different. `members.view`
> opens redacted colleague profiles. The ID-card scanner requires `users.view`
> or `members.manage`. Navigation and direct-route protection use that same OR
> rule, so do not grant broad user access merely to make a menu item appear."

### Insert in Maintenance & Operations — 1:15

Use the TLS and migration narration from Script 01. Also show
`AUDIT_LOG_LEGACY_MAX_ID` as a one-time upgrade boundary, explain that new
installs leave it at zero, and state that account reset cannot target an account
holding permissions the operator lacks.

**EDITOR:** Add 3:15 total and re-time Chapters 5 onward and the clip table.

### Added 2026-08-19 — written in-script, not queued

Two new sections are already in the script body above:

- **Chapter 5, "Brute-force protection, and which way each control fails"**
  (~1:15). The load-bearing beat is that breached-password checking fails
  **open** and CAPTCHA fails **closed**, deliberately and in opposite
  directions. Do not let a delivery pass compress that into "both are security
  checks" — the whole point is that they are not interchangeable.
- **Chapter 9, "Ask before you restart"** (~1:15). The preflight check, plus
  `--compose` for dropped settings.

**EDITOR:** a further **~2:30** on top of the 3:15 above. Chapter 5's addition
re-times everything from 17:30 onward; Chapter 9's addition re-times only
Chapter 9 and the clip table's last rows. Both land inside existing chapters, so
no re-ordering. Final timecodes are a recording-production task.

**Demo environment:** the `--compose` beat needs a compose file that genuinely
drops a setting present in `.env`, or the output is an empty list and the
section has nothing behind it. Prepare that fixture before the shoot.

### Added 2026-08-24 — written in-script, not queued

Two new sections are in the script body above:

- **Chapter 7, "Network label printers"** (~2:00). The load-bearing beat is
  that **the server opens the socket, not the browser** — a printer reachable
  from a desk may be unreachable from the container, and nothing validates the
  address at save time. Do not let a delivery pass reduce that to "enter the IP
  address". It is the support call this chapter exists to prevent.
- **Chapter 9, "The August 24 upgrade, and the one migration that does not
  reverse"** (~2:30). Head `e7a41b6d09c2`; the check-type collapse is
  irreversible by design; seven migrations backfill nothing **on purpose**, and
  an empty column is a decision rather than a failure.
- **Chapter 10, "The August 31 upgrade: forty-five migrations, and six that
  move permissions"** (~3:30). Head `f6a7b8c9d0e1`. The two beats that
  cannot be cut are the **four permission revocations** — `compliance.view`,
  `notifications.view`, and `facilities.view` twice — and the **Testing
  Checklist shipping switched off**, because both present to the department as
  "a screen disappeared" and neither is self-explanatory. Also: the
  administrative-rank clearing, which does not reverse, and four no-op
  downgrades with their reasons.
- **Chapter 11, "The September 6 upgrade: two modules changed address"**
  (~4:00). Head `d7c1b95e2a40`, thirty-four migrations, eleven with no-op
  downgrades and **none destructive on the way down**. The beat that cannot be
  cut is the **fourteen retired URLs**, because a stale link lands on the
  dashboard rather than erroring — the viewer has to see that happen. Then the
  **six permission revocations**, one of which is unconditional and will take a
  grant a department made deliberately, and the `inventory.*` wildcard now
  reaching the checklist permissions.
- **Chapter 12, "Gmail and Microsoft 365 email never worked"** (~2:30). Blunt on
  purpose: those platforms could never send, and failed in preference to a
  working global SMTP configuration. Covers the new Test Connection button, the
  removal of the decorative OAuth fields, and the Exchange Online Basic-auth
  retirement deadline that makes the app-registration path worth adopting.
- **Chapter 13, "Claude (MCP): an integration that is off"** (~2:00). Off by
  default, key-gated, three data switches off independently, and one redaction
  boundary on every answer. The framing to keep is "if you do not want it, do
  nothing" — this chapter exists to answer the member who asks whether an AI
  can read their phone number.

- **Chapter 14, "The September 12 upgrade: nothing moved, three things changed
  hands"** (~4:00). Head `0533644945cd`, twelve migrations, one irreversible
  and narrowly scoped. **Open with what it does not do** — no module changed
  address, no URL retired, nothing bookmarked breaks — because the previous
  chapter trained the audience to expect the opposite and that expectation is
  the thing to clear first. Then the three unrequested changes, in this order:
  the **Treasurer's two finance grants** (gated, and the "check it if you
  deliberately limited that position" caveat is the beat that cannot be cut);
  the **property-return reports** that the whole department could read, whose
  downgrade restores the disclosure; and the **event-request backfill**, which
  is a non-event for most viewers and needs to be framed as "this is why your
  requests keep arriving". Close on the **navigation layout**, which is the one
  every member notices and the one the IT manager gets asked about on the day.

**EDITOR:** ~8:30 total on top of everything above (Chapter 14 adds ~4:00). Chapter 7's addition
re-times Chapters 8 and 9 and the clip table; Chapter 9's re-times only its own
tail. Final timecodes are a recording-production task.

**Demo environment:** the label-printer chapter needs a printer that genuinely
answers on port 9100, and — for the "unreachable from the server" beat — a
second address that is reachable from the presenter's desk and not from the
app. Use RFC 5737 documentation addresses (`192.0.2.x`) on screen; never a real
department's printer address.

### Added 2026-09-30 — written in-script, not queued

- **Chapter 9, "The late-September upgrade: email, new positions, and gear
  reminders"** (~3:00). Head `601fdb28ab8c`, fifty-two migrations from the
  September 12 head. See its production note for the beats that cannot be cut.
- **Rewritten because they were wrong:** the IP Security beat (there are no
  allowlists or blocklists — it is country blocking and member-filed
  exceptions), the Session & Password Policies beat (environment settings, not
  a screen), **Create Custom Role** and what Priority does, the Add Member
  required fields, the Chapter 6 Events Settings beat (no QR check-in toggle
  and no default RSVP deadline — every event gets a QR code), and two
  quick-reference routes (Reset Password, Change status). Do not reuse footage
  of an "allowlist/blocklist dashboard", a session-timeout screen or a QR
  check-in toggle; none of them exists.
- **Added:** the Email link address card, replies going to the department
  contact email, the LAN-address warning, wrong 2FA codes counting toward
  lockout, the timezone as the department's calendar, the top bar's More menu,
  the Salesforce auto-sync box, the suggestion-box logging exclusion, the
  `inventory.kiosk` wildcard reach, and the Anonymize dialog.

**EDITOR:** ~5:00 on top of everything above. Re-time Chapters 2–10 and the
clip table from the recorded take.

### Added 2026-11-05 — written in-script, not queued

Beats added from the 2026-10-24 through 2026-11-05 currency flags. All are
narration only; none changes a chapter's order.

- **Chapter 3:** member class and membership status in the import template,
  the Members Admin area cards, and email search needing a complete address.
- **Chapter 5:** passkeys (Allow passkeys, Use your passkey), and the
  second-person rule on IP exceptions.
- **Chapter 6:** Compliance Settings (Months on leave, profiles by position)
  and Election Settings, Voter Eligibility.
- **Chapter 7:** keys-first connecting, **Historical Data Import** (training
  rows and company drills), the Gmail **Service account** method, **Email
  Templates: off means off** with its seven always-sent emails and the
  Performance Evaluations group, and the DB/Redis TLS scripts. The
  `SECURITY_REQUIRE_TLS` beat said it defaults to false; it defaults to true,
  and the beat is corrected.
- **Chapter 9:** Member ID cards, Card Readers and Card Check-ins; encryption at
  rest and its effect on older backups; `migrate_uploads_to_remote.py` and the
  Google Drive trash.
- **Chapter 10:** History records are not anonymized.

**EDITOR:** roughly 6:00 on top of everything above. Re-time Chapters 2–10 and
the clip table from the recorded take. New footage needed for every screen
named above; use made-up keys, client IDs and addresses on screen.

## EDITOR — 2026-11-21 PASS

Anonymizing a departed member: the narration said a file an officer attached
to a training record "stays". Since 2026-11-20 it is deleted too; the beat now
says so and tells the viewer to download evidence first, and the closing line
adds that a member holding permissions the viewer lacks cannot be anonymized
by them. No new footage; re-record those two beats. Adds about 8 seconds to
Chapter 10.

## EDITOR — 2026-11-20 PASS

Anonymizing a departed member: the dialog's **Removed** panel gained a second
line, _Documents attached to their training records_ (2026-11-20). Show it in
the dialog cue already re-shot for the 2026-11-18 pass; the narration beat
there should name both lines. Adds about 5 seconds to Chapter 10.

## EDITOR — 2026-11-18 PASS

Anonymizing a departed member: the dialog's **Removed** panel gained a line,
_Certificates uploaded with their training reports_ (2026-11-17), and a short
narration beat now says so. Adds about 12 seconds. Re-shoot the dialog cue;
re-time Chapter 10 from the recorded take.
