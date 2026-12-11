# Application Review — Finance (Tier B)

**Prefix:** `FIN2` · **Iteration:** B20 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-25 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-11 (pass 9)

---

## Pass 9 (2026-12-11) — receipts prepared before the lock, and expense lines read under it: 3 fixed, 1 flagged

### Scope

New since pass 8 (`2fe9f9f83..origin/main`), all read:

- **HEIC receipts** (`74dbb5fe3`): a HEIC or HEIF receipt is converted to a
  JPEG with no metadata. `RECEIPT_FILE_RULES` takes HEIC through the image
  rules, and `ReceiptControl` offers it in the picker.
- **Receipts prepared before any lock** (`6d7e45ee3`, `0ab3f778d`): the
  purchase request, check request and expense line uploads read, scan and
  convert the file through `_prepare_receipt` before they lock the receipts
  folder and the record. `store_as_document` now takes only a prepared
  upload. Read with `prepare_document_upload`, `prepare_upload`,
  `store_prepared` and `without_heic`.
- **The expense line read under the report's lock** (`bd2920829`,
  `85986821b`): `_locked_expense_line_item` and
  `test_finance_line_receipt_race.py`.

The other finance-named commits in the range are documentation (security
review FIN-05 pass 21, the training guide and the wiki). They were not read.

`bd2920829` fixed a stale line in the receipt upload. That led this pass to
the other expense-line paths that work from the same stale list: add, edit,
delete, share, detach and submit, with `_recalculate_report_total` and
`get_expense_report`. Pass 8's open list and flags were then re-checked. Each
fix has a test that was red on the unfixed code.

### Fixed — backend

#### FIN2-52 — MED — An expense report's total left out a line added while it waited — ✅ FIXED

**Where:** `backend/app/services/finance_service.py`
(`_recalculate_report_total`).

**Before:** adding, editing or deleting a line locks the report, then sets
the report's total from a SUM over its lines. The lock serializes the
writers, but the SUM was a plain SELECT. Under REPEATABLE READ it answered
from the snapshot the request's first read opened. So a line that another
request committed while this one waited for the lock was left out.

Reproduced with two sessions: lines of 50, 50 and 30 were stored, and this
request added 20. The total was stored as 120.00 against lines of 150.00.
Submission then chose the approval chain, applied the cash advance and set
the amount owed from that total.

**Now:** the SUM is a locking read, which reads the latest committed lines
(pitfall #27, the count's half).

**Test:** `test_expense_report_total_race.py` → "a line committed while
another waits is in the total".

#### FIN2-53 — LOW — Editing, deleting or detaching a line used the request's stale copy of it — ✅ FIXED

**Where:** `backend/app/services/finance_service.py` (`_draft_line`).

**Before:** `_draft_line` took the line from `er.line_items`, which has the
same snapshot problem as FIN2-52. Take an edit to a line that another request
deleted while the edit waited for the report's lock. The edit found the line
in the stale list, and its UPDATE matched no row: `StaleDataError`, a 500.
This is the class `bd2920829` fixed in the receipt upload.

**Now:** the line is read again under the report's lock, with
`populate_existing`, as `_locked_expense_line_item` does. The lock order is
the report, then the line, which is the receipt upload's order. A line that
is gone is "Expense line not found" (404).

**Test:** `test_expense_report_total_race.py` → "an edit to a line deleted
while it waited is not found". It failed with `StaleDataError` on the
unfixed code.

### Fixed — frontend

#### FIN2-54 — LOW — The chart of accounts showed a failed load with no Try again — ✅ FIXED

**Where:** `frontend/src/modules/finance/components/ChartOfAccountsSection.tsx`.

**Before:** this was pass 8's open item. A failed load showed its alert and
nothing else. There was no status line and no Remove, even when a chart was
stored, and the only way to load again was to leave the page.

**Now:** a failed load's alert has Try again, as the QuickBooks export
settings page has. A refused upload or removal does not offer it.

**Tests:** `ChartOfAccountsSection.test.tsx` → "offers Try again when the
chart cannot be loaded" (red on the unfixed code), and "does not offer Try
again for a refused upload".

### Flagged (`KNOWN_LIMITATIONS.md`)

- **FIN2-55 (LOW) — Submitting checks the lines it read before its lock.**
  `submit_expense_report` locks the report, which refreshes the report and
  its total, but its lines are the stale list. A line added while the submit
  waited is in the total, but the submit skips three checks on it: the
  receipt check, the substantiation deadline and the open-budget check.
  `get_expense_report(for_update=True)` has nine callers. Reading the lines
  under the lock there changes what all nine lock, so it is flagged rather
  than fixed here. Found by reading; not reproduced.
- FIN2-33 to FIN2-37 are unchanged: none of the code they name changed in
  this range. They were not re-read. FIN2-41 stands as pass 8's correction
  describes.

### Open (LOW, recorded here only)

- **FIN2-56 —** `share_line_receipt` takes both lines from the stale list.
  Take a share onto a line that another request deleted while the share
  waited: it would raise `StaleDataError` (a 500), as FIN2-53 did. Not
  reproduced. Its lock order is documents, then the report, so the fix needs
  the same care as FIN2-53.
- `delete_expense_line_item` answers with `er.line_items` refreshed by a
  plain read, so a line added meanwhile is missing from the response. The
  stored total is right (FIN2-52). Only the response is short until the next
  load.
- Carried from pass 8, with the code unchanged: `update_budget`, the
  amendment add and reverse paths, and `_pending_amendment` lock without
  `populate_existing`. They were not traced through the routes again. After
  a save that kept all but one refused field, `ExportMappingDialog`'s discard
  guard still compares against the original values.
- A receipt is now prepared before the request is found and its owner
  checked. A `finance.request` holder can therefore have a worker convert a
  HEIC for a request that turns out not to be theirs. They could cost the
  worker the same on their own draft, so this is not a new exposure. Nothing
  is stored before the checks.

### Verified good ✅

- **The receipt uploads:**
  - All three prepare the file before the folder lock and the record lock.
    Preparing writes nothing.
  - A refusal after preparing (404, or 400 for a closed status or year)
    leaves no document and no file. The receipt race test asserts this.
  - The prepared rules refuse HEIC, so a HEIC that skipped conversion is not
    stored. Storing goes through `store_prepared`, which scans what it
    writes.
  - The gates and requester scopes are unchanged:
    `finance.request` or `finance.manage` to upload; the record's own read
    rule to download, with `folder_rights=False`.
  - The audit row names the receipt replaced, from the line read under the
    lock.
- **Lock order:** receipts folder, then the record, then the line, for every
  receipt path; the report, then the line, for `_draft_line`.
- **Routes:** `check_endpoint_permissions.py --strict` checked every handler,
  finance's 158 among them. No finance route was added or changed in this
  range.
- **Rules:** finance's one LIKE carries `escape=LIKE_ESCAPE_CHAR`. The LIKE,
  CSV, org-scoping, capacity-locking, log-call-shape, account-status,
  import-time-clock, upload-scan and photo-metadata sweeps pass.

### Completion gate

- **Backend:**
  - `flake8`, `black --check` and `isort --check-only` are clean on the two
    changed files.
  - `scripts/mypy_ratchet.py` reports 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict` checked 2,439 handlers: 0
    errors, 0 warnings.
  - The 93 finance, dues, budget, expense, advance, QuickBooks and
    reimbursement test files, with the nine sweeps above, run serially with
    `DB_NAME=intranet_test`: 2,234 passed and 1 skipped. The two new tests
    each failed on the unfixed code.
- **Frontend:**
  - `typecheck` and `typecheck:tests` are clean.
  - `eslint src --max-warnings 0` is clean.
  - `prettier --check` is clean on the changed files.
  - The finance module and `FinanceApprovalPage`: 926 passed in 77 files.
  - `npm run build` is clean. `check-initial-bundle.mjs` reports a first
    load of 404.7 KB gzipped, inside the 407.0 KB budget.

## Pass 8 (2026-12-05) — the QuickBooks client and journal, the export sections, and stale reads: 7 fixed, 1 flagged

### Scope

No finance behaviour changed since pass 7. The only commits are pass 7's own
follow-ups and a test-only change to a check number.

This pass worked through pass 7's open list and read what pass 7 had not read
closely:

- the QuickBooks Online client;
- the journal-line building in the QuickBooks export;
- the dues export, the advance export and the chart of accounts, on both the
  backend and the screens;
- `ExportMappingDialog`.

Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code.
FIN2-42 to FIN2-47 are unused.

### Fixed — backend

#### FIN2-38 — LOW — A budget change locked the line without refreshing it — ✅ FIXED

`_mutate_budget` took `FOR UPDATE` on the budget line without
`populate_existing`. It then decided from any copy of the line the session
already held, so a commitment made in between could be lost and the ceiling
checked against the wrong total. No path holds such a copy today; this is
hardening.

#### FIN2-39 — LOW — Approve and deny by link locked the step without refreshing it — ✅ FIXED

This is the same class as FIN2-38. A stale pending copy let a step already
approved by someone else be decided again through its link.

#### FIN2-40 — LOW/MED — A disconnect during a token refresh stored the tokens again — ✅ FIXED

`_access_token` commits, which releases the connection lock, before it calls
Intuit to refresh. It then wrote the new tokens back without checking the
connection. If a Treasurer disconnected during a sync's refresh, the
encrypted tokens were stored on the disconnected row and the run carried on.
It now stops when the connection is no longer connected.

The first fix read the status back through the sync's own session, which does
not expire objects on commit, so it still saw the cached `connected` when the
disconnect came from the Treasurer's request. A Devin review on #4978 caught
it. The locked read in `load_connection` now refreshes the row
(`populate_existing`), and a second test writes the disconnect straight to the
row, as another session's commit would.

Refreshing the row exposed a second race, also from a Devin review: a
finance manager connecting another company after a run had read the first one
handed the run the new company's token, which went to the old company, was
refused twice and marked the new connection for reconnecting. `_access_token`
now takes the company the caller will send to, checks it and the refreshed
tokens against the row under the lock, and stops the run without touching the
new connection when they differ.

#### Test collection under xdist — ✅ FIXED

`test_finance_approver_enforcement.py` built one parameter with `uuid4()` at
collection time, so parallel workers collected different tests and `pytest
-n` refused to run. The case now uses a fixed id.

### Fixed — frontend

#### FIN2-48 — MED — The purchase request form kept a budget line from another year — ✅ FIXED

This is FIN2-28's bug, in the purchase request form.

- **The bug.** After a budget line was picked, changing the year showed "No
  budget linked". The form still sent the old line with the new year,
  charging a line the requester could no longer see.
- **The fix.** A year change now clears the line. A restore guard, like the
  expense report form's, keeps the line of a saved request or draft while it
  loads.
- **The guard's test.** Without the guard, opening a saved request cleared its
  line, and a draft's autosave wrote the blank to the server. The test was
  seen to fail that way.

#### FIN2-49 — LOW — Deleting a step reported a failure when only the renumbering failed — ✅ FIXED

This was pass 7's open item. The delete had succeeded, and a renumbering
write after it had failed. The page now says the step was deleted and asks
the user to check the order. It does not promise the order is unchanged,
because of FIN2-34 and FIN2-36.

#### FIN2-50 — LOW — The chart of accounts was overwritten by an older load — ✅ FIXED

A chart uploaded before the section's first load answered was reported as
missing, and Remove was hidden. A removal had the same problem. A load that
started before a successful upload or removal is now dropped.

#### FIN2-51 — LOW — QuickBooks export settings showed the reload that answered last — ✅ FIXED

A deleted mapping could come back, with its Edit and Delete buttons, when an
earlier reload answered last. Only the newest reload writes now.

### Flagged (`KNOWN_LIMITATIONS.md`)

- **FIN2-41 (LOW) —** A reconnect to a different QuickBooks company during a
  sync's token refresh still has its new tokens overwritten by that refresh.
  _Correction (2026-12-08):_ the follow-up commit described above under
  FIN2-40 (`_GrantChanged`) also closes this: the refreshed tokens are not
  written when the company changed, and the run stops. `KNOWN_LIMITATIONS.md`
  says so; only a reconnect to the same company in that window is left.
- FIN2-33 to FIN2-37 are unchanged.

### Open (LOW, recorded here only)

- `update_budget`, the amendment add and reverse paths, and
  `_pending_amendment` also lock without `populate_existing`. No path holds a
  stale copy across them.
- The chart of accounts shows a failed load with no Try again.
- After a save that kept all but one refused field, `ExportMappingDialog`'s
  discard guard still compares against the original values.

### Verified good ✅

- **The QuickBooks Online client:**
  - Query statements are fixed literals, and an unknown entity is refused.
  - Tokens travel only in headers, are stored encrypted, and never appear in
    a log, an error or a response.
  - The OAuth state is a signed, double-submitted, single-use JWT.
  - A create keeps its request id across transient failures (pitfall #36).
- **The journal:**
  - Every entry type balances, each line is rounded once, and all
    arithmetic is Decimal.
  - Every source is org-scoped.
  - Rows go through `SafeCsvWriter`, and formula-leading account names are
    refused.
  - Payments are stamped only once the whole file is built, behind the export
    lock.
  - A missing account refuses the export before anything is written.
- **The dues, advance and chart backends:**
  - Payable and receivable accounts are refused.
  - Settings are deep-copied before they change.
  - The chart upload is size-capped, malware-scanned and bounded.
  - Every route requires `finance.manage`.
- **The screens:**
  - Payloads follow the empty-string rules (pitfall #1).
  - Saves are held while sending, and refusals show beside their fields.
  - Remove asks through `useConfirm`.
  - Dates use the department's timezone, and table cells are labelled.

### Completion gate

- **Backend:**
  - `flake8`, `black` and `isort` are clean on the changed files.
  - `mypy_ratchet.py` reports 0 errors.
  - `check_endpoint_permissions.py --strict` reports 0 errors.
  - A serial run of 106 finance, dues, budget, expense, QuickBooks and advance
    files, with the sweep tests, gave 2,076 passed and 1 skipped. Another 63
    prospective-member tests the name filter caught failed only because the
    shared local database was one migration behind main. With the database at
    head, those three files pass (71 tests).
  - `test_finance_approver_enforcement.py` passes under `-n 2` (47 tests).
- **Frontend:**
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0` are
    clean.
  - The finance module: 76 files, 915 tests passed.
  - The build is clean. The initial bundle is 407.0 KB, the same as main.

## Pass 7 (2026-12-01) — budget requests, approvals by link, cash advances, QuickBooks and the screens pass 6 left unread: 8 fixed, 5 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the backend:
  - in `finance_service.py`: amendment listings, approval chain configuration,
    approval emails and approval by link, the pending queue, route preview and
    step advance, shared receipts, cash advances and the QuickBooks export;
  - every route in `endpoints/finance.py` (136) against its gate;
  - `finance_budget_request_service.py`, restricted funds and
    `quickbooks_sync_service.py`;
- the frontend:
  - budget requests (the owner's page and the Treasurer's review), My Budgets;
  - approval chain settings;
  - the QuickBooks export settings and its sections;
  - the check request form and the cash advance panel;
  - the finance report sub-pages.

Both reads were delegated, and every finding was re-checked against the code
before it was recorded. This is a money module: anything whose fix would
change who approves, an amount or what reaches the books is flagged, not
changed. Each fix has a test that was red on the unfixed code.

### Fixed — backend

#### FIN2-25 — MED — A budget request withdrawn by its owner could still be approved — ✅ FIXED

`decide_request` and `review_request` read the request, take the year's lock,
then read the request again with a row lock. That locked read did not refresh
the copy already in the session, so a withdraw (or an amount edit) the owner
committed while the decision waited on the year's lock went unseen. The
request was approved from its stale "submitted" and its amount written into
next year's line (reproduced through the route: 200, and the line went from
0.00 to 2,400.00). The locked read now refreshes the row, as the purchase,
expense and check request locks already do. Test:
`test_finance_budget_requests.py` → "a request withdrawn meanwhile is not
approved".

#### FIN2-26 — MED — A cash advance could be voided while a report or return against it committed — ✅ FIXED

`void_check` locks the advance, then asks whether any report or returned cash
is recorded against it, with two plain reads. Under REPEATABLE READ a report
or return committed while the void waited on the lock was outside its
snapshot, so the advance was voided anyway: the return still reached
QuickBooks against a voided check, and the report still reduced the member's
reimbursement for an advance no longer counted. Both reads are now locking
reads (pitfall 27). Test: `test_cash_advance_void_locking.py`.

#### FIN2-27 — LOW — A check number or payment method that could not be stored was a 500 — ✅ FIXED

Both are query parameters stored in 50-character columns, with no limit: a
longer value failed in MySQL and answered a 500, and an empty check number
issued a check with no number. They are now bounded (a check number is 1 to
50 characters). Test: `test_finance_cash_advances.py` →
`TestIssueAndPaymentText`.

### Fixed — frontend

#### FIN2-28 — MED — The check request form charged last year's budget line — ✅ FIXED

The budget box is registered with react-hook-form. Choosing another fiscal
year removed the old year's lines and showed "No budget linked", but no change
event fired, so the form kept the old line and sent it with the new year: the
check was encumbered against a line the requester could no longer see (the
server accepts it, FIN2-3). Changing the year now clears the line, as the
expense report form already does. Test: `checkRequestYearChange.test.tsx`.

#### FIN2-29 — LOW/MED — The Treasurer's review could show one year's requests under another's name — ✅ FIXED

Switching year while the last one loaded let its slower answer land last:
the table, the counts and the Requested/Approved totals were the previous
year's under the new year's heading, and Review opened that year's request.
Only the newest load writes the table. Test: `budgetRequestReview.test.tsx` →
"shows the year picked last".

#### FIN2-30 — LOW/MED — "Next year's budget" had the same race, and drafted into the old year — ✅ FIXED

The owner's page filled with the previous year's lines, and "Request an
amount" then created the draft in that year. Only the newest load writes the
page. Test: `budgetRequests.test.tsx` → "shows the year picked last".

#### FIN2-31 — LOW/MED — Approval chains read "No approval chains configured" when they had failed to load — ✅ FIXED

The same class as FIN2-23. A failed load showed the empty state with New
Chain, inviting a second default chain beside the department's real ones; and
because the chains and categories loads shared one loading flag, categories
answering first showed that empty state while the chains were still loading.
The chains now have their own load status: a failure is shown with Try again,
the empty state waits for the chains, and the error banner is an alert.
Tests: `ApprovalChainsSettingsPage.test.tsx` → "when the chains cannot be
loaded".

#### FIN2-32 — LOW — QuickBooks export settings read "No mappings yet" under a failed load — ✅ FIXED

The empty mappings state and an empty categories table showed beneath the
error, and Add mapping could then create a duplicate the export refuses. When
nothing has loaded, both sections are hidden and the alert offers Try again.
Test: `QuickBooksExportSettingsPage.test.tsx` → "shows no empty mappings or
categories under a failed load".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **FIN2-33 (LOW) —** An advance return deleted while a QuickBooks export is
  streaming is still in the file, and nothing reverses it in QuickBooks.
- **FIN2-34 (LOW) —** Two approval steps may share an order. An email
  approver tied with a pending step is sent a link that is refused, and its
  seven days are already running.
- **FIN2-35 (LOW) —** The budget-request review's Approved total ignores the
  amounts leadership set.
- **FIN2-36 (LOW) —** Deleting or moving a chain step renumbers the rest one
  request at a time; a failure part-way leaves two steps with one order.
- **FIN2-37 (LOW) —** On the QuickBooks re-import prompt, "Leave them out"
  downloads nothing at all.

### Open (recorded here only)

- The purchase request form has FIN2-28's bug. The same fix there would clear
  a saved request's line when editing loads its year; it needs the restore
  guard the expense report form uses.
- Deleting a step reports "Could not delete the step" when the step was
  deleted and only the renumbering after it failed.
- `approve_by_token`, `deny_by_token` and `_mutate_budget` also lock without
  refreshing the row. No path keeps a stale copy across them today (checked
  through the route), so this is hardening, not a live defect.
- `ExportMappingDialog`, `DuesExportSection`, `AdvanceExportSection`,
  `ChartOfAccountsSection`, the QuickBooks Online client and the middle of the
  export's journal-line building were not read closely.

### Verified good ✅

- **Routes:** all 136 finance routes were listed with their gates, and each
  matches what it does; approve and deny by a named approver are refused by the
  service for anyone else (owner decision 2026-11-01).
- **Org scoping:** chain and step routes go through an org-scoped chain;
  categories, templates and approver values are checked in-org; the pending
  queue scopes every part of its union; budget-request ids are checked with
  `assert_in_org`.
- **Approval by link:** a 256-bit single-use token with a seven-day expiry, a
  locked lookup, order and denial guards, the self-approval check and a
  per-IP rate limit; resend is idempotent by link version under a lock.
- **Separation of duties:** step approval and manual approval refuse the
  creator and the raiser; budget-request decisions refuse the submitter and
  the line owner; a return cannot be recorded by the advance's holder.
- **Money and exports:** amounts are Decimal; exports and reports go through
  `SafeCsvWriter`; approval emails escape every value.
- **Frontend:** budget-request dialogs omit blanks on create and send null on
  edit, check amounts against the column's ceiling, and add in cents; My
  Budgets and the advance panel show the server's figures; the export period
  is whole days in the department's zone; reports drop stale answers; no
  native dialogs or backdrop closes in scope.

### Completion gate

- Backend:
  - `flake8` and `isort --check-only` on the changed files, and
    `black --check` on all of `app/` and `tests/`: clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - The finance, cash advance, budget request, QuickBooks and restricted-fund
    test files: 1,685 passed, 1 skipped.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the finance module: 909 passed in 74 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — dues totals, generation, payments and the finance screens (14 fixed, 7 flagged)

Earlier passes covered scoping, permissions and the update payloads. This pass asked
whether the money is right and the workflows hold. It covered:

- budget totals through every request type
- dues generation, payments, waivers and overdue rules
- fiscal-year boundaries and concurrency
- the dashboard, list, detail and dues screens

Backend candidates were reproduced against the real test database first. Every fix
has a test that failed on the unfixed code, except FIN2-14 and FIN2-16, whose races
need two connections.

### Flagged (in `docs/KNOWN_LIMITATIONS.md` → "Finance — Decisions From App Review B20 Pass 6")

| Id     | Severity | Finding                                                                                                                                                     |
| ------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FIN2-3 | MEDIUM   | A request can charge a budget line in another fiscal year, including a locked one; approval encumbered a locked year's line (reproduced).                   |
| FIN2-4 | MEDIUM   | `member_dues` has no unique key on schedule and member; duplicates already stored need settling before one can be added.                                    |
| FIN2-5 | MEDIUM   | A fully paid record can be waived, and the collection rate counts waived money as uncollected (reproduced).                                                 |
| FIN2-6 | MEDIUM   | Dues read Overdue from the first minute of the due day, against the training guide; the overdue email and a zero-grace late fee land that day (reproduced). |
| FIN2-7 | MEDIUM   | Mark Paid accepts any amount above the approved estimate when there is no budget line: $50 approved, $49,999 paid (reproduced).                             |
| FIN2-8 | LOW      | Overlapping fiscal years are accepted.                                                                                                                      |
| FIN2-9 | LOW      | `GET /finance/dues/summary` gives a `finance.view` holder department-wide totals beside a list of their own dues.                                           |

### Fixed — backend

- **FIN2-11 (MED): two "Generate dues" runs at once billed every member twice**
  (reproduced). Generation now locks the schedule row and reads the billed set with
  a locking read (pitfall 27).
- **FIN2-12 (MED): a waiver counted the whole amount due.** A member who paid $40 of
  $100 and was then waived took the outstanding total $40 below zero (reproduced).
  The dues summary and the delinquency report now count only the unpaid part as
  waived, through one helper.
- **FIN2-13 (LOW): a fiscal year could end before it started** (reproduced). Create
  and update refuse it.
- **FIN2-14 (LOW): reversing a waiver read the record unlocked.** It is locked, as the
  waive and the payment paths already were.
- **FIN2-15 (LOW): a resubmitted dues payment reference was audited as a payment.**
  The service now reports the duplicate and the endpoint skips the audit event. The
  log line carries the record id instead of the member-typed reference (pitfall 33).
- **FIN2-16 (LOW): adding an expense line did not lock the report.** A line could
  land beside a concurrent submit after the approval chain was chosen. The report is
  now locked first, as `_draft_line` already does.

### Fixed — frontend

- **FIN2-17 (HIGH): a refused submit said "submitted for approval".** The store
  swallowed the error, so the page showed the success toast beside the error banner
  while the request stayed a draft. Purchase, expense and check submits now rethrow.
- **FIN2-18 (MED/HIGH): a detail page showed the previous record under a new id.**
  Request A's number, amount and buttons showed under B's URL, and the buttons acted
  on B. A slower answer for A could land over B. Every load failure read "not found
  … removed". The store now drops another record's copy at once and ignores stale
  answers, and a failure says why, with Retry.
- **FIN2-19 (MED): the finance store survived sign-out.** On a shared station the
  next member saw the treasurer's every-member dues list until their own fetch landed.
  The store empties when the signed-in user changes. It subscribes to the auth store
  rather than being reset by it, which would have put finance code in the first load.
- **FIN2-20 (MED): the dues, request and budget lists stopped at 100 rows** with
  nothing to say so, and the request search searched only those. They now ask for up
  to the API's 1000 (see Open).
- **FIN2-21 (MED): quick filter or fiscal-year switches showed one filter's rows or
  dues totals under another.** Each list keeps only its newest answer, and a failure
  empties it.
- **FIN2-22 (LOW): Mark Ordered, Mark Received and Cancel on a purchase request, and
  Cancel and Void on a check, could each be sent twice.** They run through the page's
  submit guard.
- **FIN2-23 (LOW): failed loads showed "create your first…" empty states** beside the
  error, including a Create Fiscal Year button. Those are now suppressed on error.
- **FIN2-24 (LOW): the dashboard linked every viewer to Settings, QuickBooks Export
  and Approval Chains**, which open Access Denied without `finance.manage` or
  `finance.configure_approvals`. Those links now follow the grants.

### Open (recorded here only)

- The Budgets page sums its own list for the four total cards, while the dashboard
  uses `get_budget_summary` (pitfall 29). They disagree past the list limit.
  `fetchBudgetSummary` exists and no page calls it.
- The lists still have no real paging. FIN2-20 raised the cap to 1000; paging changes
  the response shape.
- Expense line dates are stored two ways: the report form sends a bare date, while
  the line dialog and reimbursement claim send local noon. West of UTC, an edited line
  shows the previous day.
- The expense form's amount box erases a leading "0" and rounds a third decimal
  instead of refusing it.
- `get_budget_summary`'s `percent_used` is spent ÷ budgeted where other screens use
  (spent + committed) ÷ budgeted, and its `category_breakdown` is always empty. No
  screen renders either today.
- A requester can set `actual_amount` on a draft, and it then shows in open items.
  Mark Paid does not trust it.
- `approve_step` and `cancel_purchase_request` take their locks in opposite orders, a
  possible deadlock (not reproduced).

### Verified good ✅ (this pass)

- `_mutate_budget` is org-scoped, locked and holds the ceiling.
- Purchase, expense and check requests encumber, spend and release in single locked
  changes, and reverse on cancel, void and denial.
- Budget amounts and amendments refuse a figure below spent plus committed, and any
  change in a locked year.
- Dues payments and the late-fee task are idempotent; overpayments go to donations;
  generation honours membership types.
- Money columns use Decimal throughout; exports go through `SafeCsvWriter`.
- The frontend wire casing is camelCase throughout and matches. Update payloads send
  nulls. Dues excess is computed in cents.

### Not read (scope, stated plainly)

These parts of `finance_service.py` were not read:

- amendment listings
- chain configuration
- approval emails and approval by token
- the pending-approvals queue
- route preview and step advance
- shared receipts
- cash advances
- most of the QuickBooks export internals

Also not read: most of `endpoints/finance.py`, `finance_budget_request_service`,
`restricted_funds`, `quickbooks_sync_service`, and these frontend pages: budget
requests, My Budgets, approval chain settings, QuickBooks, the check request form,
the advance panel and the report sub-pages.

### Completion gate (pass 6)

| Check                                                   | Result                                                                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `flake8` / `black` / `isort` (changed files)            | ✅ clean                                                                                                            |
| mypy ratchet                                            | ✅ 0 errors, matching the baseline                                                                                  |
| `check_endpoint_permissions.py --strict`                | ✅ 0 warnings                                                                                                       |
| new backend tests                                       | ✅ 4, each failed on the unfixed code                                                                               |
| finance backend tests                                   | ✅ 2,341 passed, 2 skipped                                                                                          |
| `npm run typecheck` / ESLint (changed files) / Prettier | ✅ clean                                                                                                            |
| finance frontend tests                                  | ✅ 903 passed in 73 files; 17 new tests (13 failed first, 4 are guards that held) and 3 changed, which failed first |

---

## Pass 5 (2026-10-25) — the update routes are clean; one waiver could overwrite another (1 fixed)

Lens for this pass: the update-payload contract (omit = keep, `null` = clear, a value =
set) driven through the real handlers, the method B18 and B19 used. A test reads each
`PUT` route's request and response schemas from the application's own OpenAPI document,
builds a row from the model, and sends `null` for every field the request schema
accepts. A field must be **refused** (exactly 400 or 422, value unchanged, row still
readable) when its column is NOT NULL or its response field cannot hold `None`, and must
**clear** otherwise. Twelve routes: fiscal years, budget categories, budgets, budget
requests, approval chains and their steps, purchase requests, expense reports and their
line items, check requests, dues schedules and export mappings. 99 tests (12 baseline, 37
refused, 50 cleared); **all pass**, so this module needs no change under the lens.

Two things the first run taught, worth keeping for the next module that uses it. Finance
request and response schemas are camelCase (`alias_generator=to_camel`), so the harness
built for snake_case modules matched one body field in three and produced 28 cases that
all passed; it now maps each wire name to its column, which gives the 87 null cases. A
harness that goes green on a mismatch of that kind has tested nothing, so check how many
cases it derived before trusting that it passed.

Not in the derived test, because their bodies are whole-object or action requests where a
null is the documented way to clear: `charge-access` (null inherits the parent's rule),
the three `functional-class` routes, `export/advance-accounts` and `export/dues-accounts`
(null or blank clears an account), and `PUT /dues/{id}`, which records a payment.

Also checked: all 136 finance endpoints carry an auth dependency (an AST scan found none
without `require_permission` or `get_current_user`), and every money state transition
(`approve_step`, `approve_by_token`, `mark_pr_paid`, `mark_expense_paid`, `issue_check`,
`record_dues_payment`, `void_check`, the submit paths) takes a row lock and checks status
before it writes. `waive_dues` was the exception, below.

### FIN2-2 — LOW/MED — waiving already-waived dues replaced the first waiver's record — ✅ FIXED

`waive_dues` set `status`, `waived_by`, `waived_at` and `waive_reason` without checking
the dues were not already waived, and without locking the row. A second `POST
/dues/{id}/waive`, from a stale tab, a direct client or a second officer, answered 200 and
overwrote who granted the waiver, when and why with the second caller's, and wrote a second
`finance.dues_waived` audit event for a change that did not happen. The UI only offers
Waive on dues that still owe money, so the app's own screen does not send it. **Fixed:**
the row is read `FOR UPDATE`, like the payment path it races with, and a repeat is refused
with 400 "These dues are already waived", which leaves the first record intact. To
re-record a waiver, reverse it first. Waiving dues that have payments on the ledger is
unchanged: the unwaive path is built for exactly that case.

### Not done

- **The harness is a third copy** of the one in `test_training_update_endpoints_integration.py`
  and `test_scheduling_update_endpoints_integration.py`, now alias-aware. It should move to
  a shared helper that all three import; that is a refactor of merged test code, so it was
  left alone.
- The other five checklist dimensions were not re-run beyond the scans above; passes 1–4
  stand, including the FIN-7 residuals recorded there.

**Completion gate (pass 5):** `flake8 app/ tests/` 0 · `black --check app/ tests/` clean ·
`isort` clean on the changed files · no frontend change · new
`test_finance_update_endpoints_integration.py` 99 pass, 0 selected under the unit job's
marker expression · `test_dues_payment_guards.py` 2 new tests, the repeat-waive one failing
before the fix · 1,618 tests selected by
`financ|budget|dues|fiscal|expense|purchase|check_request|money|approval|model_updates`
pass, 1 skipped (`test_finance_utc_backfill_migration.py`: the sandbox database has no time
zone tables loaded).

---

## Pass 4 (2026-08-09) — invariants re-verified, no code change

Re-verified this well-hardened money module: **FIN-4** disburse-side SoD
(`assert_different_person` on `mark_pr_paid`/`mark_expense_paid`/`issue_check`/
`waive_dues`, 6 refs), **FIN-5** `restrict_to_user` view scoping, and
`_validate_finance_fks` (13 refs — wired into the budget/PR/CR/expense create+update
paths) all hold; FIN2-1 enum validators intact; `finance_service.py` E712-free.
The known DiD gap (`get_approval_records`/`get_current_pending_step` unscoped)
stays re-confirmed **not live** — every call site passes an already-org-resolved
`entity_id`.

Open items at the time, both refactor-shaped: **FIN-7** (float→Decimal money math +
unbounded transaction export/pagination + overspend guard) and **FIN-N** (the
`ApprovalStepRecord` helpers stay unfiltered — verified not-live; threading `org_id`
through the critical money-approval path isn't worth the churn).

**Correction (security-review FIN-05 pass 4, 2026-09-08; itself corrected
same-day after Codex review on PR #2398 — see FIN-30):** FIN-7's export/
overspend items above are no longer open — re-verified against current
code, both already carry the fix this doc called for (bounded, streamed
export; `_mutate_budget` enforces the spend ceiling). The pagination item is
only _mostly_ closed: every list method the original finding named pushes
DB-level `.offset()`/`.limit()`, but `list_dues_payments` (`GET
/dues/{dues_id}/payments`) is also list-shaped and does not paginate — a
genuinely unbounded per-member payment ledger, left flagged rather than
fixed since paginating it changes the endpoint's response shape. See
`docs/module-audit/finance.md`'s FIN-7 entry for the full re-verification.
Besides that, only the assignee-level filter on `get_pending_approvals` (an
approver sees every org approver's actionable steps, not just steps
assigned to them specifically) remains a genuine, undecided behavior
question — there is no per-step assignee field to filter on today.

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — FIN-4 & FIN-5 now resolved; latent-500 fixed

Two of the module's standing flags were **closed earlier this session** via owner
decisions, and re-verified here:

- **FIN-4 — ✅ RESOLVED (person-based SoD).** The disburse-side self-service gap is
  closed: `mark_pr_paid`, `mark_expense_paid`, `issue_check`, and `waive_dues` now
  call `assert_different_person` (service 649/1288/1511/1649/1898), so the requester
  can't also disburse — the same person-based guard `approve_step` already used
  (owner decision 2026-08-09, chosen over minting a new `finance.disburse`
  permission). Automatic payment reconciliation stays exempt.
- **FIN-5 — ✅ RESOLVED.** `list_expense_reports`/`get_expense_report` take
  `restrict_to_user` (service 1345/1365); a plain `finance.view` holder sees only
  their own reimbursements, treasurers the full queue.

### FIN2-1 — LOW/MED — Approval/PR/dues/expense/export enum fields 500 on a bad value — ✅ FIXED

**What:** `applies_to`, `step_type`, `approver_type` (approval chains/steps),
`frequency` (dues), `expense_type` (line items), `mapping_type` (QB export), and
`priority` (purchase requests) — **13 fields across 8 request schemas** — map to
strict MySQL ENUM columns but were typed as free `str` with **no `field_validator`**
and stored raw, so an out-of-set value 500'd at MySQL. The B1 class, in the money
module.

**Fix (input-validation only — no money math touched):** a shared `_enum_check`
helper + `@field_validator`s on all 8 request classes, each deriving its set from the
model enum (`ApprovalEntityType`/`ApprovalStepType`/`ApproverType`/`DuesFrequency`/
`ExpenseType`/`ExportMappingType`/`PurchaseRequestPriority`), → 422. Amounts and the
FIN-7 float→Decimal item are untouched. Request-only, so responses are unchanged.
**8 tests added.** (E712 was already swept in pass 2; `finance_service.py` stays
E712-free.)

### Still flagged (unchanged)

- **FIN-7 residual** — float→Decimal money-math refactor, unbounded transaction
  export/pagination, overspend guard, org-wide pending-approvals queue.
- **FIN-N** — the `ApprovalStepRecord` helpers stay unfiltered (verified not-live;
  threading `org_id` through the critical money-approval path isn't worth the churn).

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · new enum tests **8 passed** + finance unit tests **32
passed** (DB-free; the `db_session` errors are the known no-MySQL fixture failures).

---

**Backend:** `endpoints/finance.py` (~1,370 L, 41 endpoints),
`services/finance_service.py` (~1,930 L)
**Frontend:** `modules/finance`
**Prior audit:** `docs/module-audit/finance.md` (iteration 20) — FIN-1 (CRITICAL
budget corruption), FIN-2, FIN-3 (dues PII), FIN-6 (dues idempotency) fixed; FIN-7
partly fixed; FIN-4 (disburse SoD), FIN-5 (view scoping) flagged.

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified this well-hardened module: FIN-1/2/3/6 closed; `_validate_finance_fks`
wired into the budget/PR/CR/expense create+update paths; org-scoped budget
write-helpers; `approve_step`'s `assert_different_person`; both ratio computations
guard their denominators (no divide-by-zero 500). The known DiD gap
(`get_approval_records`/`get_current_pending_step` unscoped) re-confirmed **not
live** (every call site passes an already-org-resolved `entity_id`). **1 fix.**

### FIN-8 — LOW — Dues-schedule create/update skipped the finance FK validator (XC-1) — ✅ FIXED

`_validate_finance_fks` guards budget/PR/CR/expense writes, but `create_dues_schedule`
and `update_dues_schedule` — the one create/update pair the "all 7 paths" claim
didn't cover — never called it, while `DuesScheduleCreate/Update` expose a client
`fiscal_year_id` splatted straight onto the row. Impact is bounded to a dangling
cross-tenant reference (`DuesScheduleResponse` exposes only the id, no eager-loaded
fiscal-year name; `generate_member_dues` reads only `amount`/`due_date`), so no
read-leak or money corruption today — but it's the exact FK the validator exists to
catch. **Fix:** call `_validate_finance_fks` at the top of `create_dues_schedule`
and after the not-found check in `update_dues_schedule` (the helper already
validates `fiscal_year_id` and no-ops on absent keys). 2 regression tests
(create + update reject a foreign fiscal year).

**Flagged (unchanged):** FIN-4 (disburse-side SoD — `issue_check`/`mark_pr_paid`/
`mark_expense_paid` need only `finance.manage`, no requester≠disburser check),
FIN-5 (view scoping), FIN-7 residual (float→Decimal money math). Also noted (LOW,
not fixed here): `PendingApprovalResponse.requester_name` is hardcoded `""` in
`_get_entity_info` — a cosmetic MS2-4 unpopulated-name, no security impact.
Cross-module FKs `station_id`/`apparatus_id`/`facility_id` on budget/PR are
consistently unvalidated on **both** create and update (SET NULL, no projection) —
pass-1's deliberate finance-FK-only scope, noted for a future cross-module batch.

---

## Scope

Tier B: the open items. Finance is one of the best-hardened modules — the
money-corruption and PII paths (FIN-1/2/3/6) are closed. The remaining findings
are genuinely product/behavior decisions or a verified-not-live defense-in-depth
item, so this pass **re-confirmed** the fixes, made a deliberate no-thread decision
on the not-live item, and applied one safe cleanup.

## Findings

### No new code-level security findings.

Re-confirmed present and correct:

- `_validate_finance_fks` is wired into every create/update path (PR, CR, expense
  report + line items, budget: lines 260/271/1171/1196/1369/1371/1406), so a
  foreign `budget_id`/`category_id`/`fiscal_year_id` fails closed — **FIN-1/FIN-2
  hold**. The three budget write-helpers still take and filter `org_id`.
- FIN-3 dues self-scoping (non-`finance.manage` callers confined to their own
  `user_id`) and FIN-6's `dues_payments` ledger + `_apply_payment_totals`
  (re-derived totals, `UniqueConstraint(member_dues_id, transaction_reference)`,
  WAIVED/EXEMPT refuse payment) hold.
- `approve_step` calls the shared `assert_different_person` guard (FIN-4's
  approval-chain half) and is org-scoped via the `ApprovalChain` join.

### FIN-N (Notes item) — LOW — `get_approval_records`/`get_current_pending_step` lack an org filter — 🚩 FLAGGED (verified not-live; deliberately not threaded)

These two helpers query `ApprovalStepRecord` by `entity_type`+`entity_id` with no
org filter. Re-verified **not live**: every one of the 7 call sites reaches them
with an `entity_id` that the caller already resolved through an org-scoped parent
fetch (approve/deny are org-scoped via the chain join; the money-movement callers
resolve the PR/CR/expense org-scoped first). Threading an `org_id` through
`get_approval_records`, `get_current_pending_step`, `_advance_notification_steps`,
`_check_all_steps_complete` and all 7 call sites would churn the **critical
money-approval path** for **zero live benefit** — the regression risk there
outweighs a redundant filter. Deliberately left flagged rather than threaded;
recorded as future defense-in-depth.

### FIN-4 / FIN-7 — 🚩 FLAGGED (unchanged, product/behavior decisions); FIN-5 ✅ RESOLVED

- **FIN-4** — no `finance.disburse` separation: one `finance.manage` holder can
  create a request _and_ mark it paid / issue the check / record-or-waive dues. The
  approval-chain step is SoD-guarded; the _disbursement_ actions are not. Needs a
  new treasury permission on roles. (In `KNOWN_LIMITATIONS.md`.)
- **FIN-5** — ✅ RESOLVED (owner decision, 2026-08-09). Reimbursement (expense
  report) lists/reads were readable by any `finance.view` holder. `list_expense_reports`
  and `get_expense_report` now take `restrict_to_user`: the endpoints pass the
  caller's id unless they hold `finance.manage`, so a plain `finance.view` holder
  sees only their own reimbursement submissions while treasurers keep the full org
  queue. Mutation callers pass no restriction (unchanged). Covered by
  `tests/test_read_permission_gates.py`.
- **FIN-7 residual** — float money math (module-wide Decimal refactor), unbounded
  transaction export + in-memory pagination (DoS surface, response-envelope
  change), no overspend/negative-balance guard, and `get_pending_approvals`
  returning the org-wide queue. All behavior/schema-change or large refactors,
  deferred per the original triage.

## Cleanup applied

Swept the 2 `== True  # noqa: E712` suppressions in `finance_service.py` to
`.is_(True)` (Pitfall #10). Behavior-neutral.

## Verified good ✅

- All 41 endpoints `require_permission`-gated; approval-step IDOR closed (chain
  join + `str(current_user.id)` approver); by-id reads/updates/deletes org-scoped;
  terminal money-movement status-guarded; errors sanitized via `safe_error_detail`.

## Documentation

`docs/module-audit/finance.md` Notes updated (the ApprovalStepRecord item now
carries the deliberate no-thread rationale). FIN-4/5 already mirrored in
`KNOWN_LIMITATIONS.md`.

## Future development

1. **FIN-4** — `finance.disburse` treasury permission.
2. **FIN-7** — float→Decimal; bounded export/pagination; overspend guard.
3. **FIN-N** — org-filter the approval-record helpers if the approval path is
   refactored to carry `org_id` (not worth a standalone churn).

## Completion gate

| Check              | Result                                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flake8` (service) | ✅ 0 violations                                                                                                                                                                                                    |
| `black --check`    | ✅ unchanged                                                                                                                                                                                                       |
| `tsc --noEmit`     | ✅ n/a — no frontend change                                                                                                                                                                                        |
| backend tests      | ✅ `test_finance` + `test_dues_payment_guards`: **19 passed** (the pure unit tests — allocation, `_apply_payment_totals`); 30 DB-fixture errors (no MySQL), unchanged from baseline. E712 change behavior-neutral. |
