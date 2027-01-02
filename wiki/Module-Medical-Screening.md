# Medical Screening Module

> The full engineering reference is [docs/MEDICAL_SCREENING_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/MEDICAL_SCREENING_MODULE.md).

Physicals, medical clearances, drug screens, vision and hearing tests, fitness
assessments and psychological evaluations — what the department requires, who
has had them, and whose are about to lapse. Records can be filed against a
current member or against an applicant still in the
[Prospective Members](Module-Prospective-Members) pipeline.

**This module holds protected health information (PHI).** Who can see it, how
it is stored and how every look at it is recorded is covered in
[Who can see what](#who-can-see-what) and
[HIPAA-relevant behaviour](#hipaa-relevant-behaviour) below; read those before
granting anyone access. **Off by default.**

---

## Enabling it

**Administration → Organization Settings → Organization → Modules**
(`/settings`, needs `settings.manage`). Medical Screening is listed under
**Additional Modules** (opt-in), described as "Member physicals, clearances, and
expiration tracking".

While it is off, the menu entry is hidden, the page refuses to open, and every
`/api/v1/medical-screening` endpoint refuses the request. Turning it off later
deletes nothing.

Once it is on, the page is at **Administration → Members → Medical Screening**
(`/medical-screening`), and every member gets **Physicals** in the main menu
(`/medical-screening/info`, see
[The Physicals page](#4-the-physicals-page-2026-12-02)).

## Who can see what

<!-- video: 21-physicals-02-who-sees.mp4 -->

> **Video:** [Who Can See the Results](https://www.youtube.com/watch?v=liR6vws4om0)

<!-- /video -->

| Permission                       | Grants                                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `medical_screening.view`         | The page; the requirements; every member's and applicant's records and their status, dates and outcome; the compliance roster; expiring lists                      |
| `medical_screening.view_details` | Also a record's clinical detail: provider, result summary, structured results and notes _(2026-11-04)_. `.manage` reads it too                                     |
| `medical_screening.manage`       | Create, edit and delete requirements and records; the member/applicant picker on **Add Record**; the **Info Page** tab; each visit's **Visit cost** _(2026-12-18)_ |
| `medical_screening.approve_gap`  | _(2026-12-22)_ **First Annual Approvals**: allow a first annual more than 13 months after the entry screening. Names and dates only. The Fire Chief has it         |

- **Two built-in positions can open it**: the **Physicals Coordinator**
  _(2026-12-21)_, which carries all three permissions and nobody holds until
  the department assigns it, and the IT Manager, whose `*` wildcard grants
  everything. Not the Chief, who has only **First Annual Approvals**,
  not the Safety Officer, not the Membership Coordinator. Assigning the Physicals Coordinator needs all three permissions,
  so at first only the IT Manager can. A department gives anyone else access
  deliberately under **Administration → Organization Settings →
  Role Management** — see [Role System](Role-System).
- **`view` is not a summary permission.** It opens every member's and
  applicant's records: which screening, when, and whether it passed. The
  provider, result summary, structured results and notes need
  `view_details` as well (since 2026-11-04). Grant `view` only to people
  whose job needs the status, and `view_details` only to those who need the
  results.
- **Any of the three makes the holder "privileged" for two-factor
  authentication.** Whatever the department's own MFA setting, a member holding
  `medical_screening.view`, `.view_details` or `.manage` must enrol in MFA. They are emailed
  once and have `MFA_GRACE_DAYS` (default 14) to do it; after that they can
  reach only the MFA setup screens. See
  [Security-Authentication](Security-Authentication).
- **Every member sees their own counts — and only counts — on the dashboard**,
  with no permission at all, while the module is on. The dashboard card says
  how many requirements are met, how many are not, how many expire soon and
  how many days until the next one lapses. It never names the screening, its
  type, date or result, because the dashboard is often left open on a station
  tablet. _(2026-12-05)_ While a screening is overdue or expiring soon, a
  **Physicals: where to go and what to bring** link sits under the card, and a
  member with no certifications on record who taps the card goes to the
  Physicals page. _(2026-12-14)_ Under the department's **Determination
  only** setting the card carries no counts: it reads "not medically cleared
  for duty" or lists "medical clearance" as current (see
  [4b](#4b-what-members-see-of-their-own-2026-12-14)).
- **Every member reads the Physicals page** _(2026-12-02)_ with no
  permission, while the module is on. It holds department information (the
  office, how to book, what to bring, an FAQ and blank forms), never anyone's
  screening; editing it needs `medical_screening.manage`. _(2026-12-07)_ Its
  **Your physicals** box shows the reader their **own** applicable
  requirements, standing and booked appointment, and lets them book and mark
  done their own (see [4a](#4a-booking-and-marking-done-your-own-2026-12-07)).
  It never shows anyone else's, nor any result, provider or note. Reading it
  is not audited, like the dashboard counts; every booking and completion is.
  _(2026-12-09)_ The box stays even when the rest of the page fails to load,
  so a member can still book and mark done. _(2026-12-14)_ How much the box
  shows is the department's choice: see
  [4b](#4b-what-members-see-of-their-own-2026-12-14).
- **Who is cleared for a seat on a shift** _(2026-12-14)_ is shown only to
  `medical_screening.view` holders, as badges on the shift's crew (see
  [Module-Scheduling](Module-Scheduling)). Nobody else is told a member's
  clearance; a refused seat says only that the member "does not currently
  meet a requirement the department set" for it.
- **The Members Administration hub** (`/members/admin`, a `members.manage`
  screen) adds a **Screenings current** metric and a "members not compliant
  with medical screening" attention item, only for a viewer who also holds
  `medical_screening.view`, and only while the module is on. Both read the
  Compliance tab's roster, members only, so the hub and the tab always agree:
  the tile is the share of graded members who meet every requirement that
  applies to them (expiring soon still counts), and reads "—" until a
  requirement exists. A separate item lists missed appointments.

## HIPAA-relevant behaviour

| Safeguard                  | What the module does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Encryption at rest**     | Provider name, result summary, structured results and notes are AES-256-GCM encrypted, and so are each record's status _(2026-11-05)_, screening type and link to its requirement _(2026-11-10)_, since which screening a member had and how it went are PHI on their own. Dates and the link to the member are not. See [Security-Encryption](Security-Encryption#what-is-encrypted)                                                                                                                                                                                                                                                                                  |
| **Reads are audited**      | Opening the records list, a single record, the compliance roster, one person's compliance or the expiring list writes an audit event naming who looked and whose records came back (one event per request, not per row), committed before the response is sent. The member's own dashboard counts are not audited. _(2026-12-14)_ Nor is a member's own duty determination; a member reading their own full record (`medical_screening.my_records_viewed`) and a shift's clearance badges (`medical_screening.shift_clearance_viewed`) are. _(2026-12-18)_ So is a visit's cost (`medical_screening.charge_viewed`), since it says a named member had a visit on a day |
| **Writes are audited**     | Creating, updating and deleting requirements and records are audit events; deletes are logged at warning severity. _(2026-12-18)_ Setting a visit's cost or payer is too (`medical_screening.charge_updated`)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **No caching**             | `/medical-screening/` is excluded from the browser's API cache, and the service worker never caches `/api/` responses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Department isolation**   | A record cannot be filed against a member, applicant or requirement from another department (refused with "Invalid member", "Invalid prospect" or "Invalid screening requirement"); a compliance lookup for an id outside the department is a 404                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Right of access**        | A member's own data export (`GET /api/v1/users/me/data-export`) includes their screening records                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Anonymisation**          | Anonymising a member or an applicant scrubs the medical content (results, notes, provider) from their screening records                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Assistant (MCP) access** | Off unless the department turns on **Share medical screening status** and the key holder has `medical_screening.view`; even then it returns compliant-or-not and lapse dates, never a result, provider, note or status. See [Integration-Claude-MCP](Integration-Claude-MCP)                                                                                                                                                                                                                                                                                                                                                                                           |

The department-wide picture — access control, audit chain, BAAs — is on
[Security-HIPAA](Security-HIPAA) and [Security-Audit-Logging](Security-Audit-Logging).

---

## The page

<!-- video: 21-physicals-01-job.mp4 -->

> **Video:** [Your Job in Medical Screening](https://www.youtube.com/watch?v=LQ1yVsIGt-4)

<!-- /video -->

`/medical-screening` has four tabs, and the tab is in the address
(`?tab=requirements`, `?tab=records`, `?tab=compliance`, `?tab=info`) so a
link can open the right one. It opens on **Requirements**. **Info Page**
_(2026-12-02)_ edits the Physicals page; a `.view`-only role sees there that
editing needs the manage permission, with an **Open the information page**
button.

A banner across the top counts screenings expiring in the next 30 days, and
those past due but still in their grace period separately _(2026-12-23)_.
_(2026-12-09)_ A failed check reads "Screenings expiring in the next 30 days
could not be checked." with **Check again**, instead of showing no banner.

### 1. Set up requirements

<!-- video: 8jn-screening-costs-vertical.mp4 -->
<!-- /video -->

<!-- video: 21-physicals-03-require.mp4 -->

> **Video:** [Set Up What Your Department Requires](https://www.youtube.com/watch?v=Mbo8lbErNQs)

<!-- /video -->

**Requirements → Add Requirement.**

| Field                                | What it does                                                                                                                                                                                                                                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name, Screening Type, Description    | Type is one of Physical Exam, Medical Clearance, Drug Screening, Vision & Hearing, Fitness Assessment, Psychological Evaluation                                                                                                                                                               |
| One-time requirement (not recurring) | Ticked: a screening on file satisfies it indefinitely                                                                                                                                                                                                                                         |
| Frequency (months)                   | For a recurring requirement. A record saved without an expiration date falls due this many calendar months after it was completed                                                                                                                                                             |
| When it is due                       | _(2026-12-22)_ Counted from the last visit, the same date or month for all, or the end of their birth month. A visit up to 6 months early keeps the next yearly date. A first annual more than 13 months after the entry screening is due at 13 months unless the Chief allows the later date |
| Applies to Positions                 | Chosen from the department's positions _(2026-12-22)_. None: every member. Listed: only members holding one of them. **Applicants are always graded on every requirement** — they hold no positions yet                                                                                       |
| Grace Period (days past expiration)  | Days past the due date that still count as compliant, read by the one deadline rule every screen uses (`screening_deadline`). Required; 0 means none. Default 30                                                                                                                              |
| Standard                             | _(2026-12-14)_ Where the requirement comes from ("NFPA 1582", a state code section), up to 120 characters. Shown as a badge on the list                                                                                                                                                       |
| Required for duty                    | _(2026-12-14)_ Only requirements ticked here decide whether a member is cleared for duty. Shown as a red badge on the list. See [1a](#1a-duty-clearance-and-standards-2026-12-14)                                                                                                             |
| Cost per visit                       | What one visit costs the department, for a member no position price applies to. Optional; dollars and cents                                                                                                                                                                                   |
| Prices for particular positions      | **Add a position price**: a position chosen from the department's list, and its price. A member holding several is priced at the highest                                                                                                                                                      |
| Billing                              | **Per visit** (default), **Monthly** or **Quarterly** — how the clinic bills                                                                                                                                                                                                                  |
| Active                               | Only active requirements are graded                                                                                                                                                                                                                                                           |

**Deleting a requirement keeps its records.** They are unlinked from it and stay
in each person's history.

**Prices feed the Finance forecast and each visit's recorded cost.** The form
says _"Each visit takes its price from here when it is recorded, and
Finance uses the prices to forecast screening costs. No one is billed from
them."_ Since 2026-12-18 a visit that takes place copies its price onto
its own **Visit cost** (see [2](#2-record-a-screening)).
**Finance Administration → Reports → Screening costs** prices booked screenings and every
current member's due screenings and renewals, by the month the clinic bills
them (see [Finance](Module-Finance#reports)). Prices sit on the requirement,
never on a member's record, and the report carries no names or results. A
priced requirement shows a line on the list, such as "Cost: $150.00 per
visit, Interior Firefighter $425.50. Billed quarterly."

### 1a. Duty clearance and standards _(2026-12-14)_

<!-- video: 8cj-required-for-duty-vertical.mp4 -->

> **Short:** [Which Screenings Decide Who Rides](https://www.youtube.com/shorts/KD3iBoca36I)

<!-- /video -->

<!-- video: 8cq-daily-clearance-digest-vertical.mp4 -->

> **Short:** [Who Is Scheduled but Not Cleared](https://www.youtube.com/shorts/YH2Oc1Hkeco)

<!-- /video -->

<!-- video: 8db-start-from-a-standard-vertical.mp4 -->

> **Short:** [Start Your Screenings From NFPA 1582](https://www.youtube.com/shorts/UnGgUxpE6R0)

<!-- /video -->

<!-- video: 21-physicals-04-cleared.mp4 -->

> **Video:** [Decide Who's Cleared for Duty](https://www.youtube.com/watch?v=0qMOQf06YFw)

<!-- /video -->

Owner decisions of 2026-12-14, the first of three changes joining Medical
Screening to Scheduling.

**Cleared for duty.** A member is **cleared** when every active requirement
marked **Required for duty** that applies to their positions is met, graded
by the same `_grade` as compliance, so a grace period still counts. A member
no marked requirement applies to is **not applicable**, never cleared.
Requirements not marked are tracked and reminded as before and never decide
clearance. Existing requirements start unmarked, so nothing changes on
upgrade until a department marks one.

- **A record the member entered themselves does not clear them** until
  someone else saves it (which clears **Self-recorded**). The compliance pages
  still count it at once; only the determination waits. Otherwise a member
  could clear themselves for a gated seat, even over an earlier failed result.
- **Where it is used:** the member's own Physicals page and, under
  **Determination only**, their dashboard ([4b](#4b-what-members-see-of-their-own-2026-12-14));
  and Scheduling's seats that need medical clearance, graded on the shift's
  date ([Module-Scheduling](Module-Scheduling)).
- **Daily clearance digest** _(2026-12-15)_. At 06:20 each holder of
  `medical_screening.view` (current members only) is emailed the members in
  gated seats over the next 14 days, today included, who will not be cleared
  on their shift's date: member, date and seat, never the requirement or a
  result; the subject ("Scheduled members who need medical clearance (_n_)")
  names nobody. Nothing is sent on an empty day, or unless the module is on,
  the seat gate is warn or block with a seat marked, the **Medical Clearance
  Digest** template is on and the **Medical Clearance Digest** notification
  rule is not disabled (no rule means on). Email only: no bell, no text, no
  Message History copy. A recipient mutes it with **Scheduling officer
  duties**. Editing any medical template (`RECIPIENT_ONLY_TYPES`), switching
  it off or changing its attachments needs `medical_screening.view`, and its
  links may only be own-host, a lone placeholder, `mailto:` or `tel:`.

**Start from a standard.** **Requirements → Start from a standard**
(`.manage`) lists the 13 components of the built-in **NFPA 1582 annual
medical evaluation**: medical history, physical examination, vital signs,
body composition, vision, hearing, spirometry, ECG, blood work, chest X-ray,
cancer screening, immunizations and a fitness evaluation. Tick the ones the
department uses, tick **Required for duty** on any that should decide
clearance, and **Add _n_ requirements**. Each becomes an ordinary, editable
requirement: every 12 months, every member, active, **grace period 0** (not
the 30 that **Add Requirement** starts with), Standard "NFPA 1582".

- **The list is a summary, not the standard's text**, and the window says
  so. Check each component and interval against the department's edition;
  the chest X-ray is clinically indicated rather than annual.
- A component already added is shown greyed, "already added", and cannot be
  added twice (unique per department); deleting its requirement frees it.
- **No state standard ships.** Add a state's requirements by hand with the
  state code in **Standard**.

### 2. Record a screening

<!-- video: 21-physicals-08-result.mp4 -->

> **Video:** [Record the Result](https://www.youtube.com/watch?v=Vn_YGr_RC9U)

<!-- /video -->

**Records → Add Record.**

1. Choose **Member** or **Prospect**, then the person. The member list is
   everyone still on the roster — including members on leave or suspended,
   since a return-to-duty physical is exactly what they need. The prospect list
   is applicants still open in the pipeline.
2. Optionally pick a **Linked Requirement**; it fills in the screening type,
   and once you enter a completed date it suggests an expiration date from the
   requirement's frequency ("Filled in from the requirement's N-month
   frequency"). Change it if the provider gave a different date.
3. Set the status, dates, provider, result summary and notes. Save.

Once a **Scheduled Date** is set, the form offers an optional **Appointment
time** _(2026-12-05)_, with **Clear time**. It goes into the confirmation
email and its calendar invite, and the Records list shows it after the date
("at 9:30 AM"). A time without a date is refused. When the save would send the
scheduled-screening email, the form also shows **Email the member a
confirmation** (**the applicant** for a prospect), ticked. Clear it for an
appointment the person booked and already knows about.

Statuses: Scheduled, Completed, Passed, Failed, Waiting on the Doctor, Waived,
Expired.

- **Waiting on the Doctor** _(2026-12-22)_ is a visit with no answer yet. A
  visit before the due date (or in the grace period) keeps the member
  compliant until the doctor responds. A later visit does not, and nobody who
  was never cleared is cleared by one. Whoever manages screenings is emailed at
  30 days waiting and every 30 days after.
- **Follow-up needed from the member** _(2026-12-30)_, on a record that is
  Waiting on the Doctor or Failed, says what the member still has to provide and
  by when. They see it on the Physicals page and are emailed without the
  details. It never changes whether they are cleared. The Compliance tab says
  only that follow-up is needed.
- **Hard limit (months since last clearance)** _(2026-12-30)_, an optional
  requirement setting, ends compliance that long after the last physical that
  ended in clearance, even in the grace period or while waiting on the doctor.
  The member and whoever manages screenings are warned 30 and 7 days before.
- **Passed, Completed and Waived satisfy a requirement.** A waiver counts as
  cover until its own expiration date; a lapsing waiver appears in the
  expiring list marked **Waived**, since renewing it is different work from
  booking a screening.
- **Editing a record to Passed, Failed or Waived records you as the
  reviewer**, with the time.
- **Renew by adding a new record**, not by editing the old one. The latest
  result linked to a requirement decides it, so a newer **Failed** record leaves
  the requirement unmet until a later one satisfies it, and history stays intact.
- **Self-recorded.** A record whose status was last set by the person it is
  about carries a **Self-recorded** badge. It tells you nobody
  else has saved its result. Anyone else saving the record with its status
  clears the badge. _(2026-12-07)_ Records a member books or marks done from
  **Your physicals** carry it too.
- **For an applicant, a Passed or Completed record can move them on.** If the
  applicant is sitting on a Medical Screening stage whose **Auto-advance when
  all screenings pass** box is ticked, saving the record re-checks the stage,
  and once every screening type the stage requires has a Passed or Completed
  record the applicant advances (see
  [Prospective Members](Module-Prospective-Members#stage-types)). An applicant
  on hold, rejected or withdrawn is never moved this way.

**Clinic invoices** _(2026-12-23)_. Where Finance is on, **Clinic invoices** on
the **Records** tab opens Screening Invoices, which matches a clinic's bill to
its visits. A paid invoice locks the date, cost and payer of its visits until
the treasurer marks it open.

**What each visit cost** _(2026-12-18)_. Once a saved record says a visit
took place — any status but Scheduled or Waived, with a **Completed Date** of
today or earlier — editing it shows a **Visit cost** box. It reads "Priced at
$150.00 when the visit was recorded." (or "Nothing priced this visit when it
was recorded."), then "Finance counts this cost in its
screening forecast. It never sees the result."

- **This visit's cost** (optional, "Leave blank to use the price.") sets a
  different figure for this one visit. **Who paid the clinic** is **The
  department paid the clinic** (default) or **The member paid, to be
  reimbursed**. **Save cost** saves both, apart from the record; a record
  saved with an unsaved cost stays open with "Record saved. The visit cost
  below is not saved yet: save it, or undo the change to it."
- The price is taken from the linked requirement when the visit is first
  recorded (the member's highest position price, else the cost per visit),
  and a later price change does not alter it. Relinking the record to
  another requirement takes that one's price.
- Setting the record back to Scheduled or Waived removes the cost, the
  officer's figure with it. A member's own **mark done** records a cost too.
- Opening the box is audited as a medical read; saving it is audited too.
  Finance's **Screening costs** report counts a held visit at this cost, and
  puts a costed visit with no requirement in a **Not linked to a
  requirement** row. No finance screen names the member yet.

### 3. Check compliance

<!-- video: 21-physicals-09-behind.mp4 -->

> **Video:** [Find Out Who's Behind](https://www.youtube.com/watch?v=VcxKuZjlUik)

<!-- /video -->

**Compliance** shows a roster of every member and open applicant, graded
against the requirements that apply to them, with totals (Requirements,
Compliant, Not compliant, Expiring soon, Waiting on the doctor, Follow-up
needed) and a filter:

| Filter                             | Means                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| Not compliant (overdue or missing) | At least one applicable requirement expired or never met                                    |
| Expiring within 30 days            | Met today, lapsing within 30 days (today included)                                          |
| Compliant                          | Every applicable requirement met                                                            |
| Waiting on the doctor              | _(2026-12-22)_ Has a visit with no answer yet                                               |
| Follow-up needed                   | _(2026-12-30)_ Still has to send something to the medical office                            |
| Birthday needed                    | _(2026-12-22)_ Due by birth month, with no birthday on file; add it from the person's panel |

Each row's "_n_ of _m_ met" counts the requirements that apply to that person,
not the department's total; a member to whom no requirement applies reads
"No requirement applies" and **Not applicable**, never compliant. Open a row to
see that person's requirement-by-requirement detail, where a lapsed waiver
reads **Waiver expired** rather than **No qualifying record**.
Below the roster, **Screenings Expiring Within 60 Days** lists each lapsing
screening with days left — "(by frequency)" when the date was derived from the
requirement rather than entered.

### 4. The Physicals page _(2026-12-02)_

<!-- video: 21-physicals-05-page.mp4 -->

> **Video:** [Write the Page That Answers the Phone](https://www.youtube.com/watch?v=dtG4FIZglbs)

<!-- /video -->

One page per department (owner decision 2026-12-02), at
`/medical-screening/info`, headed **Physicals**. It shows only what is filled
in: the office (name, or **Where to go**; address; a tappable phone and email;
hours), **How to schedule**, **What to bring and how to prepare**, **More
information** (web addresses become links), **Forms** (each with
**Download**) and **Frequently asked questions** (each opens to its answer).
Empty, it reads "Your department has not posted physicals information yet.
Ask your medical officer." A `.manage` holder sees **Edit this page**. Once
the page has been saved, a **Last updated** date sits under the title, in the
reader's timezone _(2026-12-05)_.

**Info Page** tab: **Where physicals take place** (Office name, Address,
Address line 2, City, State, ZIP code, Phone, Email, Hours), **Instructions**
(the three text sections, 5,000 characters each), **Frequently asked
questions** (**Add question**, up to 50, each needing both a question and an
**Answer**), and a **Forms** box with **Open Documents**. **Save page** saves
every field as it stands, so a cleared box clears the page; **View as a
member** opens the page. Each save is audited
(`medical_screening.info_page_updated`, by page id and FAQ count).

**Formatting** _(2026-12-05)_. The three instruction sections and each FAQ
**Answer** use the same toolbar editor as the minutes: bold, italic,
underline, two heading levels, bulleted and numbered lists, quotes and links.
The 5,000-character limit counts the words, not the formatting. A section left
with no words is saved empty, and an FAQ answer with no words is refused. The
office fields stay plain text, because they are written into emails. A page
saved before formatting existed shows as it always did until someone saves it
again.

**Forms** are the files in the **Medical Screening** system folder in
Documents (`slug` `medical-screening`, readable by every `documents.view`
holder), sorted by name, up to 100. A member without `documents.view`, or who
the folder's rule refuses, sees no Forms section. The folder is for blank
forms only: never a member's results. It is created with the other system
roots by `initialize_system_folders`, which runs only when the General or
meeting-minutes root is missing, so a department whose roots already existed
may not have it (reported to the maintainers, 2026-12-03).

**Admin hours** _(2026-12-07)_. The Info Page tab's **Credit physicals to**
picks the admin-hours category a member's own physical is credited to
(active categories only; **Don't offer admin hours** turns it off, the
default). A category deactivated since reads **A deactivated category (offers
no hours)**. The applicant's copy of the page never carries it.
_(2026-12-09)_ While the category list is loading or has failed, a saved
category reads **The saved category (loading the list)** or **The saved
category (the list could not be loaded)**, not **Don't offer admin hours**.

### 4a. Booking and marking done your own _(2026-12-07)_

<!-- video: 8cf-book-your-physical-vertical.mp4 -->

> **Short:** [Booked Your Physical? Put It In](https://www.youtube.com/shorts/Lrtrk7TgvA4)

<!-- /video -->

<!-- video: 8dl-hours-for-your-physical-vertical.mp4 -->

> **Short:** [Admin Hours for Your Physical](https://www.youtube.com/shorts/gWuEUt-aDIU)

<!-- /video -->

<!-- video: 21-physicals-06-members-book.mp4 -->

> **Video:** [Let Members Book Their Own](https://www.youtube.com/watch?v=i98hOOVGy_A)

<!-- /video -->

Owner decision 2026-12-07. **Your physicals**, at the top of the Physicals
page, lists every requirement that applies to the member, graded as the
Compliance tab grades it: **Up to date until** _date_, **Due by** _date_,
**Past due** _date_ **, still in the grace period**, or **Not up to date**,
with **Booked for** _date_ (and time) when an appointment is open. Every
applicable requirement type is offered, not only physicals, since some
departments combine the drug screening with the physical. A member with no
applicable requirement sees no box.

- **Set date / Change date** opens **Set your appointment** (**Date**,
  optional **Time**, and **Email me a confirmation with a calendar invite**,
  ticked by default). It moves the member's open appointment for that
  requirement, or books one; a past date is refused ("…mark it done
  instead."). The confirmation and the reminders behave as for an officer's
  booking.
- **Mark done** opens **Mark it done** (**Date it was done**, today or
  earlier). _(2026-12-22)_ The record becomes **Waiting on the
  Doctor**, so an on-time visit keeps them compliant, and is **Self-recorded**. It completes the appointment booked for that date or
  earlier; a booking for a later date stays booked. A second completion for
  the same date is refused.
- **Claim the time as admin hours** appears only when **Credit physicals to**
  is set: **Started** and **Finished** file a **pending** admin-hours entry
  described only as "Department physical", checked like any manual entry
  (overlap, 24 hours, not in the future) and required to fall on the day it
  was done, in the department's timezone. If the hours are refused, nothing
  is saved. Manual entries are never auto-approved, so an officer reviews it.

### 4b. What members see of their own _(2026-12-14)_

<!-- video: 8cl-my-screenings-vertical.mp4 -->

> **Short:** [How Much Members See of Their Screenings](https://www.youtube.com/shorts/lbqF_2tmqPI)

<!-- /video -->

Owner decision 2026-12-14. **Info Page → What members see about their own
screenings** (`.manage` to change; others see it greyed) sets one of three
levels for the whole department. It never shows one member another's.

| Level                          | Dashboard card                                                   | **Your physicals**                                                                                                                  |
| ------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Determination only**         | "not medically cleared for duty", or "medical clearance" current | Only "You are cleared for duty." or "You are not cleared for duty. Contact your medical officer…". No **Set date** or **Mark done** |
| **Requirements and due dates** | Counts, as before                                                | As in [4a](#4a-booking-and-marking-done-your-own-2026-12-07). **The default**, and the behaviour before this setting                |
| **Full record**                | Counts                                                           | As above, plus **Your records**: the member's own records with provider, result summary and notes                                   |

- Under **Determination only** the server sends no counts and no items, and
  refuses a member's own booking and completion ("Your department's medical
  officer arranges your screenings."). With no **Required for duty**
  requirement applying to the member, they see no box and no screening on the
  dashboard.
- Under the other two, the box also opens with the duty line when a marked
  requirement applies.
- **Full record** reads `GET my/records`, which is audited each time; the
  other levels refuse it (403).
- Read defensively: an unknown stored value is **Requirements and due
  dates**. Each change is audited.

### 5. The scheduled-screening email _(2026-12-02)_

<!-- video: 21-physicals-07-book.mp4 -->

> **Video:** [Book a Physical and Let the Reminders Work](https://www.youtube.com/watch?v=PYwsvk1Ir3U)

<!-- /video -->

Saving a member's record as **Scheduled** with a **Scheduled Date** of today
or later (in the department's timezone) emails the member. So does moving a
scheduled record to a new date (including back to a date already confirmed
once, since 2026-12-05), or setting an existing record's status to
Scheduled. Notes-only edits, past dates, and records scheduled before this
existed (until their date changes) send nothing. Since 2026-12-05 a
prospect's record emails the applicant too; see below.

- Template **Medical Screening Scheduled** (`screening_scheduled`), under
  **Training & Certifications** in Email Templates; on by default, and a
  department can reword or switch it off. Subject "Your appointment is
  scheduled for {date}". The body names the requirement (or the screening
  type when none is linked) and the date, the office block from the
  Physicals page, and an **Open the Information Page** button. Never a result,
  status or note. With an **Appointment time** the date reads, for example,
  "January 12, 2027 at 9:30 AM" _(2026-12-05)_.
- **Calendar invite** _(2026-12-05)_: the email attaches `appointment.ics`. It
  is a one-hour event at the appointment time, or an all-day event when no
  time is set. Its title is always "Medical appointment", never the
  screening's name, because calendars are often shared. The office is the
  location, and the description links to the Physicals page. A rescheduled
  appointment sends the same event again, so most calendars move it rather
  than adding a second one.
- **Skipping it:** clear **Email the member a confirmation** on the record
  form. Nothing is sent for that save. _(2026-12-09)_ A save without the email
  that moves the appointment or ends it (also a member's own move with the
  email off, or marking it done) forgets the earlier confirmation, so moving
  it back to the first date later emails again rather than being treated as
  already sent.
- Never copied: the editor offers no CC, BCC or CC positions on it, and the
  server refuses them. Sent without a message-history copy.
- Current members with an address, muted by the member's **Training and
  certification reminders** choice; and applicants still in the pipeline
  (active, on hold or approved), at the address on their application. Email
  only.
- Runs twice, sends once: `(screening_record_id, scheduled_date,
scheduled_time_key)` is unique on `screening_schedule_notices`. A new time on
  the same day confirms again. A record keeps only the row for the
  appointment last confirmed, so moving a date back, or rescheduling a waived
  record on its old date, sends again. A failed send deletes its claim, but the record is not
  re-checked until a later save changes its status or date.

### 5a. The day-before reminder _(2026-12-05)_

<!-- video: 8ec-screening-day-before-reminder-vertical.mp4 -->

> **Short:** [The Reminder the Day Before a Physical](https://www.youtube.com/shorts/MJdfk_voxA4)

<!-- /video -->

<!-- video: 8eg-screening-day-of-reminder-vertical.mp4 -->

> **Short:** [The Reminder on the Day of a Physical](https://www.youtube.com/shorts/aOLCvb1QElM)

<!-- /video -->

A task (`medical_screening_appointment_reminders`, checked hourly, sending
between 06:00 and 12:00 department time) emails a
member or applicant whose screening is **Scheduled** for tomorrow, in the
department's timezone. Applicants are reminded since 2026-12-07: at the
address on their application, only while still in the pipeline (active, on
hold or approved), with their private physicals link (section 6) in place of
the members' page. A record carried across to membership reminds the member.

- Template **Medical Screening Appointment Reminder**
  (`screening_appointment_reminder`), under **Training & Certifications**. The
  subject is "Reminder: your appointment is tomorrow"; the body names the
  screening, the date (with the time when one is set) and the office, and
  links to the Physicals page. No calendar invite.
- Not sent when the template is switched off, when the member has no address
  or has turned off **Training and certification reminders**, when the
  applicant has left the pipeline, or when a confirmation for that date went
  out in the last 24 hours. An applicant has no email choices; the template
  switch is the only off switch for them.
- A member's master **Email notifications** switch also stops it, and
  neither member choice does when the department has made **Training and
  certification reminders** required (`member_receives_email`). Since
  2026-12-19 that choice's `includes` list in `email_policy.py` names the
  scheduling confirmation and the day-before and day-of reminders, which
  have always honoured it; before, it named only a screening falling due.
- A department that had the template before 2026-12-07 keeps its old
  description ("Sent to a member the day before…") on the templates screen.
  It is a label only and changes nothing about who is emailed.
- Never copied and no message-history copy. Sent once per record and date
  (`screening_appointment_reminder_sends`).
- **On the day** _(2026-12-07)_: the same run then emails each appointment
  **today** that got no day-before reminder (booked after yesterday's run, or
  skipped then as just confirmed). Template **Medical Screening Day-Of
  Reminder** (`screening_appointment_day_of`), subject "Reminder: your
  appointment is today", on by default and switched off on its own. It shares
  the send key, so an appointment is reminded once. Skipped when booked that
  same day or when its time is at or before the run's time. With the
  day-before template off and this one on, every appointment is reminded on
  the morning instead.

### 6. The applicant's private link _(2026-12-05)_

<!-- video: 8dy-applicant-screening-email-vertical.mp4 -->

> **Short:** [Directions for an Applicant's Physical](https://www.youtube.com/shorts/jcNxY-UQNiY)

<!-- /video -->

<!-- video: 8em-applicant-physicals-page-vertical.mp4 -->

> **Short:** [When an Applicant's Physicals Link Stops Working](https://www.youtube.com/shorts/nHiH8UXwKPg)

<!-- /video -->

<!-- video: 21-physicals-10-applicants.mp4 -->

> **Video:** [Physicals for New Applicants](https://www.youtube.com/watch?v=Y6kTS1zxjOw)

<!-- /video -->

An applicant cannot sign in, so their email's button opens
`/physicals/<token>`: the same page, headed **Physicals**, with no **Edit
this page**, and its forms downloadable by the same token.

- The token is signed for one department and one applicant and lasts 90
  days. It is not the application-status link, which can withdraw the
  application.
- It stops working when the applicant leaves the pipeline or the module is
  switched off. Every refusal shows **Link No Longer Active**; a network
  failure shows **Page Unavailable** with **Try again**.
- Forms are listed only while the **Medical Screening** folder is open to
  every member (**Organization**, no extra permission, no positions, no
  owner). A restricted folder shows the applicant no forms.
- API: `GET /api/public/v1/physicals/{token}` and
  `.../{token}/documents/{document_id}`, rate-limited to 60 a minute per
  address, `no-store`, one 404 for every failure. The token is redacted from
  error reports.

---

## Rules and gotchas

<!-- video: 8fe-screening-reminder-emails-vertical.mp4 -->

> **Short:** [When a Medical Screening Falls Due](https://www.youtube.com/shorts/SM6DMFZeJv4)

<!-- /video -->

- **Members are emailed before a screening falls due** _(2026-11-10)_: 90,
  60, 30 and 7 days before, the most urgent tier only, once each. The email
  names the requirement and due date; the subject names neither. No text, no
  bell entry. Current members only, and only for requirements they are graded
  on. Switched off for the department by disabling the **Medical Screening
  Expiry** notification rule, and by a member through **Training and
  certification reminders** in their email choices. _(2026-12-05)_ The wording
  is the **Medical Screening Due Reminder** template
  (`screening_expiry_reminder`), which a department can reword or switch off.
  Its default links to the Physicals page and carries the office posted there
  (it used to link to the dashboard). Switched off, a reminder counts as sent
  and nothing goes out, so switching it back on sends no backlog.
- **A new requirement starts recurring every 12 months** _(2026-11-10)_, with
  **One-time requirement (not recurring)** unticked.
- **Medical screening does not feed the Training/[Compliance](Module-Compliance)
  module's figures.** It is graded on its own.
- **When an applicant becomes a member, their screening records come with
  them.** Conversion links each record to the new member as well as the
  application, so it counts toward the member's compliance at once.
- **A record with neither an expiration date nor a frequency to derive one
  never lapses.** Nor does one dated past the end of the calendar (an
  expiration date of 9999-12-31, or a frequency or grace period in the
  millions): it reads as never falling due. Since
  2026-12-22 new values are bounded (MS2-20): a frequency at 1,200 months, a
  grace period at 3,650 days, and dates before 2200.
- **The Records tab is paged, with a count** _(2026-12-22)_, newest first, and
  filtered by screening type and, for managers, by person (MS2-19).
- **Resend** _(2026-12-22)_ on a scheduled record sends its confirmation again
  (`POST /medical-screening/records/{id}/resend-notice`,
  `medical_screening.manage`, audited). Saving the record again also retries a
  confirmation that failed.
- **The expiring list leaves out a position-scoped requirement the member no
  longer holds**, as the roster does. The list, its MCP tool and the reminder emails are
  limited to the people the roster grades _(2026-12-22, MS2-18)_.
- **Add, edit and delete are offered only with `medical_screening.manage`.** A
  `medical_screening.view` holder reads the tabs and the roster; the server
  refuses every write without `.manage` either way. The one exception is a
  member booking or marking done their **own** screening from **Your
  physicals** _(2026-12-07)_, which needs no permission.

## For developers

- **API:** `/api/v1/medical-screening` — `requirements`, `records`, `subjects`
  (picker), `compliance` (roster, `?standing=`), `compliance/me` (the
  caller's counts, any signed-in member), `compliance/{user_id}`,
  `compliance/prospect/{prospect_id}`, `expiring?days=` (1–365, default 30),
  `info` (`GET` any signed-in member; `PUT` `.manage`, a whole-page replace,
  409 on two simultaneous first saves), and _(2026-12-07)_ the caller's own
  `my/screenings` (`GET`), `my/screenings/{requirement_id}/appointment`
  (`PUT`) and `my/screenings/{requirement_id}/complete` (`POST`), any
  signed-in member, own records only (`screening_self_service.py`).
  _(2026-12-14)_ `settings` (`GET` `.view`, `PUT` `.manage`, audited) holds
  `member_view` (`screening_member_view.py`, stored in
  `organizations.settings.medical_screening.member_view`); `standards`
  (`GET` `.view`) and `standards/{key}/adopt` (`POST` `.manage`, audited;
  400 for an unknown component, 409 on a concurrent adoption) come from
  `screening_standards.py`; `my/records` (`GET`, any signed-in member, 403
  unless `full`); `shifts/{shift_id}/clearance` (`GET` `.view`, audited,
  `seat_clearance_service.py`) reports each member in a gated seat. `my/compliance`
  and `my/screenings` carry `member_view` and `duty_clearance`, with null
  counts under `determination`.
  The router is gated on the `medical_screening` module. Responses are
  snake_case.
- **Costs** _(2026-12-17)_: `screening_requirements.standard_cost`
  (`Numeric(10,2)`, nullable), `position_costs` (JSON, stored as
  `[{"position_id", "position", "cost"}]` by `app/services/screening_costs.py`,
  at most 50; an update replaces the list, null or `[]` clears it) and
  `billing_cadence` (`per_visit` / `monthly` / `quarterly`, not null, server
  default `per_visit`), migration `7ae174f4c2a9`.
  `MedicalScreeningService.expected_visits` and `visit_cost` feed
  `app/services/screening_cost_forecast.py`, served at
  `GET /finance/reports/screening-costs` (`finance.view`); the category is
  `organizations.settings.finance.screening_cost_budget_category_id`
  (`GET`/`PUT /finance/settings/screening-costs`).
- **Visit charges** _(2026-12-18)_: `screening_charges`, one per visit
  (unique `screening_record_id`), migration `bb6823ce1398`: `visit_date`,
  `standard_cost` and `billing_cadence` as recorded, `cost_override`,
  `paid_by` (`department` / `member`), `override_set_by` / `_at`. No type,
  status, result or requirement. `MedicalScreeningService.sync_charge` runs
  after every record save and a member's own mark-done, under a lock on the
  record; `visit_held_on` decides whether a charge exists and is the forecast's
  rule too. `GET`/`PUT /medical-screening/records/{id}/charge`
  (`medical_screening.manage`, both audited); the `PUT` is a 400 until the
  record records a visit. The forecast prices a held visit from its charge
  and gives costed unlinked visits a **Not linked to a requirement** row per
  cadence (`UNLINKED_NAME`).
- **Models:** `app/models/medical_screening.py` — `screening_requirements`,
  `screening_records` (exactly one of `user_id` / `prospect_id` on create;
  `requirement_id` is an encrypted reference with no foreign key, cleared in
  code when its requirement is deleted; `self_recorded` flag).
  `screening_reminder_sends` keys the expiry reminders
  (`app/services/screening_reminder_service.py`), and
  `screening_appointment_reminder_sends` the day-before reminders
  (`screening_appointment_reminder_service.py`). `screening_records.scheduled_time`
  is a wall-clock time in the department's scheduling timezone; the invite is
  written by `screening_calendar_invite.py`. `screening_info_pages`
  (one per organization) and `screening_schedule_notices` back the Physicals
  page (`screening_info_page_service.py`) and the scheduled email
  (`screening_schedule_notice_service.py`,
  `email_templates_medical_screening.py`).
- **Grading:** `_grade` in `app/services/medical_screening_service.py` is the
  one definition of compliant used by the roster, per-person summary, dashboard
  counts and expiring list. _(2026-12-14)_ `duty_clearance(org, user_ids,
as_of)` grades the `required_for_duty` requirements with it, skipping
  `self_recorded` rows, and returns `cleared` / `not_cleared` /
  `not_applicable` per member; Scheduling calls it with the shift's date.
- **Frontend:** `frontend/src/modules/medical-screening/`; the dashboard reads
  `medicalScreeningService.getMyCompliance()`.
- **Migrations:** `20260313_0101` creates the tables; `20260707_0001`
  lowercases the enums; `20260810_0001` encrypts the PHI columns (legacy
  plaintext stays readable — `backend/scripts/reencrypt_to_aesgcm.py`
  re-encrypts it); `9c1445489666` adds `self_recorded`; `80fa2c83bf9d`
  encrypts the status; `cf93f3b65274` adds the reminder table and
  `ac1687769b62` encrypts the type and requirement link; `dc1577ba3a1d`
  _(2026-12-02)_ adds `screening_scheduled` to the template-type enums and
  creates `screening_info_pages` and `screening_schedule_notices` (additive;
  no existing row touched). _(2026-12-05)_ `1a54c458c998` and `b911b3aee4e7`
  add the two reminder template types (`b911b3aee4e7` also creates
  `screening_appointment_reminder_sends`); `c9558088051d` adds
  `screening_info_pages.content_format` (existing rows `text`);
  `dc867b3cb490` adds `scheduled_time` and `scheduled_time_key` and widens the
  notice key. _(2026-12-07)_ `3aa46a733fcb` adds
  `screening_info_pages.admin_hours_category_id` (nullable,
  `ON DELETE SET NULL`); `bb4e71b335a0` adds the `screening_appointment_day_of` template
  type. Neither changes an existing row. _(2026-12-14)_ `aafef1947a51` adds
  `screening_requirements.required_for_duty` (NOT NULL, server default 0, so
  existing rows are unmarked), `standard_reference` and
  `standard_component_key` (unique per organization; existing rows NULL).
  _(2026-12-15)_ `ff74d198ae14` creates `medical_clearance_digest_sends`
  (unique on organization, recipient, digest date) and adds
  `medical_clearance_digest` to `notification_rules.trigger`,
  `email_templates.template_type` and `scheduled_emails.template_type`; no
  existing row changes. Service: `medical_clearance_digest_service.py`, task
  `medical_clearance_digest`.

## Related

- [Prospective Members](Module-Prospective-Members)
- [Security-HIPAA](Security-HIPAA)
- [Security-Encryption](Security-Encryption)
- [Security-Audit-Logging](Security-Audit-Logging)
- [Role System](Role-System)
- [Configuration-Modules](Configuration-Modules)
