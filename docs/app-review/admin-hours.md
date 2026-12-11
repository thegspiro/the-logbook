# Application Review — Admin Hours (Tier B)

**Prefix:** `AH2` · **Iteration:** B15 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-20 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

**Backend:** `endpoints/admin_hours.py` (1,042 L, 27 endpoints),
`services/admin_hours_service.py` (1,545 L), model `models/admin_hours.py`
**Frontend:** `modules/admin-hours`
**Prior audit:** `docs/module-audit/admin-hours.md` (iteration 15) — AH-1 (HIGH
self-credit), AH-2 (cross-tenant stale-session mutation), AH-3, AH-4 (SoD) fixed;
AH-5 (minor scoping omissions, flagged not-exploitable) left open.

---

## Pass 9 (2026-12-10) — the bulk-approve counts, a new writer, and pass 8's open list: 5 fixed, 0 new flags

### Scope

The delta since pass 8 (`01c70ebf0..origin/main`) touched this module twice:

- `411244d3f` (security review pass 19, AH21-5): `bulk_approve` returns
  `(approved_count, skipped_self)`, the endpoint, audit event and schema carry
  `skipped_self`, and Pending Review's toast names it. Read in full, including
  how it merged with pass 8's on-screen selection (AH2-40): the toast is built
  from `selectedIds`, the ids still on screen.
- `5512024fc` / `54d6e2238` (physicals self-service): a new admin-hours
  writer. `ScreeningSelfService.mark_done` claims a physical's time through
  `AdminHoursService.create_manual_entry`, so the entry gets every manual-entry
  rule: active category in the caller's org, UTC times, no future, 1 minute to
  24 hours, the member's user row locked before the overlap check, and always
  `pending`. The entry says "Department physical" and nothing about the
  screening (MS-18). The category is checked in-org when the info page is
  saved and re-read as active at claim time. B1 pass 9 reviewed the medical
  side.

Then pass 8's open list, and every route again. All 30 routes in
`endpoints/admin_hours.py` are gated: 13 use `get_current_user` — three read
the department's own reference data (categories, a category's QR data, the
event mappings), eight act on the caller's own id, and `/summary` and
`/compliance/{user_id}` narrow a non-officer to themselves through
`user_has_permission` — and the other 17 require `admin_hours.manage`. Every by-id
read and write filters `organization_id`. There is no public route: the QR
clock-in page calls the signed-in `clock-in`/`clock-out-by-category` routes.
No `LIKE` search, the CSV export writes through `SafeCsvChunks`, the
stale-session sweep and its scheduled task only touch `ACTIVE` rows (safe to
run twice), the update payloads keep pass 8's omitted-means-unchanged rule,
and dates are stored UTC and shown through the formatters with the
department's zone. `check_endpoint_permissions.py --strict` reports 0 errors.
Each fix has a test that was red on the unfixed code.

### Fixed — backend

#### AH2-47 — LOW — A repeated id in a bulk approve was counted twice — ✅ FIXED

`admin_hours_service.py:1446`. A self-owned entry stays `pending`, so the loop
over `sorted(entry_ids)` found it again for the second copy of its id and
added it to `skipped_self` again. Since AH21-5 that count is what the screen
reports. The loop now runs over the distinct ids. The screen sends distinct
ids, so only a direct API call saw it. Test:
`test_admin_hours_service.py` → `test_a_repeated_id_is_counted_once` (red:
`(0, 2) == (0, 1)`).

#### AH2-36 — INFO — The clock-in log line named the category — ✅ FIXED

`admin_hours_service.py:389` logged the officer-typed category name; it logs
the id (pitfall #33). Test: `test_log_line_names_the_category_by_id` (red:
the line carried `'Station Duty'`).

### Fixed — frontend

#### AH2-48 — LOW — The bulk-approve toast left out entries no longer pending — ✅ FIXED

`PendingReviewTab.tsx:134`. An entry another officer reviewed, or its member
withdrew, after the page loaded is skipped by the server and counted nowhere,
so three selected could read "Approved 1 entry (1 of your own left for
another approver)". The toast now adds "1 no longer pending". With AH2-47 the
remainder is exact. Test: `PendingReviewTab.bulkApprove.test.tsx` → "says how
many had already left the queue".

#### AH2-49 — LOW — Active Sessions showed a start time without its day — ✅ FIXED

`ActiveSessionsTab.tsx:34`. A session still running from before the
department's midnight read "Started 10:30 PM", which looks like tonight. A
start on an earlier department day now shows the date too ("Oct 14, 10:30
PM"); today's still shows only the time. New test file:
`ActiveSessionsTab.test.tsx`.

#### AH2-50 — LOW — End Session could be sent twice — ✅ FIXED

`ActiveSessionsTab.tsx:173`. After the confirmation, the button stayed live
while the request ran, so a second confirmation sent a second force clock-out
that failed with "No active session found". The buttons are disabled until
the request settles. Test: as AH2-49.

### Closed without a change

- **AH2-35 —** un-checking-in an attendee on a reopened event. No such path
  exists: nothing sets one RSVP's `checked_in` back to false. Removing the
  attendee deletes the credit (`remove_attendee`), postponing revokes every
  attendee's (`_revoke_event_attendance_credit`), a 0-minute correction
  deletes it (AH2-34), and re-adding an attendee never clears a check-in.

### Flagged — owner decisions

No new flags. AH2-2 to AH2-5 and AH2-27 to AH2-29 were re-read against the
code and are unchanged in `KNOWN_LIMITATIONS.md`.

### Open (LOW)

- My Admin Hours hides the requirements section when its load fails, which
  reads as "no requirements set"; the code says it is deliberate.
- Active Sessions' elapsed time does not tick between refreshes.
- My Admin Hours' category filter cannot pick a retired category.
- A physical's claimed hours carry no link to the screening record, by
  design (MS-18): reverting the record leaves the pending entry for the
  approver to decide.

### Completion gate

- Backend: `flake8`, `black --check`, `isort --check-only` on the changed
  files: clean. `check_endpoint_permissions.py --strict`: 0 errors, 0
  warnings. `pytest -k admin_hours` on `intranet_test`: 214 passed, 1 skipped
  (py_vapid). `test_screening_self_service.py` with the service tests: 107
  passed. `test_log_call_shape.py` and `test_import_time_clock_sweep.py`: 8
  passed. The unit job collects all 76 tests in `test_admin_hours_service.py`
  (DB mocked).
- Frontend: `typecheck`, `typecheck:tests`, `eslint src --max-warnings 0`:
  clean. `prettier --check` on the changed files: clean. Vitest on the
  module, medical screening and the auth store: 49 files, 423 passed. Build
  clean; initial bundle 404.7 KB of a 407.0 KB budget.

## Pass 8 (2026-12-05) — pass 6 and 7's open lists, failed loads, and where a review lands: 15 fixed, 0 new flags

### Scope

Nothing under the admin-hours paths changed since pass 7, so this pass worked
the open lists of passes 6 and 7 and re-read the endpoints, the service, the
store and every screen. Both reads were delegated, and every finding was
re-checked against the code before it was recorded. Each fix has a test that
was red on the unfixed code. `check_endpoint_permissions.py --strict` reports
0 errors; every response schema uses `to_camel` and the frontend types match.

### Fixed — backend

#### AH2-30 — LOW-MED — A date filter with an offset was off by the offset — ✅ FIXED

`_parse_optional_date` kept the caller's offset, and the MySQL driver drops it
when binding, so `2026-12-01T00:00:00-05:00` was compared as midnight UTC.
Values with an offset are converted to UTC. The screens send `Z` and were not
affected.

#### AH2-31 — LOW — Retiring a category through PATCH skipped the active-session check — ✅ FIXED

DELETE refused while a session was running in the category; `PATCH` with
`is_active: false` did not. Both use `_assert_no_active_sessions`.

#### AH2-32 — LOW-MED — An officer's force clock-out ignored the session limit — ✅ FIXED

A session past its limit was credited every hour since clock-in. Force
clock-out now applies `_cap_over_limit`, as the sweep and the member's own
clock-out do (pitfall #29), and is audited with `trigger="force_clock_out"`.

#### AH2-33 — LOW — A rejection reason of spaces was accepted — ✅ FIXED

#### AH2-34 — LOW-MED — Correcting an attendee's credit to 0 kept the old credit — ✅ FIXED

`credit_admin_hours_for_rsvp` returned before removing an earlier finalize's
credit. It now removes the attendance-created entries for that RSVP and keeps
one an officer took over by hand.

### Fixed — frontend

#### AH2-37 — MED — Six failed loads read as empty — ✅ FIXED

Pending Review, My Admin Hours' totals and list, All Entries and Active
Sessions said there was nothing, and Summary said "Loading…" for ever. The
store records each failure and each screen shows `LoadFailedNotice` with Try
again.

#### AH2-38 — MED — An older entries response could overwrite a newer one — ✅ FIXED

Pending Review and All Entries share one list; each request now carries a
token and only the latest writes. Sign-out drops requests in flight.

#### AH2-39 — MED — A review jumped back to page 1 — ✅ FIXED

Approve, reject, edit and bulk approve reloaded page 1 at 50 rows while the
pager showed the old page. They reload the officer's last query, and an
emptied page steps back one.

#### AH2-40 — LOW-MED — Pending Review: retired categories, labels, the bulk count, double taps — ✅ FIXED

The category select lists live categories plus the entry's own, marked
"(retired)"; the Category and Description labels are tied to their fields; the
bulk count and request use only selected entries still on screen; and one
review runs at a time.

#### AH2-41 — LOW — Ticking self-approval wiped a typed threshold — ✅ FIXED

Review Rules' load error is also a `LoadFailedNotice` now.

#### AH2-42 — LOW-MED — The QR clock-in page: alerts, start time, and a silent 409 — ✅ FIXED

Its error boxes carry `role="alert"`; "Started At" shows the server's
clock-in in the department's zone instead of the phone's clock; and a
duplicate clock-in whose lookup failed now says why. An `eslint-disable` was
removed by moving the load into a `useCallback`.

#### AH2-43 — LOW-MED — My Admin Hours re-read too much and too little — ✅ FIXED

Requirement progress is re-read after a clock-out or manual entry, and a filter
change no longer re-fetches the running session and categories, which made the
clocked-in card vanish.

#### AH2-44 — LOW — Summary presets used the browser's date — ✅ FIXED

They use `getTodayLocalDate(tz)` and `addCalendarDays`.

#### AH2-45 — LOW-MED — Edit forms re-sent both times on every save — ✅ FIXED

The forms hold minutes, so a description fix rewrote a QR entry's seconds. A
time is sent only when it changed; the server leaves an omitted time alone.
Two existing assertions that pinned the old behaviour were changed, with the
reason in the commit.

#### AH2-46 — LOW — The QR code page's load error had no `role="alert"` — ✅ FIXED

### Flagged — owner decisions

No new flags. AH2-2 to AH2-5 and AH2-27 to AH2-29 are unchanged.

### Open (LOW)

- **AH2-35 —** un-checking-in an attendee on a reopened event may leave their
  earlier credit (event code; read, not reproduced).
- **AH2-36 (info) —** the `clock_in` log line names the category rather than
  its id.
- My Admin Hours hides the requirements section when its load fails, which
  reads as "no requirements set"; the code says it is deliberate.
- Active Sessions shows a start time without a date past midnight, and its
  elapsed time does not tick.
- End Session has no in-flight guard beyond its confirmation.
- My Admin Hours' category filter cannot pick a retired category.
- Pass 6's "event re-typed to Training keeps credit" is already handled
  (finalize deletes attendance entries on Training events) and is closed.

### Completion gate

- Backend: `flake8`, `black`, `isort` clean on changed files; `mypy_ratchet.py`
  0 errors; `pytest -k admin_hours` 206 passed, 1 skipped (py_vapid); event,
  attendance and import suites 357 passed. The unit job collects the 2 unit
  tests in the new file.
- Frontend: `typecheck`, `typecheck:tests`, `eslint src --max-warnings 0`,
  build and the initial-bundle check (406.6 KB) clean; 24 files, 252 tests
  passed.

## Pass 7 (2026-12-01) — the other writers and totals, the NFC cards, and the rest of the frontend: 9 fixed, 3 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- `nfc_tag_service` beyond the tap path, and the NFC card endpoints;
- the admin-hours writers outside the service: the historical import (and
  its undo), CRR activity credit, outreach-sheet credit and event credit;
- other modules' admin-hours totals: the compliance officer's views and
  reports, the reports service, the evaluation source and the dashboard;
- `CategoryForm.tsx` in full, and the module's components, pages and store.

It also re-checked pass 6's open list. Both reads were delegated, and every
finding was re-checked against the code before it was recorded. Each fix has a
test that was red on the unfixed code.

### Fixed

#### AH2-18 — MED — The next member on a shared computer saw the last one's hours — ✅ FIXED

Signing out reset the scheduling store but not the admin-hours store, and
logout does not reload the page. The next member's My Admin Hours showed the
last member's summary cards until their own load returned. If that load
failed, it showed the last member's entries, rejection reasons included, with
no time limit. The store now has `reset()`, which runs beside
`resetSettings()` on logout and at sign-in. It also drops any summary request
still in flight. Tests: `authStore.test.ts` → "admin hours at the account
boundary".

#### AH2-19 — MED — A rejection reason carried over to the next entry — ✅ FIXED

Reject on a second entry, opened while the first one's reason had been
typed, opened with that reason already filled in. One tap then filed it
against the wrong member. Opening Reject now starts from an empty reason.
Test: `PendingReviewTab.edit.test.tsx` → "opens each entry's rejection with an
empty reason".

#### AH2-20 — MED — The compliance officer's admin hours counted UTC days, not the department's — ✅ FIXED

The contributed-hours view and the annual and monthly compliance reports
bounded admin hours by UTC calendar days, with an inclusive `<= 23:59:59` end.
Every other admin-hours figure bounds them at the department's midnight. A
New York member's session started at 22:00 on 31 December therefore counted
in the next year's figures, and the report disagreed with the member's own
card. Both now use `_department_period_bounds`, which gives the department's
midnight with an exclusive end. This also closes pass 6's open `<= end_dt`
item. Tests: `test_compliance_officer_admin_hours_local_year.py`.

#### AH2-21 — LOW — The category breakdown counted members the total left out — ✅ FIXED

The contributed-hours view's per-category totals had no member filter, while
its overall total counted current members only. An archived member's hours
made the breakdown add up to more than the total above it. The breakdown now
counts the same members. Test: as AH2-20.

#### AH2-22 — LOW-MED — The QR clock-in page stuck on a session that had already ended — ✅ FIXED

This is AH2-16's defect on the QR page. A session ended by an officer or the
stale-session sweep refused every later Clock Out. For another category's
session it also kept Clock In disabled until a reload. A refused clock-out
now asks the server what is still running. If nothing is, the page says the
session had already ended and offers Clock In. Tests:
`AdminHoursClockInPage.test.tsx` → "when the session already ended".

#### AH2-23 — LOW-MED — A failed category load offered Load Default Categories — ✅ FIXED

A failed load read "No categories yet" and offered the defaults. The seed
matches by name, so it would re-create every default the department had
renamed, with its event mappings. The tab now says the load failed, with Try
again. Test: `CategoriesTab.test.tsx` → "when the categories could not be
loaded".

#### AH2-24 — LOW-MED — A historical import with an "inf" or "nan" hours cell — ✅ FIXED

`float()` reads both. An infinite cell overflowed the minutes conversion and
failed the whole upload (and every preview and commit) with a 500. A NaN cell
compared false both ways and was dropped without a word. Both are now row
errors, "is not a number of hours". Test: `test_historical_import_engine.py`
→ "a non-finite hours cell is an error".

#### AH2-25 — LOW — Editing a category: a stale field error, and no double-submit guard — ✅ FIXED

An error flagged on one category stayed on the form when the officer moved on
to edit another. Save changes also ran outside the form's submit guard, so a
double tap sent the update twice. Both are fixed. Tests:
`CategoriesTab.test.tsx` → "editing".

#### AH2-26 — LOW — Retiring a category and changing a mapping were not audited — ✅ FIXED

`DELETE /categories/{id}` and `PATCH /event-mappings/{id}` wrote no audit
event, though their create and update or delete counterparts do. A mapping's
percentage and active flag decide every later event's credit. Both now record
who acted, with ids and field names only. Tests:
`test_admin_hours_update_endpoints_integration.py` → "officer changes are
audited".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **AH2-27 (LOW-MED) —** The historical import has no ceiling on a row's
  hours. A cell of `1e7` writes one approved entry of 600,000,000 minutes.
- **AH2-28 (LOW) —** An event-hour mapping's `event_type` is not checked
  against the event types or the column's length. A typo is stored and never
  matches, and a 51-character value is a 500.
- **AH2-29 (LOW) —** The admin-hours free-text fields (description, rejection
  reason, category description) have no length limit. A body over the
  column's 64 KB is a 500 rather than a 400.

### Open (recorded here only)

- A failed load reads as empty in two more places: My Admin Hours' summary
  ("No hours logged this month") and Pending Review ("No entries pending
  review").
- Ticking self-approval in Review Rules wipes a growth threshold typed but not
  yet saved.
- Pending Review's category select lists retired categories without marking
  them; the server refuses one.
- Pending Review's Category and Description labels are not tied to their
  controls, and three error boxes (the QR page's two and Review Rules') have no
  `role="alert"`.
- Requirement progress on My Admin Hours is not re-read after a clock-out or a
  manual entry.
- The bulk-approve selection keeps entries already handled one by one, so its
  button overstates the count.
- Pass 6's open items still hold, except the `<= end_dt` bound (AH2-20).

### Verified good ✅

- **Endpoints:**
  - all 33 routes are gated;
  - officer routes require `admin_hours.manage`, and self routes use the
    caller's id;
  - `/summary` and `/compliance/{user_id}` narrow a non-officer to
    themselves;
  - every by-id query is org-scoped (#14).
- **NFC cards:**
  - every query is org-scoped, and registration calls `assert_in_org`;
  - updates use `apply_updates` with a skip list;
  - a lost or revoked card cannot be restored through an intermediate status.
- **Historical import:**
  - categories are checked in-org when the settings are saved;
  - the commit locks the import and records each entry in its ledger;
  - undo keeps any entry edited since the import.
- **CRR, outreach and event credit:**
  - members are filtered by `ACTIVE_ACCOUNT_STATUSES` (#32);
  - CRR minutes are capped at 1,440;
  - deletions remove only their own entry method's rows.
- **Other totals:**
  - the reports service and the evaluation source bound at the department's
    midnight with an exclusive end;
  - the dashboard and the public stats count approved hours only.
- **Frontend:**
  - every response type matches its schema's camelCase, and request types
    are snake_case;
  - a cleared category field is sent as `null` (#1);
  - `CategoryForm` labels every field, and its swatches carry names and
    `aria-pressed`;
  - confirmations use `useConfirm` (#16), and no dialog closes on an outside
    click (#31).

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - The admin-hours, compliance-officer, historical-import, report and audit
    test files: 662 passed under `-n 3`. The 2 that failed in that run (the
    workers share one local database) pass serially (38 passed in their
    files).
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the module and the auth store: 204 passed in 19 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — clock-out, overlaps, event credit and the hours screens (12 fixed, 4 flagged)

Pass 5 read the update, edit and mapping paths. This pass read clock-in and
clock-out, the stale-session sweep, event-attendance crediting, approval, the
summary and compliance builders, the export, and the whole frontend module.
Backend candidates were reproduced against the real test database first. Every
fix has a test that failed on the unfixed code, except AH2-10 (row locks) and
AH2-12 (an export cell and a log line).

### Flagged (in `docs/KNOWN_LIMITATIONS.md` → "Admin Hours — Decisions From App Review B15 Pass 6")

| Id    | Severity | Finding                                                                                                                                                    |
| ----- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AH2-2 | MEDIUM   | A member can stretch an auto-closed or force-closed entry and delete its note; it still reads as machine-timed (reproduced: 120 → 1,379 minutes, no note). |
| AH2-3 | MEDIUM   | A category with no session limit and no approval approves a session of any length.                                                                         |
| AH2-4 | LOW      | Pending Review offers Approve on one's own entries; bulk approval skips them without saying so.                                                            |
| AH2-5 | LOW      | A retired category cannot be reactivated from the screen.                                                                                                  |

### Fixed — backend

- **AH2-6 (MED): clocking out past the session limit kept the whole session.**
  The limit was applied only by the sweep, every 30 minutes; a member who
  clocked out first kept the uncapped time and, on a category that needs no
  approval (most seeded ones), was approved outright. Reproduced: 30 hours on a
  1-hour category approved at 1,800 minutes. The sweep's rule now lives in one
  helper, `_cap_over_limit`, used by both: capped at the limit, noted, pending,
  and audited with `trigger="clock_out"`.
- **AH2-7 (MED): the overlap check ignored open sessions.** A member clocked in
  at 09:00 could log 10:00–11:00 by hand and be credited the hour twice at
  clock-out. An open session now claims everything from its start.
- **AH2-8 (MED): re-crediting an event re-typed to an unmapped type kept the old
  credit.** The resync returned before removing entries under categories the
  event no longer maps to. The cleanup now runs first. (A re-type to Training
  still returns early, as `test_admin_hours_training_excluded.py` requires; see
  Open.)
- **AH2-9 (MED): one oversized session limit stopped the sweep for everyone.**
  A limit too large for a `timedelta` (the schema allows any float32) raised
  `OverflowError`, and the single-transaction sweep closed nothing anywhere.
  Such a limit is now treated as no limit.
- **AH2-10 (LOW): clock-out, force clock-out and the sweep read the row without
  a lock** (Pitfall 27), so a clock-out could write the uncapped time and
  APPROVED over a sweep's capped, pending result. All three now lock. No test:
  the race needs two committing sessions.
- **AH2-11 (LOW-MED): approve, reject and bulk approve were not audited.** A
  resubmission clears `approved_by` and `rejection_reason`, so nothing recorded
  who rejected an entry. Both endpoints now write an audit event with ids only.
- **AH2-12 (LOW): a 0-minute entry exported as a blank, and a rejection logged
  "rejectd".** No test: an export cell and a log line.

### Fixed — frontend

- **AH2-13 (MED): "Requirement met" beside "At risk".** The page compared the
  server's rounded hours against the target: 7h53m of 8 arrives as 8, so it
  printed a full bar and "Requirement met" while the badge said behind. It now
  takes the server's status. The existing test fed 7.9, a value the server never
  sends.
- **AH2-14 (LOW-MED): every requirement's "period ends" was a day late.** The
  server sends the exclusive bound (the midnight opening the next period); the
  page printed it. It now prints the instant before.
- **AH2-15 (MED): an officer could not correct an entry in a retired category.**
  The edit always re-sent the category, which the server refuses once retired.
  It is now sent only when changed, as the member's form already does.
- **AH2-16 (LOW-MED): a refused clock-out left the clocked-in card up.** When the
  session had already been ended elsewhere, every tap failed until a reload. The
  store now re-reads the session after a refusal.
- **AH2-17 (LOW-MED): the elapsed timer stopped while the phone slept.** It
  counted ticks, which a locked phone suspends, and the session-limit warning
  used the same figure. It now follows the wall clock from the server's figure
  and catches up when the page is shown again.

### Open (recorded here only)

- After an approve, reject or edit, Pending Review reloads page 1 at the
  server's default 50 rows while its pager still shows the old page.
- The member and officer entry lists have no stale-response guard, and Pending
  Review and All Entries share one list in the store.
- The clocked-in card disappears and the page jumps on every filter or page
  change, because the session is re-fetched with the entries.
- The Org Summary presets use the browser's date, not the department's; a
  failed summary load shows "Loading summary…" forever.
- Both edit forms re-send the times on every save at minute precision, so a
  QR entry's duration can move by a minute on a description fix.
- Approve, reject and bulk approve have no in-flight guard (a double tap toasts
  success then an error).
- The QR clock-in page shows the device's time as "Started At", and a failed
  session lookup in its 409 branch fails silently.
- An event re-typed to Training keeps the admin-hours credit its earlier type
  made; `event_service.credit_admin_hours_for_rsvp` returns before removing the
  credit when a corrected duration is 0.
- Deactivating a category skips the active-sessions check deleting one makes;
  `_parse_optional_date` does not normalize an offset to UTC (the frontend sends
  `Z`); `compliance_officer_service` bounds an admin-hours range with
  `<= end_dt`.

### Verified good ✅ (this pass)

- One active session per member under a User-row lock and a locking read
  (AH-10 holds); the NFC toggle debounces and refuses another category.
- Single and bulk approval enforce separation of duties and honour the
  self-approval setting; status moves only out of Pending; a rejection needs a
  reason.
- The summary counts approved and pending, compliance counts approved only;
  both are labelled for what they count. Compliance and the export are bounded
  in the department's timezone.
- Event crediting is idempotent under the finalize lock; a withdrawn credit
  stays withdrawn across a resync.
- Every route is gated (`admin_hours.manage` for officer routes, the caller for
  self routes) and every by-id query is org-scoped; the export uses
  `SafeCsvChunks`.
- The frontend reads camelCase responses throughout, uses `useConfirm`, converts
  local to UTC once with the DST fold handled, and gives All Entries the reflow
  tier and labels.

### Not read (scope, stated plainly)

`nfc_tag_service` beyond the tap path; the event finalize flow beyond its
crediting calls; other modules' admin-hours aggregates; the historical-import
and CRR writers; the frontend tests beyond those touched; `CategoryForm.tsx`
past its first 60 lines.

### Completion gate (pass 6)

| Check                                                         | Result                                                    |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| `flake8` / `black` / `isort` (changed files)                  | ✅ clean                                                  |
| mypy ratchet                                                  | ✅ 0 errors, matching the baseline                        |
| endpoint docstring permissions check                          | ✅ 0 warnings                                             |
| new backend tests                                             | ✅ 8 (6 failed on the unfixed code, 2 controls); 2 unit   |
| admin-hours, hours, attendance-credit and clock backend tests | ✅ 1,175 passed, 1 skipped                                |
| `npm run typecheck` / ESLint (changed files) / Prettier       | ✅ clean                                                  |
| admin-hours frontend tests                                    | ✅ 136 passed in 18 files; 5 new tests, each failed first |

---

## Pass 5 (2026-10-20) — a mapping update acknowledged a null and changed nothing (1 fixed, 1 observation)

Lens for this pass: the update-payload discipline of B4–B14 driven through the real
handlers, plus the flush-and-return `updated_at` shape B14 found (GF2-1). This module
is in better shape than most of the rotation: every create and update service already
reloads `created_at` / `updated_at` after its flush (`refresh(x, ["created_at",
"updated_at"])` at eleven sites), the category update writes through `apply_updates`,
and the entry edits are deliberately explicit about null (`_apply_entry_edits`:
_"None leaves the description alone; a blank string clears it"_). All 27 routes were
inventoried: `admin_hours.manage` on every officer route, `get_current_user` on the
member's own clock-in / out / entries / edit / withdraw routes, which filter on the
caller's own `user_id`.

Driven over HTTP against the real schema with a `get_db` that commits on success and
rolls back on an exception, as `get_session` does: a real change through the category,
event-mapping and officer entry-edit `PATCH`es (all three save and answer 200, so the
GF2-1 shape is **not** present here), and `null` for every field of the two column-backed
update schemas.

### AH2-1 — LOW — `PATCH /event-mappings/{id}` with `percentage: null` or `is_active: null` answered 200 and changed nothing — ✅ FIXED

`update_event_hour_mapping(percentage=None, is_active=None)` reads `None` as "not
provided", and the handler passes `**data.model_dump(exclude_unset=True)`, so an
**explicit** null arrives as the same `None` an omitted key would. Both columns are NOT
NULL. Every other update path in the rotation answers that with a 400 ("cannot be
cleared"); this one acknowledged the write with a 200 and left the old value, the
mirror image of the bug CLAUDE.md #1 describes for the backend. Reproduced: 2 of 13 cases
failed on the unmodified schema — the other eleven passed, including the category's four
NOT NULL columns, which already answer 400.

**Fixed** in the request schema, not the service: a `field_validator` on
`EventHourMappingUpdate` answers 422 for an explicit null on either field and does nothing
when the key is omitted (a validator does not run for a key that was not sent). The
service's own "None means skip" contract is untouched, so the internal callers that pass
`None` on purpose keep working. The frontend type
(`EventHourMappingUpdate`) never allows null for either field, so no screen changes.

Tests: `tests/test_admin_hours_update_endpoints_integration.py` (13). Three real-change
tests (category description, mapping percentage, officer entry edit) each assert **200 and
that the value is in the table afterwards**; the null cases are derived from update schema
and model: a NOT NULL column must answer exactly 400 or 422 and keep its value, and a
nullable one must accept the null and clear. 2 fail with the schema change stashed, 11 pass
either way, and 0 are selected under the unit job's marker expression.

### Observation, not changed — the event-mapping `PATCH` has no caller in the app

`eventHourMappingService.update` (`modules/admin-hours/services/api.ts`) is defined, typed
and tested, and nothing in the frontend calls it: `HourTrackingSection` lists, creates and
deletes mappings, so a mapping can be added or removed but its percentage cannot be edited
or switched off from the screen. The endpoint is live and gated, so the wrapper is left in
place; whether the settings screen should gain an edit control is a product call, the same
shape as NOTIF2-6, and this one is small enough to record here rather than as an owner
decision of its own.

### Verified good ✅ (this pass)

- **Nothing unreferenced.** The AST scan (counting `tests/`, `scripts/`, `alembic/`) over
  the endpoint, service, model and schema found no unused module-level name or class
  method, and no `noqa` / `TODO`.
- **The AH-1 / AH-4 / AH-6 invariants** (manual entries start `PENDING`; approver cannot
  approve their own entry on either approval path) are covered by the existing service and
  scope suites, which pass.
- **Org scoping.** Every by-id read in the endpoint filters `organization_id`
  (`get_category`, the locked entry fetches, the mapping fetch), and the org-scoping ratchet
  passes.

### Not read (scope, stated plainly)

The 2,449-line service was read at its update, edit and mapping paths and scanned for dead
names; clock-in / out, auto-close, event-attendance crediting, the summary and report
builders and the export were left to their dedicated suites, which pass. The frontend module
was read at its category form, the update calls and the mapping wrapper.

### Completion gate (pass 5)

| Check                                                           | Result                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------ |
| `flake8 app/ tests/`                                            | ✅ exit 0, no output                                               |
| `black --check app/ tests/`                                     | ✅ 1845 files unchanged                                            |
| `isort --check` (changed files)                                 | ✅                                                                 |
| `mypy app/schemas/admin_hours.py`                               | ✅ no issues                                                       |
| Related backend suites (14 files incl. the org-scoping ratchet) | ✅ 191 passed                                                      |
| New file                                                        | ✅ 13 pass; 2 fail without the fix; 0 under the unit job's markers |
| `check_route_permissions.py --strict`                           | ✅ 0 errors, 0 warnings                                            |
| Frontend                                                        | n/a — no frontend change                                           |

---

## Pass 4 (2026-08-09) — invariants re-verified, no code change

Re-verified this HIGH-sensitivity self-credit / SoD module holds:

- **AH-4 / AH-6 separation-of-duties intact** — `assert_different_person` guards
  the single-entry approve path, and `bulk_approve` skips approver-owned entries
  (both approval paths covered; 2 refs).
- **AH-1** manual entries start `PENDING`; **AH-5** internal queries org-scoped;
  **latent-500 lens clean** (`entry_method`/`status` enum-typed in the request
  schemas); **E712-free**.

Open item unchanged: the per-org SoD toggle (only for a genuine sole-officer
department) — a deliberate product/config decision.

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — verified clean, no code change

Re-verified this HIGH-sensitivity (self-credit / SoD) module's guards all hold:

- **AH-4 single-entry self-approval** — `review_entry`'s approve path calls
  `assert_different_person(approver_id, entry.user_id, …)` (service ~750).
- **AH-6 bulk-approve** — `bulk_approve` (service 889) iterates and **skips**
  self-owned entries (`if entry.user_id == approver_id: skipped_self += 1; continue`,
  ~917), so the bulk path can't self-approve; it returns a `skipped_self` count. The
  AH-1+AH-4 control is intact on both approval paths.
- **AH-1** — manual entries still start `PENDING`; **AH-5** internal queries stay
  org-scoped.

**Latent-500 lens clean:** the only enum columns (`entry_method`, `status`) are
properly typed in the request schemas — no free-string→ENUM path. **E712-free.** The
FIN-7 float-money concern doesn't map here — admin hours are _time_, not currency,
bounded by AH-1's 24h-per-entry cap.

### Still flagged (unchanged)

- **Per-org SoD toggle** (AH-4 refinement) — only if a genuine sole-officer department
  needs to self-approve; a deliberate product/config decision, unchanged.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · no tests changed (no code change).

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified the pass-1 fixes hold (AH-1 self-credit, AH-2 stale-session, AH-4 SoD
on the single-entry approve, AH-5's three org-scoped internal queries). The
six-lens sweep found **the single-entry AH-4 control had a sibling path that
bypassed it** — a genuine escalation the pass-1 finding-by-finding review missed.

### AH-6 — HIGH — Bulk-approve bypassed the AH-4 self-approval control — ✅ FIXED

`approve_or_reject` calls `assert_different_person(approver_id, entry.user_id)` on
approve — its own comment calls forbidding self-approval "the entire control,"
because officers hold `admin_hours.manage` over the very pool they log hours into.
But `bulk_approve` (`POST /entries/bulk-approve`, same permission) looped over the
entry ids and approved each with **no actor-vs-subject check**. Since
`create_manual_entry` always forces `status=PENDING`, an officer could create
their own manual entries and self-approve them in bulk — fully defeating AH-1+AH-4
at scale. **Fix:** the loop now skips entries the approver owns (they stay
`PENDING` for a different approver) rather than aborting the whole batch on one
self-owned id, and logs the skipped count for audit. 2 regression tests: a mixed
batch approves only the other member's entry (self-owned stays pending), and an
all-self batch approves nothing.

**Lenses clean:** 1 (update loops — `AdminHoursCategoryUpdate`/event-mapping
schemas expose no FK; `edit_pending_entry` re-validates `category_id` in-org), 2
(no relationship name projected), 3 (every admin by-id op filters
`organization_id`; clock-out is user-scoped, one org per user), 4 (no
join-derived `*_name`).

**Flagged (LOW) — ✅ now fixed, correction by `docs/security-review/AH-21-admin-hours.md` pass 12 (2026-10-30):**
the `start_date`/`end_date` query params on four list/export/summary endpoints
were `datetime.fromisoformat`-parsed outside any try/except, so a malformed
value yielded a `500` instead of a `400`. This item sat marked "unchanged"
through pass 5 (2026-10-20) even though the fix had already landed three days
earlier (2026-10-17, `admin_hours.py`'s `_parse_optional_date` helper, used by
all four endpoints this item named) — found stale by the security-review
rotation, which also added the regression coverage the original fix shipped
without (`TestParseOptionalDate` in
`tests/test_admin_hours_endpoint_permission_scope.py`). Also noted: `edit_pending_entry` recomputes duration but
(unlike create) doesn't re-run the future/24h/overlap guards — integrity holds
because the entry stays `PENDING` under AH-4, so it's a parity nit, not a hole.

---

## Pass 1 (2026-08-06)

## Scope

Tier B: the one open finding plus the broader lens. This is a clean module — the
time-integrity and self-service-ownership guarantees were re-confirmed (clock-out
duration computed server-side, no member-callable edit/delete, approvals org-scoped
and SoD-guarded). AH-5 was the only remaining item.

## Findings

### AH-5 — LOW — Minor scoping omissions — ✅ FIXED (defense-in-depth)

Three internal queries filtered a narrower key than `organization_id`. None were
exploitable (each was already constrained by an org-verified parent or the
one-org-per-user invariant), but the codebase's standard is that every by-id /
aggregate query is org-scoped, so all three are now uniform:

- **`_get_active_session`** (and `get_active_session`) — took only `user_id`; both
  now take and filter `organization_id`, and `get_active_session`'s category read
  is org-scoped too. The endpoint passes `current_user.organization_id`.
- **`_check_overlap`** — filtered `user_id` only; now also filters
  `organization_id` (the manual-entry overlap check).
- **`delete_category`** active-session count — now filters `organization_id`
  alongside `category_id`.

`AdminHoursEntry.organization_id` already exists, so these are pure filter
additions with no schema change. **2 regression tests added**
(`TestOrgScopedQueries`) asserting the `organization_id` predicate is present in
the compiled `_get_active_session` and `_check_overlap` queries.

## Verified good ✅ (re-confirmed)

- AH-1 (manual entries always start PENDING; `clock_out_at <= now`; 24h cap),
  AH-2 (`auto_close_stale_sessions` takes an optional org; endpoint scoped, cron
  global), AH-3 (`approved_at` stamped on auto-approval), AH-4 (approve calls the
  shared `assert_different_person` SoD guard) all hold.
- 27 endpoints authed; writes/approvals require `admin_hours.manage`; clock-out
  duration computed server-side (no client-trusted duration, no negative); no
  member-callable edit/delete; `create_manual_entry` stamps `user_id` from the
  caller (no impersonation).

## Dead code / duplication

None found. No TODO/FIXME.

## Documentation

`docs/module-audit/admin-hours.md` updated: AH-5 resolved. The AH-4 note (SoD is
unconditional; a sole-officer department needs a second `admin_hours.manage`
holder) stands as the accepted ISO 27001 A.5.3 posture.

## Future development

1. **Per-org SoD toggle** (AH-4 refinement) — only if a genuine sole-officer
   workflow proves necessary; the shared guard is currently unconditional by
   design.

## Completion gate

| Check                                | Result                                                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `flake8` (service + endpoint + test) | ✅ 0 violations                                                                                          |
| `black --check`                      | ✅ formatted                                                                                             |
| `tsc --noEmit`                       | ✅ n/a — no frontend change                                                                              |
| backend tests                        | ✅ `test_admin_hours_service` **19 passed** (+2 new `TestOrgScopedQueries`). No DB needed for this file. |
