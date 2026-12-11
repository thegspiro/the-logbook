# Application Review — Grants & Fundraising (Tier B)

**Prefix:** `GF2` · **Iteration:** B14 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-16 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

**Backend:** `endpoints/grants.py` (1,842 L, 45 endpoints), `services/grant_service.py`
(1,000 L), `services/fundraising_service.py` (540 L), model `models/grant.py`
**Frontend:** `modules/grants-fundraising`
**Prior audit:** `docs/module-audit/grants-fundraising.md` (iteration 14) — GF-1
(CRITICAL), GF-2/3 (HIGH), GF-4/5 fixed; GF-6 (remaining unvalidated FKs), GF-7
(state machine), GF-8 (anonymity), GF-9 (float/PII) left open.

---

## Pass 9 (2026-12-10) — donor names on the public website, campaign pages, and pass 8's open list: 3 fixed, 2 flagged

### Scope

The delta since pass 8 (`df063213a..origin/main`) touching this module is
twenty-one commits, nearly all one feature: a campaign may say on the public
website how many gifts it has had, or list donor names that a
`fundraising.manage` holder approved one by one, and each listed campaign has
a page of its own at `/support/<public_slug>`. Read in full:

- `services/campaign_public_names.py` (new) and its four routes in
  `grants.py`;
- `services/public_site_fundraising.py`, the `/support/{slug}` handler and
  the sitemap entries in `api/public/site.py`, and `support_campaign.html`;
- the three migrations (`c9f4b7e2a6d3`, `d80173a8e14e`, `45cdfe858df7`);
- the model, schema, `donor_privacy` and `fundraising_service` changes
  (`public_name_requested`, the slug on create, the review reset when a gift
  moves donor);
- the daily names-waiting notice in `grant_reminder_notifications.py`;
- `CampaignPublicNamesReview.tsx`, `CampaignPublicWebsiteControl.tsx`,
  `CampaignsPage.tsx`, `DonationFormPage.tsx`, and the opportunities
  deadline label (`aa2388aa7`).

The public-website preview (`b0ab3e3ca`, `ab5523eaa`) and the news feed were
read only where they reach fundraising: a preview, for `settings.manage`,
shows what publishing would show and no more. They belong to the public
portal's review.

All 59 routes (`grants.py` 50, `zeffy.py` 9) plus the Zeffy webhook were
enumerated again for their gate. Every read is `fundraising.view`, every write
`fundraising.manage`, the dues match and confirm `finance.manage`, and the
four new name-review routes `fundraising.manage`. Each fix has a test that
was red on the unfixed code.

**The name review holds.** A name is offered only for a completed gift of the
campaign that is not anonymous and whose donor is not anonymous; anonymity is
re-read on every request, so marking either hides an approved name at once. A
decision is stored against the exact text reviewed, under `FOR UPDATE`, and a
decision on text that has changed is refused (409 singly, `skipped` in a
batch, which locks its rows in id order). Moving a gift to another donor sends
it back to review. Every review route resolves the campaign through
`get_campaign` (org and not deleted, #14b) and constrains the donation by
organization and campaign (#14a). Decisions are audited by id, never by name.
`public_name_requested` is masked for view-only callers on every gift. The
public page and the Support page share one listing rule (`_listed`), print
names alphabetically with no amount, escape through Jinja, are rate limited
and `no-store`. The daily notice carries counts only, keys its sent-log with
an HMAC of the name, sends then records inside one commit (at least once,
stated, #36), and escapes campaign names. The slug migration settles every
existing row, oldest first, before its unique constraint (#35), and is
skipped where only `create_all` builds the table (#26). No money path
changed; `_money` and `_percent` are `Decimal`.

### Fixed

#### GF2-45 — LOW-MED — What a campaign says about its donors was not audited — ✅ FIXED

`backend/app/services/fundraising_service.py:66-90, 256`. GF2-31 audits each
public-website choice on a campaign, but `public_donor_display`, added since,
was left out of `PUBLIC_WEBSITE_FIELDS`. Choosing to print donors' names, the
choice that publishes the most, left no trace while ticking "Show the goal"
did. It is now compared with the switches (as its value, "off", "count" or
"names") and recorded in `campaign_public_website_changed`. Tests:
`TestPublicWebsiteChoicesAreAudited::test_what_is_said_about_donors_is_recorded`
(red before) and `test_an_unchanged_donor_choice_records_nothing`.

#### GF2-46 — LOW — Every campaign card's "Public website" button had the same name — ✅ FIXED

`frontend/src/modules/grants-fundraising/components/CampaignPublicWebsiteControl.tsx:141`.
Pass 8's open item. A screen reader's list of buttons read "Public website"
once per card, with nothing to tell them apart. The button is now named
"Public website for <campaign>"; the visible label is unchanged and begins
the name. Test: "names the campaign in its button…" (red before). The
existing tests in that file and in `CampaignsPage.namesWaiting.test.tsx`
found the button by the old exact name; they were changed to the new name
because the accessible name is what changed.

#### GF2-47 — LOW — The names-waiting count could show an older answer — ✅ FIXED

`frontend/src/modules/grants-fundraising/pages/CampaignsPage.tsx:217-236`.
Each decision reads the count again, so two quick decisions start two reads.
If the first answered last, the page showed the count from before the second
decision, until something else reloaded it. Only the newest read now sets
the count, the guard the campaign list already uses. Test: "keeps the newest
count when an older one answers last" (red before).

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **GF2-48 (LOW) —** an approval outlives some changes to the gift
  (`campaign_public_names.py:75`, `fundraising_service.py:627`). It is reset
  when the gift moves to another donor, but not when it moves to another
  campaign, so a name approved on one campaign shows on the next one's page
  unreviewed. And an approved gift marked anonymous, then un-marked, shows the
  name again without a fresh review.
- **GF2-49 (LOW) —** a campaign's public address is cut from its name when it
  is made and never changes (`public_site_fundraising.py:70`). A campaign
  created under a working title and renamed before it is listed publishes the
  old title in its address and in the sitemap. There is no way to change it
  short of a database edit.
- **GF2-32 is wider now:** an Active campaign past its end date also keeps its
  own page and its sitemap entry, since both read the same `_listed` rule.
- GF2-27 to GF2-30 and GF2-33 to GF2-35 re-checked and still present:
  `_adjust_donation` still writes Zeffy's state back; the Zeffy payments list
  is unmasked and notes still carry "Tax receipt:"; donation, pledge, budget
  and expenditure edits are not audited; the engine has no
  `hide_parameters`; `update_pledge` still allows a donor change under linked
  gifts; `compliance_tasks_generated` is read without a lock; notes are not
  masked for view-only users.

### Open (LOW)

- `_names_told` (`grant_reminder_notifications.py:618`) reads every
  names-waiting sent-log row the department has ever written, on every daily
  run. It grows by one row per manager per day that brings news.
- The review list's reload (`CampaignPublicNamesReview.tsx:57`) has no
  newest-request guard; a failed reload after names were loaded keeps the old
  list under the error.
- `offered_donations` drops gifts of anonymous donors after its 2,000-row
  limit, so they take room in the cap.
- From pass 8: the dashboard could carry donor names in its response, and the
  pipeline summary could get a typed schema.

### Completion gate

- Backend: `flake8`, `black --check`, `isort --check-only` clean on the
  changed files; `scripts/mypy_ratchet.py` 0 errors, matching the baseline;
  `check_endpoint_permissions.py --strict` 0 errors, 0 warnings; 20 grants,
  fundraising, donor, donation, public-name, public-site and Zeffy test files
  against `intranet_test`: 781 passed.
- Frontend: `typecheck`, `typecheck:tests`, `eslint src --max-warnings 0`,
  `npm run build` and `check-initial-bundle.mjs` clean; `prettier --check` on
  the changed files clean; vitest on the module: 50 files, 277 tests passed.

## Pass 8 (2026-12-05) — the public fundraising goals, pass 7's open list, and stale screens: 9 fixed, 5 flagged

### Scope

New since pass 7: `88ba4f44d` (fundraising goals on the public Support page)
and `dfd7d4946`, whose only grants change is the opportunities search
placeholder. This pass reviewed the new public surface first, then pass 7's
open list. Both reads were delegated, and every finding was re-checked against
the code before it was recorded. Each fix has a test that was red on the
unfixed code, except GF2-40, a type-only change.

**The public Support page leaks nothing.** A campaign is listed only when it is
in the department, Active, not deleted, marked for the website, the `grants`
module is on and both website switches are on. The goal, amount raised and
progress are each off until chosen, and no donor data is read. The amount
raised is `current_amount`, the Decimal sum of completed donations only, so
refunded, pending and failed gifts are excluded. The page is rate limited,
sent `no-store`, and escapes its output. The opt-in gates the listing (pitfall
#19 holds).

### Fixed

#### GF2-31 — LOW-MED — Publishing a campaign on the website was not audited — ✅ FIXED

The website's own switches were audited; a campaign's four public choices were
not. `update_campaign` now writes `campaign_public_website_changed` naming the
user and each changed choice's old and new value, and nothing when they are
unchanged. Tests: `TestPublicWebsiteChoicesAreAudited`.

#### GF2-37 — MED — A donation edit could undo a Zeffy refund — ✅ FIXED

The edit always sent the loaded amount and payment status, so a form opened
before a refund marked the gift Completed again. Each is now sent only when the
user changed it; the backend leaves an omitted field alone. The existing "saves
every field" test was changed to match, with the reason in its commit.

#### GF2-38 — MED — Deadlines read as UTC midnight — ✅ FIXED

The pipeline card read a deadline overdue all through its own day; west of UTC
in the evening an opportunity due tomorrow read "0d left" and one due today
"Expired"; a compliance task due today read overdue. All three use
`calendarDaysFromToday(date, tz)`, and a deadline today reads "Due today".

#### GF2-39 — LOW-MED — The dashboard showed "Unknown", omitted stages, and read $0 on failure — ✅ FIXED

Recent Donations named directory donors as "Unknown"; the pipeline chips left
out Internal Review and Denied; a failed load showed every figure as $0 once
its banner cleared; and the chip names ran together ("Researching0"). All four
are fixed, and a failed load offers Try again.

#### GF2-40 — LOW — `PipelineSummaryItem` was typed in the wrong casing — ✅ FIXED (type only)

`pipeline_summary` is a list of plain dicts, so it is sent snake_case while the
rest of the response is camelCase. Nothing read the field yet; the type now
matches the wire.

#### GF2-41 — LOW-MED — Pledges and Fundraising Events kept stale rows — ✅ FIXED

An earlier response could replace a later one, and a failed reload left the
previous filter's rows under an error line. Only the newest request writes, and
a failure clears the list and offers Try again.

#### GF2-42 — LOW-MED — Reports showed the previous range after a failure — ✅ FIXED

Same newest-request guard; each tab has its own failed state with Try again.

#### GF2-43 — LOW-MED — A failed Zeffy payments load read "No Zeffy payments" — ✅ FIXED

The list and the connection shared one error state, so the connection loading
cleared the list's error. The list has its own failure state, the guard, and
Try again.

#### GF2-44 — LOW-MED — Pickers showed the wrong link — ✅ FIXED

A pledge or event linked to a donor or campaign the dialog does not list showed
the first option while saving kept the link; an application linked to a retired
opportunity showed "-- None --" and could not be unlinked. The dialogs show the
link as "(not in this list)", and the application form lists the retired
opportunity, marked, so it can be removed.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **GF2-32 (LOW-MED) —** an Active campaign outside its dates is still listed
  publicly, and an ended one sorts first; the dashboard hides it.
- **GF2-33 (LOW) —** a pledge's donor can change while another donor's gifts
  stay linked to it.
- **GF2-34 (LOW) —** two simultaneous "awarded" updates can each generate
  compliance tasks.
- **GF2-35 (LOW) —** a view-only user can tie some anonymous gifts to donors,
  through notes and the pledge list (with GF2-28).
- GF2-27 to GF2-30 are unchanged; GF2-36 (other campaign edits unaudited)
  belongs to GF2-29.

### Open (LOW)

- Every campaign card's "Public website" button has the same name, with no
  campaign in it.
- The dashboard could carry donor names in its response, and the pipeline
  summary could get a typed schema.

### Completion gate

- Backend: `flake8`, `black`, `isort` clean on changed files; `mypy_ratchet.py`
  0 errors; `check_endpoint_permissions.py --strict` 0 errors; the grants,
  fundraising, Zeffy, donation, pledge, campaign and public-site selection:
  2015 passed, 1 skipped (py_vapid).
- Frontend: `typecheck`, `typecheck:tests`, `eslint src --max-warnings 0`,
  build and the initial-bundle check (406.6 KB) clean; 49 files, 268 tests
  passed.

## Pass 7 (2026-12-01) — Zeffy, donor privacy, the handler bodies, the detail modals, and pass 6's open list: 5 fixed, 4 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the Zeffy webhook, endpoints and `zeffy_sync_service.py`;
- `donor_privacy`;
- the `grants.py` handler bodies;
- the `GrantDetailPage` modals and the lower halves of the form pages.

It also re-checked every item on pass 6's open list; all are still present.
Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code.

### Fixed

#### GF2-22 — MED — A saved detail write was reported as a failed save, and a late re-fetch replaced the grant opened since — ✅ FIXED

Each budget line, expenditure, compliance task and note write re-fetched the
grant inside the write's own `try`. A write that saved and a re-fetch that
failed was reported as a failed save, inviting the same line twice. The
re-fetch also ignored the newer-load guard, so one that landed after the
officer had opened another grant replaced that grant on screen, partly
reopening GF2-18.

A shared `refreshAfterWrite` now keeps the re-fetch out of the write's result.
On failure it says "Saved, but the grant could not be refreshed", and it
applies only while that grant is still open and no newer load has started.
Tests: `grantsStore.writeRefresh.test.ts`.

#### GF2-23 — LOW-MED — A Zeffy donation that could not be recorded still created a donor — ✅ FIXED

The donor was created before the donation. When the donation was refused,
typically because the linked campaign had been retired, the donor stayed with
nothing given, and the hourly retry of the waiting payment made one more each
time. Both now share one savepoint. Test: `test_zeffy_sync_service.py` → "a
donation that cannot be recorded leaves no donor".

#### GF2-24 — LOW-MED — Donors and Campaigns showed a failed load as an empty directory — ✅ FIXED

A failed load read "No donors yet. Select Add Donor to add one." Both pages now
say the load failed, with Try again. Only the newest request sets the list,
which also closes pass 6's missing stale-response guard for these two pages.
Tests: `DonorsPage.contactHidden.test.tsx` and
`CampaignsPage.statusFilter.test.tsx`.

#### GF2-25 — LOW — Mark Complete could record a completion twice — ✅ FIXED

There was no in-flight guard, so a double click recorded two completions with
two notes. Each task's button is now disabled while its completion is in
flight. Test: `GrantDetailPage.completeTask.test.tsx`.

#### GF2-26 — LOW — The youth firesetter retention field could lose what was typed — ✅ FIXED

This is outside the module. Its intermittent test failed this pass's sibling
PR's CI. `RetentionSetting` synced its input in an effect that runs after the
first paint, so input typed in that window was overwritten ("24" + "12" =
"2412"). The field is now remounted by its value instead. The test failed 1
run in 3 before and passed 15 of 15 after.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **GF2-27 (MED) —** The Zeffy sync puts a payment's state back over a
  treasurer's edit to a Zeffy-created donation, such as a refund marked by
  hand.
- **GF2-28 (LOW-MED) —** The Zeffy payments list shows a view-only member the
  payer behind an anonymous gift (it gets around GF-8).
- **GF2-29 (LOW) —** Changes to money (donations, pledges, budget lines,
  expenditures) are not audit-logged.
- **GF2-30 (LOW) —** The database engine does not set `hide_parameters`, so a
  database error's text, which is logged, can carry plaintext donor names.

### Open (not fixed this pass)

- The donation edit always sends the amount and payment status, so a form
  opened before a Zeffy refund can undo it.
- The dashboard's Recent Donations show "Unknown" for directory donors, and
  its pipeline chips leave out Internal Review and Denied.
- Deadline maths read calendar dates as UTC midnight. The pipeline card reads
  overdue for the whole of its deadline day, in every zone.
- Pledges, Fundraising Events, Reports and Zeffy have no stale-response guard.
  Reports, Pledges and Events keep the previous results when a reload fails.
- The pledge and event dialogs show the first option for a link they do not
  list, and a retired opportunity cannot be unlinked.

### Verified good ✅

- **Zeffy webhook:**
  - HMAC with `compare_digest` and a 5-minute window;
  - refused with no secret;
  - the org comes from the enabled integration only;
  - the payment is re-read with the department's key.
- **Zeffy idempotency:**
  - a unique key plus `FOR UPDATE` and a savepoint on the insert race;
  - stale reads are refused;
  - 503 so Zeffy retries;
  - money is `Decimal` throughout;
  - the payer's email is stored only encrypted;
  - logs carry ids.
- **Donor privacy:** applied on the donor and donation lists and details and
  on the dashboard; the view-only search skips anonymous donors.
- **Foreign keys:** every client-supplied FK checked was validated in-org
  (#14c).
- **Updates:** they use `apply_updates`, so a null clears the field (#1).
- **Errors:** every 400 and 500 goes through `safe_error_detail`.
- **Detail modals:**
  - the panel carries the height cap (#21);
  - the scrim is inert (#31);
  - Escape, X and Cancel go through the discard guard;
  - submits are guarded.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - The Zeffy, grant, fundraising, donor, donation, pledge and campaign test
    files: 1,291 passed.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the module and the youth firesetter page: 235 passed in
    45 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — totals, pledges, compliance tasks and the screens (13 fixed, 6 flagged)

Pass 5 read the update, delete and recompute paths. This pass read the rest of
both services (lifecycle, compliance generation, dashboards, reports, pledges),
the reminder job, and the whole frontend module. Backend candidates were
reproduced against the real test database first. Every fix has a test that
failed on the unfixed code, except GF2-15 (a row lock).

### Flagged (in `docs/KNOWN_LIMITATIONS.md` → "Grants & Fundraising — Decisions From App Review B14 Pass 6")

| Id    | Severity | Finding                                                                                                                                                                    |
| ----- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GF2-3 | MEDIUM   | Compliance tasks are never generated for an application created as Awarded, or awarded before its dates were entered (reproduced: 0 tasks each).                           |
| GF2-4 | LOW      | The grant report counts a task overdue only by its status; the dashboard and reminders count open-and-past-due.                                                            |
| GF2-5 | LOW-MED  | The closeout task is fixed at end + 90 days; "Final Report Due" and "Next Report Due" are read by nothing.                                                                 |
| GF2-6 | LOW      | The report's category bars leave out expenditures with no budget line, so they do not add up to Total Spent.                                                               |
| GF2-7 | LOW      | Changing a pledge's donor makes every gift already linked to it uneditable (reproduced).                                                                                   |
| GF2-8 | MEDIUM   | The Budget tab's Total Spent sums budget lines, while the overspend banner uses every expenditure: with uncharged spending they disagree (Pitfall 29; a wording decision). |

### Fixed — backend

- **GF2-9 (MED): "Outstanding Pledges" dropped overdue pledges and could go
  negative.** The dashboard summed pending and partial pledges only, and added
  `pledged − fulfilled` with no floor. Reproduced: a $500 pledge read 0 once
  marked overdue, and a pledge lowered below what was received subtracted $100
  from the rest. It now counts the same open set the reminders do and floors
  each pledge at zero, as the Pledges page does.
- **GF2-10 (MED): changing a pledge's amount never re-settled its status.** A
  paid-up pledge raised from $300 to $900 stayed Fulfilled, so the remaining $600
  was missing from the totals and the reminders, and the next gift was refused.
  A changed amount now re-settles the status through `pledge_status_after`; a
  status sent with the edit stands, and a save with an unchanged amount (the
  dialog always sends it) leaves a status set by hand alone.
- **GF2-11 (LOW-MED): the year-to-date and 12-month totals used UTC midnight.**
  A gift at 10pm on December 31 in New York counted in next year's tile and in
  last year's report at once. Both are now bounded at the department's
  midnights, as the report is.
- **GF2-12 (LOW): monthly and quarterly report due dates drifted to the 28th.**
  Each date stepped from the previous, already-clamped one. They are now counted
  from the start date (Jan 31 → Feb 28, Mar 31, Apr 30, …).
- **GF2-13 (MED): a task marked Overdue disappeared from the dashboard.** The
  due list filtered pending and in-progress only, hiding the tasks most behind,
  which the reminders still email.
- **GF2-14 (LOW): a budget line's remaining amount was null when created and
  stale after an edit.** It was set only when an expenditure was recorded.
- **GF2-15 (LOW): `update_pledge` read the pledge without a lock** while
  donation writes lock it and move its amount by a delta (Pitfall 27). It now
  locks the row. No test: the race needs two committing sessions, and the
  change is the lock itself.

### Fixed — frontend

- **GF2-16 (HIGH): the Opportunities page crashed on search.** The page filtered
  the server's results again in the browser and called `agency.toLowerCase()`,
  which throws for an opportunity with no agency; the error boundary replaced the
  page. The second filter also hid matches the server found in the description.
  It is removed (the server already filters) and `agency` is typed nullable.
- **GF2-17 (MED-HIGH): editing a fundraising event erased Zeffy-synced totals.**
  The dialog always sent the money raised, expenses and attendance it had
  loaded, so a sync since then was written over. They are now sent only when
  changed, as the pledge dialog does for the amount received.
- **GF2-18 (MED): the grant detail page could show the previous grant while
  writing to this one.** The store kept the last grant while the next loaded or
  after its load failed, with no stale guard, and the page drew it under the new
  URL; budget lines, expenditures and notes then went to the URL's grant. The
  store now clears a different grant and ignores late responses, and the page
  draws only the grant whose id is in the URL.
- **GF2-19 (MED): the Donations total counted refunded, pending and failed
  gifts.** It now counts completed gifts only, as every server total does, and
  says so.
- **GF2-20 (MED): the application edit form stayed editable after a failed
  load.** Saving the blank form nulled every field not retyped. A failed load now
  shows an error and no form, and an edit starts in the loading state.
- **GF2-21 (LOW): "New Application" was shown to view-only members.** Both links
  now need `fundraising.manage`, like the route.

One existing test changed: `pledgesAndEvents.test.tsx` asserted that an event
edit sends the unchanged expenses, which is the behaviour GF2-17 removes.

### Open (recorded here only)

- **(MED)** In `grantsStore`, each detail add, edit and delete re-fetches the
  grant inside the same `try` as the write. A write that saved and a re-fetch
  that failed is reported as a failed save, inviting a duplicate budget line or
  expenditure.
- The dashboard's Recent Donations show "Unknown" for every gift from a
  directory donor (fixed on the Donations page by W69-3, not here).
- The dashboard's pipeline chips leave out Internal Review and Denied, so they
  do not add up to the Pending tile.
- Deadline and overdue maths on the Opportunities page, the task due dates on
  the detail page and the pipeline cards read calendar dates as UTC midnight,
  so they turn a day early in the evening west of UTC.
- Donors, Campaigns, Pledges, Fundraising Events, Reports and Zeffy lists have
  no stale-response guard.
- `DonationFormPage` always sends the amount and payment status on edit, so a
  form opened before a Zeffy refund can undo it.
- The pledge and event dialogs show "None" for a linked donor or campaign they
  do not list; a retired linked opportunity cannot be unlinked.
- Donors and Campaigns show the API's first 100 with no paging; "Assigned To"
  sorts by member id; Mark Complete has no in-flight guard (two completion
  notes on a double click); a few list parameters are sent that the backend
  ignores.

### Verified good ✅ (this pass)

- All 45 routes carry `fundraising.view` / `fundraising.manage`; every by-id
  read and write is org-scoped directly or through its application.
- Campaign, donor and budget-line totals lock the parent and use a locking sum
  over completed donations only; reassigning a donation recomputes both parents;
  pledges paid by donations are locked in id order and a refund takes its share
  back.
- Money is `Decimal` in the reports; every `LIKE` uses `like_pattern` with
  `escape`; no CSV export exists in this module.
- Reminders are email-only, reach current members only, are idempotent per
  entity, due date, stage and member, and stop catching up after 7 days.
- The frontend reads every response field in camelCase, sends every owned field
  on update with `blankToNull`, formats dates through `dateFormatting`, uses
  `useConfirm`, and gives every table the reflow tiers and labels.

### Not read (scope, stated plainly)

The Zeffy webhook and endpoint module and most of `zeffy_sync_service.py`;
`donor_privacy.py`; most `grants.py` handler bodies (every route's permission
was enumerated); the co-located frontend tests; the modal markup of
`GrantDetailPage.tsx` and the lower halves of several form pages.

### Completion gate (pass 6)

| Check                                                     | Result                                                     |
| --------------------------------------------------------- | ---------------------------------------------------------- |
| `flake8` / `black` / `isort` (changed files)              | ✅ clean                                                   |
| mypy ratchet                                              | ✅ 0 errors, matching the baseline                         |
| new backend tests                                         | ✅ 9 (8 failed on the unfixed code, 1 control)             |
| grant, fundraising, donation, pledge, Zeffy backend tests | ✅ 1,682 passed, 1 skipped                                 |
| `npm run typecheck` / ESLint (changed files) / Prettier   | ✅ clean                                                   |
| grants-fundraising frontend tests                         | ✅ 211 passed in 42 files; 12 new tests, each failed first |

---

## Pass 5 (2026-10-16) — eight of ten update endpoints answered 500 and lost the change (8 fixed, 7 candidates flagged elsewhere)

Lens for this pass: the update-payload discipline of B4–B13 driven through the real
handlers, extended to the ten `PUT` routes of this module. The null half came back clean —
the finding is a different one, found because the null probe had to _change_ a row to mean
anything.

**Null-to-column probe (clean).** 149 cases, every field of the ten `*Update` schemas sent
as `null` against a committed row: each NOT NULL column answers 400 (all ten handlers catch
the `ValueError` `apply_updates` raises), and each nullable one is accepted. No
nullable-behind-plain-response column exists in these schemas (the NOTIF2-5 / FORM2-2
shape), and the money fields are `Decimal` columns with `ge=0` request bounds.

### GF2-1 — HIGH — `PUT` on an opportunity, budget item, compliance task, campaign, donor, donation, pledge or fundraising event answered 500 and discarded the change — ✅ FIXED

Reproduced, not inferred: with a `get_db` that commits after the handler and rolls back on an
exception (as `DatabaseManager.get_session` does), a `PUT` carrying a real change to each of
the ten entities returned **500 for eight and left the old value in the table**; only
applications and expenditures answered 200. The traceback is
`ResponseValidationError` on `updated_at`: _MissingGreenlet — greenlet_spawn has not been
called_.

Cause: every one of these tables has `updated_at … onupdate=func.now()`, a server-side
expression. MySQL and MariaDB cannot return a value from an `UPDATE`, so SQLAlchemy (2.1.4
here, `eager_defaults="auto"`) expires the attribute after the flush, and the first read
lazy-loads — which an async session cannot do outside a greenlet. Eight service methods
returned the instance straight after `flush()`, the endpoint handed it to the response model,
the model read `updated_at`, and the request failed. The session's rollback then discarded
the `UPDATE`, so the user saw neither the change nor an error they could act on. The two
that worked (`update_application`, `update_expenditure`) did so by reloading the row (the
application handler re-fetches with `populate_existing`) or by touching the row again in a
recompute. The create paths already carry the fix and the comment explaining it
(`create_donor`: _"every unloaded one raises MissingGreenlet when the response model reads
it"_); the update paths never got it.

What this does to the app: the frontend calls four of the eight —
`updatePledge`, `updateFundraisingEvent`, `updateCampaign` (the restricted-fund control),
`updateComplianceTask` (marking a task done or in progress on the grant detail page). I
could not run the browser flow here, and I reproduced against MariaDB 10.11 (the sandbox
database), not MySQL 8; neither can return from an `UPDATE`, so I expect the same, but the
claim is "reproduced on MariaDB", not "observed in production". No test caught it because
every existing service test uses a mocked session, which evaluates neither the `onupdate`
expression nor the response model.

**Fixed** with one shared helper, `reload_updated_at(db, instance)` in
`app/utils/model_updates.py` (next to `apply_updates`), called after the flush in the eight
methods: one `refresh(instance, ["updated_at"])`, a single primary-key SELECT. I chose the
targeted refresh over a full `refresh()` (which the create paths use) because `updated_at`
is the only `onupdate` column on these models, and over `eager_defaults=True` on the mapper
because that changes every write to every one of those tables for a read the handlers do
not all need. Two mocked service tests stood in for a session without an awaitable
`refresh`; they now provide one.

Tests: `tests/test_grants_update_endpoints_integration.py` (159). One test per entity makes a
real change and asserts **200 and that the value is in the table afterwards** — the second
half is what shows the lost write, which a plain status check would not. 9 fail with the
service change stashed (the eight entities, plus `donor.country`, which is the one null case
that happens to change a row because of its `server_default`); the other 150 pass either way,
and 0 are selected under the unit job's marker expression.

### GF2-2 — MEDIUM — the same flush-and-return shape exists in seven services outside this module — ✅ CLOSED 2026-10-25, none affected

Traced each of the seven to its endpoint; none answers 500, so no code changed:

| Method                                                           | Why it does not fail                                                              |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `finance_service.update_chain_step`                              | `ApprovalChainStep` has no `updated_at` column                                    |
| `inventory_service.update_reorder_request`                       | re-fetches with `populate_existing` before returning                              |
| `label_printer_service.update_printer`                           | `_printer_response` is hand-built and never reads `updated_at`                    |
| `legal_service.update_draft`                                     | the endpoint refreshes the revision after its commit                              |
| `medical_screening_service.update_requirement` / `update_record` | refresh after the flush (W71 fix)                                                 |
| `org_chart_service.update_node`                                  | the endpoint responds with a freshly queried chart, which carries no `updated_at` |

Original finding below.

A static scan of `app/services` for `update_*` methods that write through `apply_updates` /
`setattr`, flush, and neither refresh nor commit found 17; ten are the ones fixed above (or
`update_application` / `update_expenditure`, which work), leaving: `finance_service.
update_chain_step`, `inventory_service.update_reorder_request`, `label_printer_service.
update_printer`, `legal_service.update_draft`, `medical_screening_service.update_requirement`
and `update_record`, `org_chart_service.update_node`. **These are candidates, not findings**:
I did not drive them. Whether each fails depends on its model carrying `onupdate`, and on
whether its endpoint re-fetches or refreshes before responding. They belong to B3, B20, B1,
B21 and the unrotated services; the check is the one in
`test_grants_update_endpoints_integration.py` — a real change over HTTP with a rolling-back
`get_db`. Recorded in `docs/KNOWN_LIMITATIONS.md` so the owning pass picks it up.

### Verified good ✅ (this pass)

- **Nothing unreferenced.** The AST scan (counting `tests/`, `scripts/`, `alembic/`) over
  the endpoint, both services, model, schema, `donor_privacy` and the reminder module found
  no unused module-level name or class method, and no `noqa` / `TODO`.
- **Earlier flags re-read.** GF-7 (lifecycle and overspend warnings) and GF-8 (anonymous
  donors masked for `fundraising.view`) are both fixed in code (`donor_privacy.py`,
  `present_donor` / `present_donation`); GF-9's float math is `Decimal` and its remaining
  half (zero / unbounded amounts, donor PII to `fundraising.view`) is the open owner
  decision already in `docs/KNOWN_LIMITATIONS.md`. Nothing new to add.
- **Permissions.** All 45 routes carry `fundraising.manage` or `fundraising.view`; the
  route-permission check passes strict.

### Not read (scope, stated plainly)

The 1,446-line grant service and 838-line fundraising service were read at their update,
delete and recompute paths and scanned for dead names; the report builders, the reminder
notifications and the application lifecycle (GF-7) were left to their own suites, which
pass. The 16,000-line frontend module was read only at its update calls.

### Completion gate (pass 5)

| Check                                                           | Result                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------- |
| `flake8 app/ tests/`                                            | ✅ exit 0, no output                                                |
| `black --check app/ tests/`                                     | ✅ 1772 files unchanged                                             |
| `isort --check` (changed files)                                 | ✅                                                                  |
| `mypy` (helper + both services)                                 | ✅ no issues                                                        |
| Related backend suites (17 files incl. the org-scoping ratchet) | ✅ 449 passed                                                       |
| New file                                                        | ✅ 159 pass; 9 fail without the fix; 0 under the unit job's markers |
| `check_route_permissions.py --strict`                           | ✅ 0 errors, 0 warnings                                             |
| Frontend                                                        | n/a — no frontend change                                            |

---

## Pass 4 (2026-08-09) — full FK re-audit: zero gaps; no code change

Pass 4 ran a fresh, exhaustive client-FK audit across every `create_*`/`update_*`
writer in both `grant_service.py` and `fundraising_service.py` (a sub-agent traced
each against its request schema). **Every writer comes back clean** — this is a
money module, so the FK surface got the closest look:

- Grant side: `create_application`/`update_application` (`opportunity_id`,
  `assigned_to`, `linked_campaign_id`) via `_opportunity_in_org` +
  `_validate_application_fks`; `create_expenditure`/`update_expenditure`
  (`budget_item_id`) via `_budget_item_in_application`; `update_compliance_task`
  (`assigned_to`) via `assert_in_org`; `create_budget_item`/`create_note` have
  their `application_id` popped from the org-verified URL path.
- Fundraising side: `create_donation`/`update_donation` (`campaign_id`,
  `donor_id`) via `_entity_in_org`; `create_pledge`/`update_pledge` via
  `_validate_pledge_fks`; `create_fundraising_event` via
  `_validate_fundraising_event_fks`.
- The three fields most likely to slip a create path — `Donor.user_id`,
  `GrantExpenditure.approved_by`, `GrantComplianceTask.assigned_to` — are
  **response-only** (absent from their request schemas), so a client cannot inject
  them; `model_dump(exclude_unset=True)` + Pydantic's drop of undeclared fields
  closes that door.

GF-10/GF-11 enum fixes and the `Literal`-typed schema validation hold; both
services E712-free.

**Still flagged (unchanged, all product/refactor-shaped):** GF-7 (financial state
machine + overspend guard), GF-8 (`is_anonymous` not enforced in staff donor
responses — a genuine **product decision**: whether an anonymous gift should hide
donor identity from `fundraising.view` vs `.manage`, per `KNOWN_LIMITATIONS.md`),
GF-9 (float money math + donor-PII gate breadth).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — verified clean; latent-500 lens clears (Literal-typed)

No code change. Re-verified the guards hold: GF-6/GF-12 `assert_in_org` on the
pledge/expenditure/compliance-task FKs (`grant_service.py` 241/249/257/786);
GF-10/GF-11 enum fixes (`reporting_frequency`/`task_type`) intact. E712-free across
`grant_service.py` and `fundraising_service.py`.

### Latent-500 lens (the B1 finding) — clears; the module uses `Literal` types

The grant schemas validate their enum fields with **`Literal` types** (63 uses —
`ReportingFrequencyLiteral`, `ComplianceTaskTypeLiteral`, `PaymentMethodLiteral`, …),
which Pydantic rejects out-of-set values against with a 422. That's how GF-10/GF-11
were fixed, and it covers the surface. The lens flagged
`GrantExpenditureCreate/Update.payment_method` as free-`str`, but that is a **double
false positive**: (a) the automated check doesn't recognize `Literal` as validation,
and (b) `GrantExpenditure.payment_method` is a plain **`String`** column, not a strict
ENUM — so an unrecognized value stores fine, with no 500.

### GF2-obs — LOW — expenditure `payment_method` is free-text where a sibling uses a Literal — noted, not changed

`GrantExpenditureCreate/Update.payment_method` is `Optional[str]` against a `String`
column, while another schema in the module types the same concept as
`PaymentMethodLiteral`. This is an **inconsistency, not a defect** — no 500, no
security issue, and the `String` column implies free-text payment methods (custom
"wire/ACH/…") were allowed by design. Tightening it to the Literal would reject
previously-valid custom values — a product call on a money module, not a review
auto-fix. Recorded as a consistency observation; folds naturally into the GF-9
money/validation-breadth follow-up.

### Still flagged (unchanged)

- **GF-7** (grant financial state machine + overspend guard), **GF-8**
  (`is_anonymous` not enforced in donor responses), **GF-9** (float money math + the
  donor-PII gate breadth) — all product/refactor-shaped, in `KNOWN_LIMITATIONS.md`.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · no tests changed (no code change).

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified the pass-1 GF-6 FK validations all hold (`_validate_pledge_fks`,
`_validate_fundraising_event_fks`, `_validate_application_fks` invoked on both
create and update; GF-1/2/4 recompute-write scoping intact). The systematic
six-lens sweep then surfaced **three fixes**, all in `grant_service.py`'s
compliance-task paths — a corner the finding-focused pass-1 didn't reach.

### GF-10 — MED — Awarding a grant with a client-set `reporting_frequency` 500s — ✅ FIXED

`update_application` applies the client payload via a blind `setattr` loop, then
(when status→`awarded`) calls `_generate_compliance_tasks` **before any refresh**,
so `application.reporting_frequency` is still the plain `str` the schema handed in
(a `Literal[...]` union, not the enum). Line 379 already read it safely via
`_status_value(...)`, but the report **description** one line down still did
`application.reporting_frequency.value` → `AttributeError` on a `str` → uncaught
`500` (the endpoint's `except ValueError` doesn't catch it). A single PUT setting
`application_status=awarded` + `reporting_frequency=monthly` + start/end dates
triggered it. **Fix:** route line 390 through `_status_value(...)` too. 1
regression test (plain-str frequency renders 3 quarterly reports, no crash).

### GF-11 — MED — Completing a compliance task with a client-set `task_type` 500s — ✅ FIXED

Same shape in `update_compliance_task`: after the blind `setattr` loop, the
completion-note metadata read `task.task_type.value` (`GrantComplianceTaskUpdate`
exposes `task_type` as a `Literal`, so it's a plain `str` post-assign). Marking a
task `completed` and setting `task_type` in the same PUT → `AttributeError` →
`500`, **after** the row already mutated. **Fix:** `_status_value(task.task_type)`.
1 regression test (complete with plain-str `task_type` adds the note, no crash).

### GF-12 — LOW — `update_compliance_task` stored a client `assigned_to` unvalidated (XC-1) — ✅ FIXED

`GrantComplianceTaskUpdate.assigned_to` is a client FK to `users.id`, applied by
the blind `setattr` loop with no in-org check — while the sibling
`_validate_application_fks` validates the application's own `assigned_to`. No
read-leak (only the UUID is projected) and `ondelete="SET NULL"`, hence LOW, but
the standard XC-1 shape: a cross-org user id could persist as the assignee.
**Fix:** an `assert_in_org(User, data.get("assigned_to"), org, allow_none=True)`
guard before the mutation, matching the application path. 1 regression test
(foreign `assigned_to` → `ValueError` → 400).

**Flagged (unchanged):** GF-7 (grant state machine / overspend), GF-8
(`is_anonymous` not enforced in responses), GF-9 (float money / PII gate breadth)
stand in `KNOWN_LIMITATIONS.md`. Lenses 2 (projection read-leak), 3 (cross-org
by-id — every sub-resource resolves through an org-scoped `GrantApplication`
join), 4 (`*_name` are real stored columns, not join-derived), and 5 (cross-module
`event_id` already validated) were clean.

---

## Pass 1 (2026-08-06)

## Scope

Tier B: the open findings. The CRITICAL/HIGH cross-tenant financial-corruption
paths (GF-1/2/4 — unvalidated FKs feeding recompute-writes and read-leaks) were
already closed and re-confirmed. This pass closed the remaining XC-1 FKs (GF-6)
and re-assessed the product-decision items.

## Findings

### GF-6 — MEDIUM — Remaining unvalidated cross-org FKs (stored-only) — ✅ FIXED

Five write paths stored a client-supplied FK without an in-org check. Unlike
GF-1/2/4, none feed a cross-org recompute-write or read-leak, so the impact was a
dangling/mis-attributed FK — but this is exactly the XC-1 pattern the codebase is
standardizing on `assert_in_org` for. Closed all five:

- **`create_pledge` / `update_pledge`** — `campaign_id` (FundraisingCampaign) and
  `donor_id` (Donor) now validated in-org via the module's `_entity_in_org` helper
  (new `_validate_pledge_fks`), matching the donation path.
- **`create_fundraising_event` / `update_fundraising_event`** — `campaign_id`
  (FundraisingCampaign) and `event_id` (calendar `Event`) validated
  (`_validate_fundraising_event_fks`). The `event_id` case is the strongest of the
  five: a fundraiser links to a calendar event, so a foreign id both mis-attributes
  the link and could read that event through it.
- **`create_application` / `update_application`** — `linked_campaign_id`
  (FundraisingCampaign) and the `assigned_to` / `approved_by` user ids now
  validated via the **shared** `assert_in_org` helper (`_validate_application_fks`,
  `allow_none=True` so clearing/omitting is fine) — the CROSS-CUTTING-recommended
  path, rather than another local checker.

All raise `ValueError`, which the endpoints already convert to 400 (no cross-tenant
existence oracle — `assert_in_org` returns a generic "Invalid …"). **8 unit tests
added** across both services covering foreign-id rejection and in-org pass.

### GF-7 — MEDIUM — No financial state-machine / overspend guards — ✅ RESOLVED (owner decision, 2026-10-11)

This section previously read "Still open," which became stale the moment the
fix below landed — corrected 2026-10-30 (security-review pass 12). **Resolved
2026-10-11:** `APPLICATION_STATUS_TRANSITIONS` (`app/models/grant.py`) is now
the grant lifecycle, and `update_application` refuses any other status change
with a 400 before anything is written. Overspend warns rather than blocks:
`app/utils/grant_spending.py` computes `overspent_by`/`total_expended`, and an
over-budget expenditure write still succeeds with a `warnings` field and an
audited `grant_overspend_recorded` event. The duplicate-compliance-task half
was already closed by GF-14. See `KNOWN_LIMITATIONS.md`'s GF-7 row and
`docs/security-review/GF-22-grants-fundraising.md`'s pass 8 for the full
citation. Tests: `tests/test_grant_lifecycle.py`.

### GF-8 — MEDIUM — `is_anonymous` flag never enforced in responses — ✅ RESOLVED (owner decision, 2026-10-11)

This section previously read that the anonymity flag "carries no effect,"
which became stale the moment the fix below landed — corrected 2026-10-30
(security-review pass 12). **Resolved 2026-10-11:** `app/services/donor_privacy.py`
now clears `donor_name`/`donor_email`/`donor_id` on an anonymous donation, and
clears contact detail on an anonymous donor, for any caller without
`fundraising.manage`; a view-only donor search no longer matches an anonymous
donor's hidden name. See `KNOWN_LIMITATIONS.md`'s GF-8 row and
`docs/security-review/GF-22-grants-fundraising.md`'s pass 8 for the full
citation. Tests: `tests/test_anonymous_donations.py`.

### GF-9 — LOW — Float money math; zero/unbounded amounts; donor-PII gate breadth — ✅ RESOLVED (all three parts)

Originally: report/dashboard aggregation accumulated via `float()`; money
fields accepted `0` with no upper cap; full donor PII was exposed to
`fundraising.view` (policy question, same family as FIN-5).

**Float part resolved 2026-10-05 (owner decision):** `get_grant_report` and
`get_fundraising_report` sum money as `Decimal` and convert each total to a
float once, at the response; the average gift rounds half-up to the cent.
Covered by `TestGrantReportIsExact` and `TestFundraisingReportIsExact`.

**Remaining two-thirds resolved 2026-10-21 (owner decision), corrected here
2026-10-30 (security-review pass 12) — this section previously read "stand as
before" after that fix had already landed:** every amount field on a
grants/fundraising request schema now carries an upper bound (a donation or
pledge up to $1,000,000; awards, budgets, campaign/event goals and
expenditures up to $100,000,000; `$0` stays valid where it means something).
A caller with only `fundraising.view` now reads donor name, type, company,
totals and dates; email, phone, address, notes and the linked member account
need `fundraising.manage` (`app/services/donor_privacy.py`,
`DONOR_CONTACT_FIELDS`); `DonorResponse.contact_hidden` tells a screen why a
field is blank. See `KNOWN_LIMITATIONS.md`'s GF-9 row and
`docs/security-review/GF-22-grants-fundraising.md`'s pass 9/10 for the full
citation. Tests: `tests/test_grant_money_bounds.py`, `test_donor_contact_privacy.py`.

## Verified good ✅ (re-confirmed)

- GF-1 (`campaign_id`/`donor_id` validated + both recompute helpers org-scoped),
  GF-2 (`budget_item_id` validated against the org-verified parent), GF-3
  (`payment_status` normalized so totals roll up), GF-4 (`opportunity_id`
  validated), GF-5 (LIKE wildcards escaped) all hold.
- All 45 endpoints gated on `fundraising.view`/`.manage`; every by-id path
  org-scoped; stored money uses `Decimal` in the running-total helpers.

## Documentation

`docs/module-audit/grants-fundraising.md` updated: GF-6 resolved; GF-7/8/9 stand.

## Future development

1. **GF-7** — grant state machine + overspend guard + idempotent compliance-task
   generation.
2. **GF-8** — enforce `is_anonymous` for `fundraising.view` responses.
3. **GF-9** — fold the float→Decimal aggregation into the FIN-7 refactor.

## Completion gate

| Check                           | Result                                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `flake8` (2 services + 2 tests) | ✅ 0 violations                                                                                            |
| `black --check`                 | ✅ unchanged                                                                                               |
| `tsc --noEmit`                  | ✅ n/a — no frontend change                                                                                |
| backend tests                   | ✅ `test_fundraising_service` + `test_grant_service` **40 passed** (+8 new). No DB needed for these files. |
