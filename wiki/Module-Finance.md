# Finance Module

> The full engineering reference is [docs/FINANCE_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/FINANCE_MODULE.md).

The department's internal money workflows: the budget and who owns each line,
purchase requests, expense reports and check requests with configurable
approval chains, member dues, next year's budget from request to board
adoption, board reports, and a QuickBooks Online journal export.

It is **not** an accounting system. There is no general ledger, accounts
payable or receivable, payroll, bank reconciliation or invoicing — the books
stay in QuickBooks, and this module feeds them.

**Off by default.**

## Enabling it

<!-- video: 8iu-check-request-vertical.mp4 -->
<!-- /video -->

**Organization Settings → Modules → Additional Modules → Finance** (needs
`settings.manage`). Turning it off hides the pages and closes the API; no data
is deleted.

Once on, a **Finance** group appears in the navigation. Its entries follow what
the viewer may open, so a member with no finance role sees only **My Dues** and
their own request lists. Finance officers' pages open from **Finance
Administration** in the Administration menu _(2026-12-30)_,
whose area tabs (Overview, Budgets, Approvals, Dues, Reports, Settings) open
each page and show only what the viewer's permissions allow. They replaced the
**Quick Links** on the Finance dashboard (`/finance`).

## Permissions

<!-- video: 8hz-my-budgets-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jx-budget-owners-vertical.mp4 -->
<!-- /video -->

| Permission                    | Grants                                                                                                                                                                         | Seeded to         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| `finance.request`             | Raise, submit and track **your own** purchase requests, expense reports, check requests and reimbursement requests; charge a grant line                                        | Member (everyone) |
| `finance.view`                | Dashboard, budgets, reports, dues; every purchase, check and reimbursement request (expense reports stay own-only)                                                             | Treasurer         |
| `finance.manage`              | Fiscal years, categories, budget lines, amendments, paying and issuing, dues, the QuickBooks export, reimbursement types, grant line accounts, hand-entered grant expenditures | Treasurer         |
| `finance.approve`             | Act on approval steps; decide requests no chain applies to                                                                                                                     | Treasurer         |
| `finance.configure_approvals` | Build approval chains; override a step assigned to someone else, with a recorded reason                                                                                        | Treasurer         |
| `finance.budget_review`       | Leadership review of next year's budget; confirm or reject a budget amendment                                                                                                  | Nobody — grant it |

The IT Manager holds `*` and so has all of them. `finance.request` lives on the
**Member** position rather than on the ranks, so a department that does not want
members raising requests removes it from that one position. `finance.budget_review`
is meant for senior leadership (typically the President and Chief); grant it on
the positions screen. See [Role System](Role-System).

**Ownership is not a permission.** A budget line or category can name an
**owner position**; whoever holds it sees that line on **My Budgets**, including
its transactions, without `finance.view`. Ownership never sets a line's
amount, owner or station; an owner may set who can charge a category they own,
file next year's budget requests for their lines and decide cover approvals.

**Nobody approves their own request.** Whoever holds `finance.approve`, the
requester can never approve or issue their own purchase, check or report — they
may still deny (withdraw) it. Their **Approvals** page leaves it out _(2026-12-26)_.

## Pages

<!-- video: 8ir-create-fiscal-year-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ki-budget-detail-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kr-budget-totals-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-01-your-job.mp4 -->
<!-- /video -->

| Page                     | Route                                   | Who                                                   |
| ------------------------ | --------------------------------------- | ----------------------------------------------------- |
| Finance dashboard        | `/finance`                              | `finance.view`                                        |
| Budgets                  | `/finance/budgets`                      | `finance.view`                                        |
| A budget line            | `/finance/budgets/:id`                  | `finance.view`, or the line's owner                   |
| My Budgets               | `/finance/my-budgets`                   | any member (lists the lines they own)                 |
| Next year's budget       | `/finance/budget-requests`              | any member (lines they own in a draft year)           |
| Budget requests (review) | `/finance/budget-requests/review`       | `finance.manage` or `finance.budget_review`           |
| Purchase requests        | `/finance/purchase-requests`            | `finance.request`, `finance.view` or `finance.manage` |
| Expense reports          | `/finance/expenses`                     | `finance.request`, `finance.view` or `finance.manage` |
| Check requests           | `/finance/check-requests`               | `finance.request`, `finance.view` or `finance.manage` |
| Reimbursement requests   | `/finance/reimbursement-requests`       | `finance.request`, `finance.view` or `finance.manage` |
| Approvals                | `/finance/approvals`                    | `finance.approve` or `finance.request` (cover owner)  |
| Reports                  | `/finance/reports`                      | `finance.view`                                        |
| My Dues                  | `/finance/my-dues`                      | any member (their own dues)                           |
| Dues                     | `/finance/dues`                         | `finance.view` (writes need `finance.manage`)         |
| Finance Settings         | `/finance/settings`                     | `finance.manage`                                      |
| Approval Chains          | `/finance/settings/approval-chains`     | `finance.configure_approvals`                         |
| QuickBooks Export        | `/finance/settings/quickbooks`          | `finance.manage`                                      |
| Reimbursement Types      | `/finance/settings/reimbursement-types` | `finance.manage`                                      |

Request numbers are per fiscal year: `PR-2026-0001` (purchase), `ER-2026-0001`
(expense report), `CK-2026-0001` (check), `RR-2026-0001` (reimbursement
request).

## Setting up the year

<!-- video: 8ho-retire-a-category-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ig-create-budget-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ih-budget-category-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jk-restrict-category-lines-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-02-fiscal-year.mp4 -->
<!-- /video -->

1. **Finance Settings → New Fiscal Year.** A year is a **draft**, **active**,
   **closing** (in its year-end close, still taking late requests) or **closed**
   (locked); only one may be active at a time. The Create Fiscal Year dialog
   refuses an end date before the start date on the field _(2026-11-16)_, and
   the API refuses it on create and update _(2026-11-27)_. A year that shares a
   day with another is refused too _(2026-12-22, FIN2-8)_.
2. **Finance Settings → New Category.** Categories are the department's own
   (none are seeded) and may be nested. Each can name an owner position, a
   QuickBooks account, a functional class (below) and who may charge it.
   Deleting one that budget lines, budget requests or approval chains use
   deactivates it instead (`X-Delete-Outcome: deactivated`): it is listed
   **Inactive**, its lines take no new charges, and the request forms offer
   them only to a request already on one, marked "(inactive category)".
3. **Budgets → Add budget line** — a category, an amount, and optionally a
   **station** and an **owner position**. A line with no owner inherits its
   category's ("Training Officer (from category)").

### Changing a line's amount: amendments

<!-- video: 8hp-budget-amendment-vertical.mp4 -->
<!-- /video -->

<!-- video: 8hu-reverse-amendment-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jc-confirm-amendment-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jg-edit-budget-line-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-08-amendments.mp4 -->
<!-- /video -->

Once a budget is in force, extra money is recorded as an **amendment** on the
line's page (**Add amendment**: amount, reason, who approved it, approval date),
not by editing the figure. An amendment is entered **pending** and moves no
money until a **second officer** — `finance.budget_review` or `finance.manage`,
and not whoever entered it — confirms it. The page then shows **Original
budget**, **Current budget** and the amendments.

- Amendments cannot be edited or deleted. A mistaken one is undone with
  **Reverse**, which records an offsetting entry (also confirmed by a second
  officer). The entry can take back the whole amendment or only part of it —
  $2,500 entered for $250 is corrected by reversing $2,250 — and an amendment
  is reversed once. A rejected reversal still names the amendment it would
  have reversed.
- Whoever may confirm an amendment — `finance.budget_review` or
  `finance.manage`, other than the officer who entered it — is **emailed**
  when one is entered (the optional _Finance duties_ email), and **Finance ›
  Budget amendments** lists every amendment waiting, across all lines, with
  **Confirm** and **Reject** on each — except your own entry, which offers only
  **Withdraw**, and a locked year's, which offers neither.
- Once a year goes before the board — and throughout an active or closing year —
  a line's amount changes **only** through an amendment. Owner, station and
  notes stay editable.

## Raising and approving a request

<!-- video: 8ia-who-will-approve-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ii-issue-check-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ik-void-check-vertical.mp4 -->
<!-- /video -->

<!-- video: 8je-purchase-fulfilment-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ji-fix-draft-report-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jq-cancel-check-request-vertical.mp4 -->
<!-- /video -->

<!-- video: 8js-edit-cancel-purchase-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ko-mileage-trips-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-05-approvals.mp4 -->
<!-- /video -->

A member opens **Purchase Requests**, **Expense Reports** or **Check
Requests → New …**, picks a budget line (the picker shows how much is left only
to a finance viewer or manager, or the line's owner), and submits. The form's **Who will approve this** panel shows the route the request
will actually take before it is sent.

- **Purchase request** — approved → ordered → received → paid. Approval
  **encumbers** the estimate against the line ("Committed"). **Mark Paid**
  asks what was actually paid: the line spends that amount, and the request
  shows any difference from the approved amount ("$30.00 over"). An amount more
  than 10% over the approved one is not paid: the request goes back for
  approval at the new amount _(2026-12-22, #5578)_. It stays
  disabled until a **receipt or invoice is uploaded** to the request. The
  office marks each step.
- **Expense report** — a member's out-of-pocket claim, one line per expense.
  The member picks each expense's **budget line**; approving the report
  **commits** those amounts to the lines, and paying it moves them to spent.
  **Every line needs an uploaded receipt** before **Submit for Approval** is
  enabled; one upload can be used on several lines of the same report, and a
  **Mileage** line can record its trips instead (priced at the department's
  mileage rate, set under **Settings → Approval chains**). Lines can be edited
  or removed only while the report is a draft.
- **Check request** — a payment by check; **Issue Check** records the check
  number and date, and waits until the **receipt or invoice is uploaded** to
  the request (not for a cash advance or a reimbursement check, whose
  receipts are on the expense report). The check number is 1 to 50
  characters. An issued check is **voided**, not cancelled; a cash advance
  with a report or returned cash recorded against it cannot be voided.
  Changing a check request's **Fiscal Year** clears its **Budget** _(2026-12-01;
  before, the old year's line was kept and charged)_. The purchase request
  form does the same since 2026-12-05 (FIN2-48); opening a saved request keeps
  its line. The server refuses a request or expense line on another year's
  budget line, on create, update and submit _(2026-12-22, FIN2-3)_.

Uploaded receipts are filed as documents in a **Finance → Receipts** folder that
only finance rights open.

### Approval chains

<!-- video: 8bt-waiting-on-vertical.mp4 -->

> **Short:** [Who Is This Approval Waiting On?](https://www.youtube.com/shorts/3IWkhnunt2I)

<!-- /video -->

<!-- video: 8hx-stuck-approval-step-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ju-no-chain-approval-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kj-chain-steps-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kp-which-chain-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kq-step-statuses-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-04-approval-chains.mp4 -->
<!-- /video -->

**Approval Chains** (`finance.configure_approvals`) defines who approves what, in
order. A chain applies to one type — purchase requests, expense reports, check
requests or reimbursement requests — and routes only that type: a purchase chain
never routes an expense report or a check request. It can be limited to an amount range or a budget
category; the most specific match wins, then the department's default chain for
that type. Each step is either:

- **Approval** — waits for a person. The approver is a **position**, a
  **permission**, a **specific member**, or an **email address** (for an outside
  approver such as a township trustee, who gets a one-click link valid for 7
  days, single use).
- **Notification** — marked sent and skipped past. **No email is actually sent**
  for a notification step.

A **specific member** step's picker lists current members only (active or
probationary) since 2026-11-19 (#4380); a step already naming someone who has
left keeps them, marked "(former member)". The backend already refused an
inactive member for a new specific-member approver.

Only the step's named approver can act on it, from **Approvals** or the
request's own page. Being named is enough: a Chief named on a step approves or
denies that step without `finance.approve` (on that step only), working from
the request's page that the approval email links to. A step that names nobody
takes any `finance.approve` holder. A `finance.configure_approvals` holder who
also holds `finance.approve` can act on someone else's step by giving an
override reason, which is audit-logged.

**Emails.** When a request reaches an approval step, the members the step names
are emailed (**Finance duties**); when it is approved or denied, the requester
is (**Your purchase, expense and check requests**, with the reason for a
denial). Both are optional and on by default; neither is sent twice. An
email-address step's approval link is its only email. The page flags any step nobody can act
on ("No active member can act on this step") — fix those before relying on the
chain.

A request **no chain matches** — including an expense report or check request
when the department has chains only for purchase requests — waits for approval
with no steps; any
`finance.approve` holder decides it from the request's own page, except the
requester, the officer who raised a cash advance for a member, and (for a
second approval) whoever gave the first. Approvals lists these below the step rows.

If the chains fail to load, the page says so with **Try again** and hides
**New Chain** _(2026-12-01; before, it read "No approval chains configured")_.
Moving a step sends the whole order in one request
(`PUT /finance/approval-chains/{id}/step-order`), deleting one closes the gap in
the same transaction, and two steps cannot share a place _(2026-12-22, FIN2-34,
FIN2-36)_.

### Rules set by a settings administrator

<!-- video: 8ht-two-approvers-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jp-expense-deadline-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kn-mileage-rate-vertical.mp4 -->
<!-- /video -->

Five cards on **Approval Chains** are written through the organization
settings, so only `settings.manage` can change them — the finance officers they
bind cannot lift them. Three are below; **Mileage rate** and **Cash advance
deadline** are described with the expense reports and cash advances they
govern:

| Card                               | What it does                                                                                                                                                    | Default |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Second approver for large requests | At or above a dollar threshold, a request is approved only once **two different people** have approved it                                                       | Off     |
| Deadline for claiming expenses     | IRS accountable-plan deadline (at most 60 days). `warn` makes the approver confirm the late lines before approving; `block` refuses submission with a late line | Off     |
| Overspending a restricted fund     | `warn` flags a payment its restricted fund cannot cover; `block` refuses the approval; `off` does not check                                                     | Warn    |

The second-approver card also sets, since 2026-11-06:

- **By request type** — purchase requests, check requests, expense reports
  and reimbursement requests can each have their own threshold, or be turned
  off. A type left on _Same as
  above_ uses the card's main threshold, which is how every department starts.
- **Who gives the second approval** — name a position (the Treasurer, say).
  A large request then completes only once one of its two approvers holds that
  position; until it does, the request waits for that office and other
  approvers are told so. _Any finance approver_ keeps the old rule.

When a request is held for its second approval, the members who could give it
are emailed once (the optional **Finance duties** email). Someone who approved
by an emailed link counts as the member with that email address, so they
cannot give the second approval as well.

## Cash advances and reimbursing a purchase

<!-- video: 8it-expense-report-vertical.mp4 -->
<!-- /video -->

<!-- video: 8iv-cash-advance-vertical.mp4 -->
<!-- /video -->

<!-- video: 8iw-account-advance-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jf-pay-report-by-check-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jm-claim-purchase-back-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jr-advance-for-member-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-07-pay-members.mp4 -->
<!-- /video -->

- **Cash advance** — on a new check request, tick **This is a cash advance to
  me**. It charges no budget line. The member accounts for it with an expense
  report (**Accounts for a cash advance**) and the office records any unspent
  cash with **Record returned cash**. An advance still outstanding past its
  deadline is overdue, and the member cannot take another until it is
  settled. **Reports → Cash advances** lists what is owed.
- **Advance deadline** _(2026-11-06)_ — the department chooses the IRS method
  on **Approval Chains → Cash advance deadline**: **Fixed date** (120 days
  after the check, the default) or **Quarterly statements** (the member is
  emailed a statement at each calendar-quarter end, and has 120 days from the
  first). An advance keeps the method in force when its check was issued.
- **On a member's behalf** _(2026-11-06)_ — the finance office can raise an
  advance for a member (**Advance for**). The member holds it and is the payee;
  the officer who raised it cannot approve it or issue its check.
- **At year-end close** _(2026-11-06)_ — the lock dialog lists the year's
  outstanding advances apart; they do not stop the lock.
- **Asking before spending** is a separate thing: see
  [Reimbursement requests](#reimbursement-requests).
- **Paying back a purchase** — a member who paid for an approved purchase with
  their own money chooses **Request Reimbursement** on it. That creates a draft
  expense report with the purchase copied in. Once the report is approved, the
  office chooses **Pay by Check** (which raises a check request through the
  check approval chain) or **Mark Paid**. Issuing the check marks the report paid
  and the purchase **Reimbursed**; the money is counted once.

## Paying from a grant

<!-- video: 8jz-charge-to-grant-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kh-grant-accounts-vertical.mp4 -->
<!-- /video -->

<!-- video: 04-chief-23-grant-finance.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-10-grants.mp4 -->
<!-- /video -->

A purchase request, check request or expense line can be charged to a budget
line of an open grant (Awarded, Active or Reporting) in
[Grants & Fundraising](Module-Grants-Fundraising) with **Paid from grant**,
then **Grant budget line**. Anyone who can raise a request may do it; the
lists show grant and line names only, no amounts.

- **The grant line is the only charge.** Choosing one clears and hides the
  budget line and restricted fund; the API refuses a document carrying both.
  A grant picked with no line is refused: _"Choose the grant's budget line, or
  choose Not paid from a grant"_.
- **Approval reserves, payment spends.** Final approval reserves the amount on
  the line (**Reserved** on the grant). Payment — purchase marked paid, check
  issued, report paid — records it on the grant as an expenditure linked to
  the Finance request. A denial, cancel, void or unsettle undoes it.
- **Over budget warns, never blocks.** Approvers and the payment dialogs see
  _"Over a grant's budget. It can still be approved and paid."_ with the
  amounts.
- **A closed grant takes no new charges.** A draft charged to it can still be
  edited but is refused on submit; an approved request still settles.
- **Not for advances or reimbursement checks**; their expense reports carry
  the charges.
- **Grant accounts.** Each grant line has its own QuickBooks account,
  paid-from account and functional class, set under **QuickBooks Export →
  Grant accounts** (`finance.manage`), where **Record outside spending** also
  records grant spending made outside Finance.

## Covering a grant overrun

<!-- video: 8ka-cover-grant-overrun-vertical.mp4 -->
<!-- /video -->

When a purchase request or check request charged to a grant is more than the
grant line has left, the form says _"This request is more than this grant line
has left. Add a second account to cover the difference."_ and offers a picker
of department budget lines (**Cover the difference from**). The picker lists
only lines of the request's year that you may charge, that have an owner, and
that your own position does not own. The form learns only whether the line is
short, never by how much; a member without a grant-figure permission gets ten
checks per grant line a day, then _"Too many checks on this grant line today.
Save the request and Finance will review the amount."_ Every check is
audit-logged.

- **The owner approves first.** The line's owner is emailed (_"Cover
  requested: (title)"_, with a **Review and decide** link) and sees the cover
  under **Approvals → Cover approvals**, with the request's title, number and
  requester, and can open the request itself before approving or denying it.
  They are shown no amount _(2026-12-28)_, because it would tell them what the
  grant had left, unless they also approve the request or may see grant
  figures. **Approvals** appears in the Finance menu for any
  member whose position owns a budget line; an approver finds the same page in
  Finance Administration. Your request goes
  on to its normal approvers only after that. A denial denies the request, and
  the request's page shows the owner's reason. Someone allowed to override can
  approve with a written reason.
- **Change or drop the cover while the request is a draft.** Once submitted it
  keeps the cover it was submitted with; cancelling the request closes a cover
  still waiting on the owner.
- **The split is fixed at final approval.** The grant line takes what it still
  has left and the cover line takes the rest. Payment fills the grant portion
  first.
- **On the request's page**, **Covered by** names the line and where the
  cover stands (_"Waiting on the line's owner"_, _"Approved by the line’s
  owner"_, _"Refused by the line’s owner: (reason)"_). Viewers who may see grant
  figures also see _"Grant $… · Cover line $…"_ once it is approved. While the
  cover waits, the request cannot be approved by hand, only denied.
- **Cancel or void** returns both lines to where they were.
- **Exports and reports** post the two shares to their own lines' accounts: a
  covered payment is two QuickBooks transactions (four rows toward the
  1,000-row limit), and the payments register names both lines. A claim on a
  covered purchase is divided the same way when it is paid.
- **Without the right access** you see _"This request is more than its grant
  line has left."_ and no dollar figures.
- **Expense reports** cannot name a cover account.

## Reimbursement requests

<!-- video: 6-member-11-reimbursement.mp4 -->

> **Video:** [Reimbursement Requests](https://www.youtube.com/watch?v=PbjiMBjQvAk)

<!-- /video -->

<!-- video: 8by-reimbursement-vertical.mp4 -->

> **Short:** [Ask Before You Pay for That Class](https://www.youtube.com/shorts/sT4Vp-RxKCU)

<!-- /video -->

<!-- video: 8ix-course-completion-vertical.mp4 -->
<!-- /video -->

<!-- video: 8iy-reimbursement-type-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ja-decide-reimbursement-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jd-verify-completion-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kb-reimbursement-payouts-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kk-completion-deadline-vertical.mp4 -->
<!-- /video -->

Approval asked for **before** a member spends, to be paid back later — EMT
school tuition, say. Numbered `RR-2026-0001`.

- **Types** (**Reimbursement Types**, `finance.manage`, under **Settings**
  in Finance Administration): each has a budget category, an optional approval chain
  (**Default** uses the reimbursement-request chain at the amount), cost lines
  (some **Required**), preferred vendors, documents to attach (optionally
  **Only for other vendors**) and up to five eligibility limits — allowed
  statuses, months of membership, most per request, most per member per budget
  year, most requests per member per budget year. Each limit either **stops it
  being submitted** or **lets it through and tells the approvers**. A type with
  requests cannot be deleted; untick **Offered to members** instead.
- **Filing** (`finance.request`): **New Reimbursement Request** — type, budget
  year, title, vendor or school, dates, an amount per cost line, why it is
  needed; **Save draft**, attach the documents on the request's page, then
  **Submit for Approval**. The page lists what still blocks submission.
- **Service commitment** (optional per type): how many months the member
  agrees to stay, counted from the last payment, the course end date or a
  date answered on the completion claim, in the department's own words. The
  member ticks **I agree to this service commitment.** before submitting, and
  only the member can submit such a request. The request keeps the words it
  was agreed to and shows the dates it runs between once it has started.
  Each type says what leaving during the months repays of what was paid:
  **Everything paid**, **A share for the whole months left**, or **A percent
  by when they leave** (tiers). Leaving before the months start repays
  everything paid so far; after they end, nothing.
- **Leaving early:** each morning, a member whose status became dropped,
  deceased or archived during a commitment has the request closed (**Closed:
  member left**): unpaid stages are cancelled and what was set aside is
  released. `finance.manage` holders are emailed what is owed (the member is
  not), and on the request's
  **Repayment** section uses **Record a repayment** or **Waive the rest**
  (with a reason) until nothing is owed. Leave and suspension change
  nothing.
- **Training** (optional per type): a type can name a training course. When
  a request of it is approved, the member gets a scheduled training record
  for the course (or the request uses the scheduled one they already have),
  shown on their training page; no screen marks
  a scheduled record complete yet, so once the credit arrives as its own
  record the training officer voids the scheduled one. The request never completes training, and a course since turned off starts
  nothing.
- **Approval** uses the same engine as the other requests: chains with
  **Applies To** Reimbursement Requests, the second-approver rule, emailed
  approval links, the **Approvals** queue. The page shows the member's other
  reimbursement requests in the same budget year.
- **Budget hold:** a request comes out of a line in its type's category
  (**Budget line** on the form when the year has more than one; otherwise the
  one line). Approval in an active or closing year holds the total on it, and
  a line without room refuses the approval. In a draft year it is a planned
  cost (_"$1,200 planned"_ on **Budgets**), held when the year starts; a line
  too small for what was promised stops the year starting. Cancelling gives
  the hold back.
- **Completion claim:** a type can ask completion questions (yes or no, a
  number, a date), each optionally **Required** and needing **Proof**. Once
  the request is approved and the course is done, the member answers them on
  the request's page, attaches the proof under **Files** and selects **Send
  completion claim**. Finance managers are emailed; one other than the member
  and whoever sent the claim selects **Verify claim**, or **Send back** with a reason the member is
  emailed, after which the member can fix it and claim again. A finance
  manager may send the claim for a member while another finance manager can
  check it.
- **Payouts:** a type's **Payout plan** splits a request into stages, each a
  share of the total (adding up to 100%), paid **Once approved** or **Once
  completion is verified**, to the member, the vendor or either; with no plan
  it is one payment after completion. On an approved request's **Payouts**
  section the member selects **Claim this payment** (an expense report for
  the stage) and a finance manager **Pay the vendor by check** (a check
  request). Each is approved and paid as usual, from the request's own budget
  hold; once every stage is paid and completion is verified the request is
  **Paid**, and a request with a
  stage paid, or being paid by a submitted report or check, can no longer be
  cancelled (a draft does not stop it). Each stage reads **Ready
  to pay**, **Waits for the verified completion claim**, **Waits for its fiscal
  year to start** (planned against a draft year), **Being paid**, **Paid** or
  **Not payable** (the request lapsed); a cancelled request shows no
  payouts. The request's
  **Budget line** says what is still held on it (the total less the stages
  paid), or that it is planned for a year not yet started.
- **Completion deadline:** a type can set days after the course end date to
  send the completion claim (none for a request with no end date). The member
  is emailed 14 days before the last day; with no claim sent by then, the next
  morning's daily check marks the request **Lapsed**, its budget hold is
  released and anything already paid stays paid. A finance manager can
  **Extend deadline** with a reason before a claim is sent.
- **Not built yet:** stages on different budget years.
- A member withdraws a draft or cancels their own pending or approved request;
  a finance manager can cancel anyone's. A suspended member who may sign in
  can still open their own finance requests but change none _(2026-12-18)_;
  see [Role System](Role-System). A file on a submitted request cannot
  be deleted from Documents.

## Restricted funds

<!-- video: 8jv-restricted-fund-vertical.mp4 -->
<!-- /video -->

A fundraising campaign marked **restricted** in
[Grants & Fundraising](Module-Grants-Fundraising) becomes a fund a purchase,
check or expense line can be charged to. Its balance is computed from the
records (received − spent − committed), shown on the request forms and in
**Reports → Restricted funds**. Only members with `fundraising.view`,
`finance.view`, `finance.approve` or `finance.manage` see the balance
_(2026-12-28)_. Other requesters see the fund's name and whether their request
is more than it has left, not by how much.

## Next year's budget

<!-- video: 04-chief-19-second-person.mp4 -->
<!-- /video -->

<!-- video: 8iz-next-year-request-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jb-adopt-fiscal-year-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kd-plan-next-year-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-03-plan-next-year.mp4 -->
<!-- /video -->

Next year is built in a **draft** fiscal year, which moves through stages on
**Finance Settings**:

1. **Taking requests.** The Treasurer copies this year's lines with **Start from
   last year** (current amounts, owners and stations; amendments and spending are
   not copied) and sets a **Request deadline** (inclusive, on the department's
   calendar). Each line's owner opens **Next year's budget**, chooses **Request
   an amount** with a justification, and submits. A draft may be saved with
   either blank; Submit needs both _(2026-11-11)_. A position holder can also
   **Propose a new line**. The Treasurer reviews them on **Budget requests**:
   **Approve as requested**, **Approve a different amount** or **Decline** (a
   note is required for the last two). A request its owner withdrew or edited
   meanwhile is refused (_"Only a submitted request can be decided."_)
   _(2026-12-01)_. Both pages now show the fiscal year picked last when the
   year is switched mid-load.
2. **Start leadership review.** Owners can no longer change requests;
   `finance.budget_review` holders may **Change amount** on a decided request,
   with a note. The review's **Approved** total uses leadership's
   amount where one is set, otherwise the Treasurer's _(2026-12-22, FIN2-35)_. Nobody can change a request they submitted or whose line they own.
   The line's owners and the member who submitted it are emailed the old and
   new amount and the note.
3. **Send to the board.** Nothing can change while it is before the board.
4. **Record adoption** — the date and the board's reference (e.g. a vote).
5. **Start the year**, on or after its start date. Line owners are emailed. A
   year cannot start while another is active.

Any stage before adoption can be moved back one step. Emails go out when a
deadline is set or changed, when a request is submitted (to the Treasurer) and
decided (to the owner), and before the deadline to owners who have not asked —
7 days and 1 day before unless the department sets its own days under **Budget
request reminders** on **Finance Administration › Settings** (`finance.manage`), which can
also add a notification-bell entry to each reminder. Otherwise they are
**email only**, under two optional email kinds that are on by default: _Next
year's budget requests_ and _Treasurer duties_. Finance managers are also
emailed, once, when an adopted year reaches its start date and when the
active year passes its end date (`fiscal_year_due_reminders`); neither starts
or closes anything.

## Closing the year

<!-- video: 8hr-close-fiscal-year-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ks-year-statuses-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-13-close.mp4 -->
<!-- /video -->

1. **Begin year-end close** on the active year. It reads **Closing**: members
   can still file late requests against it, which draw on the budget only once
   approved, and the last bills can still be paid and checks issued. The
   request forms list it as _"FY 2026 (Closing)"_. **Reopen** returns it to
   active.
2. **Lock** opens a dialog listing every **open item** — purchase requests
   submitted, pending, approved, ordered or received; expense reports and
   check requests submitted, pending or approved; reimbursement requests
   awaiting a decision or approved and not fully paid _(2026-12-22)_; and
   pending amendments — each linked. The lock stays disabled until there are
   none, and needs reconciliation notes.
3. A locked year reads **Closed** and its amounts are final: no amendment or
   amount change is taken. A line's notes, station and owner can still be
   edited.

## Dues

<!-- video: 8m-unwaive-vertical.mp4 -->

> **Short:** [You Waived Dues by Mistake? Undo It](https://www.youtube.com/shorts/4nobJPGqUgo)

<!-- /video -->

<!-- video: 8n-duplicate-payment-vertical.mp4 -->

> **Short:** [Recording a Dues Payment Twice Won't Charge Twice](https://www.youtube.com/shorts/NEStXQ0xMKo)

<!-- /video -->

<!-- video: 8ic-waive-dues-vertical.mp4 -->
<!-- /video -->

<!-- video: 8if-generate-dues-vertical.mp4 -->
<!-- /video -->

<!-- video: 8il-dues-schedule-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jh-retire-dues-schedule-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jo-my-dues-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jy-dues-payment-history-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kg-dues-summary-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kl-dues-statuses-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-09-dues.mp4 -->
<!-- /video -->

**Finance Administration → Dues** (`finance.manage` for every write): **New schedule** (name,
amount, frequency, due date, grace period, late fee, fiscal year, the
membership types it applies to), **Generate dues** for one period, **Record
payment** (partial payments add up), **Waive**, **Reverse waiver**, **Mark
exempt**, **Remove exemption** and **Payment history**, which names who recorded each payment. A payment with
a transaction reference cannot be recorded twice.

- **Reverse payment** _(2026-12-26)_, in the payment history, takes a returned
  check or a refund back off the dues, with a required reason. The payment stays
  listed as **Reversed** and the balance is owed again. The member sees it, with
  the reason, on My Dues; no email is sent. Nobody can reverse a payment on
  their own dues, and a reversal cannot be undone. A payment already in a
  QuickBooks export is taken back by a `DUES-…-V` entry in a later one.

- **Late fees** _(2026-11-06)_ are added once, by a daily task, to dues still
  owing when the last day of the grace period (the due date plus its days) has
  ended.
- **Retiring a schedule** (clearing **Active**) stops its late fees and dues
  emails as well as its billing _(2026-12-26)_. Dues already billed are still
  owed. Making it active again charges nothing for the time it was retired.
- **Overdue** starts the day after the due date, when the due day has ended in
  the department's timezone _(2026-12-22, FIN2-6; it was the due date itself)_.
- **Summary totals** _(2026-11-27)_: **Total Waived** is the unpaid part of
  each waived record, so money paid before a waiver is not counted twice and
  **Total Outstanding** no longer drops below what is owed. The collection
  rate is collected ÷ expected, with waived dues still in the expected figure.
- **Generate dues** _(2026-11-27)_ run twice at once no longer bills members
  twice.
- **Billing periods** _(2026-12-23)_: one schedule is billed again each year,
  half-year, quarter or month, once per member per period. The treasurer picks
  the period; nothing bills by itself. Someone exempt last period starts the
  next one exempt.
- **A tier that pays no dues** _(2026-12-26)_. Tick **No dues** on a membership
  tier and its members are generated Exempt on every schedule, until they leave
  the tier. Changing it takes `finance.manage`. Dues already generated stay as
  they are.
- **Schedules from before 2026-11-06** keep billing every active member with no
  late fee until saved; the form warns first.
- **Finance → My Dues** shows every member their own dues, and members are
  emailed a week before their dues fall due and once when overdue (the optional
  _Your dues_ email kind).
- **Dues paid through [Zeffy](Integration-Zeffy)** _(2026-11-21)_ are not
  credited by themselves. Each waits as **Awaiting confirmation** on
  **Grants & Fundraising → Zeffy** until a `finance.manage` holder selects
  **Confirm member** and chooses whose dues it pays (the payer's email only
  suggests one). The ledger then names that treasurer as the recorder; an
  overpayment needs the extra ticked as a donation, and nobody can confirm a
  payment onto their own dues.

## Reports

<!-- video: 8jj-reconcile-register-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jl-budget-vs-actual-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jn-screening-costs-vertical.mp4 -->
<!-- /video -->

<!-- video: 8jw-functional-expenses-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-11-reports.mp4 -->
<!-- /video -->

**Reports** (`finance.view`) has eleven tabs, each with a CSV download and a
**Print** view (use the browser's _Save as PDF_ for a PDF):

| Report                       | Answers                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Budget vs actual             | Where each line stood at the end of a chosen day; "Committed" is shown only for today                                               |
| Amendment log                | Every amendment of the year, who entered, approved and confirmed it                                                                 |
| Payments register            | Every payment in a period (up to 366 days); voided checks as a negative row on the void day                                         |
| Functional expenses          | Payments by program / management & general / fundraising (IRS Form 990 Part IX)                                                     |
| Restricted funds             | Each restricted fund's received, spent, committed and available                                                                     |
| Cash advances                | Advances not yet fully accounted for, and the overdue part                                                                          |
| Outside the accountable plan | Expense lines claimed after the deadline, for payroll                                                                               |
| Expenses by member           | What each member was reimbursed in a period (the payments register, by member)                                                      |
| Dues delinquency             | Dues due in a period: collection totals, and each member overdue today                                                              |
| Purchases by vendor          | A year's purchase requests by vendor: approved, ordered and received as Open, paid as Paid                                          |
| Screening costs              | Expected medical screening costs from today to the year's end, by billing month and requirement, against the chosen budget category |

The functional class is set on a budget category and inherited by its
subcategories; the office can override it on a single payment. A grant-charged
payment takes its grant line's class, and is unclassified if the line has none.

**Screening costs** prices booked screenings (including any already held but
not yet billed) and every current member's due screenings and renewals from the screening requirements' prices (see
[Medical Screening](Module-Medical-Screening)), placing each in the month the
clinic bills it (per visit, monthly, or the month after the quarter).
_(2026-12-21, #5511)_ The by-requirement table has one row per requirement
**and** billing cadence: a held visit keeps the cadence it was charged under, so
a requirement that changed cadence shows two rows. The totals are the same. The
budget category it compares with is set on **Finance Settings → Medical
screening costs**. No member's name or result reaches this report.

**Screening Invoices** (`/finance/screening-invoices`, `finance.manage` or
`medical_screening.manage`) _(2026-12-22)_ records a clinic's bill and the
visits it covers, and shows whether the clinic billed more or less than those
visits cost. Each visit shows member, date and cost only, never the kind of
screening or its result. Marking an invoice paid locks its visits' date, cost
and payer. It posts nothing to the budget. It opens from **Finance
Administration → Reports** for `finance.manage` holders _(2026-12-27)_, and from
**Medical Screening → Records → Clinic invoices**.

## QuickBooks export

<!-- video: 8jt-quickbooks-export-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kc-chart-of-accounts-vertical.mp4 -->
<!-- /video -->

<!-- video: 8ke-export-history-vertical.mp4 -->
<!-- /video -->

<!-- video: 8kf-advance-accounts-vertical.mp4 -->
<!-- /video -->

<!-- video: 8km-dues-accounts-vertical.mp4 -->
<!-- /video -->

<!-- video: 17-treasurer-12-quickbooks.mp4 -->
<!-- /video -->

**QuickBooks Export** (`finance.manage`) produces a QuickBooks Online
**Journal Entries** import file. Paid purchase requests, issued checks, paid
expense reports, and — once their accounts are set — dues payments, cash
advances and returned advance cash are exported as balanced entries numbered by
request number (dues payments by `DUES-` and returned advance cash by `ADVR-`,
each followed by the start of the payment's or return's id).

1. Give every budget category a QuickBooks account and a **paid-from** account,
   on the category or with **Add mapping**. Subcategories inherit what they lack.
   The **Budget categories** table shows each one **Ready** or what is missing.
2. Optionally upload QuickBooks' **Account List** report (.xlsx or .csv); every
   account is then checked against it by exact name.
3. Under **Run an export**, pick the first and last day and choose **Download
   QuickBooks file**. After importing it into QuickBooks, confirm it under
   **Export history**.

Rules worth knowing:

- **All or nothing.** If any payment in the period has no budget line or grant
  line, or no usable account, the export is refused with a list of the problems and no file
  is produced. A file must be under 1,000 rows; choose a shorter period if not.
- **Accounts Payable and Accounts Receivable** cannot be used — QuickBooks needs a
  vendor or customer name on those lines, which the file has no column for.
- **Each payment is sent once.** Resending a period needs **Include payments
  already sent to QuickBooks**, and resending payments from a file you confirmed
  as imported is refused (error `LB-FIN-001`) until you confirm the earlier
  entries were deleted in QuickBooks. _(2026-12-26)_ Every file a payment went
  out in is checked, not only the newest, so mark the one you really imported. See [Error Codes](Error-Codes).
- A check voided after it was exported gets a reversing entry (`CK-…-V`) in the
  export covering the void date.
- **Leave them out**, on either prompt about payments already sent, cancels:
  no file is made (FIN2-37). To export without them, untick **Include payments
  already sent to QuickBooks**.
- If the page cannot load it says _"Could not load the QuickBooks export
  settings."_ with **Try again**, and hides the categories and mappings
  _(2026-12-01)_.
- If the **QuickBooks chart of accounts** cannot load it says _"Could not
  load the chart of accounts."_ with **Try again** _(2026-12-10, FIN2-54)_. A
  refused upload or removal shows its message without **Try again**.
- An advance return cannot be deleted while an export is being made _(2026-12-22,
  FIN2-33)_; the request is answered 409.
- One export runs at a time per department.
- In QuickBooks itself, turn off account numbers and the duplicate journal
  number warning before importing; the page lists QuickBooks' requirements.

### QuickBooks Online connection (2026-11-06)

Instead of importing files, a department can connect its QuickBooks Online
company: **Connect to QuickBooks** at the top of **QuickBooks Export**
(`finance.manage`). It appears once the server has an Intuit app configured
(`QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_REDIRECT_URI`, `QBO_ENVIRONMENT` —
see [Upgrading](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md));
until then the card says it is not configured and the export works as above.

- Paid purchase requests, issued checks and paid expense reports made on or
  after the connection date post every five minutes (or with **Post now**) as
  QuickBooks expenses to their vendors, using the same account mappings. A
  missing vendor is created.
- Each is posted once, and shows **Accepted by QuickBooks** with QuickBooks'
  record number on the card and on its detail page. A posted payment never
  goes in a file.
- The paid-from account must be a QuickBooks **Bank** or **Credit Card**
  account; an issued check must be paid from a Bank account. A payment
  QuickBooks refuses shows the reason and **Send again**; it may instead go in
  the next file.
- Cash advances, dues, advance returns and voided checks still go in the file.
  Void a posted check in QuickBooks too.
- **Disconnect** revokes the connection; payments still waiting go back to
  the file.

## Edge cases

<!-- video: 8is-approval-chain-vertical.mp4 -->
<!-- /video -->

| Scenario                                                         | Behavior                                                                                                                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A member opens another member's request by its id                | **404**, the same answer as an id that does not exist                                                                                                                                 |
| Approver also raised the request                                 | Refused, whatever their permissions; they may still deny it                                                                                                                           |
| A step's position has no active holder                           | The request waits; the chain page flags the step. An approvals admin can override with a reason                                                                                       |
| Two lines for the same category and station                      | Allowed; the line picker numbers them apart                                                                                                                                           |
| A refused request after the budget is amended                    | Not reprocessed; the member resubmits                                                                                                                                                 |
| Module turned off with data in it                                | Pages and API close; nothing is deleted                                                                                                                                               |
| Two requests change lines on one draft expense report at once    | _(2026-12-10, FIN2-52)_ The report total is summed with a locking read, so it counts a line the other request committed while this one waited. Before, the stored total could miss it |
| Editing or deleting an expense line another request just deleted | _(2026-12-10, FIN2-53)_ **404** "Expense line not found"; it was a 500. Pointing a deleted line at another line's receipt still gives the 500 (FIN2-56, open)                         |
| A line added while a submit waits for the report                 | _(2026-12-22, FIN2-55)_ Submit, approve and pay re-read the lines under the report lock, so the new line gets the receipt, deadline and open-budget checks too                        |

## For developers

- **API:** `/api/v1/finance/*` (`backend/app/api/v1/endpoints/finance.py`), gated
  on the `finance` module. Request bodies accept camelCase or snake_case;
  responses are camelCase. Emailed approval links use
  `/api/public/v1/finance/approvals/{token}` (`GET`, `…/approve`, `…/deny`).
- **Models:** `backend/app/models/finance.py`. The original tables are built by
  `create_all()`, not by a migration; later columns arrive through migrations
  guarded for that.
- **Services:** `finance_service.py` (core), `finance_approver_matching.py`
  (who may act on a step), `finance_budget_ownership.py`,
  `finance_budget_access.py`, `finance_budget_request_service.py`,
  `finance_report_service.py`, `finance_reimbursement.py`, `cash_advances.py`,
  `restricted_funds.py`, `functional_expenses.py`; settings are read by
  `app/utils/finance_settings.py`.
- **Frontend:** `frontend/src/modules/finance/`; navigation in
  `components/layout/financeNavigation.ts`.
- **Scheduled tasks:** `budget_request_reminders`, `fiscal_year_due_reminders`,
  `dues_late_fees` and `dues_reminders`, daily; `quickbooks_sync`, every five
  minutes.
- **Notable migrations:** `7db20aa49329` (`finance.request` to members),
  `1be4fbbc235d` (owners and stations), `ca564ba5a9ad` / `c62a98b47406` /
  `0a55dae43a0a` / `0961ffc2cdf1` (amendments, reversals, second-officer
  confirmation, a rejected reversal's display link),
  `9effb8790488` / `5c8be05f2f0f` / `af92f1496c43` (budget requests, planning
  stages and adoption, close and lock), `3c9c5025a380` / `ee9ff4596ce7` (dual
  approval, and its second-approval notice),
  `3f3bd6f3c7e4` / `0d32069fea4d` / `a33ffa561e4f` (QuickBooks tracking, dues
  export, chart of accounts), `390fa30d0200` (functional classes),
  `3decd3ff6ce5` (restricted funds), `252c7517d80a` (charge access),
  `a39a1999776f` (cash advances), `4250eb8b8378` (purchase reimbursement),
  `91eceb9010d2` (grant spending through Finance), `5999bec5c672`
  (reimbursement requests).
- **Grant charges:** every Finance write to a grant line is in
  `app/services/grant_charges.py`; reimbursement requests in
  `reimbursement_request_service.py`, `reimbursement_request_gates.py` and
  `api/v1/endpoints/reimbursement_requests.py`; the screening forecast in
  `screening_cost_forecast.py`.

## Related

- [Grants & Fundraising](Module-Grants-Fundraising)
- [Role System](Role-System)
- [Module configuration](Configuration-Modules)
- [Error Codes](Error-Codes)
- [Engineering reference: docs/FINANCE_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/FINANCE_MODULE.md)
