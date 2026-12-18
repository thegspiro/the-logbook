# Grant Spending Through Finance — Design

_2026-12-16. Design B of the module-connections review. Approach and outline
approved by the owner on 2026-12-16; posting and charge access decided the
same day._

## Intent

A grant's money is spent the way every other dollar in the department is
spent: through a Finance document, its approval chain, and the treasurer's
payment. The grant manager tracks the grant and never touches money; the
treasurer does, under department rules (owner, 2026-12-14: "grant monies are
eligible to be recorded against, but they can only be spent once the money is
available and have flowed past the treasurer").

The point is one money trail. Today a grant's spending is typed in by hand on
the grant's Expenditures tab, with no approval and no link to the treasurer's
books, so a grant report and the books can disagree with nothing to show which
is right.

## Goals

- A purchase request, a check request, or a line of an expense report can be
  charged to a budget line of a grant.
- On the document's final approval, its amount is **reserved** against that
  grant line.
- When the treasurer pays (purchase request, expense report) or issues the
  check (check request), the reservation clears and the grant line counts the
  amount as **spent**, through a grant expenditure written automatically and
  linked to the Finance record.
- Cancel, deny or void undoes whatever the document had done to the grant line.
- The grant page shows each line as Budgeted / Reserved / Spent / Remaining.

## Non-goals

- No new approval chains or approval rules: the existing chain is used.
- No grant reporting, drawdown requests to the funder, or reimbursement-basis
  tracking of money received from the funder.
- No change to Restricted Funds (fundraising campaigns), which stay separate.
- No change to department budgets other than not charging them for a document
  that charges a grant (below).

## Anti-goals

- A grant total that disagrees with the treasurer's books.
- A grant manager able to make a payment appear: an automatic expenditure is
  written only by the payment action, and cannot be edited or deleted from the
  grant side.
- A double count: paying twice, or retrying a payment, must not write two
  expenditures.

## Constraints

- **Overspending a grant warns and never blocks** (owner decision GF-7, kept).
  The approver and the treasurer see the warning; the grant page shows the
  overspend as it does today. This differs on purpose from department budgets,
  which are a hard ceiling.
- Not deployed (CLAUDE.md, 2026-12-11): existing hand-entered expenditures need
  no migration path beyond the column defaults below.
- Migrations chain, run both ways, and are idempotent; the new columns follow
  Pitfalls #2, #26 and #35.
- Every grant id and grant line id a client sends is checked to belong to the
  caller's organization (Pitfall #14c), and the line to the named grant.
- Both schema modules use camelCase responses (`alias_generator=to_camel`), and
  the new fields follow.

## Approaches considered

1. **Charge the grant from Finance documents, with a reservation on the grant
   line and an expenditure written on payment (chosen).** Reuses the Finance
   lifecycle that already reserves on approval and spends on payment, and
   mirrors it on the grant side. The grant module stays the place the grant is
   tracked; Finance stays the only place money moves.
2. **Model each grant line as a Finance budget.** One ledger mechanism, but a
   Finance budget is a hard ceiling per fiscal year and category, which
   contradicts GF-7 and a grant's own multi-year period, and would put grant
   lines into every Finance budget screen and report.
3. **Keep grant spending hand-entered, with an optional "link to Finance
   record" field.** Smallest change, but it leaves two ledgers that can still
   disagree, which is the problem this exists to solve.

## The design

### Charging a grant

- `PurchaseRequest`, `CheckRequest` and `ExpenseLineItem` each gain a nullable
  `grant_budget_item_id` (FK to `grant_budget_items`, `ondelete="RESTRICT"`;
  a grant line with Finance documents against it cannot be deleted, and the
  error says so).
- A document (or expense line) that charges a grant does **not** also charge a
  department budget or a restricted fund: `grant_budget_item_id` is mutually
  exclusive with `budget_id` and `fund_campaign_id`, refused at save with a
  field-level error. _(Builder's call, stated: grant money is separate money,
  and charging both would count one purchase twice.)_
- **Who may charge a grant** _(owner, 2026-12-16)_: anyone who can raise the
  Finance document. The approval chain is the control, as it is for department
  budgets. The picker endpoint is open to anyone who can raise a Finance
  request and returns only each open grant's name and its lines' names and
  categories, never amounts, funder details or anything else on the grant, so
  a member without `fundraising.view` learns nothing more than which grants
  exist to charge.
- Only lines of a grant whose status is `awarded`, `active` or `reporting` can
  be chosen. A grant moved to `closed` keeps its existing documents but takes
  no new ones.
- With no department budget line, the approval chain is picked by amount and
  default, as `pick_approval_chain` already does for a document with no
  category.

### Posting to the books

_(Owner, 2026-12-16.)_ The accounting export (QuickBooks and CSV,
`_resolve_export_accounts`) takes every payment's account and offset from its
department budget line's category, and refuses the whole export when a payment
has none. A grant-charged payment has none, so:

- `GrantBudgetItem` gains `qb_account_name` and `qb_offset_account_name`
  (nullable strings), set by `finance.manage` holders from Finance's QuickBooks
  settings, and from the grant page by those who can also open it _(owner,
  2026-12-16: a treasurer may have no fundraising permission)_. Each
  grant posts to its own accounts, as funders usually expect.
- The export resolves a grant-charged payment from its grant line. A line with
  no account or no offset refuses the export the same way a department category
  does today, naming the grant and the line, so it never guesses.
- `GrantBudgetItem` also gains `functional_class` (nullable, the same
  `FunctionalClass` enum). The functional-expenses classifier uses a payment's
  own override, else its grant line's class, the way it uses a department
  category's today. _(Builder's call: without it every grant payment would read
  as unclassified in that report.)_

### Reserving on approval

- `GrantBudgetItem` gains `amount_committed` (`Numeric`, not null,
  `server_default="0"`).
- One helper owns every change to a grant line's reserved amount, in the shape
  of Finance's `_mutate_budget`: lock the line, apply the delta, recompute
  `amount_remaining = budgeted − spent − committed`. It never raises for an
  overspend; it returns the GF-7 warnings.
- On final approval (`_finalize_approval`): a purchase request reserves its
  `estimated_amount`; an expense report reserves each grant-charged line; a
  check request reserves its `amount` (Finance encumbers nothing for a check
  request today; the grant side does, so that the line shows it between
  approval and issue).
- Cancelling an approved, ordered or received purchase request, or an approved
  check request or expense report, releases the reservation. Denial happens
  before approval and reserves nothing.

### Spending on payment

- `GrantExpenditure` gains `source` (`manual` | `finance`, not null,
  `server_default="manual"`), `finance_entity_type`
  (`purchase_request` | `check_request` | `expense_line`) and
  `finance_entity_id`, with a unique constraint on
  (`finance_entity_type`, `finance_entity_id`). That constraint is what makes a
  repeated or retried payment a no-op (Pitfall #36); the payment path looks the
  row up first and returns it on a repeat.
- `mark_pr_paid`: release the estimate, write an expenditure for
  `actual_amount`. `_settle_report`: per grant-charged line, release and write
  one expenditure for the line. `issue_check`: release and write one for the
  check amount.
- The expenditure carries the vendor, invoice number, payment date and payment
  method from the Finance record, its description, and `created_by` = the
  treasurer who paid. `amount_spent` is recomputed by the existing
  `_update_budget_item_spent`.
- Voiding an issued check deletes its expenditure and recomputes the line; the
  audit log keeps the record of both events.
- **Reimbursement path** _(builder's call, mirroring Finance)_: a purchase
  request bought with a member's own money is claimed through a reimbursement
  expense report whose line copies the request's grant charge. On settling that
  report, the purchase request's reservation is released and one expenditure is
  written per grant-charged line, keyed `expense_line` (the line is what was
  paid; keying it to the request as well would let the two paths double-count).
  Voiding the reimbursement check deletes those expenditures and re-reserves on
  the purchase request, as `_unsettle_report` re-encumbers on the Finance side.
- **Local match is out of scope** _(builder's call)_: a document charges one
  grant line in full. Splitting one purchase between the grant and the
  department's match money is not supported; `federal_share` / `local_match`
  stay planning figures on the line, as today.
- All of this happens in the same transaction as the Finance change, so the
  two ledgers cannot diverge on a failure.

### What the grant side can still do

- A `finance` expenditure is read-only on the grant side: update and delete
  return 409 with a message naming the Finance record to act on instead.
- Hand entry stays for spending that happened outside this system (recorded from
  the grant page or from Finance's grant accounts section), but only for
  `finance.manage` holders (the people who process payments), and each such row
  is `source=manual` and shown as "recorded outside Finance". `fundraising.manage`
  alone no longer records spending.

### Screens

- Finance purchase request, check request and expense-line forms: a
  "Paid from grant" choice (grant, then line). Choosing it hides the
  department-budget and restricted-fund choices.
- The approval screen and the payment action show the GF-7 warning when the
  grant line or the grant would go over.
- Grant detail: the budget table gains a Reserved column, and each line's
  account, offset and functional class are editable there by `finance.manage`
  holders; each expenditure
  shows its source and, for `finance` rows, links to the Finance record. The
  "Add expenditure" button shows only to `finance.manage` holders.

### Documentation

- `docs/FINANCE_MODULE.md`: replace the stale grant-dashboard section (it
  describes grant balances the code never computed) with this flow.
- `docs/GRANTS_FUNDRAISING_MODULE.md` and `docs/KNOWN_LIMITATIONS.md`
  (Restricted Funds' "Grants are not funds here" note, and a new entry for this
  owner decision).

## Left to the builder

- Exact component structure of the picker and how the expense-line form lays
  it out on a phone.
- Wording of messages and warnings, within the plain-language style of the
  existing GF-7 warnings.
- Test layout, provided every transition above has an integration test, the
  double-payment case is tested, and the migration is tested with rows present.
