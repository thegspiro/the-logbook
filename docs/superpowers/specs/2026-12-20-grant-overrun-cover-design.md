# Covering a grant overrun from a second account — design

_Owner-approved direction, 2026-12-18 / 2026-12-20. Follows
`2026-12-16-grant-spend-through-finance-design.md` (merged as PR #5394)._

## Intent

A member raising a Finance document charged to a grant budget line may ask for
more than the line has left. Today they are shown a warning with the grant's
award and the line's budget in dollars, which goes further than the owner's
"any requester, names only" rule, and nothing helps them fix it.

Instead: the requester is told, without figures, that the request is more than
the grant line has left, and is asked to add a **second account** — a
department budget line — to cover the difference. Whoever answers for that
line approves using it. When the request is approved, the grant line takes
what it has left and the second account takes the rest; payment follows the
same split.

## Goals

- A requester learns that a grant line is short, never by how much, and never
  the grant's award or the line's budget.
- A requester can name one department budget line to cover the shortfall.
- The owner of that line approves its use before the normal Finance approvers.
- At final approval the split is fixed: grant line = what it has left (never
  negative), cover line = the rest. Reservation, encumbrance, payment, void,
  cancel, exports and reports all follow that split.

## Non-goals

- More than one cover account per charge.
- Expense reports (owner decision, 2026-12-20: purchase and check requests
  first). An expense line charged to a grant still gets the figure-free
  warning, but cannot name a cover account; reports may follow separately.
- A grant line or a restricted fund as the cover account.
- Changing the GF-7 rule: overspending a grant line still warns and never
  blocks. A request with no cover account can still be approved over the line
  by Finance, as today.
- Partial payments.

## Anti-goals

- A requester able to read a grant's figures by any route: the detail page,
  the approvals list, toasts, or the form's check.
- A department budget line overspent through this path. Department lines stay
  fail-closed (`_mutate_budget` / `BudgetLimitExceededError`).
- Money counted twice, or a reservation left behind after cancel, deny or
  void.

## How it works today (facts this design rests on)

- Every purchase request, check request and expense line has exactly one
  charge target: `budget_id`, `fund_campaign_id` or `grant_budget_item_id`
  (`_one_charge_target` in `schemas/finance.py`, `_assert_single_charge_target`
  in `finance_service.py`).
- Approval records are made only from a chain template's steps
  (`ApprovalStepRecord.step_id` is NOT NULL); no document has a step of its
  own, which is why the cover approval gets its own table.
- A department line's owner is a position, set on the line or inherited from
  its category (`finance_budget_ownership.resolve_owner`); a line may have no
  owner. Chain steps match positions by slug.
- A grant line's expenditure is one row per document
  (`uq_grant_expenditures_finance_entity`).
- Exports (`line_accounts`), QuickBooks Online (`_Payment.lines`), the
  budget-vs-actual report, the functional-expense classifier and
  `list_budget_transactions` each read one charge target per document or
  line.
- `grant_warnings`, with dollar amounts, is attached to every detail response,
  including the requester's own.

## Approaches considered

1. **A cover account on the document, with an approval step of its own
   (chosen).** Add `cover_budget_id` beside `grant_budget_item_id`, and two
   amounts fixed at approval. The cover approval is a new kind of approval
   record that is not tied to a chain-template step. Every reader of the
   charge target learns to read a second, already-split charge.
2. **Generic split allocations** (a child table of N accounts per document).
   Most flexible, but rewrites every money path and every export for a need
   that is exactly "grant line plus one cover line". Rejected as far larger
   than asked.
3. **Raise a second linked document** for the shortfall. Keeps each document
   single-charge, but splits one purchase into two approvals, two payments
   and two vendor records, and the treasurer pays one invoice twice. Rejected.

## The design

### What the requester sees

- On the purchase request and check request forms, after a grant line and
  an amount are entered, the form asks the server
  `POST /finance/grant-lines/{line_id}/shortfall-check` (amount in, `{"short":
bool}` out — no figures). When short:

  > This request is more than this grant line has left. Add a second account
  > to cover the difference.

  with a picker of the department budget lines the requester may charge
  (`assert_may_charge` rules) **that have an owner, and whose owner position
  the requester does not hold** (owner decision, 2026-12-20: someone else
  always approves the cover).

- On the requester's own detail page, and anywhere a viewer without grant or
  Finance-approval access sees a grant warning, the warning reads without
  figures: "This request is more than its grant line has left." Members with
  `fundraising.view`, `finance.view`, `finance.approve` or `finance.manage`
  (`GRANT_FIGURE_PERMISSIONS`; corrected 2026-12-22) keep the
  full warnings.
- Adding a cover account is optional, matching GF-7.

### Data

On `purchase_requests` and `check_requests`:

- `cover_budget_id` — FK `budgets.id`, `ondelete="RESTRICT"`, nullable. Only
  allowed together with `grant_budget_item_id`.
- `grant_portion` and `cover_portion` — `Numeric(12, 2)`, nullable; set at
  final approval. A cancelled check request clears them; a cancelled
  purchase request keeps them, because a claim it paid may have been voided
  and historical reports still read the split as it was paid.

The cover approval lives in its own table, `grant_cover_approvals` (id,
organization, `entity_type`, `entity_id`, `cover_budget_id`, status, who acted
and when, reason, `overridden`), unique per document. It is not a nullable
step on `ApprovalStepRecord`, whose `step_id` and `chain_id` the approval code
assumes are present in dozens of places. Approver matching resolves the line's
effective owner position at the time of acting (so an owner change while
pending is honoured). One migration, idempotent, with downgrade.

### Flow

- **Submit**: if `cover_budget_id` is set, the cover record is created first
  (step order 0), PENDING, ahead of the chain's records. Charge access is
  checked on the cover line as on any budget line.
- **Cover approval**: holders of the line's owner position act on it, the
  same rules as any step (not the requester, override by
  `approvals.admin` + `finance.approve` with a reason). A denial denies the
  request, as any step denial does.
- **Final approval** (`_finalize_approval`): with the grant line locked,
  `grant_portion = min(amount, max(remaining, 0))`, `cover_portion = amount −
grant_portion`. Reserve `grant_portion` on the grant line; encumber
  `cover_portion` on the cover line (fail-closed: an over-budget cover line
  refuses the approval with the existing error). If `cover_portion` is 0 the
  cover line is untouched.
- **Payment**: the paid amount is applied to the grant line first, up to
  `grant_portion`; the remainder goes to the cover line. One
  `GrantExpenditure` for the grant part (unchanged uniqueness); the cover part
  is ordinary department spending.
- **Cancel / void / deny** reverse exactly what was done, using the stored
  portions.
- **Exports and QuickBooks Online** emit two lines for a split document: the
  grant line's accounts for `grant_portion`, the cover line's for the rest.
  Reports and `list_budget_transactions` count the cover part against the
  cover line.

## Calls I made (marked for review)

- The cover picker offers only lines with an effective owner, so every cover
  approval has someone to act on it.
- The "short" check is a yes/no endpoint. A determined requester could probe
  the remaining balance by trying amounts; this is accepted and noted in
  `docs/KNOWN_LIMITATIONS.md`, since a figure is never shown.
- Payment fills the grant portion first, so an under-estimate saves the
  department's own money rather than the grant's.

- **"Available" means what the grant can really still pay**: the lesser of
  the line's `amount_remaining` (which already nets other documents'
  reservations) and the award less the grant's spent and reserved total.
  The yes/no check and the split at approval both use it.
- **Paying more than approved**: the excess beyond `grant_portion +
cover_portion` goes to the grant line, which only warns (GF-7), as a
  grant-charged payment does today; a department line is never pushed over.
- **No chain**: the cover record still has to be approved before
  `manual_approve` is accepted; the cover approval belongs to no chain.
- **No send-back**: Finance has no return-to-draft path (ruling R3); a denied
  document is resubmitted as a new one, with a new cover record. While
  pending, the record resolves the line's owner at the moment someone acts.
- **Chain choice is unchanged**: the cover line's category does not steer
  which Finance chain applies.
- **A report claiming a split purchase request** settles against the
  request's stored portions; the report does not repeat the cover account.

## Left to the builder

Names of helpers, exact copy of secondary messages, test layout, and how the
frontend debounces the "short" check.
