# Finance Module

> **Status**: All six phases below are **implemented** — foundation and budget tracking, approval chains, purchase requests, expense reports and check requests, dues and assessments, and the dashboard (`GET /finance/dashboard`), reports (`/finance/reports/*`) and QuickBooks export (`/finance/export/*`). What is still planned is marked _(planned)_ where it appears: three reports and the IIF export format. The phase headings record the order the module was built in.
>
> **Availability**: Controlled per organization at runtime via the organization's settings (`enabled_modules`), configured in Organization/Admin Settings. Finance is off by default; while it is off, the API refuses its requests with a 403.
>
> **Permissions**: `finance.request`, `finance.view`, `finance.manage`, `finance.approve`, `finance.configure_approvals`

## Who may do what with a request _(2026-10-07)_

`finance.request` is seeded to **every member** through the `member` position, which every
member holds (migration `7db20aa49329` carries it to departments onboarded
earlier). It is deliberately not a rank default: a rank's grants resolve at
runtime and cannot be withdrawn, while a department that does not want members
raising requests can remove it from the Member position. It is the requester's side of purchase
requests, expense reports and check requests, and it is confined to the
caller's own records: the endpoints scope reads to `requested_by` /
`submitted_by` and refuse another member's record with **404**, exactly as for
an id that does not exist.

| Action                                                                                                       | Gate                                                  | Scope without `finance.manage`                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| List / read purchase and check requests                                                                      | `finance.request`, `finance.view` or `finance.manage` | own only, unless the caller holds `finance.view`                                                                                                                                           |
| List / read expense reports                                                                                  | `finance.request`, `finance.view` or `finance.manage` | own only — including for `finance.view` (FIN-5)                                                                                                                                            |
| Create, edit (draft / submitted), submit; add an expense line                                                | `finance.request` or `finance.manage`                 | own only; `finance.view` alone cannot write                                                                                                                                                |
| Edit or remove an expense line — `PUT` / `DELETE /expense-reports/{id}/items/{item}` _(2026-10-23)_          | `finance.request` or `finance.manage`                 | own only, and only while the report is a **draft** (for `finance.manage` too); the report is locked against a concurrent submission                                                        |
| Cancel a purchase request, expense report or check request — `POST …/{id}/cancel`                            | `finance.request` or `finance.manage`                 | own **draft** only ("withdraw") — a submitted one has approval steps; the office cancels it until it is paid, issued, denied or already cancelled                                          |
| Mark ordered / received / paid, mark an expense paid, issue / void                                           | `finance.manage`                                      | —                                                                                                                                                                                          |
| Attach a receipt — `POST /purchase-requests/{id}/receipt`, `POST /expense-reports/{id}/items/{item}/receipt` | `finance.request` or `finance.manage`                 | own only; a purchase request until paid, an expense line while the report is a draft or submitted. `finance.manage`: until denied or cancelled. Replacing a receipt keeps the earlier file |
| Open a receipt — `GET` on the same paths                                                                     | `finance.request`, `finance.view` or `finance.manage` | whoever may read the record. The file is a document under **Finance > Receipts**, a folder only finance rights open                                                                        |
| `GET /finance/budgets/options?fiscal_year_id=` — id, label, amount left                                      | `finance.request`, `finance.view` or `finance.manage` | org-scoped; the label is the category, plus the station when set, numbered if two still read the same                                                                                      |
| `GET /finance/fiscal-years/options` — active and draft years: id, name, status                               | `finance.request`, `finance.view` or `finance.manage` | org-scoped                                                                                                                                                                                 |
| Budgets, budget summary, fiscal-year list, dashboard, dues                                                   | unchanged (`finance.view` and up)                     | —                                                                                                                                                                                          |

Approval chains, separation of duties and the named-approver enforcement are
unchanged: a member's request goes through the same chain as anyone else's, and
nobody approves or pays their own. `tests/test_finance_member_requests.py` pins
all of the above over HTTP.

## Budget-line owners, stations, and the Create/Edit Budget screen _(2026-10-08)_

**Ownership is by position.** A budget line (`budgets.owner_position_id`) and
a budget category (`budget_categories.owner_position_id`) may each name a
position; both are nullable, `ON DELETE SET NULL`, and added by migration
`1be4fbbc235d`. The rule, defined once in
`backend/app/services/finance_budget_ownership.py`:

| Line's own owner | Category's owner | Effective owner   | `ownerInherited` |
| ---------------- | ---------------- | ----------------- | ---------------- |
| set              | any              | the line's        | `false`          |
| none             | set              | the category's    | `true`           |
| none             | none             | none ("No owner") | `false`          |

A member owns a line when they hold its effective owner position — org-scoped
at every join, active members only, and **in every fiscal year**, closed ones
included (`owned_budgets_query`, `owned_budget_ids`, `user_owns_budget`). Owning
a line grants no write: only `finance.manage` sets amounts, owners and stations.
What an owner may _see_ of their lines is described under
[My Budgets](#my-budgets-the-owners-view-and-the-transaction-list-2026-10-08).

**API** (camelCase both ways; request schemas use `_REQUEST_CONFIG`):

- `POST /finance/budgets` (`finance.manage`) — `fiscalYearId`, `categoryId`,
  `amountBudgeted`, optional `notes`, `stationId`, `ownerPositionId`. A
  **closed** fiscal year is refused with 400 "This fiscal year is closed…";
  draft and active years take lines.
- `PUT /finance/budgets/{id}` (`finance.manage`) — `amountBudgeted`, `notes`,
  `stationId`, `ownerPositionId`. Omitted leaves a field alone and `null`
  clears it; a cleared owner falls back to the category's. An update does not
  move a line to another fiscal year or category. Lowering the amount below
  spent + encumbered is 409 _Insufficient available budget_.
- `GET /finance/budgets[?station_id=]` (`finance.view`) and
  `GET /finance/budgets/{id}` (`finance.view` or the line's owner) — each row adds `stationId`, `stationName`,
  `ownerPositionId`, `ownerPositionName`, `effectiveOwnerPositionId`,
  `effectiveOwnerPositionName` and `ownerInherited`, from one org-scoped join
  rather than a query per row.
- `POST`/`PUT /finance/budget-categories` (`finance.manage`) — optional
  `ownerPositionId` with the same omit / null semantics; responses add
  `ownerPositionId` and `ownerPositionName`.
- `GET /finance/position-options` (`finance.manage`) — the org's positions as
  `{id, name}`. Not `/roles`, whose grants a Treasurer may not hold.
- `GET /finance/station-options` (`finance.manage`) — the org's unarchived
  facilities as `{id, name}`. The name is the one
  `GET /finance/budgets/options` puts in a line's label.

A station or owner position from another department is refused with 400
(`assert_in_org`, CLAUDE.md pitfall #14c). Nothing enforces one line per fiscal
year, category and station: two lines for the same pair are permitted, as the
training guide says, and the options endpoint numbers them apart.

**Screens.** _Finance › Budgets_ gains **Add budget line** (manage only), a
**Station** filter, and **Station** and **Owner** columns ("Training Officer
(from category)" when inherited). The budget detail page shows station and
owner and offers **Edit** to a manager; both open `BudgetFormDialog`.
_Finance Administration › Settings_ gives each category an owner-position picker on create and
a new edit dialog.

## Budget amendments _(2026-10-08)_

When leadership approves extra money for a budget line, the Treasurer records it
as an **amendment** rather than editing the amount: each one is a logged
increase carrying the amount added (> 0), a reason, who approved it (free text,
e.g. "Board vote 10/7"), the approval date (not in the future, on the
department's calendar via `resolve_org_today`), who entered it and when. Table
`budget_amendments`, migration `ca564ba5a9ad`, model `BudgetAmendment`.

**Original vs current.** `budgets.amount_budgeted` stays the live ceiling the
spend checks enforce, so they did not change. Adding an amendment, in one
transaction, locks the line (`SELECT … FOR UPDATE`, the same locking read
`update_budget` uses — CLAUDE.md pitfall #27), checks the year is not locked,
inserts the amendment and raises `amount_budgeted` by its amount. The
**original** budget is computed, never stored: `amount_budgeted` minus the sum
of the line's amendments (`FinanceService._budget_row`). A direct edit of the
amount therefore moves the original by the same amount.

**Fiscal years.** Allowed in draft, active and closed years; refused in a
**locked** one (400 "This fiscal year is locked…"). Locking also freezes a plain
`PUT /finance/budgets/{id}` that _changes_ `amountBudgeted` (same 400). Sending
the unchanged amount, or `notes`, `stationId` and `ownerPositionId`, still
saves: those describe the line and move no money, so they stay editable. The
lock flag is read under a share lock, so neither path slips in beside a
`lock_fiscal_year` that is landing.

A request refused earlier for lack of funds is **not** reprocessed and no email
goes out; the member resubmits (owner decision). Amendments cannot be edited or
deleted — they are the record of what was approved. A mistaken one is corrected
by a reversing entry (below).

**API** (camelCase both ways):

- `POST /finance/budgets/{id}/amendments` (`finance.manage`) — `amount`
  (2 dp, at most the column's 9,999,999,999.99), `reason` (≤ 2000), `approvedBy`
  (≤ 200), `approvedOn` (date). Blank text and a non-positive amount are 422; a
  future date, a locked year, or a total past the column's limit are 400; a
  line in another department is 404. Returns `{amendment, budget}` (201).
  Audited as `finance.budget_amended`.
- `GET /finance/budgets/{id}/amendments` (`finance.view` or the line's owner,
  the line's own gate) — newest first, each with `enteredByName`. Another department's line is 404.
- Every budget response, list and detail, adds `originalAmount`,
  `amendmentsTotal` and `amendmentCount`, from one grouped subquery joined into
  the existing query rather than a query per row.

**Screens.** The budget detail page shows **Original budget**, **Current
budget** and **Amendments: +$X (n)** once a line has been amended, lists the
amendments (approval date, amount, approved by, reason, who entered it and
when), and offers **Add amendment** to a manager unless the year is locked
(`AmendmentDialog`). The Budgets list marks an amended line "(amended)". In a
locked year the Edit dialog shows the amount read-only with "This fiscal year
is locked." and leaves it out of the save.

### Reversing a mistaken amendment _(2026-10-09)_

A mistaken amendment is corrected by a **reversing entry**, never by editing or
deleting it (owner decision, 2026-10-09). The reversal is another
`budget_amendments` row: its `amount` is negative — the whole original, or
since 2026-11-01 any part of it (below) — and `reverses_amendment_id` names
the original (nullable FK to
`budget_amendments.id`, `ON DELETE SET NULL`, with a UNIQUE key — migration
`c62a98b47406`). It carries its own reason, approver, approval date and
entering member; the original row is untouched.

**Arithmetic.** Recording one lowers `amount_budgeted` by the amount. The
original budget stays `amount_budgeted − Σ amount` over every row, reversals
included, so it does not move. `amendmentsTotal` is the net sum (never negative:
each positive amendment is reversed at most once, for exactly its amount), and
`amendmentCount` counts both rows (`amendmentsTotal` stays non-negative with
partial reversals too: a reversal never exceeds its amendment) — an
amended-then-reversed line still shows
the Original / Current tiles, and the list explains the zero.

**Rules** (`FinanceService.reverse_budget_amendment`):

- **partial reversals** _(owner decision, 2026-11-01)_ — the body's optional
  `amount` (> 0, two places) is how much to take back, up to the whole
  amendment; more is **400** "A reversal can take back at most the
  amendment's $X.". Left out, the whole amendment is reversed, as before.
  $2,500 entered for $250 is one reversal of $2,250. What is left of the
  amendment stays and still counts;
- an amendment is reversed **once**, whole or in part — a second attempt is
  **409** "This amendment has already been reversed.";
- a reversal is never reversed — **400**; to restore the money, record a new
  amendment. A negative row whose link a downgrade dropped still counts as a
  reversal;
- the amendment must be on that line, in the caller's department — otherwise
  **404** ("Amendment not found" / "Budget not found");
- refused in a **locked** year (400, the amendments' message); allowed in draft,
  active and closed years;
- refused with **409** "Insufficient available budget" when the lower budget
  would fall below spent + committed;
- the approval date may not be in the future on the department's calendar (400);
  blank reason or approver is 422.

One transaction, locks in `add_budget_amendment`'s order: the line
(`SELECT … FOR UPDATE`, pitfall #27), then the amendment, then a **locking**
read for an existing reversal — a plain read would answer from the snapshot
taken before the line's lock was granted. The UNIQUE key stands behind that
check (mapped to the same 409).

**API** (camelCase both ways):

- `POST /finance/budgets/{id}/amendments/{amendmentId}/reverse`
  (`finance.manage`) — `reason` (≤ 2000), `approvedBy` (≤ 200), `approvedOn`,
  and optionally `amount` (the part to reverse; whole if left out).
  Returns `{amendment, budget}` (201), `amendment` being the reversal. Audited
  as `finance.budget_amendment_reversed` with `budget_id`, `amendment_id` (the
  reversal), `reversed_amendment_id`, `amount` (negative), `approved_by` and
  `approved_on`.
- `GET /finance/budgets/{id}/amendments` rows gain `isReversal`,
  `reversesAmendmentId`, and — on a reversed amendment —
  `reversedByAmendmentId`, `reversedAt` (when the reversal was entered) and
  `reversedByName` (who entered it), from one more in-org self-join. Existing
  fields are unchanged. Since 2026-11-01 a reversed amendment also carries
  `reversedAmount` (what its reversal takes back), and every row
  `reversesAmendmentRef` (see "Second-officer confirmation").

**Screen.** In the Amendments list a manager gets **Reverse** on a confirmed
amendment that is neither a reversal nor already reversed, unless the year is
locked; an
owner sees the list but no button. `ReverseAmendmentDialog` says "This lowers
the current budget by $X. The original amendment stays on record." (prefixed
"Once a second officer confirms it," since 2026-10-09, below), takes **Amount
to reverse** (since 2026-11-01: the whole amendment by default; a smaller
figure makes the text say how much of the amendment stays, and the whole is
sent as no amount), Reason, Approved by and Approval date (today by default),
and confirms with **Record reversal**, after which the page re-reads
the line and the list. A reversal reads "−$X · Reverses the {date} amendment of
+$Y"; a reversed amendment's amount is struck through, with "Reversed {date} by
{name}". A part-reversed one is **not** struck through — what is left still
counts — and reads "Reduced by $X on {date} by {name}".

### Second-officer confirmation _(2026-10-09)_

Owner decision, 2026-10-09: an amendment, or a reversal, is entered **pending**
and moves no money until a second officer confirms it. The confirmer holds
`finance.budget_review` or `finance.manage` and is **not** whoever entered it
(`assert_different_person`, the same separation-of-duties check the approval
steps use — 400). Migration `0a55dae43a0a` adds to `budget_amendments`:
`status` (`pending` / `confirmed` / `rejected`, `BudgetAmendmentStatus`;
server default `confirmed`, so every row that existed before the upgrade, which
had already moved the budget, stays confirmed), `decided_by` (FK users,
`ON DELETE SET NULL`), `decided_at` and `decision_note`.

**What changed from the sections above.** Entering an amendment or a reversal
no longer touches `amount_budgeted`; confirming it does, under the same locks
(the line `FOR UPDATE`, then the amendment). `originalAmount`,
`amendmentsTotal` and `amendmentCount` count **confirmed** rows only, and every
budget response adds `pendingAmendmentCount`. Only a confirmed amendment is
reversed; a pending reversal holds its target (a second reversal is 409) until
it is rejected, which clears its `reverses_amendment_id` so the target can be
reversed again — the audit event `finance.budget_amendment_rejected` keeps
`reversed_amendment_id`.

**Confirming** (`FinanceService.confirm_budget_amendment`) re-checks what entry
checked, because the year and the line may have moved since: a locked year is
400, a total past the column's limit is 400, and a negative amount that would
leave spent + committed uncovered is 409 "Insufficient available budget". An
amendment already decided is **409** ("That amendment has already been
confirmed or rejected. Refresh to see where it stands."). **Rejecting** requires a note (≤ 2000, not blank —
422); whoever entered it may reject (withdraw) their own.

**The amount freezes once the budget goes before the board.** A direct
`PUT /finance/budgets/{id}` that changes `amountBudgeted` is 400 ("Once a
budget goes before the board, a line's amount changes only through an
amendment, which another officer confirms.") when the year is active or
closing, or a draft at `board_review` or `adopted`; a draft taking requests or
in leadership review still takes it. Every budget response reports this as
`amountEditable`. A new line in such a year is created at zero only (400
otherwise); its amount then comes by amendment. Owner, station and notes stay
editable throughout. This closes the gap where the Treasurer's line edit could
change an adopted draft.

**Year-end.** A pending amendment holds the year open: `GET
/fiscal-years/{id}/open-items` lists it as kind `budget_amendment` (its
`entityId` is the **line**, "Amendment to {category}"), and the lock is refused
until each one is confirmed or rejected.

**API** (camelCase both ways; another department's line or amendment is 404):

- `POST /finance/budgets/{id}/amendments/{amendmentId}/confirm`
  (`finance.budget_review` or `finance.manage`) — no body. Returns
  `{amendment, budget}` (200). Audited as `finance.budget_amendment_confirmed`.
- `POST /finance/budgets/{id}/amendments/{amendmentId}/reject` (same gate) —
  `{note}`. Returns `{amendment, budget}` (200). Audited as
  `finance.budget_amendment_rejected`.
- Amendment rows add `status`, `decidedBy`, `decidedByName`, `decidedAt`,
  `decisionNote`, and on a reversed amendment `reversalStatus`.

**Screens.** The line's page marks a pending amendment **Pending
confirmation**, says above the figures how many are awaiting confirmation and
that the figures exclude them, and offers **Confirm** (through the app's
confirmation dialog, stating what it raises or lowers) and **Reject** (a
reason, `PromptDialog`) to a reviewer or manager while the year is unlocked —
Confirm is hidden on the viewer's own entry, where Reject reads **Withdraw**. A
confirmed row reads "Confirmed {date} by {name}"; a rejected one is struck
through with "Rejected {date} by {name}: {reason}"; an amendment whose reversal
is pending reads "Reversal entered {date} by {name}, awaiting confirmation" and
is not struck through. The Edit dialog shows the amount read-only when
`amountEditable` is false, and the lock dialog links a pending amendment to its
line.

### Who is told an amendment is waiting, and the pending queue _(2026-11-06)_

Owner decisions of 2026-11-01 ("Email + pending queue", "Keep a display-only
link"); `app/services/finance_budget_change_notifications.py`.

**The email.** Entering an amendment or a reversal emails every active member
who may confirm it — a `finance.budget_review` or `finance.manage` holder,
wildcards and legacy aliases counted as at the confirm endpoint — other than
whoever entered it, inside the department only. Subject `Budget amendment to
confirm: {line} (+$X)` or `Budget reversal to confirm: {line} (-$X)`; the body
names who entered it, what it raises or lowers once confirmed, the approval and
the reason (escaped), and links to the queue. Email only, under the optional
**Finance duties** kind (`finance_duties`): no text, no bell entry (pitfall
#18). A failed send is logged and never fails the entry. **Idempotent:** each
send is an email-channel `NotificationLog` row (category
`budget_amendment_pending`, metadata `{amendment_id}`), and a member already
recorded for that amendment is not sent it again; a decided amendment sends
nothing.

**The queue.** `GET /finance/budget-amendments/pending` (`finance.budget_review`
or `finance.manage`, the confirm gate) lists every pending amendment and
reversal across the department's lines, oldest first: the amendment row plus
`categoryName`, `stationName`, `fiscalYearId`, `fiscalYearName`, `yearLocked`,
and on a reversal `reversedAmendmentAmount` and `reversedAmendmentApprovedOn`.
Every join is in-org. **Finance Administration › Budgets › Amendments**
(`/finance/budget-amendments`, `PendingAmendmentsPage`, in
Finance Administration for the same two permissions) shows them with a link to each line,
and offers **Confirm** and **Reject** on the row — a reviewer holding only
`finance.budget_review` cannot open the line, so the queue is where they act.
Confirm is hidden on the viewer's own entry, where Reject reads **Withdraw**; a
locked year's row offers neither and says why.

**The display-only link.** `budget_amendments.reverses_amendment_ref`
(migration `0961ffc2cdf1`, nullable `VARCHAR(36)`, no foreign or unique key) is
written with every reversal and never cleared. Rejecting a reversal still
clears `reverses_amendment_id` so its unique key frees the amendment; the
reference stays, so the rejected row reads "Would have reversed the {date}
amendment of +$Y", and `finance.budget_amendment_rejected`'s
`reversed_amendment_id` is now read from it. Rows list it as
`reversesAmendmentRef`. Nothing that moves money reads it. The migration filled
it for existing reversals: from `reverses_amendment_id` where that still
stands, and for reversals already rejected from the audit log's
`finance.budget_amendment_reversed` / `finance.budget_amendment_rejected`
events — only where the named amendment is on the same line.

## My Budgets: the owner's view, and the transaction list _(2026-10-08)_

**Who reads a line.** `GET /finance/budgets/{id}`, `…/amendments` and
`…/transactions` admit `finance.view` **or** the line's owner — the member who
holds its effective owner position (`user_owns_budget`; the rule is
`finance_budget_ownership.py` and nothing re-derives it). One body helper,
`_authorize_budget_view` in `endpoints/finance.py`, applies it to all three, and
`scripts/check_endpoint_permissions.py` knows it as a body authorizer (as with
the scheduling module's shift-officer check), so the docstrings' "finance.view"
is checked against it. Anyone else — a member who owns nothing, the category's
owner on a line whose own owner overrides it, a member whose account is no
longer active, and every other department — gets **404**, the same answer #2991
gives for another member's request, so a line id is no existence oracle.
Ownership opens **reads only**: `PUT /finance/budgets/{id}`,
`POST …/amendments` and `POST …/amendments/{id}/reverse` stay `finance.manage`
(403 to an owner), and the org-wide
`GET /finance/budgets` list stays `finance.view`. Access only widened, for
owners; nothing existing callers could do changed, so there is no
`UPGRADING.md` entry.

**API** (camelCase):

- `GET /finance/my-budgets[?fiscal_year_id=]` (any signed-in member) — the
  caller's lines in every fiscal year, newest year first
  (`owned_budgets_query`), empty — not 403 — for a member who owns nothing.
  Each row is the budget detail row plus `amountRemaining` (budget − spent −
  encumbered) and `percentUsed` (spent + encumbered over the current budget, one
  decimal). Budget rows everywhere now also carry `categoryName`,
  `fiscalYearName` and `fiscalYearStatus`, so a reader without the category and
  fiscal-year lists can label a line.
- `GET /finance/my-budgets/summary` (any signed-in member) — `{ownsAny}`, one
  `LIMIT 1` probe (`user_owns_any_budget`). The navigation asks it once per
  signed-in member (`useOwnsBudgets`) rather than on every page, and adding a
  field to the auth payload instead would have put a finance query into every
  sign-in and refresh. An owner assigned mid-session sees the entry after a
  reload, or at once on opening `/finance/my-budgets`.
- `GET /finance/budgets/{id}/transactions?limit=&offset=` (`finance.view` or the
  owner; `limit` 1–100, default 25) — `{items, total, limit, offset}`, newest
  first. Each item: `kind` (`purchase_request` / `check_request` /
  `expense_report`), `entityId`, `number` (PR-/CK-/ER-), `description`,
  `counterparty` (vendor, payee or merchant), `requesterName`, `status`,
  `amount`, `effect` and `occurredAt`. No payee address, check number or
  payment method.

**What the transaction list counts.** Exactly what `_mutate_budget` counted
against the line, from the same `budget_id` its callers pass, so the listed
`spent` rows add up to `amountSpent` and the `encumbered` rows to
`amountEncumbered`:

| Record                       | Status listed                 | Effect                                         | Date        |
| ---------------------------- | ----------------------------- | ---------------------------------------------- | ----------- |
| Purchase request             | approved / ordered / received | `encumbered`, the estimate                     | approved at |
| Purchase request             | paid                          | `spent`, the amount paid (else the estimate)   | paid at     |
| Check request                | issued                        | `spent`                                        | check date  |
| Check request                | voided                        | `none` — reversed by `void_check`, shown so    | check date  |
| Expense report **line item** | report approved, committed    | `encumbered`, the item's amount (2026-11-06)   | approved at |
| Expense report **line item** | report paid                   | `spent`, the item's amount, on the item's line | paid at     |

Excluded because they never moved the totals: drafts, submitted, pending,
denied and cancelled records (a request cancelled after approval had its
encumbrance released). The only way the sum can differ from the stored totals
is `_mutate_budget`'s floor at zero clipping a release larger than the balance.

**Screens.** _Finance › My Budgets_ (`/finance/my-budgets`, any signed-in
member, Finance module on) groups the caller's lines by fiscal year — the
current year, then drafts, then closed years — each card naming the category
and station, the owner ("… (from category)" when inherited), the current
budget (and the original once amended), **Spent**, **Committed** (the
encumbered amount), **Remaining** and a progress bar, linking to the line. With
no lines it explains that a line appears once the Treasurer makes the member's
position its owner. The Finance navigation offers **My Budgets** to anyone who
owns a line — a Treasurer included — and to nobody who would find it empty.
`/finance/budgets/:id` now needs only a session (the API decides) and loads the
line by id instead of finding it in the budget list, which an owner cannot
fetch; for an owner it is read-only (no Edit, no Add amendment, no Reverse) and links back
to My Budgets. Its **Transaction History** is the paginated list above; a row
links to its request only for a viewer who may open it (`finance.view` for
purchase and check requests, `finance.manage` for expense reports). The detail
page now labels encumbered money **Committed**.

## Next-year planning: start from last year, the request deadline, and budget requests _(2026-10-08)_

Next year's budget is built in a **draft** fiscal year. The Treasurer
(`finance.manage`) seeds it from this year, sets a deadline, and each line's
owner — the member holding its owner position, the line's own else its
category's (`finance_budget_ownership.py`, the one definition, pitfall #29) —
proposes an amount. The Treasurer approves it as asked, adjusts it with a note,
or declines it (owner decisions, 2026-10-08). Owners already see previous years
on My Budgets. Step 3a was the API and the Treasurer's two settings controls;
step 3b added the owners' request screen, the Treasurer's review screen and the
emails (see [Screens (3b)](#screens-3b) and
[Budget request emails](#budget-request-emails) below). The code is
`app/services/finance_budget_request_service.py` and
`app/services/finance_budget_request_notifications.py`; the schema change is
revision `9effb8790488` (`fiscal_years.request_deadline`, `budget_requests`).
Step 3b needed no schema change.

**Start from last year** — `POST /finance/fiscal-years/{draftId}/start-from/{sourceId}`
(`finance.manage`) → `{created, skipped}`. Only into a draft year that is not
locked; the source is any other year of the department (normally the active
one); another department's year is 404 either way. Each source line becomes a
draft line with the same category, station, notes and **own** owner position —
a category's owner is not copied onto the line, it keeps arriving through the
category — and `amountBudgeted` equal to the source line's **current** budget
(amendments included) as a starting point the Treasurer edits. Spent and
committed start at zero; amendments are not copied. A category + station that
already has a line in the draft is skipped, so a second run creates nothing.
The draft year's row is locked for the run, so two runs cannot both copy.
Audited as `finance.fiscal_year_started_from`.

**The request deadline** — `fiscal_years.request_deadline` (a date, nullable),
set or cleared (`null`) through the existing `PUT /finance/fiscal-years/{id}`
as `requestDeadline`, and only while the year is a draft (400 otherwise; an
unchanged value sent with another edit is not a change). It is a calendar day
on the department's calendar: requests stay open **through the end of that day
in the organization's timezone** (`resolve_org_today`). Every fiscal-year
response — the list, the detail, create/update/activate/lock and
`/fiscal-years/options` — carries `requestDeadline` and a computed
`requestsOpen`: the year is a draft, not locked, and either has no deadline or
today ≤ deadline. That one function (`requests_open`) is what the API enforces
with, so the flag and the refusal cannot disagree. Audited as
`finance.fiscal_year_request_deadline_set`.

**Budget requests** — table `budget_requests`. A request is for an existing
draft-year line (`budgetId`), or proposes a line that does not exist yet
(`categoryId`, optional `stationId`, and the `ownerPositionId` that will own it).
Amounts are `Numeric(12, 2)`, ≥ 0. A `draft` may have no `requestedAmount`
and no `justification` _(owner decision, 2026-11-11; migration
`0136dd6d4144` made both columns nullable)_. **Submit** refuses an unfinished
draft with a 422 naming each missing field (`BudgetRequestIncompleteError`,
`[{field, message}]`), and a `PUT` on a `submitted` request may not clear
either. The owner screen checks first and reopens the draft with the fields
flagged; the review screen shows a blank amount as _Not entered yet_ and
leaves it out of the totals.

| Status      | Who moves it there                          | From                    |
| ----------- | ------------------------------------------- | ----------------------- |
| `draft`     | create; **withdraw** (owner or Treasurer)   | — / `submitted`         |
| `submitted` | **submit** (owner or Treasurer)             | `draft`                 |
| `approved`  | **decide** `approve` — approved = requested | `submitted`, or decided |
| `adjusted`  | **decide** `adjust` — an amount and a note  | `submitted`, or decided |
| `declined`  | **decide** `decline` — a note, no amount    | `submitted`, or decided |

- **Who may make, edit, submit, withdraw or delete one.** For a line: a member
  who owns it (`user_owns_budget`). For a proposal: a member who holds the named
  position, in the department and active (`user_holds_position`). Anyone else
  is 403; `finance.manage` may act on anyone's behalf. Owners may change a
  request only while it is `draft` or `submitted` and while `requestsOpen`;
  after the deadline they get 400 _"The request deadline for {year} has
  passed."_ — the Treasurer is not held to the deadline. Delete is for drafts
  only (withdraw a submitted one first); a decided request stays as the record.
- **One live request per line.** A second request for the same line (or the
  same proposed category + station) that is not declined is 409; so is a
  proposal for a category + station that already has a draft-year line —
  request against that line instead. The check is a locking read behind the
  fiscal year's row lock (pitfall #27).
- **Deciding** (`finance.manage` only). `approve` and `adjust` write the
  approved amount into the draft-year line under the same locking read
  `update_budget` uses, refused (409) below what the line has already spent or
  committed; for a proposal the line is created first — its category, station
  and the proposal's position as the line's own owner — and linked
  (`budgetId`). A decision may be changed while the year is still a draft (the
  amount is written again); once the year is active or locked, no decision is
  made or changed. A draft request is not decided — it must be submitted
  (the Treasurer can submit it on the owner's behalf).
- **Who sees which.** `finance.manage` sees every request. Anyone else sees
  requests for lines they own, proposals for positions they hold, and requests
  they submitted; any other request, and every other department's, is 404.
- **Audit.** `finance.budget_request_created`, `…_submitted`, `…_decided`.

**API** (camelCase bodies and responses):

| Method & path                                             | Who                                                     | Notes                                                                                                                                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /finance/budget-requests?fiscal_year_id=&status=`    | any signed-in member, scoped as above                   | newest first; bad `status` is 400                                                                                                                                                     |
| `GET /finance/budget-requests/my-lines?fiscal_year_id=`   | any signed-in member                                    | `{fiscalYear, lines: [{budget, request, lastYear…}]}` — the owner screen's one call                                                                                                   |
| `GET /finance/budget-requests/{id}`                       | as the list                                             | 404 when not visible                                                                                                                                                                  |
| `POST /finance/budget-requests`                           | the line's owner / position holder, or `finance.manage` | creates a `draft`                                                                                                                                                                     |
| `PUT /finance/budget-requests/{id}`                       | owner while open, or `finance.manage`                   | `requestedAmount`, `justification`                                                                                                                                                    |
| `POST /finance/budget-requests/{id}/submit` · `/withdraw` | owner while open, or `finance.manage`                   |                                                                                                                                                                                       |
| `DELETE /finance/budget-requests/{id}`                    | owner while open, or `finance.manage`                   | drafts only                                                                                                                                                                           |
| `POST /finance/budget-requests/{id}/decide`               | `finance.manage`                                        | `{decision: approve\|adjust\|decline, approvedAmount?, decisionNote?}`; a request withdrawn or edited meanwhile is refused (400, "Only a submitted request can be decided.", FIN2-25) |

Each request row carries `lineLabel` ("Category · Station"), `isProposedLine`,
the owner position's id and name (the line's effective owner for a line
request), `requestedAmount`, `approvedAmount`, `status`, `justification`,
`decisionNote`, `submittedByName`/`submittedAt`, `decidedByName`/`decidedAt`,
and the comparison **`lastYearBudgeted` / `lastYearSpent`** (with
`lastYearFiscalYearName`): the **active** year's figures for the same category
and station — "this year", seen from the draft being planned — summed if the
active year has more than one such line, and null when it has none.
`my-lines` returns the draft-year lines the caller owns (`list_my_budgets`'s
rows), each with its live request (else its most recent declined one, else
null) and the same comparison, plus the year's `requestDeadline` and
`requestsOpen`.

**Design decisions taken for this step** (the owner may overrule any):

1. Start from last year copies only a line's **own** owner; inheritance from the
   category carries on through the category.
2. The carried-forward amount is the source line's **current** budget
   (amendments included), not its original.
3. Once a draft year is **activated or locked, decisions are final** — first
   decisions included; money in an active year changes through amendments.
4. **Declining an approved request leaves the line's amount as it is.** The
   Treasurer edits the draft line directly; the decision does not try to
   reconstruct what the line held before.
5. A proposal duplicating a category + station that already has a line is
   refused rather than merged into that line.
6. The Treasurer is not bound by the deadline, may create requests on an
   owner's behalf, and may make a proposal without naming a position (the new
   line then inherits its category's owner).
7. The deadline day is inclusive, and "today" is the department's.

**Screens (3a).** _Finance Administration › Settings_: a draft year's row shows _"Requests close
{date}"_ (or _"No request deadline"_) and a **Requests open / Requests closed**
badge, and below it **Start from last year** (choose the year, defaulting to
the active one, then **Copy lines**; a confirmation names both years; the toast
reads _"{n} lines copied, {m} already there"_) and **Request deadline** (a date,
**Save deadline**, **Clear deadline**, which sends `null`). Types and
`budgetRequestService` for the request API are in the finance module for 3b.
No new route.

**Upgrading.** A new nullable column and a new table; nothing existing changes
behaviour, so there is no `UPGRADING.md` entry. On an installation whose
finance tables were built by `create_all`, the migration adds both; on an empty
database it skips both and `create_all` builds them from the models.

### Screens (3b)

**Next year's budget** — `/finance/budget-requests`, any signed-in member,
Finance module on (the route needs only a session, like My Budgets: what is
the member's is the API's answer). One call, `my-lines`, plus the request list
for proposals. Picked over `/finance/my-budgets/next-year` because the screen
is about requests, it sits beside the API it drives, and the review screen
nests under it.

- A year picker when more than one draft year exists (otherwise the one).
- The deadline, prominently: _"Requests close {date}"_, _"No deadline set"_,
  or _"Requests are closed"_ with _"The deadline for {year} was {date}.
  Requests can be read but no longer changed."_ — from `requestsOpen` and
  `requestDeadline`, formatted with `formatCalendarDate`.
- A card per owned draft-year line: category · station, the owner position,
  **Budgeted {this year}** and **Spent {this year}** (the active year's
  figures, "No line" when it has none), **Requested**, **Approved** (or
  "Declined"), the status badge and the Treasurer's note. While requests are
  open: **Request an amount** (no request, or the last one was declined —
  **Request again**), **Submit** / **Edit** / **Delete draft** on a draft,
  **Edit** / **Withdraw** on a submitted one. Withdraw and Delete confirm
  first (`useConfirm`). Nothing is offered once requests close or the request
  is decided.
- **Propose a new line** (while open, and only for a member who holds a
  position): category, station (optional, "Department-wide"), and **For your
  position** — only the positions the member holds, from
  `GET /finance/budget-requests/proposal-options`. Proposals are listed under
  **New lines you proposed** with the same actions.
- Dialogs are `Modal` (no outside-click close), `form-*` controls. A create
  leaves a blank station out (`|| undefined`); an edit sends both fields it
  owns. Every action re-fetches the screen (pitfall #11); the API's refusal is
  the toast.
- The navigation's **Next year's budget** entry is offered to a member who owns
  a line in a draft year or has a request for one — `plansNextYear` on
  `GET /finance/my-budgets/summary` (two `LIMIT 1` probes, asked once per
  session alongside `ownsAny`).

**Budget requests (review)** — `/finance/budget-requests/review`,
`finance.manage` (the decide endpoint's gate). Linked from
Finance Administration for managers and from a draft year's row in Finance Settings
(**Review requests**).

- Year picker (draft years), the deadline and **Owners can still change
  requests** / **Closed to owners**, a status filter (default **Submitted**)
  whose options carry counts, and a count per status.
- A table (`rwd-table`, cards on a phone): budget line ("New line" for a
  proposal), owner position, submitted by and when, this year budgeted and
  spent, requested, approved, status. A totals row adds up what is shown:
  requested, this year budgeted, approved (summed in cents).
- **Review** (submitted) or **Change** (decided) opens the decision dialog: who
  asked for what and when, this year's figures, the justification, and
  **Approve as requested** / **Approve a different amount** (amount and note
  required) / **Decline** (note required). The API's refusal is shown in its
  own words; the list is fetched again after a decision. Drafts are listed but
  not decided (the API refuses).

**`GET /finance/budget-requests/proposal-options`** — authenticated, no
permission: `{positions, categories, stations}`, ids and names. Positions are
only those the caller holds (`held_positions_query`); categories are the
department's active ones and stations its unarchived facilities; all three are
empty for a caller holding no position, who could not propose anything.

### Budget request emails

All four are **email only** (pitfall #18: administrative notices, not in
`SmsAlert`; no bell entry, as nothing in Finance has one). Recipients are
resolved inside the department through the ownership resolver (pitfall #29),
active members only. A send that fails is logged and dropped — it never fails
the action. Two new optional email kinds, on by default, govern them
(`email_policy.py`): **Next year's budget requests** (`budget_requests`,
members) and **Treasurer duties** (`finance_duties`, officers).

| Trigger                                                   | Recipients                                                                                                 | Subject                                                                         | Kind              |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------- |
| A request is submitted                                    | Active `finance.manage` holders (wildcards count), not the submitter                                       | `Budget request to review: {line} ({amount})`                                   | `finance_duties`  |
| A request is approved / adjusted / declined               | The submitter and the active holders of the owning position (line's own, else category's), not the decider | `Budget request approved: {line}` · `… adjusted: {line}` · `… declined: {line}` | `budget_requests` |
| A deadline is set on a draft year while requests are open | Active holders of every position owning a line in that year, once each                                     | `Budget requests for {year} are open until {date}`                              | `budget_requests` |
| The deadline is changed (still open)                      | As above                                                                                                   | `Budget request deadline for {year} changed to {date}`                          | `budget_requests` |
| Scheduled: the department's reminder days (7 and 1 unset) | Those owners with at least one line in the year no request was submitted for                               | `Reminder: budget requests for {year} close {date}`                             | `budget_requests` |
| Leadership changes a request's amount _(2026-11-06)_      | The submitter and the active holders of the owning position, not the reviewer                              | `Leadership changed a budget request: {line} ({amount})`                        | `budget_requests` |

Clearing a deadline, saving the same date again, or setting one already past
sends nothing. The leadership-change email _(owner decision, 2026-11-01)_
carries the owner's amount before and after and leadership's note; saving the
amount the owner already had sends nothing, and it is idempotent through the
sent-log (category `budget_request_leadership_change`, keyed on the request,
the review time and the amount) — see
`app/services/finance_budget_change_notifications.py`. The decision email carries the approved amount and the note;
the submitted email carries this year's figures and the justification; all
link to the owner's or the review screen. User text is escaped.

**The reminder** is the `budget_request_reminders` scheduled task (daily, in
the in-process scheduler, so no operator action is needed; cron `10 8 * * *`
where an external scheduler is used), iterating departments through
`_for_each_org` so one department's failure is logged and the next still runs.
For each draft, unlocked year whose deadline is today or later it picks the
most urgent reminder whose window has begun — the 7-day one from seven days
before, the 1-day one from the day before — so a run missed while the server
was down still goes out on the next one. **Idempotency** is a sent-log: each
reminder and each requests-open email is recorded as an email-channel
`NotificationLog` row (categories `budget_request_reminder` /
`budget_request_window`, metadata naming the year, the deadline and the
offset). A member already recorded for that year, deadline and offset is not
sent it again, and a member sent the requests-open email inside a reminder's
window is not sent that reminder. Moving the deadline starts a fresh set.

**The schedule is the department's** _(owner decision 2026-11-01, built
2026-11-06)_. **Budget request reminders** on _Finance Administration › Settings_
(`GET`/`PUT /finance/settings/budget-request-reminders`, `finance.manage` to
change) sets the reminder days — up to five, 0 (the deadline day) to 60 —
and whether each reminder also puts an entry in the owner's notification
bell. They are stored as `budget_request_reminder_days` and
`budget_request_bell_notices` in the finance settings and read by
`budget_request_reminders_in` (`app/utils/finance_settings.py`), which both
the task and the screen use. Unset or malformed reads as 7 and 1, email only
— the schedule before the setting existed; an empty list sends none. The
bell entry goes with the email, never instead of it, and also reaches an
owner who muted the emails; it is recorded on the in-app channel with the
same key, so it too is sent once per year, deadline, day and member, and it
lapses the day after the deadline.

**The Treasurer is emailed when a year's start or close is due** _(owner
decision 2026-11-01, built 2026-11-06)_. The `fiscal_year_due_reminders`
scheduled task (daily, cron `15 8 * * *` where an external scheduler is used)
emails the active `finance.manage` holders, under **Treasurer duties**, when
an adopted, unlocked draft reaches its start date (`Subject: {year} can be
started`, naming the year still active if there is one) and when the active,
unlocked year passes its end date (`{year} has ended: begin its year-end
close`). `close_due` and `start_due` in
`app/services/finance_year_due_notifications.py` are the one definition —
the Fiscal Years banner's `closeDue` reads `close_due` too. Each email is
recorded in the sent-log (categories `fiscal_year_start_due` /
`fiscal_year_close_due`, keyed on the year and the date it fell due on), so a
Treasurer is emailed once per event; a moved date that passes again is a new
event. Nothing is started or closed automatically.

## Adopting the budget: planning stages, leadership review and the board _(2026-10-09)_

A draft year's budget now moves through stages before it is spent, matching the
department's process: line owners request, the Treasurer decides and closes the
draft for senior leadership's review, it goes before the board, and the board's
adoption — recorded — is what activates it. Migration `5c8be05f2f0f`.

| Stage (`fiscal_years.planning_stage`) | Owners may request | Treasurer decides | Leadership changes amounts |
| ------------------------------------- | ------------------ | ----------------- | -------------------------- |
| `requests` (NULL on a draft reads so) | until the deadline | yes               | no                         |
| `leadership_review`                   | no                 | no                | yes                        |
| `board_review`                        | no                 | no                | no                         |

- **Moves** — `POST /finance/fiscal-years/{id}/planning-stage` `{stage}`
  (`finance.manage`), one stage forward or back, draft and unlocked years only;
  audited `finance.fiscal_year_stage_changed`. `requests_open` is false outside
  `requests`, so the owner screen, the Treasurer's own edits and the deadline
  reminders all stop with it. Moving back to `requests` reopens it.
- **Leadership review** — `POST /finance/budget-requests/{id}/review`
  `{amount, note}` (new permission **`finance.budget_review`**, seeded to no
  position; a department grants it to e.g. the President and Chief). Only in
  `leadership_review`, only on an `approved`/`adjusted` request, never by the
  holder of the line's owner position or the request's submitter (403). The
  amount is written to the line under the decision's locking read (409 below
  spent + committed) and kept in `budget_requests.review_amount`, `review_note`,
  `reviewed_by`, `reviewed_at` beside the Treasurer's `approved_amount`;
  audited `finance.budget_request_reviewed`. When the amount changes, the
  line's owners and the submitter are emailed (since 2026-11-06; "Budget
  request emails" above). A new Treasurer decision (after
  moving back to `requests`) clears it. `finance.budget_review` also reads every
  request (list and detail), as `finance.manage` does.
- **Adoption** — `POST /finance/fiscal-years/{id}/adopt` on a draft in
  `board_review`, body `{adoptedOn, adoptionReference, adoptionNotes?}`; the
  date may not be after the department's today. Stored on the year
  (`adopted_on`, `adoption_reference`, `adoption_notes`,
  `adoption_recorded_by`, `adoption_recorded_at`), the stage set to
  `adopted`, audited `finance.budget_adopted`. An adopted year's stage no
  longer moves. Starting the year is a separate step — see the next section.
- **Lock** refuses a draft year (400).

**Screens.** _Finance Administration › Settings_: a draft row shows its stage badge and the
buttons to move it (each confirmed), with **Record adoption** in board review
opening `BudgetAdoptionDialog` and **Start the year** once adopted; the start-from and deadline controls show only
while taking requests; an adopted year shows _"Adopted by the board {date} ·
{reference}"_. _Finance Administration › Budgets › Budget Requests_ (`/finance/budget-requests/review`)
now admits `finance.budget_review`: a **Leadership** column, and **Change
amount** (`BudgetRequestLeadershipDialog`) on approved/adjusted rows for
leadership in leadership review; the Treasurer's decision buttons show only
while taking requests. The owner's screen names the stage when it is closed
and shows a leadership change with its note.

## Starting, closing and locking a year _(2026-10-09)_

Adoption, the start of the year and its close are separate steps the Treasurer
takes (`finance.manage`), each audited. Migration `af92f1496c43`.

| Step                 | Endpoint                                 | Allowed from                                                 | Effect                                                                            |
| -------------------- | ---------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Record adoption      | `POST /fiscal-years/{id}/adopt`          | draft in `board_review`                                      | stage `adopted`; `finance.budget_adopted`                                         |
| Start the year       | `POST /fiscal-years/{id}/activate`       | draft in `adopted`, on/after its start date; no other active | `active`; owners emailed (`notify_budget_adopted`); `finance.fiscal_year_started` |
| Begin year-end close | `POST /fiscal-years/{id}/begin-close`    | `active`                                                     | `closed`, `closing_started_at` set; `finance.fiscal_year_close_begun`             |
| Reopen               | `POST /fiscal-years/{id}/activate`       | `closed`, not locked; no other active                        | `active` again; `finance.fiscal_year_reopened`                                    |
| Lock (sign-off)      | `POST /fiscal-years/{id}/lock` `{notes}` | `closed`, not locked, **no open items**                      | `is_locked`, `locked_by`, `locked_at`, `lock_notes`; `finance.fiscal_year_locked` |

- **No automatic close.** Starting a year never closes the current one; it is
  refused (400, naming the active year) until that year's close is begun. The
  start date is compared with the department's today (`resolve_org_today`).
- **What each status admits** (`FinanceService.require_year_accepts`, read
  under a share lock on the year's row so it waits out a lock that is
  landing). Every request action — create, edit, add a line item to, submit,
  mark ordered/received/paid, cancel, pay, issue or void — needs only a year
  that is not locked. A closing year takes late requests _(owner decision
  2026-12-18)_: last purchases arrive while the books close, a request draws
  on the budget only once approved, and every submitted one holds the lock
  back until it is settled. `GET /fiscal-years/options` offers a closing year
  until it is locked, and the request forms label it **(Closing)**. Approvals are not gated: a locked year has nothing
  left to approve, which the lock's open-items rule guarantees. Budget
  amendments keep their own rule (refused only when locked).
- **Open items** (`GET /fiscal-years/{id}/open-items`): purchase requests
  `submitted`, `pending_approval`, `approved`, `ordered` or `received`;
  expense reports and check requests `submitted`, `pending_approval` or
  `approved`; reimbursement requests `pending_approval`, or `approved` with a
  stage still unpaid _(2026-12-22)_, listed at what is left to pay. Drafts are not open items — they
  moved no money, and once the year is locked they can no longer be submitted
  or edited. _(2026-12-26)_ They can still be cancelled: `cancel_purchase_request`,
  `cancel_expense_report` and `cancel_check_request` skip the locked-year check
  for a draft, which changes no figure of the year.
  The lock reads them with NOWAIT locking reads, so a submission that
  committed while it waited for the year is seen, and a request being changed
  at that moment refuses the lock with "try again" rather than waiting. Each item carries `blocksLock`. The lock re-reads the
  list under the year's row lock and refuses while any blocking item is
  left, naming the count and the first five numbers.
- **Outstanding cash advances** _(owner decision 2026-11-01, built
  2026-11-06)_ are listed too: the year's issued advances not yet fully
  accounted for, kind `cash_advance`, at what is outstanding, with status
  `overdue` or `outstanding` (`advance_balances`, the advances report's
  figures). They are `blocksLock: false`: a member may take the full deadline,
  and a return can be recorded after the lock, so the Treasurer is shown what
  is owed at year end without the close waiting on it.
- **`closeDue`** on the year response: active, not locked, and the
  department's today is after its end date. _Finance Administration › Settings_ shows a
  banner for it.

**Screens.** _Finance Administration › Settings_ labels a closed, unlocked year **Closing**
and a locked one **Closed**. The active year offers **Begin year-end close**; a
closing year offers **Reopen** and **Lock**, which opens
`FiscalYearLockDialog`: the open items (each linked to its request), the
year's outstanding cash advances in a list of their own, and the required
reconciliation notes, with the lock disabled while anything blocking is open.
A locked year shows _"Locked {date} · {notes}"_.

## Expense receipts are required _(2026-10-09)_

Builds on the uploaded receipts above (a document under **Finance >
Receipts**, linked by `receipt_document_id`, migration `c0bf0b155719`).

- **The requirement.** `submit_expense_report` refuses (400) a report with any
  line lacking `receipt_document_id`, naming up to three lines. Reports
  submitted before this are unaffected; the typed `receipt_url` does not
  count.
- **Who reads a report and its receipts**
  (`GET /finance/expense-reports/{id}` and
  `GET …/items/{item_id}/receipt`, both through `_readable_expense_report`):
  its submitter, `finance.manage`, and its approvers
  (`FinanceService.reviews_entity`) — anyone its chain's steps name
  (`user_matches_step`, the rule approve/deny enforce), anyone who has acted
  on one of its steps, an approvals administrator, and, for a submitted report
  no chain applies to, any `finance.approve` holder (they approve it by hand).
  A draft has no approvers, and nor does a request cancelled before it was
  ever submitted _(2026-12-26)_: the routes ask whether it has a
  `submitted_at`, not whether its status is still draft, for purchase
  requests, check requests, expense reports and reimbursement requests alike.
  `submit_*` stamps the time the first time a purchase or check request leaves
  draft (`_stamp_submitted`). Everyone else gets 404. Before this, the approvals
  queue linked an approver without `finance.manage` to a report that answered 404.
- **The year's close.** Attaching a receipt also passes
  `require_year_accepts`, which refuses it only in a locked year: a closing
  year still takes late reports, so it takes their receipts too. Purchase
  and check requests follow the same rule _(2026-12-23)_.
- **Screen.** _Expense report_ disables **Submit for Approval** while any line
  has no receipt, with the count of lines still missing one beside it.

### One receipt on several lines, and the mileage trip log _(2026-11-06)_

Owner decisions of 2026-11-01 (`docs/KNOWN_LIMITATIONS.md`, "Finance — Expense
Receipts: What the Requirement Does Not Cover").

- **Sharing a receipt.** `POST /finance/expense-reports/{id}/items/{item}/receipt/share`
  with `{"fromItemId": …}` points a line at the receipt already uploaded to
  another line **of the same report** (`FinanceService.share_line_receipt`): a
  hotel folio covering the room and the parking is uploaded once. A line on
  another report, or another member's report, is not a source (404). Who may
  and when is an upload's rule: the requester while the report is a draft or
  submitted, `finance.manage` until it is denied or cancelled. The document is
  share-locked before the report, Documents before Finance, as the canonical
  lock order at the top of `documents_service.py` requires.
- **Taking it off one line.** `DELETE …/items/{item}/receipt`, on a draft only
  (`detach_line_receipt`): the other lines keep the receipt and the document
  stays under **Finance > Receipts**. Past draft it is refused, since the
  report was submitted with that evidence.
- **Deleting a shared receipt.** Unchanged and now pinned with several lines:
  `_release_document_references` reads every line naming the document, so a
  document any line of a report past draft refers to cannot be deleted; a
  draft's may still go, clearing it from each of its lines.
- **The mileage trip log.** A mileage line may carry `mileageTrips` — each
  trip's date, from, to, purpose and miles (to a tenth, at most 1,000 a trip,
  100 trips a line; no trip after today) — instead of an amount
  (`app/services/expense_mileage.py`). The server prices it: the miles at the
  department's rate, to the cent, half up, stored with the rate used
  (`expense_line_items.mileage_trips`, `mileage_rate`, migration
  `5f3bc23bc9a6`); an amount or date sent beside a log is replaced, and the
  line's date is its earliest trip. A line with a log needs no uploaded
  receipt to be submitted. An edit that leaves the log alone keeps the rate it
  was priced at; a new log is priced at today's rate; emptying it leaves the
  amount and the line needs a receipt again. Only a mileage line takes a log.
- **The rate.** `finance.mileage_rate` in the organization settings, dollars a
  mile to three places (0.001–5), set on **Finance Administration › Settings › Approval
  chains** beside the expense deadline (`settings.manage`) and reported as
  `mileageRate` by `GET /finance/settings`. There is no built-in figure: until
  a department sets one, a trip log is refused with a message saying so, and
  mileage is claimed with an amount and an uploaded log as before.
- **Screens.** The expense form and the line dialog show a trip list for a
  mileage line, previewing the amount (`utils/mileage.ts`, in whole tenths and
  thousandths so it matches the server). The report page lists a line's trips
  for the approvers, offers **Use the receipt from…** on each line, says which
  lines share a receipt, and on a draft offers **Remove from this line**.

## Paying: the amount paid, a receipt first, and expense lines committed on approval _(2026-11-06)_

Owner decisions of 2026-11-01 (`docs/KNOWN_LIMITATIONS.md`, the Finance
sections on receipts, the paid amount and expense reports).

- **Mark Paid asks what was paid.** The purchase request's **Mark Paid** opens
  a dialog for the amount paid, starting from the approved estimate;
  `POST /finance/purchase-requests/{id}/mark-paid` takes `actual_amount`
  (more than zero, else 422). It stays optional so API clients written before
  this keep working: left out, the approved estimate is recorded.
  `mark_pr_paid` stores the amount on every payment — never a value a draft's
  edit form left in `actual_amount` — and, in one
  locked budget mutation, releases the whole approved estimate from the line's
  committed figure and spends the amount paid. The line's actuals are
  therefore what was paid, over or under. Paying over the estimate still needs
  the line's ceiling, and a restricted fund under `block`, to cover the
  difference. A paid request reports `paid_difference` (paid less approved);
  the page shows it as "$30.00 over" or "$14.50 under". A request paid before
  this with no amount recorded shows none.
- **More than 10% over goes back for approval** _(2026-12-22, #5578,
  FIN2-7)_. When `actual_amount` is above 110% of the approved estimate,
  `mark_pr_paid` records no payment. `_return_for_approval` releases the
  encumbrance, any cover hold and the grant reservation, stamps the earlier
  approval steps `superseded_at`, sets `estimated_amount` to the new amount and
  routes the request as a new one of that amount would be. The endpoint still
  answers 200: read `status`, which is `pending_approval`, and
  `reapproval_from_amount`, the amount first approved, which stays on the
  request after it is approved again. A chain that approves the new amount
  with nobody to ask lets the payment go ahead in the same call. Superseded
  steps are stored but left out of the approval history the API returns.
- **A receipt before payment.** `mark_pr_paid` and `issue_check` refuse (400,
  `ReceiptRequiredError`, which says to attach it) a purchase request or a
  check request with no uploaded receipt; a typed `receipt_url` does not
  count. Check requests take an upload like purchase requests
  (`check_requests.receipt_document_id`, migration `100121b59d94`;
  `GET/POST /finance/check-requests/{id}/receipt` — the requester until the
  check is issued, `finance.manage` until it is denied, cancelled or voided).
  An **advance** and a **reimbursement check** need none: an advance is paid
  before anything is bought and a reimbursement check pays a report whose
  lines carry them. `check_request_needs_receipt` (in `app/models/finance.py`)
  is that rule, read by `issue_check` and reported as `receiptRequired`. The
  pages keep **Mark Paid** and **Issue Check** visible but disabled, with the
  reason beside them, until the receipt is attached. A document that is a
  check request's receipt past draft cannot be deleted, as for the other two
  (`documents_service`, the DOC-31 lock order, check requests last).
- **The member picks the line; approval commits it.** The report form and the
  line dialog offer each expense a budget line from the year's lines the
  member may charge (`GET /finance/budgets/options`). On approval
  `_commit_report_lines` raises each line's committed figure by its lines'
  total, under the budget row's lock with the ceiling check — an approval the
  line cannot cover is refused (409) — and stamps
  `expense_reports.budget_committed_at`. Payment releases it in the same
  mutation as the spend, cancelling an approved report releases it, and a
  voided reimbursement check restores it with the report. Only a committed
  report releases anything: one approved before 2026-11-06, and one claiming
  back a purchase (whose own approval already encumbered it), commit nothing.
  The report's page names each line's budget line (`budgetLabel`, the picker's
  label). A line may still be left without one, as a purchase request may.

## Functional expense classification _(2026-10-13)_

A nonprofit reports its expenses by function (IRS Form 990 Part IX):
**program services**, **management & general** and **fundraising** — what an
expense was for, not what it bought. Fundraising is the cost of raising money;
gear bought with donations is program.

**Where it is set** (`FunctionalClass` in `app/models/finance.py`; migration
`390fa30d0200`):

- `budget_categories.functional_class` — the default for payments against the
  category's lines. Set on **Finance Administration › Settings**' category dialog
  (`functionalClass` on `POST`/`PUT /finance/budget-categories`); null inherits.
- `purchase_requests`, `check_requests`, `expense_line_items`
  `.functional_class` — an override for one payment, set by `finance.manage`
  through `PUT /finance/purchase-requests/{id}/functional-class`,
  `PUT /finance/check-requests/{id}/functional-class` and
  `PUT /finance/expense-reports/{id}/items/{item}/functional-class`
  (`{"functionalClass": ... | null}`, null clears; any status, since it is
  bookkeeping; audit-logged as `finance.functional_class_set`). A line item is
  reached through its org-scoped report.

**How a payment is classified** (`FunctionalClassifier`,
`app/services/functional_expenses.py`): its own override, else its budget
category's class, else the nearest ancestor category's, else none. Detail
responses carry `functionalClass` (the override) and
`effectiveFunctionalClass` (the result), computed by the same classifier the
report uses (CLAUDE.md pitfall #29). Nothing is backfilled: an unclassified
payment is reported as unclassified rather than guessed.

**Functional expenses report** —
`GET /finance/reports/functional-expenses?start&end&format` (`finance.view`),
**Finance Administration › Reports › Functional expenses**. The period's payments — the same
set as the payments register: paid purchase requests, issued checks less those
voided in the period, paid expense reports line by line — grouped by class,
then by budget category, with subtotals. The three classes are always listed;
unclassified only when there is some, and the screen says how much. Payments
with no budget line appear under no category. CSV via `SafeCsvWriter`.

## Grant spending _(2026-12-16)_

A purchase request, check request or expense line can be charged to a grant
budget line ("Paid from grant" on each form) instead of a department budget
line or a fund. All writes to a grant line caused by Finance live in
`backend/app/services/grant_charges.py`, inside the same transaction as the
lifecycle change.

- **Reserve at approval, spend at payment.** Approval reserves the amount in
  the line's `amount_committed`. Payment (purchase request marked paid, check
  issued, expense report paid) moves it to `amount_spent` by writing one
  `GrantExpenditure` with `source = finance`, unique on the Finance document it
  came from, so a payment retried writes one row. A void, cancel, denial or
  unsettle reverses whichever stage the document had reached.
- **Overspending warns; it never blocks.** The approver sees "Over a
  grant's budget. It can still be approved and paid." on the Approvals row
  and the document's own page, and the payment dialogs and the payment
  response carry the same warnings. The request form's picker shows names
  only (`GET /finance/grant-lines` sends no amounts), since a requester holds
  no grant permission.
- **Open grants only.** A line is chargeable while its grant is `awarded`,
  `active` or `reporting`. A grant closed between approval and payment still
  settles: closing stops new charges, not old ones. Submitting a draft counts
  as a new charge, as it does for a department budget line, so a draft saved
  while the grant was open can still be edited but is refused at submission
  once the grant closes.
- **Exclusive with the other two targets.** `grant_budget_item_id` cannot be
  combined with `budget_id` or `fund_campaign_id`, on a document or an
  expense line; an update that would combine them is refused (400).
- **Not for advances or reimbursements.** Both are refused a grant line.
- **The payment day** is taken in the organization's timezone.
- **The picker** is `GET /finance/grant-lines`, open to `finance.request`,
  `finance.view`, `finance.approve` and `finance.manage`. It returns line and
  grant names only, no amounts. A form with a grant picked and none of its
  lines refuses to save, on the line select, rather than saving the document
  charged to nothing.
- **Posting accounts sit on the grant line.** `GET /finance/grant-accounts`
  lists the lines and `PUT /finance/grant-lines/{id}/posting` (`finance.manage`)
  sets `qb_account_name`, `qb_offset_account_name` and `functional_class`. The
  screen is **Finance › QuickBooks export › Grant accounts**; the grant detail
  page has a posting dialog for the same fields.
- **QuickBooks export** groups grant-charged spending by grant line, using
  each line's own account, offset account and class.
- **Functional class.** A payment's class is its own override, else its grant
  line's class, else its budget category's. A grant charge carries no budget
  line, so a grant payment is reported **Unclassified** in the functional
  expense report unless the line has a functional class (or the document has
  its own override).
- **Deleting.** A grant line that has charges cannot be deleted (409). A
  grant application cannot be deleted at all, so there is no application-level
  guard.

## Covering a grant overrun _(2026-12-20)_

A purchase request or check request charged to a grant line can name a
department budget line to cover what the grant line cannot pay. The cover
line's owner approves it first; at final approval the grant line takes what it
still has left and the cover line takes the rest. Expense reports are not part of
this (owner decision, 2026-12-20): an expense line charged to a grant gets the
figure-free warning but cannot name a cover account.

- **The requester's check.** With a grant line and an amount entered, the form
  asks `POST /finance/grant-lines/{line_id}/shortfall-check` and gets `{"short":
bool}` back, never a figure. When short it shows: _"This request is more than
  this grant line has left. Add a second account to cover the difference."_ with
  a picker of department budget lines (`GET /finance/cover-lines`). The cover is
  optional, as an over-grant request without one still warns and never blocks
  (GF-7).
- **The check is rate-limited and audited** _(owner decision, 2026-12-21)_.
  A yes/no answer asked often enough narrows down the line's balance, so a
  member gets 10 checks per grant line in any 24 hours, counted per
  organization, member and line (`check_rate_limit`, scope
  `grant_shortfall_check`, across addresses). The 11th gets 429 with _"Too many
  checks on this grant line today. Save the request and Finance will review the
  amount."_ A member holding a grant-figure permission (`fundraising.view`,
  `finance.view`, `finance.approve`, `finance.manage`) is not counted. Every
  answered check writes a `finance.grant_line_shortfall_checked` audit event
  with the line id, the amount and the result, by ids only. The picker treats a
  429 like a failed check: no warning, any chosen cover kept, and the server's
  message in one muted line; the server still re-checks the amount on save.
- **What "short" means.** Available is the lesser of the line's remaining
  (which already nets other documents' reservations) and the award less the
  grant's spent and reserved total, never below 0; an award of none leaves the
  line alone to decide.
- **Who may be named.** A budget line in the department that the requester may
  charge, that has an effective owner (its own or its category's), and whose
  owner position the requester does not hold: someone else always approves the
  cover. Checked when the draft is saved and again at submit.
- **The owner's approval.** Submitting creates the cover approval first,
  pending, and holds the chain's own steps until it is approved. It also emails
  the active members holding the line's owner position who can open the cover
  queue (`finance.request` or `finance.approve`), never the requester
  (`finance_cover_requested`, kind `FINANCE_DUTIES`, email only, sent after the
  commit and skipped if the cover was decided by then): the request's title
  and requester and the line's name, with a link to **Approvals**, never an
  amount (owner decisions of 2026-12-21 and 2026-12-28). A holder of the
  line's owner position (resolved at the moment they act, so an owner change
  while pending is honoured) approves or denies it from **Approvals**, never the
  requester, even one who has since come to hold that position. A user who may
  override approvals (`finance.configure_approvals` and `finance.approve`,
  `may_override`) sees every pending cover and can act with a
  reason; a missing reason is a 400 whose `detail` is
  `{"error_type": "cover_reason_required", "message": …}`, so the page asks
  for a reason only then and shows any other 400 (a closed year, a grant line
  no longer chargeable) as it stands. The cover routes take `finance.request`
  or `finance.approve`. **A denial denies the document.**
  `manual_approve` refuses while a cover approval is pending. The Approvals
  route now opens on `finance.approve` **or** `finance.request`, because a
  line's owner may hold only the request permission; the page shows each user
  only the rows they may act on, and an empty state when there are none. The
  **Approvals** menu item is offered to a `finance.request`-only member only
  when their position owns a budget line (`useOwnsBudgets`), and is in Finance
  Administration for `finance.approve`; a
  `finance.request`-only viewer gets the **Cover approvals** section alone, and
  the step list is fetched only for `finance.approve`. Approving re-runs
  submit's checks (year open, charges still open, no overdue advance for an
  advance, the reimbursement stage a check pays); a refusal leaves the cover
  pending. Purchase and check request detail routes also take
  `finance.approve`, so an approvals administrator sent from a cover can open
  the request. While a cover is pending the request is left out of
  `GET /finance/approvals/unrouted`, and `ManualApprovalPanel` shows _"This
  request is waiting for the owner of (line) to approve covering what its
  grant line cannot pay. It can be approved once they have."_ with Deny only. Each
  pending cover shows the request's title, number and requester, and the owner
  counts as one of the document's approvers (`reviews_entity`), so they can
  open its detail page.
- **The cover owner sees no amount** _(owner decision, 2026-12-28)_. Once the
  split is fixed, the cover line's own transactions and committed total show
  the cover share, and the request's amount less that share is what the grant
  line had left. So a reader who sees the request only as its cover line's
  owner (`FinanceService.reads_only_as_cover_owner`: not its requester, not
  one of its chain approvers, and holding none of `fundraising.view`,
  `finance.view`, `finance.approve`, `finance.manage`) gets no amount
  anywhere: the pending list's `entityAmount` is null, the email carries none,
  and the detail response sets every amount and the receipt fields to null
  with `amountsWithheld: true`, which the page explains in a note. The receipt
  download is a 404 to them, since a receipt shows what was paid. An owner
  whom a chain step also names, or who holds a grant-figure permission, needs
  or already has the figures and keeps them.
- **On the detail page.** Purchase and check request details carry
  `coverBudgetName` and `coverApproval` (status, and the reason on a denial),
  which are not figures and are not redacted, so the requester sees what the
  request waits on.
- **The split at final approval.** With the cover line, the grant's row and the
  grant line locked, in that order, `grant_portion = min(amount, available)` and
  `cover_portion = amount - grant_portion`, stored on the document. The award's
  spent and reserved total is read by locking reads under the grant's row, and
  every line lock is taken under that row (`grant_charges.lock_grants_of_lines`),
  so two documents on different lines of one grant, approved at once, see each
  other's reservations and cannot together pass the award. The grant line reserves the first and the cover line
  encumbers the second. A cover line with too little budget refuses the
  approval with the existing over-budget error and nothing is reserved on the
  grant line. A department line is never pushed over. If `cover_portion` is 0
  the cover line is untouched.
- **Payment order.** The paid amount goes to the grant line first, up to
  `grant_portion`, then to the cover line up to `cover_portion`; any excess goes
  to the grant line, which warns (GF-7). Paid less than the grant portion, the
  cover line's encumbrance is fully released and nothing is spent on it.
- **Cancel, void, deny.** Each reverses exactly what was done, from the stored
  portions; both return to their pre-approval values. A cancelled purchase
  request keeps its stored portions: a claim on it that a reimbursement check
  paid and a void took back is still divided by them in the reports for the
  time the check stood. Cancelling a document
  whose cover is still pending marks the cover approval `cancelled`. The cover
  account is changed or dropped while the document is a draft; Finance has no
  send-back-to-draft, and a denial is final, so a submitted document keeps the
  cover it was submitted with.
- **Exports, QuickBooks and reports.** A split document is two lines: the grant
  line's accounts for `grant_portion` and the cover line's for the rest. A
  covered check stores the account pairs it was exported with
  (`check_requests.qb_export_parts`) so a void reverses those. The
  budget-vs-actual report and the budget transaction list count the cover part
  against the cover line. A reimbursement report claiming a split purchase
  settles against the stored portions and does not repeat the cover account:
  its one copied line names the grant line, so the claimant never reads the
  split and cannot edit a cover share. Paying it divides the report's lines on
  that grant line by the payment rule — the grant up to `grant_portion`, then
  the cover up to `cover_portion`, any excess to the grant — in line id order
  (`ClaimSplitter` in `finance_service.py`), and the CSV export, QuickBooks
  Online, functional expenses, budget-vs-actual and the cover line's
  transaction list divide it the same way; the payments register lists the cover
  line among its budget lines when the cover paid a part. Submitting it checks the lines the
  approved split charges, whatever amount the claim carries: the cover line,
  category included, when its approved share is above zero, and the grant line
  when its share is or the claim runs past the approved total. A claim the
  cover pays whole is not held by a closed grant. The refusal names neither the
  cover's category nor any figure, and because it follows the approved split,
  lowering the claim's amount cannot reveal the grant's share.
- **Figure-free warning.** A viewer holding none of `fundraising.view`,
  `finance.view`, `finance.approve` or `finance.manage` reads _"This request is
  more than its grant line has left."_ and no split; everyone else keeps the
  full warnings.

## Reimbursement requests _(2026-12-16)_

Approval asked for **before** a member spends, to be paid back later (EMT
school, say). Five planned changes: the first covered request types, filing
and approval; the second (2026-12-18) the budget hold; the third, in parts,
the completion claim (2026-12-18), payouts (2026-12-19) and expiry
(2026-12-19), and the service commitment, in parts: the terms and the
member's agreement (2026-12-23), then repayment on leaving early
(2026-12-24); the fifth (2026-12-24) the training record approval starts.

- **Models** (`app/models/reimbursement_request.py`, migration
  `5999bec5c672`, three new tables): `ReimbursementRequestType` (name unique
  per org, `is_active`, optional `budget_category_id` and
  `approval_chain_id`, `cost_lines`, `preferred_vendors`, `documents`,
  `gates`), `ReimbursementRequest` (numbered `RR-YYYY-NNNN` per fiscal year;
  statuses `draft`, `pending_approval`, `approved`, `denied`, `cancelled`,
  and since the payout, expiry and repayment changes `paid`, `expired` (shown
  **Lapsed**) and `member_left` (**Closed: member left**); `gate_warnings` frozen at submit) and `ReimbursementRequestDocument` (a file
  in Documents, with the label of the type's document it answers).
- **Editing a type** (`ReimbursementTypeDialog`, 2026-12-23) follows the
  single-save rule ("Forms — Save With an Error" in `KNOWN_LIMITATIONS.md`):
  a field it refuses is left out of the update, so the type keeps its stored
  value, the rest saves and the field stays flagged. The gates are one
  `gates` object, so one wrong gate keeps all the stored gates. Adding a type
  still waits until nothing is refused.
- **Gates** (`app/services/reimbursement_request_gates.py`, the one
  definition read by the form, the detail page and submit):
  `allowed_statuses`, `min_membership_months` (credited service from
  `MemberServiceHistoryService.service_since_for`), `max_per_request`,
  `max_per_member_per_year`, `max_requests_per_year`. Each is `block` or
  `warn`. The yearly gates count the member's other requests of the type in
  the fiscal year that are `pending_approval`, `approved` or `paid`, and the
  paid part of an `expired` or `member_left` one, with a locking
  read (CLAUDE.md pitfall #27).
- **Submit** (`ReimbursementRequestService.submit_request`) re-checks the
  type is active, the year is not locked (`require_year_accepts`; a closing
  year takes late requests), the total is above zero,
  every cost line is one the type lists, required cost lines have amounts,
  required documents are attached (a document marked `non_preferred_only` only
  when the vendor is not preferred), then the gates; the first `block` gate's
  message is the 400. The chain is the type's own if it is active and applies
  to reimbursement requests, else `resolve_approval_chain` for the type's
  category and the amount; with none, a finance approver decides it by hand.
- **Shared approval engine**: `ApprovalEntityType.REIMBURSEMENT_REQUEST` in
  the queue, route preview, notifications, second approval and
  `DUAL_APPROVAL_TYPES`. Approval charges no restricted fund; what it holds
  on a budget line is below.
- **Budget hold** (`app/services/reimbursement_request_budget.py`, migration
  `0a59b9714001`; owner decisions 2026-12-16 and 2026-12-18). A request
  carries `budget_id`, the line it comes out of: chosen on the form from
  `GET /finance/budgets/options?reimbursement_type_id=…` (the year's lines in
  the type's category and the categories below it), or, when none was chosen,
  the year's one such line, settled at submit. Several lines and no choice
  refuse the submit ("Choose which budget line this request comes out of");
  none leaves the request with no line, holding nothing. A chosen line is
  checked for year, category, the charge rules and an active category.
  - **Active or closing year**: approval (`_finalize_approval`) encumbers
    `total_amount` and stamps `budget_held_at`, under the line's hard ceiling,
    so a line without room refuses the approval (409).
  - **Draft year**: approval holds nothing. The request is a planned cost:
    `BudgetResponse.amount_planned` per line, a note on **Budgets**, and
    `budget_hold: "planned"` on the request. `activate_fiscal_year` holds
    every planned request as the year starts (a request filed before its line
    existed takes the year's one matching line then), and refuses to start
    the year, naming each short line and its requests, when a line cannot
    hold what was promised.
  - **Cancelled after approval**: the hold is released, except in a locked
    year, whose figures are final: there the cancel is refused and not
    offered.
  - The line candidates (picker, automatic choice, year start) are the same
    set: in the type's category or below, under an active category, and open
    to the member under the charge rules (`finance.manage` is exempt).
  - The migration's downgrade releases every approved request's hold before
    dropping the columns, leaving other holds on the line alone.
  - The line's activity lists a held request as `reimbursement_request`,
    encumbered. An approved request is an open item, so it holds the year's
    lock back until its last stage is paid or it is cancelled or lapses
    _(2026-12-22)_: in a locked year its stages could not be paid
    (`require_year_accepts` in the payout endpoints) nor a held one
    cancelled. One with every stage paid, waiting only for its completion
    claim, is not an open item: the claim can be verified after the lock.
- **Completion claim** (`app/services/reimbursement_request_completion.py`,
  migration `243018e18e8f`; owner decisions 2026-12-16). A type's
  `completion_questions` are `[{label, kind: yes_no | number | date,
required, proof_required}]`. Once approved, the member answers them
  (`POST …/{id}/completion`); each answer is read against its kind (`yes` /
  `no`, a number up to 1,000,000 with four decimals, an ISO date) and stored
  with the question's label and kind, so a later edit to the type does not
  rewrite it. A question with `proof_required` needs a file attached after
  approval under its label (`ReimbursementRequestDocument.for_completion`); a
  filing document of the same name does not count. The request stays
  `approved`; `completion_state` is `claimed`, then `verified` by anyone with
  `finance.manage` (`…/completion/verify`), or back to null with
  `completion_return_reason` (`…/completion/return`), after which the member
  may fix it and claim again. Neither the member nor whoever sent the claim
  (`completion_claimed_by`, which may be a finance manager claiming for the
  member) verifies or returns it, and a decision carries the
  `completion_claim_number` the reviewer read, so a page left open on an
  earlier claim is refused rather than deciding the new one. A manager may
  claim for a member only while another finance manager could check it. A
  claim emails the other `finance.manage` holders (`FINANCE_DUTIES`); a verification or
  return emails the member (`FINANCE_REQUESTS`). The detail response carries
  `can_claim`, `can_verify`, `can_attach`, `missing_proof` and each file's
  `can_remove`, which the page shows rather than works out. The type's own
  completion approval chain (the plan's other option) is not built.
- **Payouts** (`app/services/reimbursement_request_payouts.py`, migration
  `4482466aa0d2`; owner decisions 2026-12-16). A type's `payout_stages` are
  `[{label, share, after: approval | completion, payee: member | vendor |
either}]`, up to ten, with unique labels and shares adding up to exactly 100. A type with none pays the whole in one stage after completion. On
  approval the stages are set out as `reimbursement_request_payouts` rows
  (amount = share of the total, rounded half up, the last stage taking the
  remainder), so editing the type later does not change an approved request;
  one approved before payouts existed is set out the first time it is read.
  A stage is payable when the request is `approved`, its year is not a draft
  (whether or not a line has been chosen yet), and, for `after = completion`,
  the claim is verified. A plan with a stage paid only to the vendor needs
  the vendor named before the request can be submitted.
  - **To the member**: `POST …/{id}/payouts/{position}/expense-report`
    (the requester, with `finance.request`) creates a draft expense report
    linked by `expense_reports.reimbursement_payout_id`, with one line for the
    stage's amount on the request's budget line. Its lines are not committed
    against the budget (the request's hold already covers them), and it may
    not ask for more than the stage or move to another line.
  - **To the vendor**: `POST …/{id}/payouts/{position}/check-request`
    (`finance.manage`, and only when the request names a vendor) creates a
    draft check request to the vendor, linked by
    `check_requests.reimbursement_payout_id`, on the request's line. The
    stage is checked again when the check is submitted and when it is
    issued, so a check for a request cancelled meanwhile is refused before
    it reaches approval.
  - Only one live report or check per stage. Paying the report, or issuing
    the check, spends its amount and releases the stage's whole amount from
    the request's hold in one `_mutate_budget` call; voiding reverses both and
    unpays the stage. Once every stage is paid and the completion claim is
    verified (whichever comes last) the request is `paid`, counted by the
    eligibility limits like `approved`; stages paid on approval leave the
    claim to come. A request with a
    stage paid or being paid can no longer be cancelled. The line's activity
    lists a request's amount less what its stages have paid, so the payment
    itself is not counted twice.
  - The detail response's `payouts` carry each stage's `state` (`paid`,
    `in_progress`, `ready`, `awaiting_completion`, `awaiting_budget`,
    `closed`), the paying record (only to a viewer its own page opens for, by
    that page's rule: a report's submitter, a finance manager or one of its
    approvers; a check's requester, a finance-wide reader or one of its
    approvers), and `can_pay_member` / `can_pay_vendor`.
  - `budget_amount_held` on the detail view is what the line still holds:
    the total less every paid stage. A request with nothing left held reports
    no `budget_hold`.
  - The cancel check and the last-stage check read the stages and the
    linked reports and checks with locking reads, under the request lock, so
    a payment that committed while they waited is seen.
  - Downgrade refuses once any stage is paid (see `docs/UPGRADING.md`).
  - Not built yet: stages placed on different fiscal years (every stage draws
    on the request's own year).
- **Expiry** (`app/services/reimbursement_request_expiry.py`, migration
  `6c1e0b7d2f94`; owner decisions 2026-12-16). A type's
  `completion_window_days` (null: never lapses) is added to the request's end
  date at approval and fixed as `completion_due_on`; a request with no end
  date has no deadline.
  - **What meets it** is sending the completion claim. A claim sent in time
    and then sent back still met it (`completion_claim_number` > 0); the
    member's payment requests for completion stages follow the finance
    office's verification, so they are not held to the date.
  - **Lapsing**: the daily `reimbursement_request_deadlines` task (08:30
    department time) makes an approved request past its deadline with no
    claim sent `expired`, releases what it still holds (its total less the
    stages paid), and emails the member. Paid stages stay paid. A request
    with a submitted payment under way, or held in a locked year, is left and
    tried again the next day. A claim sent after the deadline, before the
    task has run, is refused.
  - **Reminder**: emailed to the member from 14 days before the deadline,
    once per deadline (`completion_reminder_sent_for`), so an extension arms
    a new one. Both emails are `FINANCE_REQUESTS`, email only.
  - **Extension**: `POST …/{id}/completion/deadline` (`finance.manage`,
    `{due_on, reason}`, audited) moves the deadline later, to after today and
    within 730 days, while no claim has been sent. Not on your own request.
    A lapsed request is not revived; it is filed again.
  - A lapsed request still counts toward the per-year limits for what it
    paid before it lapsed (and as one request if it paid anything). A check
    voided afterwards on a member's report for one of its stages cancels the
    report rather than reopening it, since nothing could pay it again.
  - Past the deadline, the detail view offers no claim (`can_claim`) even
    while the request waits for the daily pass.
  - Downgrade refuses once any request has lapsed (see `docs/UPGRADING.md`).
- **Service commitment** (`app/services/reimbursement_request_commitment.py`,
  migration `dc096694675f`; owner decisions 2026-12-16). A type's
  `service_commitment` (null: none) is `{months, starts_from, start_question,
text, repayment, tiers}`; `starts_from` is `last_payout` (the default), `course_end` or
  `certification`, which names a date question the type asks. Saving a type
  refuses a certification start whose question it does not ask, or asks with
  another kind of answer.
  - **Agreeing**: submitting a request of such a type takes
    `{"acceptedCommitment": "<the words>"}`. The words must be the type's
    current text, or the submit is refused, and only the member may submit
    it (`can_submit` is false for anyone else). The request keeps a copy in
    `commitment`, with `commitment_accepted_at` / `_by`.
  - **When it runs**: `commitment_starts_on` / `commitment_ends_on` on the
    detail view are derived on each read, never stored: the department-time
    date of the last stage paid once the request is `paid`, the course end
    date once approved, or the verified claim's answer to the named
    question. The end is the start plus the months (the month's last day
    when it is shorter). A cancelled, denied or lapsed request has none.
  - **Repayment rule** (`repayment`, one per type): `full` (the default;
    terms agreed before the rule existed read as it), `prorated` (the share
    for the whole months left) or `tiers`: up to 12 `{through_month,
percent}`, each ending later than the last, the last within the
    months; leaving before the end of a tier's month repays its percent,
    after the last tier nothing.
  - **Leaving** (`app/services/reimbursement_request_repayment.py`,
    migration `1c5c29f79f15`; owner decisions 2026-12-16 and 2026-12-24).
    The daily `reimbursement_commitment_departures` task (08:40 department
    time) finds approved or paid requests with a commitment whose member's
    status is dropped (voluntary or involuntary), deceased or archived. A leave
    and suspension trigger nothing. The day they left is the department-time
    date of `users.status_changed_at`. It records `member_left_on` and
    `repayment_due`, worked out on what was **paid**, never the approved
    total: everything paid if they left before the months started (2026-12-24),
    the rule's share during them, nothing once they ended. A request whose
    months had not ended becomes `member_left`: unpaid stages are dropped,
    what was still held is released and `budget_held_at` cleared. One whose
    months had ended keeps its status and stages. A request with a submitted
    payment under way, or held in a locked year with stages unpaid, waits for
    the next run. Each departure commits in its own savepoint and then emails
    the `finance.manage` holders (`FINANCE_DUTIES`, not the member, email
    only) when something is owed or stages were dropped. `member_left_on`
    makes a second run a no-op.
  - **Settling**: `POST /finance/reimbursement-requests/{id}/repayments`
    (`finance.manage`, not on your own request, audited as
    `finance.reimbursement_repayment_recorded` / `_waived`) takes
    `{kind: repaid|waived, amount, receivedOn, method, reference, note,
expectedOutstanding}`. A repayment needs an amount no more than what is
    owed and a day not after today; a waiver needs a reason and covers the
    rest. `expectedOutstanding` must equal what is owed now, so a second tap
    is refused. Rows go to `reimbursement_request_repayments`;
    `repayment_settled_at` is set once nothing is owed. The detail view adds
    `repayment_outstanding`, `repayments` and `can_record_repayment`.
  - A `member_left` request counts like a lapsed one: its paid part in the
    yearly gates, its stages on the page, and a voided check on a member's
    report for one of its stages cancels the report. Repayments are not in
    the QuickBooks export, and a void of a paid stage after the departure
    does not lower `repayment_due`.
  - Downgrade of `dc096694675f` refuses once any member has agreed to a
    commitment, and of `1c5c29f79f15` once a departure or repayment is
    recorded (see `docs/UPGRADING.md`).
- **Training link** (PR 5, `services/reimbursement_request_training.py`,
  migration `abe8f723731a`): a type may name a training course
  (`training_course_id`, org-scoped, must be active when chosen; one turned
  off later stays named and starts nothing). Approval, inside the same
  transaction as the hold and the payout stages, gives the member a
  `scheduled` training record for it (course name, code and type, the
  request's start date, 0 hours, created by the final approver) and stores it
  as `reimbursement_requests.training_record_id`; a scheduled, unvoided record
  the member already has for that course is adopted instead of a second.
  The request never moves the record on: verifying the completion claim,
  cancelling, lapsing or closing the request all leave it to the training
  officer (owner decision 2026-12-16, accepted default: "a scheduled training
  record"). Responses carry `training_course_id`/`training_course_name` on the
  type, and `training_record_id` plus `training_course_name` (the record's
  course, or before a decision the course approval will start) on a request.
  Downgrade refuses once any request has started a record.
- **Endpoints** (`api/v1/endpoints/reimbursement_requests.py`):
  `GET /finance/reimbursement-types` (`finance.request`, `.view` or
  `.manage`), `POST`/`PUT`/`DELETE` (`finance.manage`; delete is 409 while
  requests use the type); `GET /finance/reimbursement-requests` (a caller
  without `finance.view`/`.manage` sees only their own), create, update
  (draft only), submit, cancel (requester while open, or `finance.manage`),
  attach (requester while draft or pending, or approved with no claim sent;
  `finance.manage` while open), detach (draft only, or proof before the claim
  is sent), the three completion endpoints, the deadline extension and the
  two payout endpoints above.
- **Documents**: a file attached to a request past draft cannot be deleted
  from Documents ("This document is attached to reimbursement request …,
  which is past draft; the request keeps it as its record, so it cannot be
  deleted").
- **Screens**: `/finance/reimbursement-requests` (list, new, `:id`, `:id/edit`)
  and `/finance/settings/reimbursement-types`; a dashboard count and quick
  links.

## Restricted funds _(2026-10-13)_

A gift given for a stated purpose is restricted to it: spending it on anything
else, or spending more than was given, breaches the donor's terms. A
**fundraising campaign** marked restricted is such a fund (migration
`3decd3ff6ce5`):

- `fundraising_campaigns.is_restricted`, `restriction_purpose` — set on
  `POST`/`PUT /grants/campaigns` (`fundraising.manage`). A restricted campaign
  needs a purpose (400 without one). Unmarking is refused while any payment is
  charged to it.
- `fund_campaign_id` (`SET NULL`) on `purchase_requests`, `check_requests` and
  `expense_line_items`, set by the requester on create / update
  (`fundCampaignId`). It must be an **active restricted fund of the caller's
  department** (`assert_chargeable`, via `_validate_finance_fks`; 400
  otherwise).

**Balance** (`fund_balances`, `app/services/restricted_funds.py`), computed
from the records rather than kept as a running total, so it cannot drift:

| Figure            | Counts                                                                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| received          | `donations` with `payment_status = completed`, plus each linked `fundraising_events` row's `actual_revenue − expenses`, never below zero _(2026-12-26)_ — the campaign's raised total (`app/services/campaign_money.py`) |
| spent             | purchase requests `paid` (actual, else estimate), checks `issued`, lines on `paid` reports                                                                                                                               |
| committed         | purchase requests `approved`/`ordered`/`received` (estimate), checks `approved`, lines on `approved` reports                                                                                                             |
| awaiting approval | `submitted` / `pending_approval` — reported, not subtracted                                                                                                                                                              |
| available         | received − spent − committed                                                                                                                                                                                             |

**Overspending** — organization setting `finance.fund_overspend_mode`
(`app/utils/finance_settings.py`): `warn` (default), `block` or `off`, written
through `PATCH /organization/settings` (`settings.manage`) and reported by
`GET /finance/settings` as `fundOverspendMode`. Under `block`,
`FinanceService._finalize_approval` refuses an approval its funds cannot cover
(`FundBalanceExceededError`, a `BudgetLimitExceededError`, so every approve
path answers 409), and `mark_pr_paid` refuses an actual amount above the
estimate that the fund cannot cover. Both take the campaign rows and every sum
as locking reads (Pitfall #27). An expense report's lines are summed per fund.

**Where it shows:**

- Detail responses carry `fundName` (per line on an expense report) and, until
  approval, `fundShortfall`: how far the payment would take its funds past what
  they have left, excluding its own charge, and `fundOverspent`, whether it
  would at all. `GET /finance/approvals/pending` and `/approvals/unrouted`
  (`finance.approve`) carry `fundShortfall` per row; the pending list projects
  whether a row charges a fund in its one query, so payments charging none cost
  nothing extra.
- `GET /finance/funds` (`finance.request` and up) — the active restricted funds
  with `available`, for the request forms' picker.
- **A fund's figures are for its readers** _(owner decision, 2026-12-28)_.
  `available` and `fundShortfall` are sent only to a holder of
  `fundraising.view`, `finance.view`, `finance.approve` or `finance.manage`
  (`viewer_sees_fund_figures`, the same set that reads a grant's figures); for
  anyone else both are null, since the shortfall is the balance read
  backwards. Such a requester sees the picker as fund names alone, and the
  detail page's notice reads _"This is more than its restricted fund has
  left."_ with no amount (`fundOverspent`). The form's warning asks
  `POST /finance/funds/{campaign_id}/shortfall-check` (`finance.request` or
  `finance.manage`; an active restricted fund of the caller's department, else 404) and gets `{"short": bool}`, worded _"This is more than the fund has
  left."_ and then the department rule's consequence. As for a grant line, a
  member without the figures gets 10 checks per fund in any 24 hours
  (`check_rate_limit`, scope `fund_shortfall_check`, keyed on the fund's stored
  id), then 429 _"Too many checks on this fund today. Save the request and
  Finance will review the amount."_, shown in one muted line; every answered
  check writes `finance.fund_shortfall_checked` (fund id, amount, result).
  Under `off` the form does not ask. The 409 that refuses an approval or a
  payment under `block` still names the amount: it goes to whoever is deciding
  the payment, not to the requester.
- `GET /finance/reports/fund-balances?format` (`finance.view`) —
  **Finance Administration › Reports › Restricted funds**: every restricted fund, closed ones
  included, with the five figures and totals. CSV via `SafeCsvWriter`.

## The deadline for claiming expenses _(2026-10-12)_

Under an IRS accountable plan, a reimbursement is tax-free only if the expense
is substantiated within a reasonable time of being incurred; the safe harbor is
60 days (Treas. Reg. 1.62-2(g)(2)). A department sets what a late line does.

**Settings** (`app/utils/finance_settings.py`, the reader; written through
`PATCH /organization/settings` by `settings.manage`, like the dual-approval
threshold, because it binds the finance officers):

| Key                           | Values                 | Default |
| ----------------------------- | ---------------------- | ------- |
| `finance.substantiation_mode` | `off`, `warn`, `block` | `off`   |
| `finance.substantiation_days` | whole days, 1–60       | 60      |

Anything unreadable falls back to the default rather than raising (CLAUDE.md
pitfall #19). The 60-day cap keeps a department from loosening the safe harbor.
`GET /finance/settings` reports both, and answers `finance.request` so the
expense form can warn a member while they enter a date.

**Grading, once, at submission.** `submit_expense_report` records
`submitted_at` and, unless the mode is `off`, marks each line whose incurred
date is more than the allowed days before the submission day (the department's
calendar) as `substantiated_late`. The incurred date is the date the member
wrote (`expense_substantiation.incurred_day`), not a timezone conversion of its
stored midnight. Under `block` a late line refuses the submission (400, naming
up to three lines). The grading is stored, so changing the rule later does not
re-grade a submitted report.

**Approving under `warn`.** Every human approval of a report with a late line
must acknowledge it — `acknowledgeLateSubstantiation: true` on
`POST /finance/approvals/{id}/approve` and on the manual approve endpoint,
`acknowledge_late_substantiation: true` on the emailed-token endpoint — or it is
refused with 400 (`LateSubstantiationNotAcknowledgedError`). The first
acknowledgement is recorded on the report (`late_acknowledged_by`,
`late_acknowledged_at`; an emailed-token approval records the time with no
user). A chain that would complete with nobody acknowledging — notification
steps only — leaves the report waiting for approval with nothing pending in
its chain, the same hold the dual-approval threshold uses; it is listed on
**Approvals** under the manual decisions with `awaitingLateAcknowledgement`,
and a manual approval that acknowledges completes it.

**What the API reports.** Expense reports carry `submittedAt`,
`lateLineCount`, `lateAcknowledgedBy`, `lateAcknowledgedAt` and, on detail
responses, `awaitingLateAcknowledgement`; each line carries
`substantiatedLate`. Pending approvals and the manual-decision list carry
`lateLineCount`. The public token detail carries `late_line_count` (a count
only).

**Screens.** The expense form warns beside a date older than the deadline. The
report's page marks each late line and says whether an approver has confirmed
them. Approving asks _"Approve late expenses?"_ first, on the Approvals list, the
report's page and the manual panel alike; the emailed-link page needs a tick.
**Finance Administration › Reports › Outside the accountable plan**
(`GET /finance/reports/late-substantiation?start&end&format`, `finance.view`)
lists every late line on a report paid in the period — member, incurred and
submitted dates, days taken, who confirmed it, amount — with a CSV, for payroll.

## Who may charge a category's lines _(2026-10-14)_

Migration `252c7517d80a` adds `budget_categories.charge_access` (`open` |
`restricted`, nullable: null inherits the parent's, and a top-level null is
open, so existing data is unchanged) and `budget_category_charge_positions`
(the named positions). It guards on create_all-only tables and drops both on
downgrade.

`app/services/finance_budget_access.py` is the one definition of three
questions: the rule in force for a category, whether a member may charge a
line, and whether a member may change the rule. **Answerable** positions are
the line's own owner and the owner of its category or of any category above
it, so the owner of the parent keeps every restricted line beneath it. The
walk is bounded at 20 levels so a cycle stored by hand cannot hang it. The
request-form picker (`list_budget_options`, which also labels a line by its
category path), the check on every purchase, check and expense request write,
the category responses and the owner's screen all ask it. `finance.manage`
is exempt (the endpoints pass no `charger_id` for a manager, as
`_requester_scope` does for request ownership), and a request already on a
line stays editable after the line is restricted.

| Endpoint                                                | Permission                                                                      | Notes                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /finance/charge-access`                            | authenticated                                                                   | The categories the caller may set (their own and those below) with the rule on each; empty for a non-owner  |
| `PUT /finance/budget-categories/{cat_id}/charge-access` | `finance.manage`, or a holder of an owner position on the category or one above | Audit event `finance.budget_category_charge_access_updated`; named positions are kept only while restricted |

A category's parent can now be changed from the settings dialog; the server
refuses a cycle (`_refuse_category_cycle`). Frontend: `ChargeAccessFields`
(shared by the category dialog and `ChargeAccessSection`), `chargeAccess.ts`
(wording only, no rule) and `budgetCategoryTree.ts` (tree order, path labels,
subtotals).

## Cash advances _(2026-10-14)_

Money handed to a member before an expense — a conference, a supply run — under
the same accountable plan as reimbursements. The IRS's fixed-date safe harbor
(Treas. Reg. 1.62-2(g)(2)) gives the member 60 days after the expense to
substantiate it (the department's existing deadline, above) and **120 days
after the advance** to return what was not spent; past that the excess is the
member's wages. `app/services/cash_advances.py` holds the rules.

**An advance is a check request** (owner decision, 2026-10-14) with
`check_requests.is_advance` set at creation (migration `a39a1999776f`). It goes
through the same approval chain, dual-approval threshold and **Issue Check**
step as any check, paid to the member who requested it, and the requester
separation of duties applies (the requester cannot issue it). It **charges no
budget line or restricted fund** — nothing has been spent yet — so create and
edit refuse a `budget_id` or `fund_campaign_id` (400), the functional-class
endpoint refuses it, and approval and issue move no budget total.

**Accounting for it.** An expense report names the advance it accounts for
(`expense_reports.advance_id`, `SET NULL`), which must be the submitter's own
issued advance in the same department (`assert_settleable`, pitfall #14c); it
can be changed only while the report is a draft. On submission
`_apply_advance` locks the advance's row, reads its balance through locking
reads (pitfall #27) and fixes `advance_applied`: the report's total, up to what
the advance still has outstanding. A report against an advance already fully
accounted for is refused. The report's lines charge their budget lines when it
is paid, as any report's do; `advance_applied` of it was already paid to the
member, and only the rest is reimbursed.

`outstanding = amount − accounted − returned`, where **accounted** is
`advance_applied` over the linked reports that are submitted, awaiting
approval, approved or paid — submitting is what substantiates the expense, so
a report waiting on an approver counts, and a denied or cancelled one stops
counting and its share is owed again. **Returned** is the `advance_returns`
the finance office records: `POST /finance/advances/{id}/returns`
(`finance.manage`; amount, date — not in the future or before the advance —
method, reference, notes), refused over what is outstanding and for the member
who owes it, audit-logged `finance.advance_return_recorded`. A return recorded
by mistake can be removed (`DELETE …/returns/{return_id}`, audit-logged) until
an export carries it, and not while an export is being prepared (409,
_2026-12-22, FIN2-33_). An advance with a report or return against it cannot be
voided; since 2026-12-01 (FIN2-26) the void checks with locking reads, so a
report or return committed while the void waited is seen.

**Overdue.** An issued advance still outstanding past its deadline is
**overdue**. While a member has one, submitting another advance is refused
(400, naming it); ordinary check requests, purchases and reimbursements are
not blocked (owner decision, 2026-10-14). The deadline follows one of the two
IRS safe harbors, which the department chooses _(owner decision 2026-11-01,
built 2026-11-06)_:

- **Fixed date** (`fixed_date`, the default): 120 days after the check
  (`ADVANCE_RETURN_DAYS`, fixed at the safe harbor, not configurable).
- **Periodic statements** (`periodic_statement`, Treas. Reg.
  1.62-2(g)(2)(ii)): a statement falls on each calendar-quarter end after the
  check — never on the check's own day — on the department's calendar
  (`scheduling_timezone`). The advance is due through the end of the 120th
  day after the **first** statement: what it listed was everything not yet
  accounted for, so anything still outstanding then was on it. Later
  statements remind; they do not move the deadline.

The setting is `finance.advance_return_method` in the organization settings
(`PATCH /organization/settings`, `settings.manage`; absent or unreadable is
`fixed_date`), reported by `GET /finance/settings` as `advanceReturnMethod`.
An advance takes the method in force **when its check is issued**
(`check_requests.advance_return_method`, migration `fd900bc2c9e7`) and keeps
it, so changing the setting moves no running deadline; advances issued before
2026-11-06 have none and read as fixed-date. `AdvanceBalance.due_at` in
`app/services/cash_advances.py` is the one place either deadline is worked
out, and `overdue`, the submission block, the advance page and the advances
report all read it.

**Statements.** The daily `advance_statements` task
(`app/services/cash_advance_statements.py`) emails the holder of each
outstanding periodic-method advance the statement for the latest quarter end
on or before today: the advance, what is outstanding and the date to account
for it by. Email only, never SMS, and not subject to the member's email
preferences — the deadline runs from it. Each is recorded in
`advance_statements` (`statement_date`, `due_date`, `outstanding`,
`emailed_at`), unique per advance and quarter: a run claims the row, commits,
then sends and stamps `emailed_at`, so a second run sends nothing and a row a
crash left unstamped goes out on the next one (at least once). A quarter the
scheduler misses entirely is not sent late, and _(2026-12-23)_ nor is a row left
unstamped once a newer quarter is due or the advance is settled; one sent on a
later run states what is outstanding then. The advance's page lists the
statements — those emailed, with what each listed, the ones due so far and
the next.

**On a member's behalf** _(owner decision 2026-11-01, built 2026-11-06)_. A
`finance.manage` holder can raise an advance for a named member:
`advanceHolderId` on `POST /finance/check-requests` (403 without
`finance.manage`; 400 unless it is an advance and the member is a current
member of the department — active or probationary). The member becomes
`requested_by` and **holds** it: it is paid to them, it is theirs to account
for, their overdue advance blocks it, and its statements go to them. The
officer is stored in `check_requests.raised_by`, shown on the advance's page
("Raised by … for …") and audit-logged `finance.advance_raised_on_behalf`.
Separation of duties binds the officer as it binds the holder: they cannot
approve it (`approve_step`, `manual_approve`; on an emailed-link step whose
address is theirs, `approve_by_token`) or issue its check (`assert_not_raiser`).
Raising one's own id is an ordinary advance. Only an advance can be raised on
someone else's behalf.

**Endpoints.**

| Endpoint                                      | Permission                                            | What                                                                                                                                |
| --------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET /finance/advances?mine&outstanding_only` | `finance.request`, `finance.view` or `finance.manage` | issued advances with amount, accounted, returned, outstanding, `dueAt`, `overdue`; a requester sees only their own                  |
| `GET /finance/advances/holders`               | `finance.manage`                                      | the current members an advance can be raised for (`id`, `name`, `legalName`)                                                        |
| `GET /finance/advances/{id}`                  | same as the list                                      | one advance with its reports (`advanceApplied` of each), returns, `raisedByName` and, on the periodic method, `statements`          |
| `POST /finance/advances/{id}/returns`         | `finance.manage`                                      | record returned cash                                                                                                                |
| `DELETE /finance/advances/{id}/returns/{rid}` | `finance.manage`                                      | remove an unexported return                                                                                                         |
| `GET /finance/reports/advances?format`        | `finance.view`                                        | every advance not yet fully accounted for, oldest first, with the total outstanding and the part overdue; `format=csv` downloads it |
| `PUT /finance/export/advance-accounts`        | `finance.manage`                                      | the QuickBooks accounts (see QuickBooks Export below)                                                                               |

**Screens.** The check request form has **This is a cash advance to me**,
which hides the budget and fund, fills the payee with the member's legal name
and warns while one of their advances is overdue; its hint states the
department's deadline method. For the finance office it reads **This is a
cash advance** and adds **Advance for** (Me, or a member), which makes the
payee follow the member chosen. **Finance › Approval Chains** has the **Cash
advance deadline** card for the method. An issued advance's page
shows **Accounting for this advance** — the balance, due date, the reports and
the returns — with **Record returned cash** for the finance office. The expense
report form offers **Accounts for a cash advance** when the member has an open
one, and the report's page links back to it. **Finance Administration › Reports › Cash
advances** lists what is still owed.

**Board reports.** The payments register shows cash as it moved: an advance's
check as **Cash advance**, a report accounting for one at only what was paid
beyond it (its description says how much came from which advance), and
returned cash as a negative **Advance returned** row. Functional expenses
leave the advance and its returns out and count the report's lines in full
when it is paid, so the two reports differ by the advances paid and not yet
accounted for, and for a period with advances in it the register no longer
totals exactly to the change in budget-vs-actual **Spent**.

## Reimbursing a purchase _(2026-10-23)_

A member who buys an approved purchase with their own money is paid back by
check, without anyone re-keying the purchase. Three records, linked (migration
`4250eb8b8378`); the rules are in `app/services/finance_reimbursement.py`.

1. **Purchase request → expense report.** On an approved, ordered or received
   request, its requester chooses **Request Reimbursement** (what they paid,
   when, where). `POST /finance/purchase-requests/{id}/reimbursement-report`
   raises a draft expense report with `purchase_request_id` set and one line
   copied from the request: its budget line, restricted fund, functional class,
   vendor and receipt. Only the member who raised the request may claim it —
   not the finance office on their behalf, because a report pays whoever files
   it. One report claims a purchase at a time; a denied one lets another
   follow.
2. **Expense report → check request.** The report is submitted and approved
   like any other. On the approved report the finance office chooses **Pay by
   Check** (`POST /finance/expense-reports/{id}/reimbursement-check`,
   `finance.manage`; optional mailing address and memo). That raises a check
   request with `expense_report_id` set, in the member's name and payable to
   their legal name, for what the report still owes (`amountOwed`: the total
   less any cash advance), and **submits it through the check-request approval
   chain** (owner decision, 2026-10-23). **Mark Paid** stays for cash, direct
   deposit and the rest. While a check is paying a report, neither a second
   check nor Mark Paid is accepted.
3. **Check issued → report paid.** Issuing the check marks the report paid
   (method `check`, dated by the check) and closes the request as
   **reimbursed**. The usual separation of duties applies: the member cannot
   approve or issue their own check.

**Counted once.** Each record counted its own money when it settled alone, so
the link decides which one carries it:

| Record           | Budget line                                                   | Restricted fund                                     | Board reports and QuickBooks                       |
| ---------------- | ------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------- |
| Purchase request | estimate encumbered until the report is paid, then released   | estimate committed until the report is **approved** | not shown once reimbursed                          |
| Expense report   | lines spent when it is paid                                   | lines committed when approved, spent when paid      | shown **through the check**                        |
| Check            | charges nothing (`budget_id` and fund refused, as an advance) | charges nothing                                     | the report's payment: dated by it, with its number |

The request's release and the report's spend on a line are applied in one
budget mutation, so a nearly full line is not refused for counting both at
once. A purchase claimed by a submitted report cannot be marked paid or
cancelled (400, naming the report); a draft claim does not hold it, and is
refused on submission once the request has been settled another way.

**Voiding the check** puts the report back to approved and unpaid, reverses
its lines' spend, and reopens the request — to received, ordered or approved,
from its own timestamps — with its estimate encumbered again, so another
check can be cut. That re-encumbrance is held to the line's ceiling like any
other: if the line has since been cut below it, the void is refused (409) until
the budget is amended.

**QuickBooks.** A report paid by a reimbursement check is exported as that
check's entry: its lines' debits and the bank (and, where an advance covers
part, advances-account) credits, under the **check's** request number, so a
report voided and paid again posts under a number QuickBooks has not seen. The
first export records that entry on the check (`check_requests.qb_export_entry`,
`[account, debit, credit, description]` per row) and stamps the report too. A
check voided after that export is reversed from the recorded entry with every
row's sides swapped, as `CK-…-V`, in the export covering the void — never from
the account mappings, which may have moved since. The report's own stamp is
cleared on the void so its next payment is exported afresh.

**Board reports.** The payments register shows the report once, on the
check's date and with its check number, and a voided reimbursement check as a
negative row on the day of the void; functional expenses count the report's
lines when the check is issued and take them back when it is voided; the
as-of spent on budget-vs-actual counts them between the two dates. Re-running
an earlier period after a void therefore still shows what was paid in it.

**Screens.** The purchase request shows **Request Reimbursement** to its
requester, a link to the report claiming it, and **Reimbursed** once paid;
**Mark Paid** and **Cancel Request** are hidden while a submitted claim holds
it. The expense report links to its purchase and its check, and shows **Pay by
Check** beside **Mark Paid** to the finance office. The check request links to
the report it pays and offers no expense classification of its own.

## Board reports _(2026-10-12)_

**Finance Administration › Reports** (`/finance/reports`, `finance.view`) holds the reports a
treasurer takes to a board meeting. Each is a JSON endpoint for the
screen and the same endpoint with `format=csv` for the download, built from one
query, so the file matches what was shown. The page formats what the server
sends and sums nothing itself (CLAUDE.md pitfall #29). **Print** uses the
browser's print; the global print stylesheet drops the navigation and buttons,
and the page hides its selectors, so the printout is the report under a heading
naming the year and date it covers. There is no PDF generator; a browser's
_Save as PDF_ does that job.

These reports are in `app/services/finance_report_service.py`
(`FinanceReportService`). Every query filters `organization_id`; a fiscal year
belonging to another department answers 404.

| Endpoint                                                            | What it returns                                                                                                                                                                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /finance/reports/budget-vs-actual?fiscal_year_id&as_of&format` | each budget line of the year, through `as_of` (default: the department's today), with a total row                                                                                                                                          |
| `GET /finance/reports/amendment-log?fiscal_year_id&format`          | every amendment on the year's lines, oldest first, with who entered, approved and decided it                                                                                                                                               |
| `GET /finance/reports/payments-register?start&end&format`           | every payment dated in the period, oldest first, with a total; at most 366 days (400 beyond that)                                                                                                                                          |
| `GET /finance/reports/expense-summary-by-member?start&end&format`   | what each member was reimbursed in the period _(2026-11-06)_                                                                                                                                                                               |
| `GET /finance/reports/dues-delinquency?start&end&format`            | dues falling due in the period: collection totals, and each member overdue today _(2026-11-06)_                                                                                                                                            |
| `GET /finance/reports/purchases-by-vendor?fiscal_year_id&format`    | the year's approved and paid purchase requests, by vendor _(2026-11-06)_                                                                                                                                                                   |
| `GET /finance/reports/screening-costs?fiscal_year_id&format`        | expected medical screening costs from today to the year's end, by billing month and requirement, against the chosen category's budget _(2026-12-17)_; in `screening_cost_forecast.py`, see `MEDICAL_SCREENING_MODULE.md` "Screening costs" |

**Budget vs actual, through a date.** The report answers "where did this line
stand at the end of the day on `as_of`", in the department's timezone
(`resolve_scheduling_timezone`):

- **Original** is the line's amount less every confirmed amendment, which is
  what it was when the budget was set.
- **Amendments** are the confirmed amendments that had taken effect by then:
  the time a second officer confirmed it (`decided_at`), or, for one confirmed
  before confirmation was recorded, when it was entered. Pending and rejected
  amendments never count. **Budget** is the two together.
- **Spent** is summed from the payments themselves, by their dates, the way
  each moved the line's running total: a paid purchase request at `paid_at`
  (actual amount, else the estimate), a check at `check_date` until its
  `voided_at`, an expense report's line items at the report's `paid_at`.
- **Committed** (approved, not yet paid) is shown only when `as_of` is today.
  Encumbrances carry no history, so there is no honest figure for an earlier
  date; `includesCommitted` says which kind of report it is, and the CSV leaves
  the column blank.
- On today's report each line also carries its running total
  (`runningSpent`), and `runningSpentDiffers` flags a line whose running total
  disagrees with the payments summed for it. The screen prints the running total
  under the line name. A difference means the running total was adjusted by
  hand or predates a payment's date being recorded; the report shows the dated
  figure because that is the one that agrees with the payments register.

**Payments register.** One row per payment in the period, each on the
department's calendar day: purchases (`PR-`, payee is the vendor),
reimbursements (`ER-`, payee is the member, budget line lists every line its
items were charged to), checks (`CK-`, with the check number) and **voided
checks**, which appear as a second, negative row on the day they were voided.
For any period it totals to the change in **Spent** over the same period on
the budget-vs-actual report, for payments charged to that year's lines.

**Amendment log.** Every amendment with its line, amount, reversal flag,
reason, the approval it cites (who and when), who entered it and when, and its
status with who confirmed or rejected it and their note. `confirmedNet` is what
the confirmed amendments moved the year's budget by.

**Expenses by member, dues delinquency, purchases by vendor** _(2026-11-06;
owner decision 2026-11-01)_. The rest of the original plan, each `finance.view`
with a CSV:

- **Expenses by member** is the payments register for the same period,
  totalled by the member who submitted each report: the expense reports paid
  to them directly or by reimbursement check, less any of those checks voided
  in the period. It is built from `payments_register` itself, so its total is
  the register's reimbursements to the cent; what a cash advance covered is not
  counted again.
- **Dues delinquency** takes the dues falling due in the period (the
  department's calendar) and reports `get_dues_summary`'s expected, collected,
  waived and outstanding over them (waived is `waived_portion`, the unpaid
  part of each waived record, in both _(2026-11-27)_), then each member with a record there that
  is overdue **today** by `dues_overdue_clause` — the rule the dues screen, its
  summary and the daily task use, grace periods and late fees included as the
  dues code applies them. A partly paid record is not overdue under that rule
  and is not listed. A member's amount overdue is the amount due (a charged
  late fee is already in it) less what was paid; the late fees are shown too.
- **Purchases by vendor** groups a fiscal year's purchase requests by vendor,
  ignoring case and spacing, under the spelling used most. Approved, ordered
  and received ones are **open** at their estimate; paid ones, and ones the
  member bought and was reimbursed for, are **paid** at the actual amount, else
  the estimate (the payments register's figure). Drafts, pending, denied and
  cancelled requests are left out.

**CSV.** Written with `SafeCsvWriter`. Amounts are written as numbers, not
formatted text, so a negative (a void, an overspent line) stays a number a
spreadsheet will total. A text cell beginning `-` would have been escaped as a
formula. Filenames come from `descriptive_filename` and name the year or
period.

## Screening invoices _(2026-12-22)_

A clinic's bill and the screening visits it covers (owner decision 2026-12-18;
`services/screening_invoice_service.py`, page `/finance/screening-invoices`).
Every endpoint takes `finance.manage` **or** `medical_screening.manage`, and
reads that name a member are audited. A visit carries member, date and cost,
never the screening type or result.

- `GET /finance/screening-visits?start&end`: visits an invoice could still
  cover (paid by the department, on no invoice), newest first, at most 1,000.
- `GET /finance/screening-invoices?paid_year`: open ones first, at most 500,
  each with the billed amount, the marked visits' total and the difference.
- `POST /finance/screening-invoices`, `GET`/`PATCH`/`DELETE …/{id}`: a clinic's
  invoice number twice is 400; `PATCH {status: "paid", paidOn}` settles it and
  `{status: "open"}` reopens it; a paid invoice cannot be deleted.
- `PUT …/{id}/visits` with `chargeIds`: replaces the whole set; refused once
  paid.

While an invoice is paid, the screening side refuses to change its visits'
date, cost or payer. Nothing is posted to a budget line. Finance
Administration lists the page under **Reports** _(2026-12-27)_, and Medical
Screening's **Clinic invoices** button opens it too.

## Context

Fire departments need internal financial workflows (budgets, purchase approvals, dues, expense reimbursements) but most use external accounting software like QuickBooks for actual bookkeeping. This module fills the gap: it provides the **internal operational finance workflows** that QuickBooks doesn't handle, with export capabilities to feed data into external accounting tools.

This is a **standalone module** (`/finance`) separate from the existing `grants-fundraising` module, but cross-referencing its data for dashboards and reports.

**Explicitly excluded:** General ledger, AP/AR, payroll, bank reconciliation, invoice generation, tax prep, chart-of-accounts management.

---

## Phase 1: Foundation & Budget Tracking

### Backend

**New model file:** `backend/app/models/finance.py`

Tables:

- **`fiscal_years`** — id, organization_id, name (e.g., "FY2026"), start_date, end_date, status (enum), is_locked, created_by, created_at, updated_at
- **`budget_categories`** — id, organization_id, name, description, parent_category_id (self-referential for hierarchy), sort_order, is_active, qb_account_name (optional QuickBooks mapping), created_at, updated_at
- **`budgets`** — id, organization_id, fiscal_year_id (FK), category_id (FK), amount_budgeted `Numeric(12,2)`, amount_spent `Numeric(12,2)` (denormalized for performance), amount_encumbered `Numeric(12,2)` (pending POs), notes, station_id (FK, nullable — for per-station budgets), created_by, created_at, updated_at

Enums:

- `FiscalYearStatus`: DRAFT, ACTIVE, CLOSED

Budget categories are the department's own; none are seeded.

**New schema file:** `backend/app/schemas/finance.py`

- FiscalYearCreate/Update/Response
- BudgetCategoryCreate/Update/Response
- BudgetCreate/Update/Response, BudgetSummaryResponse (with % used, remaining)

**New service file:** `backend/app/services/finance_service.py`

- FiscalYear CRUD (with constraint: only one active per org)
- BudgetCategory CRUD (hierarchical)
- Budget CRUD with auto-recalculation of amount_spent from linked transactions
- Budget health check (% consumed, projected overspend)

**New endpoint file:** `backend/app/api/v1/endpoints/finance.py`

- `GET/POST /finance/fiscal-years`
- `GET/PUT /finance/fiscal-years/{id}` — create and update refuse (400) an end date before the start date, "A fiscal year's end date cannot be before its start date." _(2026-11-27)_, and dates that share a day with another year _(2026-12-22, FIN2-8)_
- `POST /finance/fiscal-years/{id}/adopt`, `/activate`, `/begin-close`, `/lock`
  and `GET /finance/fiscal-years/{id}/open-items` — see "Starting, closing and
  locking a year"
- `GET/POST /finance/budget-categories`
- `PUT/DELETE /finance/budget-categories/{id}` — a delete deactivates instead when the category is in use: by a budget line, budget request or approval chain, and _(2026-12-23)_ by a sub-category, a reimbursement type or the medical screening cost forecast
- `GET/POST /finance/budgets`
- `GET/PUT /finance/budgets/{id}`
- `GET /finance/budgets/summary` (aggregated budget-vs-actual). `percentUsed` is spent plus encumbered over total budgeted, two decimals, as on every budget line and as `totalRemaining` counts it _(2026-12-14, #5252; it was spent alone, so 20% spent and 30% committed read 20% used beside 50% left)_

**Register in:** `backend/app/api/v1/api.py` — `api_router.include_router(finance.router, prefix="/finance", tags=["finance"])`

**Availability:** Module visibility is controlled per organization via the organization's `enabled_modules` setting (Organization/Admin Settings), not a deployment env var. The router is included with `dependencies=module_gate("finance")`, so its requests answer 403 while the module is off.

**Permissions** (add to `backend/app/core/permissions.py`):

- New category: `FINANCE = "finance"`
- `finance.request` — Create, submit and track your own purchase requests, expense reports and check requests (every member; see **Who may do what with a request** above)
- `finance.view` — View financial data, budgets
- `finance.manage` — Manage budgets, fiscal years, categories
- `finance.approve` — Approve purchase requests, expenses, check requests (used as a fallback approver type when no chain is configured)
- `finance.configure_approvals` — Manage approval chains and steps (typically Treasurer or admin only)

### Frontend

**New module:** `frontend/src/modules/finance/`

- `index.ts` — barrel export
- `routes.tsx` — `getFinanceRoutes()`
- `types/index.ts` — TypeScript interfaces and enums
- `services/api.ts` — module axios instance (with auth interceptors per CLAUDE.md)
- `store/financeStore.ts` — Zustand store. _(2026-11-27)_ It empties itself when the signed-in user changes (it subscribes to the auth store), each list keeps only its newest answer and is emptied on a failed load, a detail fetch drops another record's copy at once and ignores a stale answer, and the purchase, expense and check submits rethrow so a refused submit no longer shows the success toast. The list services ask for `limit: 1000` (the API maximum; it was the default 100). There is still no paging

Pages (Phase 1):

- `FinanceDashboardPage` — `/finance` — overview with budget health cards
- `BudgetsPage` — `/finance/budgets` — budget list with category breakdown
- `BudgetDetailPage` — `/finance/budgets/:id` — the line's amounts, amendments and linked requests
- `FiscalYearSettingsPage` — `/finance/settings` — fiscal year + category management (protected: `finance.manage`)

**Register in:** `frontend/src/App.tsx` — add `{getFinanceRoutes()}` inside protected route block

### Migration

No migration creates the original finance tables (`fiscal_years`,
`budget_categories`, `budgets` and the request tables): they are built from the
models by `create_all()` at startup (CLAUDE.md pitfall #26). Later columns
arrive through ordinary migrations.

---

## Phase 1B: Configurable Approval Chains

Modeled after the existing `MembershipPipeline` / `MembershipPipelineStep` / `ProspectStepProgress` pattern in the codebase, but tailored for financial approvals.

### Concept

An **Approval Chain** is a reusable template that defines _who_ must approve a financial request and _in what order_. Each organization configures chains for different scenarios. When a request is submitted, the system determines which chain applies and creates step-by-step approval records.

### Backend

**Additional tables in `finance.py`:**

- **`approval_chains`** — id, organization_id, name (e.g., "Training Purchase Approval", "Large Equipment Purchase"), description, applies_to (enum: PURCHASE_REQUEST, EXPENSE_REPORT, CHECK_REQUEST, ALL), min_amount `Numeric(12,2)` (nullable — threshold floor), max_amount `Numeric(12,2)` (nullable — threshold ceiling), budget_category_id (FK, nullable — restrict to specific category), is_default (bool — fallback chain when no threshold/category match), is_active, created_by, created_at, updated_at

- **`approval_chain_steps`** — id, chain_id (FK approval_chains, ondelete CASCADE), step_order (Integer — 1, 2, 3...), name (e.g., "Training Officer Review", "Board of Trustees Approval"), step_type (enum: APPROVAL, NOTIFICATION — see below), approver_type (enum: POSITION, PERMISSION, SPECIFIC_USER, EMAIL; nullable for NOTIFICATION steps that only use `notification_emails`), approver_value (String — position slug like "training_officer", permission like "finance.approve", user_id, or email address), notification_emails (JSON array, nullable — additional email addresses to notify when this step is reached or completed), email_template_id (FK, nullable — custom email template; uses default approval request/notification template if null), allow_self_approval (bool, default false), auto_approve_under `Numeric(12,2)` (nullable — auto-approve if amount below this), required (bool, default true — skippable steps), created_at

- **`approval_step_records`** — id, chain_id (FK), step_id (FK approval_chain_steps), entity_type (enum: PURCHASE_REQUEST, EXPENSE_REPORT, CHECK_REQUEST), entity_id (String — FK to the actual request), status (enum: PENDING, APPROVED, DENIED, SKIPPED, AUTO_APPROVED), assigned_to (FK users, nullable — reserved and never written: who may act on a step is decided from the step's approver_type/approver_value at the moment someone acts, see **Who may act on a step** below), acted_by (FK users, nullable), acted_at (DateTime, nullable), notes (Text, nullable), created_at

Enums:

- `ApprovalEntityType`: PURCHASE_REQUEST, EXPENSE_REPORT, CHECK_REQUEST, REIMBURSEMENT_REQUEST
- `ApprovalStepType`: APPROVAL, NOTIFICATION
- `ApproverType`: POSITION, PERMISSION, SPECIFIC_USER, EMAIL
- `ApprovalStepStatus`: PENDING, APPROVED, DENIED, SKIPPED, AUTO_APPROVED, SENT

**Step types explained:**

- **APPROVAL** — Requires a human to approve or deny. The chain pauses here until someone acts. This is the default.
- **NOTIFICATION** — Marked SENT as soon as it is reached, and the chain moves to the next step. It does not block the chain and **sends no email or in-app notice**: it only records on the request that the step was passed.

**EMAIL approver type:** When `approver_type = EMAIL`, the `approver_value` is a single email address (a comma-separated list is refused when the step is saved). This supports:

- External approvers who aren't system users (e.g., a Township Trustee who doesn't have a login)
- For APPROVAL steps with EMAIL type, the system generates a secure token link (like the existing `TrainingApproval.approval_token` pattern) so the external party can approve/deny via a one-click email link without logging in
- **A token follows the step's current approver** _(2026-10-04)_: approving or denying by token is refused — answered like an unknown token, 404 — once the step is no longer an EMAIL approval step, so a link mailed before an admin reassigned the step to a position or a member stops working
- **Approval tokens are single-use and consumed atomically** _(2026-08-16)_: the token row is locked (`SELECT … FOR UPDATE`) while the action runs and the token is cleared on approve/deny, so a forwarded or double-clicked link cannot action a step twice — the second attempt sees the step as already actioned

### How It Works

**Chain resolution (on submit):**

1. Look up chains matching `applies_to` + `budget_category_id` + amount within `min_amount`/`max_amount` range. `applies_to` must be the request's own type: a purchase-request chain never routes an expense report or a check request _(since 2026-10-17; owner decision 2026-11-01 "match own type only")_
2. If multiple match, use the most specific (category + amount > category only > amount only > default)
3. If no chain matches, use the org's `is_default` chain
4. If no default chain exists (or the chain has no steps), the request waits in `pending_approval` with no approval steps, and anyone with `finance.approve` other than the requester approves or denies it directly from the request's detail page (`/finance/approvals/manual/...`)

**Step progression:**

```
Member submits PR for $3,000 in Training budget
  → System resolves chain: "Training Purchases > $1,000"
  → Step 1: Training Officer (APPROVAL, position: "training_officer") → PENDING
  → Step 2: Board of Trustees (APPROVAL, position: "trustee") → waiting
  → Step 3: Record for the Treasurer (NOTIFICATION) → waiting

Training Officer approves Step 1 → Step 2 becomes PENDING
  → The step appears on the Approvals page of members holding the "trustee" position

Any Trustee approves Step 2 → Step 3 fires automatically
  → Marked SENT (no email is sent for a NOTIFICATION step)
  → All steps complete → PR status → APPROVED
  → Budget encumbrance applied
```

**Example chain configurations:**

| Chain Name        | Applies To       | Amount Range            | Steps                                                                                                                     |
| ----------------- | ---------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Small Purchase    | PURCHASE_REQUEST | $0 - $500               | 1. Any officer (APPROVAL, permission: `finance.approve`)                                                                  |
| Medium Purchase   | PURCHASE_REQUEST | $500 - $5,000           | 1. Dept officer (APPROVAL) → 2. Treasurer (APPROVAL) → 3. Accountant noted (NOTIFICATION)                                 |
| Large Purchase    | PURCHASE_REQUEST | $5,000+                 | 1. Dept officer → 2. Treasurer → 3. Board of Trustees → 4. Accountant noted (NOTIFICATION)                                |
| Training Expense  | EXPENSE_REPORT   | any, category: Training | 1. Training Officer → 2. Treasurer                                                                                        |
| Uniform Reimb.    | EXPENSE_REPORT   | any, category: PPE      | 1. Quartermaster → 2. Treasurer                                                                                           |
| General Expense   | EXPENSE_REPORT   | (default)               | 1. Any officer (permission: `finance.approve`)                                                                            |
| Check Request     | CHECK_REQUEST    | (default)               | 1. Treasurer → 2. President → 3. Accountant noted (NOTIFICATION)                                                          |
| External Approval | PURCHASE_REQUEST | $10,000+                | 1. Chief → 2. Township Trustee (APPROVAL, EMAIL: trustee@township.gov — token link) → 3. Notify department (NOTIFICATION) |

**Special behaviors:**

- `auto_approve_under`: If a step has this set and the request amount is below it, the step is automatically marked APPROVED (e.g., Training Officer auto-approves training expenses under $100)
- `allow_self_approval`: By default false — prevents the requester from also being the approver at any step. Set true for positions like Treasurer submitting their own expense reports (they still need the next step's approval)
- `required`: stored, but nothing reads it — every approval step must be acted on
- **NOTIFICATION steps**: Auto-advance as soon as they are reached and are marked SENT. No email is sent, and `email_template_id` is not read
- **EMAIL approver for APPROVAL steps**: Generates a time-limited secure token (reuses the `TrainingApproval` token pattern). The email contains "Approve" and "Deny" buttons that link to a public endpoint (`POST /api/public/v1/finance/approvals/{token}/approve` and `/deny`; `GET /api/public/v1/finance/approvals/{token}` shows the request). The token expires 7 days after it is issued. If expired, the step must be re-sent or manually handled by an admin
- **`notification_emails`**: stored on the step, but nothing reads it, so no "heads up" email is sent

### Who may act on a step _(2026-10-04)_

Approve and deny check the caller against the step's named approver. **Being named is the grant** _(owner decision 2026-11-01, built 2026-11-06)_: the endpoints admit any member, and a member a step names may approve or deny that step without `finance.approve`. A caller without `finance.approve` whom the step does not name is refused (403, "Only the approver this step names can act on it.") before the step's order or its request is read (`may_reach_step`). It reaches that step only — not a later step naming someone else, another request, a step that names nobody, the manual decision on a request no chain routes, or the Approvals page. The rule lives in one place, `app/services/finance_approver_matching.py`, and the pending list, the request detail pages and the coverage report all read it from there:

| `approver_type` | Who matches                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| _(none)_        | any active `finance.approve` holder — the behaviour before enforcement                                                                                                         |
| `position`      | an active member holding a position in the same organization whose slug equals `approver_value` (case-insensitive)                                                             |
| `permission`    | an active member granted `approver_value` by the normal permission check, so `*`, module wildcards, rank defaults and legacy permission names count as they do everywhere else |
| `specific_user` | the member whose id is `approver_value`                                                                                                                                        |
| `email`         | the active member whose account email is `approver_value` (case-insensitive); an outside approver uses the emailed link instead                                                |

- **Override.** A `finance.configure_approvals` holder who also holds `finance.approve` (`may_override`) and does not match may still approve or deny by giving `overrideReason` (up to 2000 characters). Without one the call is refused with 403, naming who the step is assigned to. Anyone else who does not match gets 403 "This step is waiting on …".
- **Separation of duties is unaffected.** The requester can never approve their own request, override or not; a requester may still deny (withdraw) their own.
- **Audit.** `finance.approval_step_approved` / `finance.approval_step_denied` record `override`, `approver_type`, `approver_value`, and `override_reason` when overriding; an override is logged at `warning`.
- **Steps are validated when saved.** Setting an approver on an approval step requires a value that resolves: a position slug that exists in the organization, an active member of the organization, a known permission name (or `*`; a module wildcard such as `finance.*` is refused), or one valid email address. A step saved before this rule keeps working and can still be renamed; changing its approver re-validates it. Notification steps are not checked.
- **Detail pages.** Each entry in a request's `approvalSteps` carries `assigneeLabel`, and, for the viewer, `canAct` / `requiresOverride` on the step the request is waiting on, so a page does not re-derive the rule. A member who is one of a request's approvers (`reviews_entity`) opens it even when it is another member's, which is where a named member without `finance.approve` acts.
- **Finding steps nobody can act on.** `GET /finance/approval-chains/approver-coverage` lists every approval step with the number of active members who can act on it (who match it — being named is enough), a `problem` (`no_value`, `not_found`, `no_active_members`, `invalid_email`; `no_approve_permission` was retired on 2026-11-06 with the decision that naming grants the step) and how many requests are waiting on it now.
- **Approval emails** _(owner decision 2026-11-01, built 2026-11-06; `app/services/finance_approval_notifications.py`)_. When a request reaches an approval step, the active members it names are emailed (optional kind `finance_duties`), never the requester; an EMAIL-type step's approval link is its only notice. When a request is approved or denied, its requester is emailed (optional kind `finance_requests`), with the denial reason, unless they withdrew it themselves. Email only. Queued while the request changes and sent after the commit (`_commit_and_send_notices`), so no email announces a rolled-back step or decision; a step is stamped `approvers_notified_at` when its notice is queued and never notified twice, and a decision is notified only by the call that moves the request out of pending approval.
- Requests with no approval chain are unchanged: any `finance.approve` holder other than the requester decides them manually. The dashboard's pending-approvals count is also unchanged and still counts every request waiting on a step.

### Endpoints

- `GET/POST /finance/approval-chains`
- `GET/PUT/DELETE /finance/approval-chains/{id}` (`DELETE` returns 400 when any request has been routed through the chain; turn it off with `PUT {is_active: false}` instead)
- `POST /finance/approval-chains/{id}/steps` and `PUT/DELETE /finance/approval-chains/{id}/steps/{step_id}` (manage steps within a chain; a chain's steps come back on `GET /finance/approval-chains/{id}`)
- `PUT /finance/approval-chains/{id}/step-order` _(2026-12-22, FIN2-34, FIN2-36)_ — `{step_ids}`, the chain's steps in their new order, saved in one transaction; 400 when the list is not exactly the chain's steps. Two steps cannot share a place, and deleting one closes the gap in the same transaction
- `GET /finance/approval-chains/preview?entity_type=purchase_request&amount=3000&category_id=X` (preview which chain would be selected — useful for the UI)
- `GET /finance/approval-chains/approver-coverage` (every approval step and who can act on it; `finance.configure_approvals`)
- `GET /finance/approvals/pending` (the step each request is currently waiting on, one row per request, across all entity types, limited to the steps the caller is the named approver of; an approvals admin also sees the rest, flagged `requiresOverride`. Each row carries `approverType`, `approverValue`, `assigneeLabel`, `canAct`, `requiresOverride`; powers the Approvals page)
- `POST /finance/approvals/{step_record_id}/approve` and `.../deny` (body `{notes?, overrideReason?}`; signed-in members — `finance.approve`, or being named on the step; 403 when the caller is not the step's named approver — see above)
- `GET /finance/approvals/unrouted` (requests in `pending_approval` with no approval step still pending: no chain applied, or held for a second approver — `awaitingSecondApproval`, `firstApprovedBy`; see **Dual approval** below)
- `POST /finance/approvals/manual/{entity_type}/{entity_id}/approve` (body `{notes?}`; notes go to the audit log, with `completed` false when the approval was the first of two) and `.../deny` (body `{reason}`, required) — only for a request with no approval step still pending; a request whose chain is still running returns 409
- `GET /finance/settings` (`finance.view`, `finance.approve`, `finance.manage` or `finance.configure_approvals`) — `{dualApprovalThreshold}` as the approval path reads it, null when off

#### Dual approval _(2026-10-11)_

Owner decision, 2026-10-09: at or above a department-set threshold, a purchase
request, check request or expense report is approved only once **two
different people** have approved it, and the request waits for the second
rather than refusing the first.

- **Where it is set.** Organization settings, `finance.dual_approval_threshold`
  (whole dollars; `FinanceSettingsUpdate`, 1 to 9,999,999,999), written only by
  `PATCH /organization/settings` (`settings.manage`). It binds the finance
  officers, so the people it applies to cannot lift it — the arrangement
  `admin_hours.allow_self_approval` uses. `app/utils/finance_settings.py` is the
  reader; absent, null, zero, negative, a boolean or any non-integer reads as
  **off**, the default, so no existing installation changes on upgrade.
- **Where it bites.** `_finalize_approval`, the one place both paths reach —
  the end of an approval chain (including email-token approvals and chains
  whose steps all auto-approved) and a manual approval.
  `_held_for_second_approver` counts the people who have approved: each chain
  step approved in the app as the member who approved it, one approved from an
  emailed link as the address the step names, an auto-approved step as nobody,
  plus a first approval recorded on the request. With fewer than two, the
  request stays `pending_approval`; a first approval given outside a chain is
  recorded as `first_approved_by` / `first_approved_at` (migration
  `3c9c5025a380`, on all three tables). Budget encumbrance happens once, on
  the approval that completes the request.
- **How the second approver acts.** A held request has nothing left in its
  chain, so the manual path decides it: `_lock_unrouted_entity` now refuses
  only a request with a step **still pending** (`_has_pending_step_records`),
  and the unrouted listing uses the same predicate. Any `finance.approve`
  holder may give the second approval — not only a chain step's named approver
  — except the requester (FIN-4) and anyone who has already approved it
  (400, "You have already approved this request…"). A held request can still
  be denied.
- **Reported, not re-derived.** Detail responses carry `firstApprovedBy`,
  `firstApprovedAt` and `awaitingSecondApproval`
  (`FinanceService.is_awaiting_second_approval`: waiting for approval, no step
  pending, and either a chain that has run or a first approval recorded).
- **Screens.** The approval chains settings page shows the rule
  (`DualApprovalSettingsCard`, reading `GET /finance/settings`), editable only
  with `settings.manage`. `ManualApprovalPanel` also appears on a held request
  — _"This request needs a second approval from someone who has not approved it
  yet."_ — and offers whoever gave the first approval only Deny; its approve
  toast is now "Approval recorded". The Approvals page lists, below the step
  rows, the requests decided on their own page (`GET /finance/approvals/unrouted`),
  each marked "A second approver" or "An approver (no chain applies)".

##### Refinements _(owner decisions 2026-11-01, built 2026-11-06)_

- **A threshold per request type.** `finance.dual_approval_thresholds` is a
  map of `purchase_request`, `check_request` and `expense_report` to whole
  dollars (`DualApprovalThresholdsUpdate`, 0 to 9,999,999,999; an unknown key
  is refused). A type that is absent, null or malformed **follows**
  `dual_approval_threshold`, so a department that never sets one keeps its
  single figure; `0` turns the rule off for that type only; a type may be on
  while the department figure is off. `FinanceSettings.threshold_for(type)` is
  the single reader — `_held_for_second_approver`, the route preview and
  `GET /finance/settings` (`dualApprovalThresholds`: `entityType`,
  `threshold`, `followsDefault`) all call it.
- **A named office.** `finance.second_approver_position` is a position slug,
  matched as a chain's position step is (case-insensitive, active members). A
  request at or above its threshold then completes only once two different
  people have approved it **and** one of them holds the position. While no
  approver so far holds it, `manual_approve` refuses anyone else with a 400
  naming the office (`_refuse_outside_the_office`); a chain approved by two
  people outside it ends held, and the office's holder completes it manually.
  `PATCH /organization/settings` refuses a slug the department does not have
  and stores the position's own slug (`OrganizationService._settle_second_approver_position`);
  blank clears it. A slug whose position was later deleted fails closed and
  `GET /finance/settings` reports `secondApproverPositionName: null`.
- **One person by email.** `_approvers_so_far` counts an emailed-link approval
  as the member whose account email is the step's address
  (`finance_second_approval.email_identity`), falling back to the address.
- **The notice.** On the first hold, `claim_second_approval_notice` sets the
  request's `second_approval_requested_at` with
  `UPDATE … WHERE second_approval_requested_at IS NULL` (migration
  `ee9ff4596ce7`), and only the call that changed the row queues an
  `ApprovalNotice` of kind `second_approval`. Every path that can first hold a
  request — manual approve, a chain's last step (`approve_step`), the emailed
  link, and a submit whose steps all auto-approve — sends its queue only after
  the commit (`_commit_and_send_notices`, or the public token routes), where
  `notify_held_request` re-reads the request and skips one no longer waiting.
  The email itself is `notify_second_approval_needed` (template
  `finance_second_approval_needed`,
  kind `finance_duties`): active `finance.approve` holders other than those who
  approved and the requester, only the office's holders while it is owed. The
  email names the request, amount, who approved so far and, when relevant,
  the office, and links to `/finance/approvals`. A send failure is logged,
  never raised.
- **Screens.** `DualApprovalSettingsCard` adds "By request type" (per type:
  Same as above / Its own threshold / Off for this type; every type is sent on
  each save, null for "same as above") and "Who gives the second approval"
  (a position picker from the page's approver options, or a slug field when
  positions cannot be listed). Both are read-only without `settings.manage`.

### Frontend

Pages:

- **ApprovalChainsSettingsPage** — `/finance/settings/approval-chains` — create and delete chains; edit a chain's name, description and active flag; add, edit, delete and reorder (move up/down) its steps. Protected: `finance.configure_approvals`. As built, the step form offers what the backend reads: step type, approver type and value (positions, permissions and members from their lists when the viewer can load them), auto-approve threshold, and self-approval for Email approvers only. It does not offer `notification_emails`, `email_template_id` or `required`, because nothing reads them yet (CLAUDE.md pitfall #19); a notification step is marked SENT without sending email. Only a step's named approver can act on it (see **Who may act on a step**), and a step's approver is checked when it is saved; a refused value shows the API's "Approver value …" message. The page also loads `GET /finance/approval-chains/approver-coverage` (and re-loads it after every chain or step change): a step nobody can act on carries a warning chip — "No position chosen" (or member / permission / email), "That position / member / permission no longer exists", "No active member can act on this step", "Not a valid email address" — with "N requests waiting" when any are, its chain's header says how many of its steps need an approver, and a page banner counts them all. The step form's help text says only the named approver (or, with None, any `finance.approve` holder) can act, that an approvals admin can override with a reason, and that the Email type also sends a link. A step or chain that any request has been routed through cannot be deleted: its `approval_step_records` (each request's record of who approved or denied the step) cascade with it, so `delete_chain_step` / `delete_approval_chain` refuse with a 400 telling the admin to edit the step or turn the chain off (clear **Active**) instead; the page's confirmations say so and the refusal is shown as a toast. Chain update/delete and step add/update/delete are audited as `finance.approval_chain_updated` / `_deleted` and `finance.approval_chain_step_added` / `_updated` / `_deleted`
- **ApprovalsPage** — `/finance/approvals` — "Requests waiting on you.": the requests waiting on an approval step the viewer is the named approver of, with a **Waiting on** column (`assigneeLabel`) and Approve (optional notes) / Deny (reason required) for that step. Protected: `finance.approve` or `finance.request` (since 2026-12-20, for a cover line's owner; the step lists load only for `finance.approve`, and above them `CoverApprovalsSection` lists the covers waiting on the viewer, see [Covering a grant overrun](#covering-a-grant-overrun-2026-12-20)). Linked from the dashboard's Pending Approvals KPI and an Approvals quick link, both shown only to `finance.approve` holders. An approvals admin also sees the steps assigned to others (`requiresOverride`), badged "Not assigned to you" with secondary-styled "Approve as admin" / "Deny as admin" actions whose dialog requires an override reason (up to 2000 characters, recorded in the audit log); the header tells them so. Empty state: "No approval step is waiting on you." The page reads `canAct` / `requiresOverride` and does not re-derive the matching rule. _(2026-12-26)_ The viewer's own requests, and cash advances they raised for a member, are left out of every list on the page and of the Administration count. The one exception is an approvals admin's own request waiting on an emailed link: it stays, marked **Your own request**, with **Re-send link** and no decision

Components:

- **ApprovalTimeline** — shown on PurchaseRequestDetailPage, ExpenseReportDetailPage, CheckRequestDetailPage. Displays each step's status, timestamps and notes
- **ApprovalStepActions** — above the timeline on the same three pages. When the request is pending approval, shows "Waiting on <assigneeLabel>." for the step it is waiting on, to anyone who can see the request. Buttons come from that step's `canAct` / `requiresOverride`, which the detail endpoint sets for the viewer (false on notification steps; a member the step names gets `canAct` without `finance.approve`): Approve / Deny for the named approver, "Approve / Deny as approvals admin" with a required override reason for an approvals admin who is not. A requester who is also the named approver still sees Approve; the API refuses it (separation of duties) and the dialog shows why. Re-fetches the request after a decision. Shares **ApprovalDecisionDialog** with the Approvals page
- **ManualApprovalPanel** _(2026-09-30)_ — on the same three pages, for a request in `pending_approval` with **no** approval steps (no chain matched, or the chain had none). Shown only to `finance.approve` holders; offers Approve (optional note, audit log only) and Deny (reason required, shown to the requester) through `/finance/approvals/manual/...`. The requester sees Deny only — the backend refuses their approval too. Since 2026-10-11 it also shows on a request held for a second approver (`awaitingSecondApproval`), and the Approvals page lists both kinds below its step rows, from `GET /finance/approvals/unrouted`
- **ApprovalRoutePreview** _(built 2026-10-23)_ — **Who will approve this**, on the purchase request, expense report and check request forms (as the amount and budget line change, debounced) and on a draft's page beside **Submit**. It reads `GET /finance/approval-chains/route-preview?entity_type&amount&budget_id` (`finance.request`, `finance.view` or `finance.manage`), which answers from `FinanceService._request_chain`, the resolver submission itself uses, so the route shown is the route taken: a purchase or check request is matched on its budget line's category (an unknown or other department's line counts as none), an expense report on its total alone. The response is the chain's name, each step's name, type and approver **as the request's own timeline names them** (`describe_assignee`; a notification step names nobody), which steps the amount auto-approves, whether the dual-approval threshold applies, and `manual` when no chain does. It carries no approver configuration. `GET /finance/approval-chains/preview` (`finance.view`, the raw chain) is unchanged; the settings page still has no preview tool

**Request bodies accept camelCase and snake_case** _(2026-09-30)_. Every request schema in `app/schemas/finance.py` uses `_REQUEST_CONFIG` (`alias_generator=to_camel`, `populate_by_name=True`, `loc_by_alias=False`). Before this the pages sent camelCase and no schema carried an alias: creates were refused with a 422 for "missing" required fields (`POST /finance/fiscal-years` with `startDate`), and updates silently dropped every multi-word key, so clearing a purchase request's `budgetId` returned 200 and changed nothing. Dumps stay by field name, `exclude_unset` keeps "omitted = leave alone, null = clear", and 422 field names stay snake_case. `tests/test_finance_request_camelcase.py` fails if a new request schema lacks the config.

### Impact on Phases 2-3

The `purchase_requests`, `expense_reports`, and `check_requests` tables keep their `status` enum but the `approved_by`/`approved_at` fields become **denormalized summaries** (set when the final step is approved). The source of truth for approval state is `approval_step_records`.

Updated status flow:

```
DRAFT → SUBMITTED → PENDING_APPROVAL → APPROVED/DENIED → (downstream states)
```

Where `PENDING_APPROVAL` means "at least one approval step is pending." The service checks all step records to determine when to transition to APPROVED.

---

## Phase 2: Purchase Requests

### Backend

**Additional tables in `finance.py`:**

- **`purchase_requests`** — id, organization_id, request_number (auto: "PR-YYYY-0001"), fiscal_year_id, budget_id (FK), requested_by (FK users), title, description, vendor, estimated_amount `Numeric(12,2)`, actual_amount `Numeric(12,2)` (nullable), status (enum), priority, approved_by (FK users, nullable), approved_at, ordered_at, received_at, paid_at, denial_reason, notes, receipt_url (typed link, HTTP(S) only), receipt_document_id (FK documents, SET NULL — the uploaded receipt), created_at, updated_at

Enums:

- `PurchaseRequestStatus`: DRAFT, SUBMITTED, PENDING_APPROVAL, APPROVED, DENIED, ORDERED, RECEIVED, PAID, REIMBURSED, CANCELLED — `REIMBURSED` is a purchase the requester paid for and was paid back through an expense report; see [Reimbursing a purchase](#reimbursing-a-purchase-2026-10-23)

**Endpoints:**

- `GET/POST /finance/purchase-requests`
- `GET/PUT /finance/purchase-requests/{id}`
- `POST /finance/purchase-requests/{id}/submit`
- `POST /finance/purchase-requests/{id}/cancel`
- `POST /finance/purchase-requests/{id}/mark-ordered`
- `POST /finance/purchase-requests/{id}/mark-received`
- `POST /finance/purchase-requests/{id}/mark-paid?actual_amount=` — the
  amount paid (optional; the approved estimate when left out); refused
  without an uploaded receipt (2026-11-06)
- `GET/POST /finance/purchase-requests/{id}/receipt`
- `PUT /finance/purchase-requests/{id}/functional-class`
- `POST /finance/purchase-requests/{id}/reimbursement-report` — claim it back; see [Reimbursing a purchase](#reimbursing-a-purchase-2026-10-23)

There is no per-request approve or deny endpoint. Approval goes through the
shared approval endpoints — `POST /finance/approvals/{step_record_id}/approve`
/ `deny` for a chain step, or
`POST /finance/approvals/manual/{entity_type}/{entity_id}/approve` / `deny` for
a request with no step pending (see [Endpoints](#endpoints)). The same holds
for expense reports and check requests.

Business logic:

- On approval: encumber budget (add to amount_encumbered)
- On paid: release the estimate and spend the amount paid
- On denial/cancel: release encumbrance
- Auto-number generation per fiscal year

### Frontend

Pages:

- `PurchaseRequestsPage` — `/finance/purchase-requests` — filterable list
- `PurchaseRequestDetailPage` — `/finance/purchase-requests/:id` — status timeline, approval actions
- `PurchaseRequestFormPage` — `/finance/purchase-requests/new` and `/finance/purchase-requests/:id/edit`

The form's **Fiscal Year** and **Budget** selects are controlled
(`value={formValues.…}`), not left to `register()` alone _(2026-11-22,
#4581)_. Their options arrive after the request: the budget lines are fetched
only once the fiscal year is known. Uncontrolled, `reset()` wrote the saved ids
into selects holding only their placeholder, the browser fell back to it, and
nothing wrote the value again when the options came, so a linked request read
**No budget linked** while the form state still held the line.
`purchaseRequestEditOptions.test.tsx` holds both option lists on promises
released after the request loads. A new picker whose options load late should
be controlled the same way.

---

## Phase 3: Expense Reports & Check Requests

### Backend

**Additional tables in `finance.py`:**

- **`expense_reports`** — id, organization_id, report_number (auto: "ER-YYYY-0001"), submitted_by (FK users), fiscal_year_id, title, description, total_amount `Numeric(12,2)`, status (enum), approved_by (FK users, nullable), approved_at, paid_at, payment_method, notes, created_at, updated_at
- **`expense_line_items`** — id, expense_report_id (FK), budget_id (FK, nullable), description, amount `Numeric(12,2)`, date_incurred, expense_type (enum), receipt_url (typed link, HTTP(S) only), receipt_document_id (FK documents, SET NULL), merchant
- **`check_requests`** — id, organization_id, request_number (auto: "CK-YYYY-0001"), requested_by (FK users), fiscal_year_id, budget_id (FK), payee_name, payee_address, amount `Numeric(12,2)`, memo, purpose, status (enum), approved_by, approved_at, check_number (nullable — filled after cut), check_date, notes, created_at, updated_at

Enums:

- `ExpenseReportStatus`: DRAFT, SUBMITTED, PENDING_APPROVAL, APPROVED, DENIED, PAID, CANCELLED
- `CheckRequestStatus`: DRAFT, SUBMITTED, PENDING_APPROVAL, APPROVED, DENIED, ISSUED, VOIDED, CANCELLED

**Endpoints:**

- `GET/POST /finance/expense-reports`
- `GET/PUT /finance/expense-reports/{id}`
- `POST /finance/expense-reports/{id}/submit`
- `POST /finance/expense-reports/{id}/mark-paid`
- `POST /finance/expense-reports/{id}/reimbursement-check` — pay it by check; see [Reimbursing a purchase](#reimbursing-a-purchase-2026-10-23)
- `POST /finance/expense-reports/{id}/items` (add a line item; lines are read
  back on the report, oldest first)
- `PUT /finance/expense-reports/{id}/items/{item_id}`,
  `DELETE /finance/expense-reports/{id}/items/{item_id}` — edit or remove a line
  while the report is a draft; the total is recomputed from the stored lines.
  An edit changes only the fields sent, null clearing an optional one. A line
  copied from a purchase request keeps its budget line; removing one keeps its
  receipt document. A report left with no lines stays a draft and cannot be
  submitted until one is added.
- `POST /finance/expense-reports/{id}/cancel` — withdraw a draft, or (finance
  office) cancel a submitted, pending or approved report. Its approval steps
  are skipped and their emailed links revoked. Nothing was spent for an unpaid
  report; what an approved one's approval committed is released (2026-11-06),
  and otherwise no budget line moves. A cancelled report stops
  counting against its cash advance and its restricted funds, and frees the
  purchase request it claimed back for a new claim. Refused while a
  reimbursement check is paying the report, and for a paid report.
- `GET/POST /finance/expense-reports/{id}/items/{item_id}/receipt`
- `DELETE /finance/expense-reports/{id}/items/{item_id}/receipt` — take a draft line's receipt off it alone (2026-11-06)
- `POST /finance/expense-reports/{id}/items/{item_id}/receipt/share` — use another line's receipt (2026-11-06)
- `PUT /finance/expense-reports/{id}/items/{item_id}/functional-class`
- `GET/POST /finance/check-requests`
- `GET/PUT /finance/check-requests/{id}`
- `POST /finance/check-requests/{id}/submit`
- `POST /finance/check-requests/{id}/issue` — refused without an uploaded
  receipt, an advance's and a reimbursement check's aside (2026-11-06).
  `check_number` is 1 to 50 characters, not blank (422; before 2026-12-01 a
  longer one was a 500). `POST /finance/expense-reports/{id}/mark-paid`'s
  `payment_method` is likewise at most 50
- `GET/POST /finance/check-requests/{id}/receipt`
- `POST /finance/check-requests/{id}/void`
- `POST /finance/check-requests/{id}/cancel` — withdraw a draft, or (finance
  office) cancel one not yet issued; an issued check is voided instead. An
  unissued check moved no budget total, so nothing is reversed; a cancelled
  reimbursement check leaves its report approved, to be paid again.
- `PUT /finance/check-requests/{id}/functional-class`

Approve and deny go through `/finance/approvals/...`, as for purchase requests.

### Frontend

Pages:

- `ExpenseReportsPage` — `/finance/expenses` — list with status filters
- `ExpenseReportDetailPage` — `/finance/expenses/:id` — line items, receipts, approval
- `ExpenseReportFormPage` — `/finance/expenses/new`
- `CheckRequestsPage` — `/finance/check-requests` — list
- `CheckRequestFormPage` — `/finance/check-requests/new`
- `CheckRequestDetailPage` — `/finance/check-requests/:id`

---

## Phase 4: Dues & Assessments

### Backend

**Additional tables in `finance.py`:**

- **`dues_schedules`** — id, organization_id, name (e.g., "2026 Annual Dues"), amount `Numeric(12,2)`, frequency (ANNUAL, SEMI_ANNUAL, QUARTERLY, MONTHLY), due_date, grace_period_days, late_fee_amount `Numeric(12,2)` (nullable), fiscal_year_id, applies_to_membership_types (JSON array of membership tier ids; empty bills everyone), is_active, notes, created_by, created_at, updated_at
- **`member_dues`** — id, organization_id, dues_schedule_id (FK), user_id (FK users), billing_period, amount_due `Numeric(12,2)`, amount_paid `Numeric(12,2)`, status (enum), due_date, paid_date, payment_method, transaction_reference, late_fee_applied `Numeric(12,2)`, waived_by (FK users, nullable), waived_at, waive_reason, notes, created_at, updated_at
- **`dues_payments`** _(2026-08-02)_ — id, organization_id, member_dues_id (FK, CASCADE), amount `Numeric(12,2)`, payment_method, transaction_reference, notes, received_at, recorded_by (FK users, `SET NULL`, nullable — a ledger row must outlive the member who recorded it), created_at, updated_at. Unique on `(member_dues_id, transaction_reference)`. _(2026-12-26, migration `9e3b7c51d2a8`)_ reversed_at, reversed_by (FK users, `SET NULL`), reversal_reason, and the QuickBooks accounts the payment was exported to (qb_deposit_account, qb_income_account) with qb_reversal_exported_at and qb_reversal_export_log_id.

> **`member_dues` payment columns are derived, not authoritative.** `amount_paid`
> is the **sum of the ledger**, recomputed by `_apply_payment_totals` on every
> write rather than accumulated; `paid_date`, `payment_method`,
> `transaction_reference` and `notes` project the newest `dues_payments` row.
> Write to the ledger and let those follow — assigning them directly will be
> overwritten on the next payment, and was the cause of FIN-6.
>
> The uniqueness constraint is the idempotency key: a resubmitted
> `transaction_reference` cannot create a second row, so a retried or
> double-clicked payment cannot double-credit. MySQL permits repeated NULLs in a
> unique index, so cash taken at a meeting with no reference is unconstrained —
> two identical cash amounts are two payments, and collapsing them would lose
> money.

Enums:

- `DuesStatus`: PENDING, PAID, PARTIAL, OVERDUE, WAIVED, EXEMPT
  - `EXEMPT` _(owner decision 2026-12-23)_ is set per member by
    `POST /finance/dues/{id}/exempt`. Who, when and why are kept in the
    `waived_by` / `waived_at` / `waive_reason` columns: a record is waived or
    exempt, never both, and the status says which. The unpaid part of an exempt
    record is left out of what is expected (`expected_portion`), where a waived
    one stays expected and is reported as waived.

**Endpoints:**

- `GET/POST /finance/dues-schedules`
- `PUT /finance/dues-schedules/{id}`
- `GET /finance/dues-schedules/{id}/periods` _(2026-12-23)_ — the periods the schedule can bill now (`key`, `label`, `dueDate`, `membersBilled`, `suggested`). `finance.manage`
- `POST /finance/dues-schedules/{id}/generate` (bulk-create member_dues for all eligible members — see "Schedule terms" and "Billing periods" below). Optional body `{"period": "2027-Q2"}`, one of the keys above; without it the last period billed is run again, or the first. Returns `{"generated", "exempt"}`. _(2026-11-27)_ It locks the schedule row and reads the already-billed members with a locking read, so two runs at once no longer bill every member twice. _(2026-12-22, FIN2-4)_ `uq_member_dues_schedule_user_period` makes a second record for one member, schedule and period impossible. An inactive schedule is refused (400) _(2026-12-23)_
- `GET /finance/dues-schedules/membership-type-options` _(2026-11-06)_ — the department's membership tiers (`id`, `name`), for the schedule form's "Applies to". `finance.manage`
- `GET /finance/dues` (list with member/status filters). Each row carries `memberName` _(2026-10-11)_ — the member's display name, joined in the query, because the Treasurer reading the Dues page holds `finance.manage` but not necessarily `users.view`. The single-record write responses (payment, waive, unwaive) do not carry it; the page re-reads the list after every write
- `PUT /finance/dues/{id}` (record payment — appends to the ledger; idempotent on `transaction_reference`; refuses `WAIVED`/`EXEMPT`). A resubmitted reference records nothing and, _(2026-11-27)_, writes no audit event; it used to be audited as a second payment
- `GET /finance/dues/{id}/payments` _(2026-08-02)_ — the payment ledger, oldest first. Each row carries `recordedByName` _(2026-11-06)_, the display name of whoever recorded it (null when that account is gone or nobody did, as for a Zeffy payment credited before 2026-11-21; one a treasurer confirmed since then carries the treasurer). `finance.view` or `finance.manage`; a `finance.view` holder sees only their own, because the handler narrows to the caller for anyone without `finance.manage`. The only place earlier payments can be read back, since the dues record itself carries only the derived total and the newest payment's detail
- `POST /finance/dues/{id}/payments/{payment_id}/reverse` _(2026-12-26)_ — take a payment that did not stand (a returned check, a refund) back off the dues. `finance.manage`, `reason` required (500 characters); the caller's own dues are refused. The ledger row stays with `reversed_at`, `reversed_by` and `reversal_reason`, and `_apply_payment_totals` leaves it out; `WAIVED`/`EXEMPT` dues keep their status. Refused (400) when already reversed. Audited as `finance.dues_payment_reversed`, without the reason. A new payment may not reuse a reversed payment's reference on the same dues
- `POST /finance/dues/{id}/waive` — locks the row; refuses (400) dues already `WAIVED` ("These dues are already waived.") so a repeat cannot overwrite who waived, when and why. Reverse with `unwaive` to re-record
- `POST /finance/dues/{id}/unwaive` _(2026-08-02; reason handling reversed 2026-08-13)_ — reverse a waiver. `finance.manage`, reason required. Restores whatever the ledger says (PENDING / PARTIAL / PAID) and writes a `finance.dues_waiver_reversed` audit event. **Free-text reasons are kept out of the immutable audit log**: the original waive reason is erased from the record and _not_ copied into the event (it may carry personal information that must remain eligible for privacy scrubbing) — the event records only the dues id and restored status
- `POST /finance/dues/{id}/exempt` and `POST /finance/dues/{id}/unexempt` _(2026-12-23)_ — mark a member's dues exempt, and undo it. `finance.manage`, reason required; the caller's own dues are refused. `exempt` takes only dues still owing (400 when already exempt, waived or paid in full). `unexempt` erases the reason and restores what the ledger says. Audited as `finance.dues_exempted` and `finance.dues_exemption_removed`, without the reason
- `GET /finance/dues/summary` (collection rates, outstanding totals). `total_waived` is `waived_portion` summed: amount due less amount paid for each `WAIVED` record, never below zero _(2026-11-27; it was the whole amount due, which double-counted money paid before the waiver and could take `total_outstanding` negative)_. `total_outstanding = expected − collected − waived`; `collection_rate = collected ÷ (expected − waived)` _(2026-12-22, FIN2-5; waived dues were in the denominator before)_, and `POST /finance/dues/{id}/waive` refuses a record paid in full. Needs only `finance.view` and is department-wide, while `GET /finance/dues` narrows a non-manager to their own rows (KNOWN_LIMITATIONS, FIN2-9). `members_overdue` counts distinct members with an effectively overdue record (`effective_dues_status`), the same count as the delinquency report _(2026-12-17; it counted records, so a member with two overdue bills counted twice)_; `members_paid` and `members_waived` still count records
- `GET /finance/my-dues` _(2026-11-06)_ — the caller's own dues, any signed-in member, no permission: schedule name, `amountDue` (including any late fee charged), `amountPaid`, `balance`, effective `status`, `dueDate`, `lateFeeApplied`, a late fee still to come (`lateFeeAmount`, `lateFeeAfter`) and the payments. Status and fee come from `effective_dues_status` and `late_fee_deadline`, the rules the Treasurer's list and the late-fee task use (`app/services/my_dues.py`)

**Billing periods** _(owner decision 2026-12-23; `app/services/dues_periods.py`)_. One schedule bills each member once per period, so a quarterly schedule is generated again each quarter. `dues_schedules.due_date` is the first period's; later ones fall due the same number of months on, on the last day of a shorter month. `member_dues.billing_period` names the period by where its due day falls on the department's calendar (`2027`, `2027-H1`, `2027-Q2`, `2027-03`) and is part of the unique key, so moving a due date within a period cannot bill it twice.

- Periods offered run from the first to the one after the last billed, or the first still to fall due, whichever is later. With a fiscal year on the schedule, only those due inside it.
- The frequency cannot change once anyone has been billed (400): a year and a quarter of it are different periods.
- A member whose latest earlier dues on the schedule are Exempt starts the new period Exempt, with the same reason, officer and date. A waiver does not carry over.
- _(2026-12-26)_ A member whose membership tier has **No dues** (`benefits.dues_exempt`) is generated Exempt, on every schedule, with the reason "No dues for the <tier> tier". That exemption is not carried forward once the member leaves the tier. Changing the right needs `finance.manage`, and so does any change to a tier that has it that would let more members reach it.
- Nothing bills by itself. A treasurer runs each period.

**Schedule terms** _(owner decision 2026-11-01, built 2026-11-06; `app/services/dues_terms.py`)_. A schedule's grace period, late fee, fiscal year and membership types apply once `dues_schedules.terms_effective_at` is set — on create, and on the first save of a schedule that existed at upgrade (migration `ba80cc574948` leaves those NULL, so they keep billing every active member and charging nothing until saved):

- **Membership types** — generation bills a member only when their standing is one of the listed tier ids (`member_holds_tier`, the rule an event's "mandatory for" list uses). Empty or absent bills everyone; the stored list is cleaned to trimmed, de-duplicated ids, or NULL.
- **Fiscal year** — create and update refuse a due date outside the year, on the department's calendar (the year's bounds read as stored dates); generation is refused once the year is closing or locked.
- **Late fee** — the daily `dues_late_fees` task (`apply_late_fees`) charges dues still owing (`PENDING`, `OVERDUE`, `PARTIAL` with a balance) once the last grace day (due date plus `grace_period_days`) has ended on the department's calendar and that day had not already ended when `terms_effective_at` was set _(2026-12-22, FIN2-6; it was the start of that day)_: `late_fee_applied` is set and `amount_due` grows by the fee. A stored charge, not an on-read rule, so every reader that totals `amount_due` agrees. The UPDATE requires `late_fee_applied IS NULL`, so a second or concurrent run is a no-op (pitfall #36). A charged fee is not re-priced when the schedule's fee changes. A schedule that is not active is skipped _(owner decision 2026-12-26)_, and making it active again sets `terms_effective_at` to that moment, so a grace period that ended while it was retired is not charged for.

**Reminders** _(2026-11-06; `app/services/dues_reminders.py`)_. The daily `dues_reminders` task emails the member once when their dues fall due within 7 days and once when they become overdue (only for dues overdue 30 days or less). Email only, never SMS; the optional `dues_reminders` email kind ("Your dues"), on by default. Markers `member_dues.due_reminder_sent_at` / `overdue_reminder_sent_at`; send-then-stamp (at least once), a failed send left unstamped for the next run, a member who opted out stamped without an email. Dues from a schedule that is not active are skipped _(2026-12-26)_.

> **The dues screen calls every write endpoint.** `duesService` in
> `modules/finance/services/api.ts` wraps schedule create and update, dues
> generation, payment recording, the payment ledger, waive and unwaive, and
> **Finance Administration › Dues** (`DuesManagementPage`) offers each to a `finance.manage`
> holder: **New schedule** / **Edit schedule**, **Generate dues**, **Record
> payment**, **Waive**, **Reverse waiver**, **Mark exempt**, **Remove exemption**
> and **Payment history**. The schedule
> form also offers the grace period, late fee, fiscal year and membership types
> _(2026-11-06)_, and warns before a schedule saved earlier has them applied.

> **Why `unwaive` exists.** Payments against waived dues are refused, and
> `PUT /finance/dues/{id}` _is_ the payment route, so without a reversal there
> is no way out of `WAIVED`: a department that waived by mistake and then
> received the money had no in-app remedy. Before the payment guard the gap was
> hidden, because recording a payment happened to clear the status as a side
> effect of the bug.

### Frontend

Pages:

- `DuesManagementPage` — `/finance/dues` — schedules, member dues, and the
  write actions described above
- `MyDuesPage` — `/finance/my-dues` _(2026-11-06)_ — the signed-in member's own dues; in the Finance navigation for everyone who sees the group

---

## Phase 5: Dashboard, Reports & QuickBooks Export

### Backend

**Administration hub** _(2026-12-22, #5536)_. The eleven officer pages are
wrapped in `FinanceAdminLayout` (`modules/finance/hub/`): the shared
administration header, with area tabs from `financeHubCards.ts`, each carrying
the gate of the route it opens. The metrics and attention queue come from
`GET /admin-hub/finance/summary` (`finance.manage`), which reads the same
`FinanceService` figures as the dashboard. A viewer with no finance officer grant
gets the page without the header.

**Dashboard endpoint:** `GET /finance/dashboard`

`finance.view`. Returns `FinanceDashboardResponse`:

- `budgetHealth`: total budgeted, spent, encumbered and remaining, percent used
  (spent plus encumbered) and the category breakdown for the active fiscal
  year, from `get_budget_summary` (zeros when none is active)
- `pendingApprovalsCount`, with `pendingPurchaseRequests`,
  `pendingExpenseReports` and `pendingCheckRequests` — requests in
  `pending_approval`
- `duesCollectionRate`: the collection rate across all dues schedules

The dashboard carries no grant figures.

**Report endpoints:**

- `GET /finance/reports/budget-vs-actual` _(built 2026-10-12)_ — through a chosen date, rather than over a range; see [Board reports](#board-reports-2026-10-12)
- `GET /finance/reports/amendment-log` _(built 2026-10-12)_ — see [Board reports](#board-reports-2026-10-12)
- `GET /finance/reports/functional-expenses` _(built 2026-10-13)_ — payments by function (Form 990 Part IX); see [Functional expense classification](#functional-expense-classification-2026-10-13)
- `GET /finance/reports/late-substantiation` _(built 2026-10-12)_ — expense lines paid in a period that were claimed after the deadline; see [The deadline for claiming expenses](#the-deadline-for-claiming-expenses-2026-10-12)
- `GET /finance/reports/payments-register` _(built 2026-10-12)_ — the unified log of money paid out, which the planned `transaction-log` described; see [Board reports](#board-reports-2026-10-12)
- `GET /finance/reports/expense-summary-by-member` — what each member was reimbursed in a period
- `GET /finance/reports/dues-delinquency` — dues falling due in a period: collection totals and who still owes
- `GET /finance/reports/purchases-by-vendor` — a fiscal year's approved and paid purchase requests, by vendor
- `GET /finance/reports/fund-balances`, `/advances` and `/screening-costs` — restricted funds, cash advances, and expected medical screening costs

**QuickBooks Export:**

- **`finance_export_mappings`** table — `id`, `organization_id`, `internal_category` (`budget_category` name), `qb_account_name`, `qb_account_number`, `qb_offset_account_name` _(2026-10-08)_, `mapping_type` (EXPENSE, INCOME, ASSET), `created_at`, `updated_at`
- **`finance_export_logs`** table — id, organization_id, export_type, date_range_start, date_range_end, record_count, file_format (CSV, IIF), exported_by, exported_at

**Endpoints:**

- `GET/POST /finance/export/mappings` and `PUT /finance/export/mappings/{id}` — manage QB account mappings
- `DELETE /finance/export/mappings/{id}` _(2026-10-09)_ — remove a mapping (org-scoped; `finance.manage`). Needed to clear a duplicate, which blocks the export
- `GET /finance/export/readiness` _(2026-10-09)_ — per budget category: status (`ready`, `no_account`, `no_offset`, `duplicate_mappings`), the account and its source (`category`, `mapping`, or `parent` _(2026-10-14)_), the offset account, `accountInheritedFrom` / `offsetInheritedFrom` (the ancestor each came from) and the matching mapping ids; plus `unmatchedMappingIds`. Built on the export's own resolver (`finance.manage`)
- `POST /finance/export/transactions` — generate CSV/IIF export file for date range. The download is named `quickbooks-journal_<first day>_<last day>.csv`, the days on the department's calendar _(2026-10-14)_; it was `finance_export.csv`
- `GET /finance/export/logs` — export history, newest first. Each row carries `exportedByName` _(2026-10-11)_, and `importedAt` / `importedByName` _(2026-10-18)_; read by **Export history** on **Finance › QuickBooks Export**
- `POST` / `DELETE /finance/export/logs/{id}/imported` _(2026-10-18)_ — the Treasurer confirms (or withdraws the confirmation) that an export's file was imported into QuickBooks (`finance.manage`, audit-logged `finance.export_import_confirmed` / `finance.export_import_withdrawn`). Only a complete transactions export can be confirmed (400 otherwise); confirming twice keeps the first
- `GET` / `POST` / `DELETE /finance/export/chart-of-accounts` _(2026-10-18)_ — the department's QuickBooks chart of accounts: read it, replace it with an uploaded **Account List** report (.xlsx or .csv, up to 5 MB, malware-scanned before parsing), or remove it (`finance.manage`, audit-logged `finance.chart_of_accounts_uploaded` / `finance.chart_of_accounts_cleared`)

Export format:

- **CSV — QuickBooks Online journal-entry import** _(2026-10-08)_. Columns `Journal No, Journal Date, Memo, Account Name, Debits, Credits, Description`, the names the QuickBooks Online **Journal Entries** importer maps by. Every transaction is a balanced entry: a debit to its budget category's account and an equal credit to the offset account it was paid from, both under the transaction's request number (`PR-…`, `CK-…`, `ER-…`, unique across types). An expense report is one entry with a pair of lines per line item, each charged to its own budget line. Paid purchase requests, issued check requests, paid expense reports and, _(2026-10-14)_, dues payments are exported.
  - **Accounts.** The debit account is the category's `qb_account_name`, or else the account on the export mapping whose `internal_category` matches the category name (trimmed, case-insensitive). The credit account is that mapping's `qb_offset_account_name`. Subaccounts are written `Parent:Child`, the way QuickBooks expects them.
  - **Dues payments** _(2026-10-14, migration `0d32069fea4d`)_. Each `DuesPayment` received in the period is one entry, Journal No `DUES-<first 8 of its id>`, dated the day it was received, memo `Dues: <schedule>`, description the member's name with the payment method and reference: a debit to the **deposit** account and a credit to the **income** account. `dues_schedules.qb_income_account` / `qb_deposit_account` name a schedule's own; a blank one takes the department's default, kept in the organization settings' `finance` section (`qb_dues_income_account`, `qb_dues_deposit_account`) and set by `PUT /finance/export/dues-accounts` (`finance.manage`, audit-logged `finance.dues_export_accounts_set`; the write deep-copies the settings, pitfall #12). **Off until set up**: while the department has no dues account anywhere (no default and no schedule naming one), dues payments are left out of the export as they were before this change, so an upgrade does not refuse every export of a department that books its dues another way (readiness `dues.enabled`). Once one is set, a schedule with payments in the period but no usable account adds "dues '<name>' has no income account" (or deposit, or payable/receivable) to the export's refusal; a schedule with none in the period does not block it. Payment rows are never edited or deleted; a returned payment is reversed (below). `dues_payments.qb_exported_at` / `qb_export_log_id` mark what a complete export carried, as for the other payments, and `includeExported` resends them. Readiness carries `dues` — the defaults and each schedule's accounts, their source (`schedule` or `default`) and status. _(2026-12-26)_ A reversed payment that was exported gets one entry the other way round, Journal No `DUES-…-V`, dated `reversed_at`, on the accounts stored with the payment when it was exported; one never exported is in neither file.
  - **Cash advances** _(2026-10-14, migration `a39a1999776f`)_. Two department accounts in the `finance` settings section, `qb_advances_account` (the asset account an advance is owed on, e.g. _Employee Advances_) and `qb_advances_cash_account` (the bank it is paid from and returned to), set by `PUT /finance/export/advance-accounts` (`finance.manage`, audit-logged `finance.advance_export_accounts_set`, deep-copied). An advance's check debits the advances account and credits the bank, and those accounts are stored on it like any exported check's, so a void reverses exactly that. A report accounting for an advance debits each line's expense account as usual, but its lines are credited to the **advances account** up to `advance_applied`, in line order, and the rest to the line's offset as before; the line the advance runs out on is split, so the entry has one extra row (counted against the 1,000-row limit). Returned cash is its own entry, Journal No `ADVR-<first 8 of its id>`, memo `Advance returned: <advance number>`: a debit to the bank and a credit to the advances account; `advance_returns.qb_exported_at` / `qb_export_log_id` send it once. An export carrying any of these with either account blank (or on A/P or A/R) is refused, in the same message as missing category or dues accounts; a department with no advances never needs them. Readiness carries `advances` (`status`, `advancesAccount`, `cashAccount`).
  - **A subcategory inherits** _(2026-10-14)_. Whichever of the two accounts a category lacks comes from its nearest ancestor that has it (`_resolve_category_accounts`), so mapping Operations covers Turnout gear under it unless Turnout gear says otherwise; each account is inherited separately, so a subcategory naming its own expense account still takes its parent's paid-from account. A category with more than one mapping inherits nothing (it is `duplicate_mappings` until the treasurer picks one), and the walk stops after 20 levels, so a hand-written cycle cannot loop. Readiness and the export run the same resolver.
  - **Refusal.** If any transaction in the range has no budget line, or its category has no account, no offset account, more than one matching mapping, or an account the import cannot post to (below), the export is refused with a 400 naming the problems. Nothing is logged and no file is produced. A partial file would leave the books silently short, which is worse than no file.
  - **Intuit's import rules** _(checked against Intuit's "Import journal entries" help, 2026-10-09)_:
    - **Fewer than 1,000 rows per file**, header included. Each transaction or expense line is two rows, so `generate_export` refuses (400) a period that would reach `QB_IMPORT_MAX_ROWS` (999) and asks for a shorter one. It does not split: a split could separate an expense report's lines into two files, and each file must balance per Journal No.
    - **Accounts Payable and Accounts Receivable need a Name** (a vendor or customer) on every line, which the export has no column for. `_refuse_name_required` refuses them as a category's `qb_account_name` or a mapping's account or offset (400), and `_resolve_category_accounts` reports a stored one — its own or inherited — as `payable_receivable`, so readiness shows it and the export refuses it. It recognizes QuickBooks' standard account names by prefix (`Accounts Payable…`, `Accounts Receivable…`, including their subaccounts); a renamed one is not caught, which the settings page's checklist covers.
    - **Accounts must exist; subaccounts are `Parent:Child`; account numbers should be off during import; the duplicate-journal-number warning must be off** (every entry carries its request number). These are QuickBooks settings, listed on the settings page and in the training guide.
    - Journal numbers are request numbers (`PR-2026-0001`, 12 characters), well within the 21 characters connector documentation gives as QuickBooks' limit. A void's reversing entry adds `-V` (14 characters).
  - **Sent once** _(2026-10-11, migration `3f3bd6f3c7e4`)_. QuickBooks imports a second copy of an entry without complaint (the duplicate-number warning has to be off for this import), so the export keeps the books single. `purchase_requests`, `expense_reports` and `check_requests` carry `qb_exported_at` and `qb_export_log_id` (`SET NULL` to `finance_export_logs`); `generate_export` leaves out a stamped payment unless `include_exported` (`includeExported` on `POST /finance/export/transactions`) asks to send the period again, which restamps what it sends. Payments are stamped (`_stamp_exported`) only after the last row is produced, in the same commit that marks the log `successful`: an interrupted stream stamps nothing, so its payments go out with the next export. An expense report is stamped as a whole. PR, check and report responses report `qbExportedAt`, and the three detail pages show **Sent to QuickBooks**.
  - **Voided checks are reversed** _(2026-10-11)_. `void_check` records `voided_at`. A check voided after an export carried it gets a reversing entry in the export whose period covers the void date: Journal No `CK-…-V`, dated the void day, memo `Void: …`, description `… voided`, with the debit and credit swapped so the money goes back to the account the check was drawn on. It posts to the accounts the original entry used, stored on the check when it was exported (`qb_export_account`, `qb_export_offset_account`), not to whatever the category maps to by then; a check exported before this change has none stored and is reversed against the category's current accounts. `qb_void_exported_at` / `qb_void_export_log_id` stamp the reversal so it goes out once. A check voided before any export carried it is in neither file. Reversals come last in the file, so a check exported and voided within one period is posted before it is reversed. Sending a period again (`include_exported`) reproduces what was sent for it: a check voided since still has its original entry in that period's file.
  - **Checked against the chart of accounts** _(2026-10-18, migration `a33ffa561e4f`)_. The import matches accounts by name, so a misspelled or renamed account otherwise fails inside QuickBooks after the file has left. The Treasurer exports **Reports › Account List** from QuickBooks Online and uploads it on the settings page; `app/utils/quickbooks_chart.py` finds the header row under the report's title block (a column named `Full name`, `Account name`, `Account` or `Name`, best first, and `Type`), skips rows with no type (title, total and footer lines) and stores the names in `finance_qb_chart_accounts`, each upload replacing the last under the `quickbooks_export` lock. While a chart is on file, `_resolve_category_accounts` and the dues and cash-advance readers report an account it lacks as `not_in_chart`, with `accountsNotInChart` naming it, and an export posting to one is refused in the same message as every other account problem. Names match exactly, case and spacing included, since only an exact match is one the check can promise QuickBooks accepts. With no chart on file nothing is checked, so a department sees no change until it uploads one. Readiness carries `chartUploaded`.
  - **Account names starting with `=`, `+`, `-` or `@`** _(2026-10-18)_ are refused when saved (400) and reported as `unsafe_account_name` when already stored, chart or no chart: `SafeCsvWriter` escapes such a cell with a leading apostrophe against formula injection, and QuickBooks would then not recognize the account.
  - **Confirmed as imported** _(2026-10-18)_. `finance_export_logs.imported_at` / `imported_by` record the Treasurer's confirmation that a file was imported, which the export cannot see for itself. Sending again (`includeExported`) payments that went out in a confirmed file — counted per payment through `finance_export_entries`, which holds every complete file each payment and each reversal went out in _(2026-12-26, migration `6c2f9d40a7b1`)_; a record's own `qb_export_log_id` names only the newest, so before that a period sent twice was not refused when the first file was the one imported — is refused with **409 `LB-FIN-001`** naming how many and, in `detail.exportIds`, which files hold them, and nothing is logged. The request goes through once it lists those files in `deletedExportIds`, which the settings page sends when the Treasurer says their entries were deleted in QuickBooks. A file marked as imported after the question was asked is not covered by the answer: it is refused in turn, or stays protected if the export was already running. The listed files then no longer count as holding those payments (`deleted_in_quickbooks`) until one is marked as imported anew. Payments from files never confirmed resend as before.
  - **One export at a time** _(2026-10-11)_. Two exports running together would each pick the payments the other had not stamped yet. `_begin_export` takes the department's `quickbooks_export` lock (`app/utils/org_locks.py`) and refuses (**409** "Another QuickBooks export is still being prepared…", `ExportInProgressError`) while a `pending` transactions export younger than `QB_EXPORT_IN_PROGRESS_WINDOW` (15 minutes) exists; its read is a locking read, so it sees one committed while it waited (CLAUDE.md pitfall #27). An export a crashed process left pending stops blocking after the window.
  - **Upgrade backfill.** The migration stamps what earlier successful exports carried: for each, oldest first, every payment paid (or check issued) in its date range no later than the export itself, and a check voided since only if it was voided after that export — its reversal then goes out with the next export covering the void date. `voided_at` is filled from `updated_at` for checks already voided. Partial and failed exports stamp nothing.
  - **Date** is the department's calendar day: `paid_at` / `check_date` are converted through `resolve_scheduling_timezone` (the organization's timezone, `America/New_York` when unset) before formatting, so an evening payment no longer books on the next UTC day. The lookup runs inside the export's `try`, so a failure is recorded on the export log like any other interruption
- **IIF** (future): QuickBooks Desktop interchange format
- Design the export service with a strategy pattern so adding QBO API later is straightforward

**QuickBooks Online connection** _(owner decision 2026-11-01, built 2026-11-06, migration `e4c6e82acbc2`)_

A department may connect its QuickBooks Online company; payments then post to
it as QuickBooks **Purchases** to their vendors, as decided on 2026-10-09
(`docs/KNOWN_LIMITATIONS.md`, "Finance — QuickBooks Export Gaps"), instead of
going in the journal-entry file. A department that does not connect sees no
change. What remains open is under "Finance — QuickBooks Online Connection
Limits" in `docs/KNOWN_LIMITATIONS.md`.

- **Setup (the operator).** Register an app at developer.intuit.com with the
  **QuickBooks Online Accounting** scope (`com.intuit.quickbooks.accounting`,
  the only scope requested). Add the redirect URI
  `https://<your-domain>/api/v1/finance/quickbooks/oauth/callback`, exactly.
  Set `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET` and `QBO_REDIRECT_URI` from the app's
  **Keys & OAuth** page, and `QBO_ENVIRONMENT` to `sandbox` (the Development
  keys and a sandbox company; the default) or `production` (the Production
  keys and real books). The names follow the repo's `<PROVIDER>_CLIENT_ID` /
  `_CLIENT_SECRET` / `_REDIRECT_URI` convention. With any of the first three
  blank the connection reports `configured: false` and nothing is posted.
- **Connecting (the Treasurer).** **Connect to QuickBooks** on Finance ›
  QuickBooks Export sends the browser to Intuit's consent page, where they pick
  the company. The attempt is bound three ways, like the calendar connects: a
  signed ten-minute `state` (purpose `quickbooks_connect`), its nonce in an
  httpOnly cookie on `/api/v1/finance/quickbooks/` (double-submitted), and the
  same nonce stored encrypted as the connection's single pending attempt, which
  the callback removes before anything else, so a state works once. The
  Treasurer must still hold `finance.manage` when it finishes. The callback
  stores the company (`realmId`) and the tokens, encrypted at rest
  (`EncryptedText`), and redirects back with `?quickbooks=connected` or
  `?quickbooks_error=<reason>`.
- **Tokens.** Access tokens last an hour and are refreshed five minutes before
  they expire, or on a 401; Intuit rotates refresh tokens, and the newest one
  replaces the stored one every time. A refresh token expires 100 days after
  issue (rolling), so a run with nothing to post renews the grant once fewer
  than 30 days are left. A refused refresh (`invalid_grant`), a
  403, or a change of `QBO_ENVIRONMENT` sets the connection to
  `reconnect_required`, and posting waits for a reconnect. **Disconnect**
  discards the tokens, revokes them at Intuit (reporting `revoked: false` if
  Intuit did not confirm), and returns payments still queued to the CSV
  export.
- **What posts.** A paid purchase request (one line, to `vendor`; none is
  refused), an issued check that is not an advance (one line, to `payeeName`;
  a reimbursement check carries its report's lines), and a paid expense report
  not paid by a reimbursement check (its lines, to the member). Each must be
  dated on or after the connection's **post from** date (the moment of
  connecting, changeable) and not already stamped by a CSV export. Advances and
  anything that accounts for one, dues, advance returns and voids stay on the
  CSV export.
- **The Purchase.** `AccountRef` the category's paid-from account, and
  `PaymentType` from what the payment is and that account's QuickBooks
  `AccountType` _(2026-11-08, owner decision 2026-11-06)_: an issued check is a
  `Check` (paid-from must be **Bank**; `DocNumber` its check number, left out
  when blank and refused past QuickBooks' 21 characters; `PrivateNote` its
  request number; `PrintStatus` `NotSet`, so it does not wait in QuickBooks'
  print queue); anything else paid from a **Credit Card** account is a
  `CreditCard` expense (`Credit` false, a charge); anything else paid from a
  **Bank** account is `Cash`. Any other account type is refused. One
  `AccountBasedExpenseLineDetail` line per amount, to the category's expense
  account; `EntityRef` the vendor; `TxnDate` the payment's day on the
  department's calendar; `DocNumber` the request number (but a check's, as
  above). The Intuit sources for each value are in
  `quickbooks_online_client.py`. Accounts come from
  `_resolve_category_accounts` (the export's own resolver, so the mappings on
  this page drive both) and are found among QuickBooks' accounts by exact name
  (`Parent:Child` through `FullyQualifiedName` when QuickBooks returns it). The
  vendor is found by display name among QuickBooks' vendors, or created.
  Minor version `75` on every call.
- **Posted once.** `quickbooks_postings` holds one row per payment, unique on
  (organization, payment type, payment), with QuickBooks' Purchase id (unique
  per company). Every create carries Intuit's `requestid` (the posting's, and
  `<id>-v` for a vendor), which Intuit answers with the original response when
  it sees one again; it is kept across timeouts and 5xx, so a resent request
  whose first answer was lost gets the same Purchase back, and replaced only
  after a refusal, when nothing was created. The CSV export leaves out any
  payment with a `queued`, `retrying` or `posted` posting; a `failed` one may go
  in a file, and is then marked `superseded`.
- **Running.** The `quickbooks_sync` scheduled task runs every five minutes, up
  to 50 postings per department per run, holding a ten-minute lease on the
  connection so it and **Post now** never refresh the same token at once.
  Queuing takes the department's `quickbooks_export` lock (the CSV export's) and
  waits while an export is being prepared. Statuses: `queued`; `retrying` (a
  timeout or 5xx: 5 min, 15 min, 1 h, 4 h, then every 12 h; a 429 waits 60
  seconds and ends the run, as Intuit asks); `posted`; `failed` (Intuit's
  `Message - Detail`, or the local reason, such as "has no vendor" or "is not a
  Bank or Credit Card account"; **Send again** queues it under a new request id); `superseded`.
  No Finance or Documents row is locked, so the lock order at the top of
  `documents_service.py` is not involved.

| Endpoint                                                        | Permission       | What                                                                                         |
| --------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------- |
| `GET /finance/quickbooks/connection`                            | `finance.view`   | configured, environment, status, company id, who connected, post-from date, last run, counts |
| `PUT /finance/quickbooks/connection`                            | `finance.manage` | `postFrom`, audit-logged `finance.quickbooks_post_from_set`                                  |
| `POST /finance/quickbooks/oauth/start`                          | `finance.manage` | Intuit's consent URL, and the nonce cookie; 400 when not configured                          |
| `GET /finance/quickbooks/oauth/callback`                        | none (see above) | where Intuit returns; audit-logged `finance.quickbooks_connected`                            |
| `POST /finance/quickbooks/disconnect`                           | `finance.manage` | revoke and forget; audit-logged `finance.quickbooks_disconnected`                            |
| `POST /finance/quickbooks/sync`                                 | `finance.manage` | post due payments now; returns the counts, or `skipped`                                      |
| `GET /finance/quickbooks/postings?status&paymentType&paymentId` | `finance.view`   | postings, newest first; a detail page reads its payment's this way                           |
| `POST /finance/quickbooks/postings/{id}/retry`                  | `finance.manage` | send a refused posting again; audit-logged `finance.quickbooks_posting_retried`              |

### Frontend

Pages:

- `FinanceDashboardPage` — `/finance` — budget health, pending approvals and dues collection rate
- `FinanceReportsPage` — `/finance/reports` _(built 2026-10-12)_ — budget vs actual, amendment log and payments register, with CSV download and print (`finance.view`); see [Board reports](#board-reports-2026-10-12)
- `QuickBooksExportSettingsPage` — `/finance/settings/quickbooks` _(built 2026-10-09)_ — QB mapping configuration (protected: `finance.manage`). Two tables:
  - **Budget categories** — every category with the account it posts to (and whether the category, its mapping, or an ancestor — "From Operations" — supplies it), the account it is paid from, and a status: Ready, No account, No paid-from account, or More than one mapping. This is `GET /finance/export/readiness`, computed by `_resolve_category_accounts` — the same function the export runs — so a category shown Ready is one the export accepts; the page decides nothing itself. Each row offers Add mapping or Edit mapping.
  - **Mappings** — every mapping, with edit and delete (confirmed first). A mapping whose `internal_category` names no budget category is flagged from the readiness report's `unmatchedMappingIds`, since the export never uses it.
  - The mapping dialog picks the category from the department's categories rather than taking typed text (the export matches by name, so a misspelling matches nothing) and requires the paid-from account, which the export cannot do without even though the API accepts a mapping lacking one.
  - The budget category dialog on Finance Settings carries the category's own **QuickBooks account** (`qbAccountName`), which takes precedence over its mapping's account.
  - A checklist of QuickBooks' own import requirements closes the page _(2026-10-09)_, and a category posting to Accounts Payable or Receivable is shown as **Payable/receivable account**.
  - **QuickBooks Online connection** _(2026-11-06)_ — first on the page: not configured, connect, reconnect, **Post now**, **Disconnect** (confirmed first), the post-from date, and every posting with its status (_Waiting to post_, _Retrying_, _Accepted by QuickBooks_ with QuickBooks' record number, _Refused by QuickBooks_ with the reason and **Send again**, _Sent in a CSV file_). The purchase request, check and expense report detail pages show the payment's own posting (`QuickBooksPostingNote`, `finance.view`).
  - **Run an export** _(2026-10-14)_ — first and last day (last month by default), **Include payments already sent to QuickBooks** (confirmed first, since QuickBooks would import them again), and **Download QuickBooks file**. The days are the department's (`useTimezone`), sent as local midnight to the instant before the next local midnight (`utils/exportPeriod.ts`); a period over 366 days is refused before the request. The server's refusal (for example a category with no account) is shown as is, and the history reloads after a run.

---

## Cross-Module Integrations

> This section is the original list of proposals, kept as a backlog. Built from
> it so far: `expense_type` on `expense_line_items`, and `apparatus_id` and
> `facility_id` on `purchase_requests`. What exists today is in
> [Cross-Module Link Fields](#data-model-cross-module-link-fields).

### Inventory / Uniforms / PPE (`backend/app/models/inventory.py`)

The inventory module already tracks financial data we should connect to:

- **`InventoryItem`** has `purchase_price`, `current_value`, `replacement_cost` fields (Numeric(10,2))
- **`ItemIssuance`** has `unit_cost_at_issuance`, `charge_status` (NONE/PENDING/CHARGED), `charge_amount` — tracks cost recovery when members lose/damage equipment
- **`MaintenanceRecord`** has `cost`, `parts_cost`, `labor_hours` fields
- **`DepartureClearance`** has `total_value`, `value_outstanding` — tracks unreturned equipment liability
- **`ReorderRequest`** has `estimated_unit_cost`, `actual_unit_cost` — procurement costs
- **`ItemType`** enum includes UNIFORM and PPE categories; models track `size`, `boot_size`, `boot_width`
- **`EquipmentKit`** groups related items (e.g., "Firefighter Protective Ensemble") with `base_price`, `base_replacement_cost`

**Finance module integrations:**

1. **Expense reports for uniform/PPE reimbursements:** Add `expense_type` enum to `expense_line_items` with values like UNIFORM_REIMBURSEMENT, PPE_REPLACEMENT, BOOT_ALLOWANCE, EQUIPMENT_PURCHASE. The expense form should allow selecting an inventory item type to auto-populate the budget category
2. **Purchase requests linked to reorder requests:** Add optional `reorder_request_id` FK on `purchase_requests` → `ReorderRequest`. When inventory triggers a reorder, it can pre-populate a purchase request
3. **Member equipment cost reports:** Finance reports should query `ItemIssuance` charges and `DepartureClearance` liabilities to show per-member equipment investment and outstanding obligations
4. **Budget impact from inventory:** When `ItemIssuance.charge_status` changes to CHARGED, optionally create a finance transaction record. When reorder requests are fulfilled, the `actual_unit_cost` feeds into budget actuals

**Optional model additions to `inventory.py`:**

- Add `purchase_request_id` (FK, nullable) to `ReorderRequest` — links procurement to finance approval workflow
- Add `budget_category_id` (FK, nullable) to `InventoryItem` — maps items to finance budget lines for cost tracking

### Training (`backend/app/models/training.py`)

The training module tracks hours but has **no cost fields** — this is the main gap. Existing data:

- `TrainingCourse.duration_hours`, `credit_hours` (Float)
- `TrainingRecord.hours_completed`, `credit_hours` (Float)
- `TrainingSession.credit_hours` (number)
- `ExternalTrainingProvider` integrates with Vector Solutions, Target Solutions, Lexipol — but no cost data imported

**Finance module integrations:**

1. **Training expense reimbursements:** Members pay for external certifications, conferences, or courses out of pocket. The expense report form should include a TRAINING_REIMBURSEMENT expense type and allow linking to a `TrainingRecord` or `TrainingCourse`
2. **Purchase requests for training:** Departments pre-pay for courses, conference registrations, or external training subscriptions. POs should allow linking to training context (course, session, or program)
3. **Per-member training investment reports:** Finance reports query `expense_line_items` where `expense_type = TRAINING_REIMBURSEMENT` plus training-linked POs to show total training investment per member

**Optional model additions to `training.py`:**

- Add `estimated_cost` (Numeric(10,2), nullable) to `TrainingCourse` — allows budgeting for training
- Add `actual_cost` (Numeric(10,2), nullable) to `TrainingRecord` — tracks what was actually spent

**Optional model additions to `finance.py`:**

- Add `training_course_id` (FK, nullable) and `training_record_id` (FK, nullable) to `expense_line_items` — links expenses to specific training

### Apparatus (`backend/app/models/apparatus.py`)

Already tracks extensive financial data:

- `purchase_price` (Numeric(12,2)), `monthly_payment`, `original_value`, `current_value`, `salvage_value`, `sold_price`
- Fuel: `price_per_gallon`, `total_cost`
- Maintenance: `estimated_cost`, `actual_cost` (Numeric(10,2))

**Finance module integrations:**

1. **Purchase requests reference apparatus:** Add optional `apparatus_id` FK on `purchase_requests` — for parts, maintenance, fuel purchases
2. **Budget actuals from apparatus costs:** Apparatus maintenance `actual_cost` and fuel `total_cost` feed into budget-vs-actual for the APPARATUS budget category
3. **Capital asset tracking in reports:** Finance dashboard shows fleet asset values from apparatus `current_value` aggregates

### Facilities (`backend/app/models/facilities.py`)

Already tracks:

- Maintenance: `cost` (Numeric(10,2))
- Utilities: `amount` (Numeric(10,2)) — monthly bills
- Capital projects: `estimated_cost`, `actual_cost` (Numeric(12,2))
- Insurance: `coverage_amount`, `deductible`, `annual_premium`

**Finance module integrations:**

1. **Purchase requests reference facilities:** Add optional `facility_id` FK on `purchase_requests`
2. **Budget actuals from facility costs:** Utility bills, maintenance costs, and capital project actuals feed into FACILITIES budget category
3. **Per-station budget views:** Budgets scoped by `station_id` show facility costs alongside other station spending

### Grants-Fundraising (`backend/app/models/grant.py`)

- Grant spending runs through Finance: see
  [Grant spending](#grant-spending-2026-12-16). The Finance dashboard carries
  no grant figures; a grant's balance is read on the grant's own page.
- Grant budget items track `amount_budgeted`, `amount_spent`,
  `amount_committed`, `federal_share` and `local_match`;
  `amount_remaining = amount_budgeted − amount_spent − amount_committed`.

### Other Modules

| Module            | Integration                                                                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Members/Users** | Dues linked to user_id; expense reports submitted by users; approval workflows reference approvers; member financial summary page                                                                  |
| **Notifications** | Approval-link emails to EMAIL-type approvers, step-reached emails to named approvers, decision emails to requesters, budget request emails and dues reminders; no budget threshold alerts are sent |
| **Audit**         | All financial state changes logged via `log_audit_event()`                                                                                                                                         |

---

## Data Model: Cross-Module Link Fields

These optional columns on `purchase_requests` and `expense_line_items` carry the
links that exist today:

**On `purchase_requests`:**

- `apparatus_id` (FK apparatus, nullable) — for vehicle parts/maintenance/fuel
- `facility_id` (FK facilities, nullable) — for station repairs/supplies

**On `expense_line_items`:**

- `expense_type` enum: GENERAL, UNIFORM_REIMBURSEMENT, PPE_REPLACEMENT, BOOT_ALLOWANCE, TRAINING_REIMBURSEMENT, CERTIFICATION_FEE, CONFERENCE, TRAVEL, MEALS, MILEAGE, EQUIPMENT_PURCHASE, OTHER

The other links proposed in [Cross-Module Integrations](#cross-module-integrations)
— `reorder_request_id` on purchase requests; `training_course_id`,
`training_record_id` and `inventory_item_id` on expense lines; and the optional
cost and budget-category columns on the inventory and training models — have
not been added.

---

## Key Files

| File                                                 | Purpose                                          |
| ---------------------------------------------------- | ------------------------------------------------ |
| `backend/app/models/finance.py`                      | All finance SQLAlchemy models and enums          |
| `backend/app/schemas/finance.py`                     | Pydantic request/response schemas                |
| `backend/app/services/finance_service.py`            | Core finance business logic                      |
| `backend/app/services/finance_approver_matching.py`  | Who may act on an approval step                  |
| `backend/app/api/v1/endpoints/finance.py`            | FastAPI endpoints (`/api/v1/finance`)            |
| `frontend/src/modules/finance/routes.tsx`            | `getFinanceRoutes()`                             |
| `frontend/src/modules/finance/types/index.ts`        | TypeScript types and enums (incl. `ExpenseType`) |
| `frontend/src/modules/finance/services/api.ts`       | Module axios instance and services               |
| `frontend/src/modules/finance/store/financeStore.ts` | Zustand store                                    |
| `frontend/src/modules/finance/pages/`                | Page components                                  |

---

## Verification Plan

After each phase:

1. **Backend tests:** `cd backend && pytest tests/test_finance*.py -v` — CRUD operations, approval state machine transitions, budget calculations, auto-numbering
2. **Flake8:** `cd backend && flake8 app/models/finance.py app/schemas/finance.py app/services/finance_service.py app/api/v1/endpoints/finance.py`
3. **Frontend lint:** `cd frontend && npx eslint src/modules/finance/`
4. **Frontend type check:** `cd frontend && npm run typecheck`
5. **Frontend tests:** `cd frontend && npx vitest run src/modules/finance/`
6. **Migration test:** `cd backend && alembic upgrade head` (verify tables created cleanly)
7. **Manual E2E:** Create fiscal year → set budget categories → create budgets → submit purchase request → approve → mark paid → verify budget amounts update → export CSV
