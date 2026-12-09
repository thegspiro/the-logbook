# Application Review — Medical Screening (Tier B)

**Prefix:** `MS2` · **Iteration:** B1 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-06 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-05 (pass 5), 2026-11-16 (pass 6), 2026-11-30 (pass 7),
2026-12-04 (pass 8)

---

## Pass 9 (2026-12-09) — a confirmation forgotten on a quiet move, the morning reminder, and what the physicals screens show when a read fails (7 fixed)

Scope:

- The delta since pass 8 (`d7b131752`): members booking and marking done their
  own physicals with admin hours, the appointment time and its calendar invite,
  the skip-confirmation box, the day-before and day-of reminders, the formatted
  physicals page, the applicants' private physicals link, and paging over
  encrypted filters. Separate backend and frontend reviewers read it; each
  finding below was checked against the code before it was fixed.
- Pass 8's one item not done: the 30-day banner on a failed read.

Each fix's test went red on the unfixed code first.

### Fixed

- **MS2-27 — LOW/MED — an appointment moved without an email left the old
  confirmation behind, so a move back to that date sent nothing.**
  - MS2-23 keeps only the date last confirmed, but the row cleanup ran inside
    `notify()`. The new "don't email" paths skip `notify()`: an officer's
    notify box unticked, a member's own booking with "email me" off, and a
    member marking it done.
  - Officer books Jan 10 (emailed) → member moves it to Jan 14 without the
    email → officer moves it back to Jan 10: `ALREADY_SENT`, and the member,
    whose last word was Jan 14, gets nothing.
  - `ScreeningScheduleNotices.withheld()` now drops the record's rows after any
    such save that moved the appointment or took it out of _scheduled_. A save
    that left the appointment alone keeps its row
    (`test_screening_schedule_notices.py`,
    `TestAMoveWithoutTheEmailForgetsTheOldConfirmation`).
- **MS2-28 — LOW/MED — the day-of reminder went out at whatever hour the
  backend last started.**
  - The built-in loop runs a task 30 seconds after start-up and every interval
    after. At a 24-hour interval, a backend started at 15:00 reminded at 15:00:
    a 09:00 appointment booked the evening before was skipped as already
    passed, and an all-day one was told "your appointment is today" in the
    afternoon. The docstring and task description promised "that morning".
  - The task is now checked hourly and sends only between 06:00 and 12:00 on
    the department's clock (`SEND_FROM_HOUR` / `SEND_UNTIL_HOUR`). Repeat runs
    in the window are no-ops through the `(record, date)` claim, and an external
    crontab still on the old 06:20 entry lands inside it
    (`test_screening_appointment_reminders.py`, `TestRunsInTheDepartmentsMorning`).
- **MS2-29 — LOW — a failed physicals-page read also hid "Your physicals".**
  - The member's own list has its own request and error, but was drawn only
    once the page read succeeded. A failed page read took away booking and
    marking done. The panel now stays mounted under the header in every state,
    so it is also not refetched when the page arrives
    (`PhysicalsInfoPage.test.tsx`).
- **MS2-30 — LOW — the admin-hours picker read "Don't offer admin hours" while
  a category was saved.**
  - While the category list loaded, or after it failed, the saved id matched no
    option and the select showed its first one. The payload kept the id, so no
    data was lost, but the officer read the opposite of the truth; and "could
    not be loaded" showed during every normal load.
  - The saved category now has its own option while the list is unavailable,
    and the failure text shows only after a failure
    (`ScreeningInfoPageForm.test.tsx`).
- **MS2-31 — LOW (accessibility) — a formatted field's hint and error were not
  tied to its editor.**
  - `RichTextEditor` takes `describedBy` and `invalid`, applied through
    `editor.setOptions` so an error that arrives with a refused save reaches
    the editor without recreating it. The physicals form passes the hint and
    error ids (`ScreeningInfoPageForm.test.tsx`).
- **MS2-32 — LOW — a failed 30-day check showed no banner** (pass 8's "not
  done"). No banner reads as "nothing expires in the next 30 days". A failed
  check now says so, with a retry (`MedicalScreeningPage.loadState.test.tsx`).

- **MS2-33 — LOW — claimed hours need not fall on the day the physical was
  done.** Flagged first; the owner decided on 2026-12-09 that they must.
  `ScreeningSelfService.mark_done` now refuses hours whose start or finish is
  not on the completion date in the department's timezone, before anything is
  written. The dialog already built both times on that date, so only a direct
  API call changes (`TestClaimingTheHours` in
  `test_screening_self_service.py`: another day, past midnight, and a New York
  evening that is the next day in UTC).

### Verified good

- **Gates and scoping.** The `/my/screenings` routes take no member id and
  resolve the requirement through `applicable_requirements(org, user)`. Every
  officer route keeps `.view` / `.manage`. The admin-hours category is checked
  with `assert_in_org` and only when sent.
- **Self-service writes.** The member row is locked and their records read
  `FOR UPDATE` (pitfall #27); a double "mark done" is refused; a refused hours
  entry rolls back the record change.
- **The applicants' link.** A purpose-derived HMAC key, 90-day expiry,
  constant-time compare and one 404 for every failure; downloads limited to
  active files in an unrestricted forms folder, path-confined.
- **The calendar invite.** RFC 5545 text escaping and line folding; timed
  events converted from the department's zone to UTC, all-day ones as dates;
  a stable UID with a rising SEQUENCE.
- **Paging over encrypted filters.** Keyset batches match the sort order, and
  skip / limit count decrypted matches.
- **Migrations.** All six are guarded on existence (pitfall #26), settle
  existing rows (pitfall #35), and downgrade cleanly.
- **The frontend contract.** Snake_case to match the schema; create sends
  `|| undefined`, update `|| null`; appointment times are wall-clock and dates
  are UTC-pinned; dialogs reset on each open, use the shared `Modal`, and do
  not close on an outside click; rich text is sanitized on both sides.

### Nits, not filed

- A self-booked date of 9999-12-31 overflows the invite builder. `notify()`
  catches it: the record saves and no email goes out.

**Completion gate (pass 9):** see the PR.

Existing tests changed, each for a stated reason:

- `test_the_task_is_registered_and_runs_daily` asserted the 24-hour interval
  that MS2-28 replaces; it now asserts only the registration, and
  `test_it_is_checked_every_hour` asserts the new interval.

## Pass 8 (2026-12-04) — the physicals page's confirmation email, and each tab's own load state (6 fixed, 0 flagged)

Scope:

- The delta since pass 7: `e91698e42`, the physicals information page and the
  "screening scheduled" email. It was read by a separate reviewer covering auth,
  org scoping, the notice's idempotency and timezone, the migration, update
  payloads, and escaping in the page and the email.
- The two items pass 7 left not done.

Each fix's test went red on the unfixed code first.

### Fixed

- **MS2-23 — MED — moving an appointment back to a date already confirmed sent
  nothing.**
  - The notice key `(screening_record_id, scheduled_date)` kept every date ever
    confirmed.
  - So A → B → A found the old A row and returned "already sent". The member's
    last email said B, and they would miss the real appointment.
  - Waiving a record and scheduling it again on its old date did the same.
  - A record now keeps only the row for the date it was last confirmed for.
    Claiming a new date drops the others, and a save that takes the record out of
    _scheduled_ drops them all (`test_screening_schedule_notices.py`).
- **MS2-24 — LOW — an error before the claim deleted an earlier confirmation.**
  - `notify()` released the claim for the record's date on any exception,
    including a failed lookup before this call had claimed anything.
  - That removed a committed row, so the next save sent a duplicate.
  - A send that raises now releases its own claim. Any other error rolls back only
    what this call left uncommitted.
- **MS2-25 — LOW — the office email refused `'` and `&`.**
  - Both are valid in a local part (`o'brien@clinic.org`) and inert in a `mailto:`
    path, so a real office address could not be saved.
  - `?`, which opens the `mailto:` header section, stays refused, as do space,
    angle brackets and `"`.
- **MS2-26 — LOW — one oversized stored FAQ entry failed the page for every
  member.**
  - The response's entry type caps a question at 500 characters and an answer at 5000. A hand-edited row over either limit raised a 500 on `GET /info`.
  - The defensive reader now leaves such an entry out. It is not truncated, because
    a cut answer can say the opposite of the full one.
- **MS2-21 — LOW/MED — a tab's load error was cleared by any later fetch, and the
  tabs shared one loading flag** (pass 7's first "not done").
  - Requirements, Records and the expiring list each have their own loading flag
    and error, and compliance has its own error.
  - A failed load now shows in place of its list, not beside "No screening
    requirements yet.", which read as an empty department.
  - The Records tab stays loading until its own request finishes
    (`MedicalScreeningPage.loadState.test.tsx`, `medicalScreeningStore.test.ts`).
- **MS2-22 — LOW — the page's 30-day expiring response could replace the Compliance
  tab's 60-day list** (pass 7's second "not done").
  - Only the most recent request for a list may now write it, its flag or its
    error.
  - The Compliance tab also shows its expiring list's own load error. Before, that
    error went to the shared banner.

### Verified good

The reviewer confirmed each of these against the code:

- **Endpoint gates.**
  - `GET /info` sits behind the module gate and `get_current_user`.
  - `PUT /info` requires `medical_screening.manage`.
  - Both are scoped to the caller's organization and take no client-supplied
    foreign key.
- **Listed forms.** These need `documents.view` plus folder access, which is the
  same rule downloads apply.
- **Notice timing and recipients.**
  - The notice goes out only after the record's own commit.
  - "Upcoming" is judged on the department's date.
  - Recipients are members only, never prospects.
  - The recipient must hold a current account status (pitfall #32), and the
    member's `TRAINING_REMINDERS` mute and the template switch are honoured.
- **Notice content.**
  - The subject carries only the date, and the email holds no result or note.
  - It is never copied and never written to message history.
- **Email escaping.**
  - Every HTML variable is escaped.
  - `office_details_html` is built from `html.escape`d values.
- **Migration `dc1577ba3a1d`.**
  - Its enum list matches the previous template-type migration's.
  - Both tables are guarded on existence (pitfall #26) and start empty
    (pitfall #35).
  - The downgrade deletes rows of the new type before narrowing the enum.
- **The page save.**
  - It replaces the whole page under a row lock, and a cleared field persists.
  - The frontend sends `blankToNull` and snake_case to match its schema.
  - It uses no `dangerouslySetInnerHTML`, and links only `http(s)` URLs.

### Not done

- The page's 30-day banner shows nothing when its own fetch fails. The Compliance
  tab reports a failed 60-day read, but the banner is only ever a warning on top,
  and the tabs below still load.

**Completion gate (pass 8):** see the PR.

Existing tests changed, each for a stated reason:

- The store and panel tests read the removed `isLoading` / `error` fields and now
  assert the same things against the per-list fields that replaced them.
- `test_rescheduling_confirms_the_new_date` now expects one notice row, not two:
  keeping every confirmed date was MS2-23.

## Pass 7 (2026-11-30) — one date past the calendar stopped every read, and the counts and lists beside the roster (6 fixed, 3 flagged)

Lens for this pass: the delta since pass 6 is one page change, so the pass read the
service in full, the endpoints, the reminder task and every screen, looking for the
same classes earlier passes found: rows graded one way and listed another (pitfall
#29), and edge values. Each fix has a test that went red on the unfixed code first.

### Fixed

- **MS2-16 — MED — a single out-of-range date stopped every compliance read.**
  `screening_deadline` is the one due-date rule behind the roster, a member's own
  dashboard, the expiring list, the admin hub tiles and the daily reminders.
  - A record entered with `expiration_date = 9999-12-31` ("never expires") raised
    `OverflowError` when the grace period was added.
  - A requirement with an outsized frequency (a typo of 120000 months) raised
    `ValueError` from the month arithmetic.
  - Either way, one row returned 500 for the whole department, and the reminder run
    failed every day.
  - A due date past the calendar now never falls due, and a grace period running past
    it never lapses (`test_medical_screening_deadline_bounds.py`).
- **MS2-17 — LOW/MED — the expiring list named screenings the roster above it does not
  grade.** Only the reminders applied the position scope.
  - Under a roster that rated a member compliant or not applicable, the expiring list
    (and the MCP tool reading it) still named a screening for a requirement scoped to
    a position the member had given up.
  - `_due_in_window` now applies the roster's scope, so all three readers share it
    (`test_medical_screening_requirement_positions.py`).
- **MS2-12 — MED — a roster row counted against the department's requirements, not the
  person's.** Each row is graded on the requirements its positions bring. A
  non-driver meeting both of his read "2 of 3 met" beside "Compliant", and a member
  with none read "0 of 3 met" beside "Not applicable". A row now counts its own
  applicable requirements. The member panel said "No screening requirements are
  active" for someone none apply to; it now says none applies to this person
  (`ComplianceRoster.test.tsx`, `SubjectCompliancePanel.test.tsx`).
- **MS2-13 — LOW — a lapsed waiver read "No qualifying record".** A waiver has no
  completed date, and the label was chosen by that date. It now reads "Waiver
  expired".
- **MS2-14 — LOW — the delete confirmation accepted a second tap.** A double tap sent a
  second DELETE, which answered 404 and toasted a failure beside the success. The
  dialog is now busy while the request runs.
- **MS2-15 — LOW — the 60-day expiring list showed "No screenings expire" while
  loading.** It now says it is loading.

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **MS2-18 — LOW.** The expiring list also names people the roster no longer grades:
  members who left or were deleted, and prospects who withdrew or were rejected.
  Hiding them shortens the list and stops naming departed people beside PHI, so it
  is the owner's call.
- **MS2-19 — LOW/MED.** The Records tab shows only the newest 100 records with no pager
  or count, so older records cannot be viewed, edited or deleted from the screen.
- **MS2-20 — LOW.** The requirement form and schema accept a frequency or grace period
  up to the int32 limit, and any date. MS2-16 makes such values harmless; bounding
  them would refuse input the API accepts today.

### Not done

- A load error on the Records or Requirements tab is cleared by any later fetch, after
  which the tab reads as empty, and the two tabs share one loading flag.
- The page's 30-day expiring request can land after the dashboard's 60-day one and
  replace it; the store has no latest-request guard for that list.

**Completion gate (pass 7):** see the PR. One existing test's expected text changed:
`SubjectCompliancePanel.test.tsx` now expects "No active requirement applies to this
person.", because the old message was the defect (MS2-12). Two test files gained
mocks the new code reads (`deleteRecord`, `expiringLoading`).

## Pass 6 (2026-11-16) — expiry reminders, two more columns encrypted, and the officer page's buttons

Scope: the three commits after the security rotation's pass 15 (2026-11-06),
which that pass has not seen — `3e478316d` (expiry reminders, recurring by
default, `screening_type` and `requirement_id` encrypted), `d75f6bbda` (the
requirement-link race), `a0823cfd3` (the shared form field) — plus the open
list. The security rotation has read this module fifteen times; this pass
took the other lenses over the delta and re-checked the authorization rather
than re-deriving it. **3 fixes, 0 flagged; every earlier open item is
resolved.**

### MS2-11 — LOW — A view-only reader was offered Add, Edit and Delete — ✅ FIXED

The page is routed on `medical_screening.view`, and all six write routes
(requirement and record create, update, delete) require `.manage`.
`MedicalScreeningPage` rendered Add Requirement, Add Record and each row's Edit
and Delete for every reader, so a view-only holder could fill in a form and be
refused at the end; the wiki recorded it as a gotcha. The six controls now
render only with `.manage` (`MedicalScreeningPage.tsx:57`).
`MedicalScreeningPage.manage.test.tsx` failed on both view-only cases before
the change. `MedicalScreeningPage.delete.test.tsx` signed nobody in and relied
on the controls being shown to anyone; it now signs in a manager, the role its
scenario always assumed, and its assertions are unchanged.

### MS2-10 — LOW — The wiki said no expiry email is sent — ✅ DOC FIXED

`wiki/Module-Medical-Screening.md` said "There is no expiry email. Nothing in the
scheduler sends screening reminders". Since `3e478316d` (2026-11-08) the daily
`medical_screening_expiry_reminders` task emails the member at 90, 60, 30 and 7
days. An officer relying on the wiki would tell members they will not be
reminded, or arrange reminders of their own. It now says what is sent, to whom,
what it names, and the rule that switches it off.

### MS2-9 — LOW — A service comment said the officer screens were not built — ✅ DOC FIXED

`services/medicalScreeningServices.ts` opened by saying managing requirements and
records "is not wired into the frontend yet". It is: `modules/medical-screening`,
with its own client. The comment now says this file holds only the dashboard's
self-service read and points to the module.

### Earlier open items — all resolved

- **Exactly one subject per record (MS-13)** — `ScreeningRecordCreate` validates
  it (`schemas/medical_screening.py:157`) and the form has a subject picker.
- **Compliance-by-id for an unknown subject (MS-17)** — resolved 2026-10-25.
- **Unbounded lists (MS-6)** — paged in SQL since 2026-10-05.
- **`grace_period_days` (MS-16)** — enforced since 2026-11-04 (owner decision).

### Verified good ✅

- **All 16 routes are gated** (AST enumeration): reads on
  `medical_screening.view`, writes and `/subjects` on `.manage`, and
  `/compliance/me` self-scoped; the clinical narrative is further gated on
  `.view_details` or `.manage` (MS-14).
- **The expiry reminder is safe to run twice** (pitfall #36): a claim row unique
  on (record, tier, due date) is inserted in a savepoint, committed only after
  the send, and released when the send fails, so a duplicate is possible and a
  miss is not, which is right for a reminder. A renewed screening has a new due
  date and so new tiers.
- **The reminder keeps the screening out of plaintext at rest:** no bell entry,
  no message-history copy of the body, and a subject that names nothing. It is
  sent only to current members (`ACTIVE_ACCOUNT_STATUSES`), honours the
  training-reminder email choice and the notification rule, and reads its
  screenings and due dates from the Compliance tab's own expiring list
  (pitfall #29). Its link opens the dashboard, which is where a member's own
  screening status is shown.
- **The requirement-link race fix holds** (pitfall #27): deleting a requirement
  and linking a record to it lock the same requirement row, and the unlink scan
  is a locking read, so a link committed while the delete waited is seen and
  cleared.

### Pass 6 completion gate

| Check                                  | Result                       |
| -------------------------------------- | ---------------------------- |
| `npm run typecheck`                    | ✅ exit 0                    |
| `npm run lint`                         | ✅ exit 0                    |
| `python -m flake8 app/ tests/`         | ✅ 0 violations              |
| `black --check app/ tests/`            | ✅ 2470 files unchanged      |
| `vitest src/modules/medical-screening` | ✅ 88 passed (16 files)      |
| `check_docs_links.py`                  | ✅ 518 files, 0 broken links |

No backend code changed.

---

## Pass 5 (2026-10-05) — the delta, and one finding that is not about this feature

Ten prior passes cover this surface: four here and **six** in
`docs/security-review/MS-09-medical-screening.md`, the latest 2026-09-16. So
this pass did not re-derive tenancy, permissions or PHI handling; it reviewed
the delta since the newest of those and spent the rest of its effort on the
dimensions the security track does not carry. **2 fixes, 1 flagged.**

**The delta is two commits, both post-dating every prior pass, and both are
clean.** They are small enough to verify precisely rather than skim:

- `78f52e4a` (2026-09-29) dropped `cascade="all, delete-orphan"` from
  `ScreeningRequirement.records` for `passive_deletes=True`, so deleting a
  requirement unlinks its records instead of destroying members' medical
  history. Its commit message claims "the FK has been SET NULL and nullable
  since the table was created" — checked, because CLAUDE.md Pitfall #2 is
  exactly this pairing: `requirement_id` is
  `ForeignKey(..., ondelete="SET NULL")` with `nullable=True`
  (`models/medical_screening.py:147-151`), so the claim holds and no migration
  was needed. The design is also consistent with how compliance actually
  matches: `get_compliance_status` pairs records to requirements by
  `screening_type`, not by `requirement_id`, so unlinking does not cost a
  member their compliance.
- `25cf5c01` (2026-09-26) replaced `date.today()` with
  `resolve_org_today(...)` in `get_compliance_status` and `get_expiring_soon`.
  **Checked for completeness rather than taken on trust** — the failure mode
  CLAUDE.md records for the contrast palette is a sweep that fixed the sites
  it searched for and missed the rest. `grep` for
  `date.today()|datetime.now()|utcnow()` across both the service and the
  endpoint returns nothing, so the sweep was complete.

### MS2-6 — LOW/MED — A screening expiring _today_ was missing from the count that links to the list naming it — ✅ FIXED

`get_compliance_status` counted a requirement as expiring soon when
`0 < days_until_exp <= 30`. `get_expiring_soon` selects
`expiration_date >= today`. The two differ by exactly one day — today — and it
is the day the warning is most useful:

| Expires    | `is_compliant` | `expiring_soon_count` | In `/expiring` list |
| ---------- | -------------- | --------------------- | ------------------- |
| in 15 days | ✅ yes         | ✅ counted            | ✅ listed           |
| **today**  | ✅ yes         | ❌ **not counted**    | ✅ **listed**       |
| yesterday  | ❌ no          | ❌ not counted        | ❌ not listed       |

So on the one day a member's physical lapses, the compliance summary said
nothing was due while the expiring-soon list it links to named them. That is
Pitfall #29's failure mode exactly — two surfaces computing one concept
independently — and it is quiet: both numbers look plausible alone, and you
only see it by opening the summary and the list together.

**Fix:** `0 <= days_until_exp <= 30`, with a comment naming `get_expiring_soon`
as the other half of the same definition, per Pitfall #29's instruction to say
so at both sites. The lower bound stays, because an already-lapsed screening is
reported by `non_compliant_count` and must not also read as though there is
still time to act.

Two tests, both mutation-verified — one for each bound, since widening a
boundary is only safe if something pins the other side. The existing coverage
used `days=15`, comfortably inside the window, so neither edge had a test.

## Pass 5 flagged

### MS2-7 — LOW — The same two surfaces also disagree about a waived screening — ✅ FIXED 2026-10-25

Owner decision: list it. `get_expiring_soon` and `_grade` now read one
`_SATISFYING_STATUSES`, the list returns each row's `status`, and the
Compliance tab badges a waiver. Original finding below.

The second divergence between `get_compliance_status` and `get_expiring_soon`,
found while fixing the first. The compliance path treats
`PASSED`/`COMPLETED`/`WAIVED` as satisfying a requirement, so a **waived**
screening with an expiration date inside the window increments
`expiring_soon_count`. The expiring list filters status to
`PASSED`/`COMPLETED` only, so it never shows it. A lapsing waiver is therefore
counted and not listed — the mirror image of MS2-6.

**Not fixed because the direction is a product decision, not a correction.**
Either reading is defensible: a waiver that is about to lapse is real work
coming (list it), or a waiver is an administrative exemption rather than a
screening and does not belong on a list of screenings coming due (stop counting
it). Those lead to opposite one-line changes on a PHI-adjacent compliance
surface, and only the owner can pick. The right shape once picked is Pitfall
#29's: extract the window-and-status predicate so there is one definition and
the other site is a projection of it, rather than fixing whichever site is
being looked at.

## Pass 5 — one finding outside this feature

### MS2-8 — MED — CLAUDE.md asserts a response-casing convention that two thirds of the codebase does not follow — ✅ DOC FIXED

Reached by the ordinary route: checking this module's frontend types against its
backend schema for drift (checklist dimension 3). There is none — but only
because the module is snake_case on both sides, while CLAUDE.md said in two
places that response schemas use `alias_generator=to_camel` "for camelCase
serialization", unconditionally.

Measured across `backend/app/schemas/`: of the **54** modules declaring a
`Response` class, **17** carry `alias_generator=to_camel` and **37** carry no
alias generator at all. So the documented rule describes under a third of the
codebase, and the split is real on the wire — FastAPI dumps response models
`by_alias=True`, so the first group serializes camelCase and the second serves
the Python attribute names.

Both conventions are internally consistent and each module's frontend types
match their own module, which is why nothing is broken today and why nothing
would catch a new mistake either. The contrast is one grep apart:

| Schema module                  | `to_camel` | Frontend type                                    |
| ------------------------------ | ---------- | ------------------------------------------------ |
| `schemas/apparatus.py`         | yes        | `organizationId`, `unitNumber` (camelCase)       |
| `schemas/medical_screening.py` | no         | `organization_id`, `screening_type` (snake_case) |

**Why this is MED rather than a nit:** the failure it invites is silent. A
hand-written interface in the wrong casing type-checks, passes lint, satisfies
`tsc --noEmit`, and reads every field as `undefined` at runtime — and a
developer or agent following the documented rule gets it wrong two times in
three. CLAUDE.md's own pre-commit checklist carries "Schema fields match" as an
item, which this line actively undermines.

**Fix:** both statements corrected with the measurement, the demonstrated pair,
and — the part that matters — an actionable rule in place of a wrong one:
check the module (`grep alias_generator=to_camel backend/app/schemas/<module>.py`)
before writing or destructuring a response type; a new schema in an existing
module follows that module's choice, because switching one is a breaking change
for its frontend.

**Deliberately no machine check.** The repo's convention is that only a rule
with a check behind it may move out of CLAUDE.md, and this one stays in full, so
none is required. A test asserting the 17/37 counts was considered and rejected:
it would fail on every new schema module, which is noise rather than signal, and
the corrected guidance is self-verifying — it tells the reader the grep that
answers the question rather than a number they have to trust.

## Pass 5 re-verified

Four items remain open across the two tracks; each was re-checked against
current code rather than carried forward on the strength of its last write-up.

- **Exactly-one-of `user_id`/`prospect_id` — still open.** No `model_validator`
  on `ScreeningRecordCreate` (`schemas/medical_screening.py:127-128`); both ids
  are plain `Optional[str] = None`, so `create_record` still accepts both or
  neither.
- **MS-13 (orphaned UI records) — still open, and it is the same gap as the
  item above.** `ScreeningRecordForm` has controls for requirement, type,
  status, three dates, provider and result, and **no subject control**, so every
  record the UI creates sets neither id. The two tracks found two halves of one
  defect and both flagged it, correctly: the validator the app-review proposed
  would reject every create the UI makes, which is why neither half can land
  alone. The interim honesty notice is present and accurate
  (`ScreeningRecordForm.tsx:97-102`), and its wording was left alone — the
  consequence it omits (such a record still appears on the org-wide dashboard
  as an `?? 'Unknown'` row, `ComplianceDashboard.tsx:43`) is already recorded in
  that notice's own guard test and in `KNOWN_LIMITATIONS.md`, so rewording
  another track's deliberate copy would add nothing.
- **MS-6 (unbounded lists) — still open at this pass; fixed 2026-10-05.**
  `list_requirements` and `list_records` now apply `LIMIT`/`OFFSET` in SQL
  (see `docs/security-review/MS-09-medical-screening.md`, "Owner decisions").
- **Compliance-by-id does not 404 an unknown subject — still open, and worth
  stating more precisely than before.** `GET /compliance/{user_id}` returns 200
  for any id. The summary is not merely "empty-ish": the subject reads as
  **non-compliant against every active requirement**, with `subject_name` blank
  and `subject_type` reported as `"user"` — and for an organization with no
  active requirements, `is_fully_compliant` comes back **true** for a member who
  does not exist. Still LOW (it is `medical_screening.view`-gated, org-scoped
  and discloses nothing), still a contract change to fix, and now cheap:
  `assert_in_org` is already imported in this service for MS-3's fix.
- **MS-9's `grace_period_days` — still read by nothing**, and the gap is now
  concrete: the column is documented "Days past due before flagging
  non-compliant" and defaults to 30, while `is_compliant` is
  `expiration_date >= today` with no grace at all. A screening ten days past
  expiry is non-compliant today and would be compliant if the field were wired.

Clean this pass, each checked rather than assumed:

- **No N+1 at the organization level.** `get_compliance_status` issues several
  queries per subject, so an org-wide caller would multiply them; there is none
  — all four callers resolve a single subject.
- **The module avoids Pitfall #11 without re-fetching.** All four
  record-returning routes call `attach_record_names` — list, get-by-id,
  **create** and **update** — so a create response already carries
  `user_name`/`prospect_name`/`reviewer_name`/`requirement_name`, and the
  store's add-the-response-to-state pattern cannot show a freshly created row as
  "Unknown". That is also why `getRequirement`/`getRecord` in the module's
  service have no callers: mild dead code, left in place as the obvious surface
  for a detail view, and not a symptom of the re-fetch rule being skipped.
- **Pitfall #7 satisfied** — `services/api.ts` uses the shared
  `createApiClient()` factory rather than a hand-rolled axios instance.
- **`_resolve_names` is org-scoped on all three lookups**, so a name cannot
  cross organizations; and `/compliance/me` is declared **before**
  `/compliance/{user_id}`, so the literal `me` is not captured as an id.

## Pass 5 completion gate

| Check                       | Result                                                 |
| --------------------------- | ------------------------------------------------------ |
| `flake8 app/ tests/`        | ✅ 0 violations                                        |
| `black --check app/ tests/` | ✅ 1350 files unchanged                                |
| `isort --check-only`        | ✅ clean                                               |
| docs link check             | ✅ 428 files, 0 broken links                           |
| backend medical tests       | ✅ 162 passed, 1 skipped (`-k "medical or screening"`) |
| `tsc` / `eslint`            | n/a — no frontend source changed (CLAUDE.md is prose)  |

The one code change is backend Python, so the frontend suites cannot observe it;
per CLAUDE.md's own "Match the Verification to the Change" they were not run.
Both MS2-6 bounds are mutation-verified.

---

**Correction (security review, 2026-08-25):** the migration this file cites
below as `20260809_0001_encrypt_medical_screening_phi.py` is actually dated
`20260810_0001` on disk — a one-day transcription error, no functional
effect. Three follow-ups from this review's own "Flagged / future" list are
addressed in `docs/security-review/MS-09-medical-screening.md`: the
unbounded-list item (MS-6, still flagged, now mirrored into
`docs/KNOWN_LIMITATIONS.md`) and a new latent-500 defect in the same shape as
MS2-5 — an explicit `null` on a NOT NULL column, which MS2-5's enum validator
doesn't cover — fixed as MS-5. The exactly-one-of and compliance-404 items
remain open, unchanged.

## Pass 4 (2026-08-09) — MS-1 closed: PHI encrypted at rest

The pass-4 deliverable is closing **MS-1**, the highest-value follow-up flagged
since pass 1: the four PHI columns on `screening_records` were stored in
plaintext. They are now encrypted at rest.

### MS-1 — MED — PHI columns stored in plaintext — ✅ FIXED

**What:** `provider_name`, `result_summary`, `result_data`, and `notes` on
`ScreeningRecord` carry protected health information (examining provider,
free-text summaries, structured scores/measurements, reviewer notes) and were
persisted as plaintext `VARCHAR`/`TEXT`/`JSON`.

**Why it was deferred before:** it read as needing a data-migration with a
backfill risk. Two things made it safely closeable this pass without that risk:
(1) `EncryptedText` already exists and is **transparent** — it encrypts on write
(AES-256-GCM) and, on read, returns legacy plaintext untouched when decryption
raises `InvalidToken` — so existing rows keep reading correctly whether or not
they've been re-encrypted; (2) the four fields are pure payload — a repo-wide
search confirms none is used in a `WHERE`/`filter`/`ILIKE`/`==`, so encrypting
them can't break a lookup.

**Fix — three parts:**

1. **New `EncryptedJSON` column type** (`app/core/encrypted_types.py`) — the same
   transparent contract as `EncryptedText`, but `json.dumps`/`json.loads` around
   the payload. Its legacy-read path also handles the `JSON`→`TEXT` alter: a
   pre-encryption row is the JSON _text_, so an `InvalidToken` read falls back to
   `json.loads` of that text (and to the raw string only if it isn't valid JSON).
2. **Model** (`app/models/medical_screening.py`) — `provider_name`,
   `result_summary`, `notes` → `EncryptedText`; `result_data` → `EncryptedJSON`.
3. **Alembic migration**
   (`20260809_0001_encrypt_medical_screening_phi.py`) — alters `provider_name`
   `VARCHAR(255)`→`TEXT` and `result_data` `JSON`→`TEXT` (ciphertext exceeds 255
   chars and isn't valid JSON), then encrypts existing rows in place. Reversible
   `downgrade()` decrypts and restores the column types.

**7 DB-free unit tests** (`tests/test_encrypted_types.py`) pin round-trip,
ciphertext-at-rest, none/empty pass-through, and legacy-plaintext tolerance
(including the JSON-text legacy shape) for both column types.

**Migration caveat (must verify in CI/staging):** the sandbox has no MySQL, so
the migration's `upgrade()`/`downgrade()` could not be executed here — only the
Python-level encrypt/decrypt round-trips were unit-tested. The `ALTER`s and the
in-place backfill must be verified against a real MySQL instance before deploy,
and — as with any encryption-at-rest change — a database backup should be taken
first. `EncryptedText`/`EncryptedJSON` tolerate un-backfilled legacy rows, so a
partial run is safe to re-run.

MS2-5 (pass-3 enum validators) re-verified intact: `screening_type`/`status`
`@field_validator`s still present on all four request schemas.

**Completion gate (pass 4):** `flake8` 0 · `black --check` clean (migration
reformatted) · `tsc --noEmit` n/a (no frontend change) ·
`tests/test_encrypted_types.py` **12 passed**.

---

## Pass 3 (2026-08-09) — six-lens sweep; 1 fix

Re-verified every landed fix still holds: **MS-3** create-path FK validation
(`assert_in_org` on `user_id`/`prospect_id`/`requirement_id`, fail-closed) intact
and **still un-bypassable via update** — `ScreeningRecordUpdate` continues to omit
all three FK fields, so the `setattr` loop in `update_record` can't reassign
tenancy or subject. **MS-2 / MS2-4** name resolution intact — `_resolve_names` is
org-scoped for all three entity types and `attach_record_names` folds the reviewer
into the same user batch; all four record endpoints enrich only the paged slice.
All 13 endpoints remain gated on `medical_screening.view` / `.manage`; the
compliance-by-id reads are org-scoped through `list_records`, so a foreign
`user_id`/`prospect_id` resolves to no data and no name (no IDOR). **MS-1** (PHI
plaintext at rest) still stands, still migration-shaped.

One new finding, fixed:

### MS2-5 — LOW/MED — Out-of-enum `screening_type`/`status` on write 500s instead of 422 — ✅ FIXED

**What:** the request schemas typed `screening_type` and `status` as free `str`
(`schemas/medical_screening.py`), but the model columns are strict SQLAlchemy
`Enum` → MySQL `ENUM`. SQLAlchemy's `Enum` defaults to `validate_strings=False`, so
a value like `status="bogus"` is **not** validated in Python — it's bound straight
to MySQL, which rejects it under strict mode (`STRICT_TRANS_TABLES`, error 1265)
and raises a `DataError`. `POST /records` only catches `ValueError → 400`, and
`PUT /records/{id}`, `POST`/`PUT /requirements` have no wrapper at all, so the
result is a **500** on the four write paths (and a silent `''` insert under
non-strict MySQL). Verified the bind behavior directly: the column's
`bind_processor` passes `'bogus_status'` through unvalidated.

**Why LOW/MED, not higher:** only a `medical_screening.manage` holder can reach
these writes, and the frontend's `ScreeningType`-typed forms only ever send valid
values — so this is a robustness/latent-500 gap on malformed privileged input, not
an externally reachable fault. But a 500 (or silent bad enum) on a PHI write is
worth closing, and the fix is the codebase's own documented pattern.

**Fix:** a `_validate_enum` helper plus `@field_validator`s on the four **request**
schemas (`ScreeningRecordCreate`/`Update`, `ScreeningRequirementCreate`/`Update`)
validate the value against the enum's value set, normalizing to lowercase first (so
`"PASSED"` → `"passed"`, absorbing the casing mismatch called out in the
schema-contract pitfall) and raising `ValueError` → 422 for anything unknown. The
validators live only on the request subclasses, so `ScreeningRecordResponse` /
`ScreeningRequirementResponse` (built from the ORM enum via `from_attributes`) are
untouched — no response-shape change. Valid callers and the existing test fixtures
are unaffected. **7 tests added** (`TestRequestEnumValidation`): bad status/type
rejected on create and update, case-normalization, omitted-fields-on-update pass.

### Flagged / future (unchanged unless noted)

- **MS-1 (MED, migration)** — PHI columns (`result_summary`/`result_data`/`notes`/
  `provider_name`) remain plaintext, not `EncryptedType`; needs an Alembic data
  migration. Still the highest-value follow-up.
- **Unbounded record/requirement load (LOW, scale)** — `list_records` /
  `list_requirements` `.all()` the org's full set and the endpoint slices in
  memory; the compliance path also relies on the full set. Fine at current scale,
  but a true SQL `LIMIT/OFFSET` (with a separate full-set path for compliance) is
  the 10× fix. Future dev.
- **Exactly-one-of `user_id`/`prospect_id` not enforced (LOW)** — the model
  docstring says a record links to _either_, but `create_record` accepts both or
  neither. Unchanged from pass 1 (a `@model_validator` on the create schema is the
  fix); left flagged because it changes accept/reject behavior on a PHI write path.
- **Compliance-by-id doesn't 404 an unknown subject (LOW)** — `GET
/compliance/{user_id}` returns an empty-ish summary for any id rather than 404;
  not a leak (org-scoped, no data returned), but a clearer contract would validate
  the subject in-org first. Future dev.

**Completion gate (pass 3):** `flake8 app/ tests/` 0 · `black --check` clean ·
`tsc --noEmit` 0 (no frontend change) · eslint unaffected (no frontend change) ·
`tests/test_medical_screening_service.py` **29 passed** (22 + 7 new; all DB-free).
DB-backed pytest remains the known no-MySQL sandbox limitation.

---

## Pass 2 (2026-08-06)

Re-verified the pass-1 fixes still hold and widened the lens over the full
endpoint/schema surface. **MS-2/MS-3 intact:** `create_record` still validates
all three client FKs via `assert_in_org` (fail-closed), and `ScreeningRecordUpdate`
deliberately omits `user_id`/`prospect_id`/`requirement_id`, so the MS-3 create
guard **cannot be bypassed via update** — confirmed clean. `_resolve_names` still
org-scopes every lookup. MS-1 (PHI plaintext) still stands, still migration-shaped.

One new finding, the same class as MS-2 on a path pass 1 didn't cover:

### MS2-4 — MED — Record list/detail responses never populated names — ✅ FIXED

**What:** `ScreeningRecordResponse` declares `user_name`, `prospect_name`,
`reviewer_name`, and `requirement_name`
(`schemas/medical_screening.py:121-124`), but the four service methods behind the
record endpoints — `list_records`, `get_record`, `create_record`, `update_record`
— return the raw `ScreeningRecord` ORM row, which has **no such attributes** (only
the `user`/`prospect`/`reviewer`/`requirement` relationships). With
`from_attributes=True`, every one of those four fields serialized as `null` on
`GET /records`, `GET /records/{id}`, `POST /records`, and `PUT /records/{id}`.

**Why MED (live UI defect, not cosmetic):** `MedicalScreeningPage.tsx:321` — the
**Records tab** — renders `record.user_name ?? record.prospect_name ?? 'Unknown'`,
and its `records` come from `medicalScreeningService.listRecords()` → `GET
/records` (the un-enriched path). So **every row on the Records tab showed
"Unknown"** as the member/prospect name. This is exactly the MS-2 defect (which
was fixed only for the expiring/compliance dashboards, on the separate
`ExpiringScreening`/`ComplianceSummary` schemas); the record list/detail path was
left behind and still broken.

**Fix:** a new public `attach_record_names(organization_id, records)` service
method reuses the existing MS-2 `_resolve_names` helper — one org-scoped batch
query per entity type, with the reviewer (a `User`) **folded into the same user
lookup** rather than a fourth query — and sets the four names as plain instance
attributes Pydantic reads via `from_attributes` (non-mapped, never persisted).
Wired into all four record endpoints; the list endpoint enriches only the paged
slice, not the full result set. `update_record`/`delete_record`'s internal
`get_record` fetch and the compliance path's internal `list_records` call stay
un-enriched (no wasted queries) because enrichment lives at the endpoint layer,
not inside the shared fetchers. Org-scoping is load-bearing and tested: an
out-of-org id is absent from the resolved map, so a name can never cross tenants.
3 tests added (`TestAttachRecordNames`): all-four-fields populated +
reviewer-folded-into-user-batch, empty-list-no-query, unresolved-id-yields-None.

---

## Pass 1 (2026-08-06)

**Prefix:** `MS2` · **Iteration:** B1 · **Reviewed:** 2026-08-06

**Backend:** `app/api/v1/endpoints/medical_screening.py` (13 endpoints),
`app/services/medical_screening_service.py`, `app/models/medical_screening.py`
**Frontend:** `modules/medical-screening`
**Prior audit:** `docs/module-audit/medical-screening.md` (iteration 1) — three
findings left open: MS-1 (PHI plaintext at rest), MS-2 (names never resolved),
MS-3 (no cross-org FK validation on create).

---

## Scope

Started from the module-audit's three open findings (the Tier B instruction) and
applied the broader lens. The security pass had already confirmed tenant
isolation, access control, audit logging, cache exclusion and 404 handling; this
pass did **not** re-derive those — it re-verified they still hold and worked the
open list plus correctness/dead-code/docs.

## Findings

### MS-3 — LOW→MED — No cross-org validation of referenced IDs on create — ✅ FIXED

**What:** `create_record` set `organization_id` from the caller but stored
client-supplied `user_id`, `prospect_id`, and `requirement_id` with no in-org
check.

**Why it's worse than a generic XC-1 here:** the record holds **PHI**. A generic
dangling FK is a mis-attribution nuisance; attaching a _medical screening result_
to a foreign or wrong `user_id` is a PHI-integrity problem — the screening data
ends up associated with the wrong person. The original audit rated it LOW as a
plain dangling-FK; the PHI context nudges it toward MED.

**Fix:** each of the three FKs is now validated via the shared
`assert_in_org` helper (`app/utils/org_scoping.py`) with `allow_none=True`, so a
foreign or nonexistent id is refused before the row is written. The create
endpoint gained the `ValueError → 400` conversion it was missing (via
`safe_error_detail`), so the rejection surfaces cleanly rather than as a 500.
This is the same shape closed in finance, forms, elections, and now the standard
remedy — the helper the cross-cutting guidance recommended.

### MS-2 — LOW — Compliance/expiring responses never populated names — ✅ FIXED

**What:** `get_compliance_status` always returned `subject_name = ""`, and
`get_expiring_soon` always returned `user_name/prospect_name/requirement_name =
None`.

**Why it mattered (upgraded from "incomplete feature"):** it is a **live UI
defect**, not just an unfinished field. The frontend renders
`screening.user_name ?? screening.prospect_name ?? 'Unknown'`
(`ComplianceDashboard.tsx:48`, `MedicalScreeningPage.tsx:321`), so **every row on
the expiring-screenings dashboard showed "Unknown"** instead of the member's
name. The backend was the only possible source and never filled it.

**Fix:** a new `_resolve_names` helper batch-resolves member, prospect and
requirement display names — **one org-scoped query per entity type**, not an N+1
over the result set. `get_expiring_soon` and `get_compliance_status` both use it.
Org scoping is load-bearing and tested: a missing or out-of-org id is simply
absent from the map, so `.get()` yields `None` and a name can never cross an org
boundary. 3 unit tests added (`TestResolveNames`) covering composition, the
empty-set short-circuit, and the missing-id case; the pre-existing compliance and
expiring tests were refocused with an autouse stub so they still test only their
own subject (counts/dates).

### MS-1 — MEDIUM — PHI stored in plaintext columns — 🚩 FLAGGED (unchanged)

`ScreeningRecord.result_summary` / `result_data` / `notes` / `provider_name`
remain plain `Text`/`JSON`/`String` columns rather than the app's
`EncryptedType`, despite CLAUDE.md documenting encryption of sensitive fields.
**Still correctly deferred:** converting them requires an Alembic data migration
to encrypt existing rows and a check that no filter relies on plaintext matching
(none does today — `list_records` filters only on ids/type/status, never on the
four PHI fields, which I verified). This is the single highest-value follow-up in
this module and is migration-shaped, not a review-time fix.

## Verified good ✅ (re-confirmed from the security pass)

- Tenant isolation still solid: every by-id getter filters `organization_id`,
  and update/delete route through those getters. `list_records` /
  `get_expiring_soon` / the new `_resolve_names` are all org-scoped.
- All 13 endpoints gated on `medical_screening.view` / `.manage`; record creation
  audit-logged; `/medical-screening/` remains in `UNCACHEABLE_PREFIXES`.
- No SQL injection (the expiring cutoff is a bound Python date), no raw
  interval fragments.

## Duplication

None introduced; `_resolve_names` _removes_ the latent temptation to resolve
names per-row in two separate methods by giving both one shared, org-scoped path.

## Dead code

None. All 13 endpoints have frontend callers; no unused service methods; no
TODO/FIXME markers. Frontend avoids Pitfall #1 (no `??` on outgoing form values).

## Documentation

- `docs/module-audit/medical-screening.md` MS-2 and MS-3 are now resolved; MS-1
  stands. (This file is the app-review record; the module-audit file remains the
  historical security-pass record.)
- The four-field encryption gap (MS-1) is the one doc-vs-code contradiction that
  remains — CLAUDE.md says sensitive fields are AES-256 encrypted; these four are
  not. Resolving MS-1 closes the contradiction; until then it is flagged.

## Future development

1. **MS-1 encryption migration** — the top item; convert the four PHI columns to
   `EncryptedType` with a data migration.
2. **No integration test for the name resolution against a real DB** — the unit
   tests mock the queries; an integration test would lock the org-scoping join
   behavior once MySQL is available in CI.
3. **`create_record` doesn't enforce exactly-one-of `user_id`/`prospect_id`** —
   the model comment says a record links to _either_, but nothing rejects both
   or neither. Out of scope for MS-3 (which was about _in-org_ validation); worth
   a `@model_validator` on the schema.

## Completion gate

| Check                | Result                                                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tsc --noEmit`       | ✅ 0 errors (no frontend change)                                                                                                                                                     |
| `flake8 app/ tests/` | ✅ 0 violations                                                                                                                                                                      |
| `black --check`      | ✅ 503 files unchanged                                                                                                                                                               |
| `eslint`             | ✅ clean                                                                                                                                                                             |
| backend tests        | ✅ **2517 passed, 0 failed** (was 2514 — 3 tests added; the 19 medical-screening tests all pass). 648 errors, all `db_session` fixture failures against the sandbox's missing MySQL. |

</content>
