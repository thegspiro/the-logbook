# Grant Spending Through Finance — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A purchase request, check request or expense line can be charged to a
grant budget line; approval reserves the amount on that line, the treasurer's
payment turns it into a linked, read-only grant expenditure, and cancel, deny
or void undoes it.

**Architecture:** One new backend module, `app/services/grant_charges.py`, owns
every write to a grant line caused by Finance (validate, reserve, release,
record spend, remove spend, recompute totals). `FinanceService` calls it at the
same lifecycle points where it already calls `_mutate_budget`, inside the same
transaction. The accounting export and the functional-expense classifier learn
to read a grant line's own accounts and class. The frontend adds one picker
component to the three Finance forms and new columns and controls to the grant
detail page.

**Tech Stack:** FastAPI, async SQLAlchemy 2.1, Alembic, Pydantic v2, MySQL 8 /
MariaDB, React 19 + strict TypeScript, Vitest, pytest.

**Spec:** `docs/superpowers/specs/2026-12-16-grant-spend-through-finance-design.md`

## Global Constraints

- Overspending a grant **warns and never blocks** (GF-7). No new code path in
  this plan raises because a grant line or a grant is over.
- Chargeable grant statuses: `awarded`, `active`, `reporting`. Nothing else.
- `grant_budget_item_id` is mutually exclusive with `budget_id` and with
  `fund_campaign_id`, on every document and every expense line.
- FK `grant_budget_item_id` → `grant_budget_items.id`, `ondelete="RESTRICT"`,
  `nullable=True`, indexed, on `purchase_requests`, `check_requests`,
  `expense_line_items`.
- `GrantExpenditure.source`: `manual` | `finance`, not null,
  `server_default="manual"`. `finance_entity_type`: `purchase_request` |
  `check_request` | `expense_line`. Unique on
  (`finance_entity_type`, `finance_entity_id`).
- `amount_remaining = amount_budgeted − amount_spent − amount_committed`,
  everywhere it is computed.
- Every grant id / grant line id from a client is resolved through
  `GrantApplication.organization_id == org_id` (Pitfall #14c).
- Grant and Finance response schemas are camelCase (`alias_generator=to_camel`);
  the new fields follow. Frontend types use the camelCase names.
- Migrations: one new revision on the current single head, idempotent
  (guard every add/drop on existence; Pitfall #26 guards for `create_all`-only
  tables), real `downgrade()`, tested with rows present (Pitfall #35).
  Regenerate `docs/DATABASE_SCHEMA.md`.
- DB-backed tests are `@pytest.mark.integration`; no clock read at import
  (`_clock()` + `reread_each_test`); a bug-fix test is seen to fail first.
- Log calls format once (Pitfall #33). No `CHANGELOG.md` entry.
- Permissions: picker endpoint — `finance.request`, `finance.view`,
  `finance.approve` or `finance.manage` (the set `GET /finance/funds` uses).
  Grant line posting fields and hand-entered expenditures — `finance.manage`.

## Review Focus

1. **A payment retried after a timeout** (same PR marked paid twice, same check
   issued twice through a race): exactly one `GrantExpenditure`, one spend on
   the line. Owned by Task 2 (`test_record_finance_spend_twice_writes_one_row`)
   and Task 5 (`test_mark_paid_twice_spends_the_grant_once`).
2. **A grant closed between a document's approval and its payment**: the
   payment still goes through and writes its expenditure (closing stops _new_
   charges, not settling old ones). Task 5
   (`test_paying_after_the_grant_closed_still_records_the_spend`).
3. **An update that switches a draft from a department budget line to a grant
   line without clearing `budgetId` in the payload** (the stored row still has
   `budget_id`): refused, not silently double-charged. Task 3
   (`test_update_adding_a_grant_line_to_a_budgeted_draft_is_refused`).
4. **A grant line from another organization, or a line id paired with the
   wrong grant in the picker**: 400 "Grant line not found", never stored.
   Task 3 (`test_charge_to_another_orgs_grant_line_is_refused`).
5. **Deleting a grant line or grant application that Finance documents
   charge**: a clear 409 naming why, not a 500 from the RESTRICT FK. Task 3
   (`test_deleting_a_charged_grant_line_is_refused_with_a_message`) and the
   same for the application in Task 3
   (`test_deleting_a_charged_grant_application_is_refused_with_a_message`) —
   `grant_budget_items` cascades from the application, so the RESTRICT fires
   there too.

---

## File Structure

| File                                                                                                | Responsibility                                                                                                             |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `backend/app/models/grant.py` (modify)                                                              | `GrantBudgetItem` new columns; `GrantExpenditure` source/link columns; `GrantExpenditureSource`, `FinanceEntityType` enums |
| `backend/app/models/finance.py` (modify)                                                            | `grant_budget_item_id` on `PurchaseRequest`, `CheckRequest`, `ExpenseLineItem`                                             |
| `backend/alembic/versions/<generated>_grant_spend_through_finance.py` (create)                      | The schema change                                                                                                          |
| `backend/app/utils/grant_spending.py` (modify)                                                      | `charge_warnings()` pure function                                                                                          |
| `backend/app/services/grant_charges.py` (create)                                                    | All Finance-driven writes to grant lines                                                                                   |
| `backend/app/services/grant_service.py` (modify)                                                    | Delegate totals to `grant_charges`; read-only finance rows; delete guards                                                  |
| `backend/app/services/finance_service.py` (modify)                                                  | Validation and lifecycle hooks; export accounts                                                                            |
| `backend/app/services/functional_expenses.py` (modify)                                              | Grant-line class fallback                                                                                                  |
| `backend/app/schemas/finance.py`, `backend/app/schemas/grant.py` (modify)                           | New request/response fields                                                                                                |
| `backend/app/api/v1/endpoints/finance.py`, `.../grants.py` (modify)                                 | Picker endpoint, posting endpoint, permission changes, response enrichment                                                 |
| `frontend/src/modules/finance/components/GrantLineSelect.tsx` (create)                              | The "Paid from grant" picker                                                                                               |
| Finance forms, types, service; grant detail page, types, service (modify)                           | Screens                                                                                                                    |
| `docs/FINANCE_MODULE.md`, `docs/GRANTS_FUNDRAISING_MODULE.md`, `docs/KNOWN_LIMITATIONS.md` (modify) | Docs                                                                                                                       |

Backend tests: `backend/tests/test_grant_finance_charges.py` (service +
lifecycle, integration), `backend/tests/test_grant_finance_migration.py`
(migration with rows), `backend/tests/test_grant_finance_export.py` (export and
classifier), additions to `backend/tests/test_grant_detail_writes.py`
(grant-side permissions). Frontend tests co-located.

---

### Task 1: Schema — models and migration

**Files:**

- Modify: `backend/app/models/grant.py`, `backend/app/models/finance.py`
- Create: `backend/alembic/versions/<let alembic name it>_grant_spend_through_finance.py`
- Modify: `docs/DATABASE_SCHEMA.md` (regenerated)
- Test: `backend/tests/test_grant_finance_migration.py`

**Interfaces:**

- Produces, in `app/models/grant.py`:
  - `class GrantExpenditureSource(str, Enum)`: `MANUAL = "manual"`, `FINANCE = "finance"`
  - `class FinanceEntityType(str, Enum)`: `PURCHASE_REQUEST = "purchase_request"`, `CHECK_REQUEST = "check_request"`, `EXPENSE_LINE = "expense_line"`
  - `GrantBudgetItem.amount_committed: Mapped[Decimal]` — `Numeric(12, 2)`, not null, `default=0`, `server_default="0"`
  - `GrantBudgetItem.qb_account_name`, `.qb_offset_account_name: Mapped[Optional[str]]` — `String(200)` (matches `BudgetCategory.qb_account_name`)
  - `GrantBudgetItem.functional_class: Mapped[Optional[FunctionalClass]]` — same enum and `values_callable` as `BudgetCategory.functional_class`
  - `GrantExpenditure.vendor` widened from `String(255)` to `String(300)`, the width of Finance's `vendor` and `payee_name`, so a copied vendor always fits (a widening `alter_column`; downgrade narrows it back only after truncating any longer value, said in the docstring)
  - `GrantExpenditure.source: Mapped[GrantExpenditureSource]` (not null, server_default `"manual"`), `.finance_entity_type: Mapped[Optional[FinanceEntityType]]`, `.finance_entity_id: Mapped[Optional[str]]` (`String(36)`), `UniqueConstraint("finance_entity_type", "finance_entity_id", name="uq_grant_expenditures_finance_entity")`
- Produces, in `app/models/finance.py`: `grant_budget_item_id: Mapped[Optional[str]]` on `PurchaseRequest`, `CheckRequest`, `ExpenseLineItem` (FK RESTRICT, nullable, index `ix_<table>_grant_budget_item_id`).

- [ ] **Step 1: Write the failing migration test** — `@pytest.mark.integration`, following the upgrade/downgrade pattern of an existing migration test in `backend/tests/` that drives `alembic` against the test database. Tests:
  - `test_upgrade_with_rows_keeps_them_and_fills_defaults`: at the parent revision insert one grant application, one budget line (`amount_budgeted=1000, amount_spent=200, amount_remaining=800`) and one expenditure; upgrade; assert the line's `amount_committed == 0`, `amount_remaining == 800`, the expenditure's `source == "manual"`, `finance_entity_type is None`.
  - `test_downgrade_then_upgrade_round_trips`: upgrade → downgrade → upgrade succeeds, and after downgrade none of the new columns, the unique constraint or the three FKs exist.
  - `test_upgrade_is_idempotent_when_columns_exist`: run the upgrade function twice against the upgraded schema; no error.
- [ ] **Step 2: Run it; expect FAIL** (revision not found). `cd backend && python -m pytest tests/test_grant_finance_migration.py -v`
- [ ] **Step 3: Add the model columns, then `alembic revision -m "grant spend through finance"`** and write `upgrade()` / `downgrade()`: guard each table on existence and each column / index / constraint / FK on absence (upgrade) or presence (downgrade). Downgrade drops FKs before columns, the unique constraint before its columns. Run `sh scripts/check-migration-heads.sh` from the repo root.
- [ ] **Step 4: Run the test and the guards; expect PASS.** `python -m pytest tests/test_grant_finance_migration.py tests/test_alembic_migrations.py tests/test_migration_create_all_tables.py -v`
- [ ] **Step 5: Regenerate schema docs.** `cd backend && python scripts/generate_schema_docs.py`
- [ ] **Step 6: Commit** — `feat(grants): columns for grant spending through Finance`

---

### Task 2: `grant_charges` service and warnings

**Files:**

- Create: `backend/app/services/grant_charges.py`
- Modify: `backend/app/utils/grant_spending.py`, `backend/app/services/grant_service.py`
- Test: `backend/tests/test_grant_finance_charges.py` (new; this task adds the `TestGrantCharges` class)

**Interfaces:**

- Consumes: Task 1 columns and enums.
- Produces, in `app/utils/grant_spending.py`:
  - `def charge_warnings(*, grant_title: str, amount_awarded: Any, grant_total: Any, line_description: Optional[str], line_budgeted: Any, line_total: Any) -> list[str]` — `*_total` = spent + committed (+ any previewed amount). Same wording style as `spending_warnings`: "Spending and reservations on this grant would be $X over the $Y awarded." / "Budget line “…” would be $X over its $Y budget." Empty list when neither is over or `amount_awarded` is None for the grant half.
- Produces, in `app/services/grant_charges.py` (module-level async functions, each taking `db: AsyncSession, org_id: str` first):
  - `OPEN_GRANT_STATUSES: frozenset[ApplicationStatus]` = `{AWARDED, ACTIVE, REPORTING}`
  - `async def get_line_in_org(db, org_id, line_id: str, *, for_update: bool = False) -> Optional[GrantBudgetItem]` — joins `GrantApplication` on org.
  - `async def assert_grant_line_chargeable(db, org_id, line_id: str) -> GrantBudgetItem` — `ValueError("Grant line not found")` if not in org; `ValueError(f"{title} is {status} and cannot take new charges")` if status not open.
  - `async def lock_lines(db, org_id, line_ids: Iterable[str]) -> None` — `SELECT … FOR UPDATE` on the distinct ids, org-scoped, **in sorted id order**. Every Finance path that touches more than one grant line calls it once, before its first grant-line write, with every line it will touch.
  - `def expenditure_description(text: Optional[str], fallback: str) -> str` — `text` stripped, else `fallback`, cut to 500 characters (the column's width) with a trailing `…` when cut. Finance's check `purpose` is `Text`, so it can be longer.
  - `async def recompute_line_totals(db, org_id, line_id: str) -> Optional[GrantBudgetItem]` — the body of today's `GrantService._update_budget_item_spent` (lock line, locking SUM), plus `amount_remaining = budgeted − spent − committed`.
  - `async def adjust_reserved(db, org_id, line_id: str, delta: Decimal) -> list[str]` — lock, `amount_committed += delta`, recompute remaining, return `charge_warnings(...)`. Never raises for an overspend. A result below zero is clamped to 0 with `logger.warning("grant line {} reservation would go below zero by {}", line_id, shortfall)`.
  - `async def preview_warnings(db, org_id, charges: dict[str, Decimal]) -> list[str]` — no lock, no write; `charges` maps grant line id → amount a document adds. Warnings as if all of them were added at once: each line checked with its own sum, and each grant's award checked against its total plus **every** charge to that grant's lines (an expense report with two $60 lines on a $100 award warns, though neither line does alone). An empty dict, or all-zero amounts, gives the current state.
  - `async def record_finance_spend(db, org_id, *, line_id: str, entity_type: FinanceEntityType, entity_id: str, amount: Decimal, description: str, expenditure_date: date, vendor: Optional[str], invoice_number: Optional[str], payment_method: Optional[str], paid_by: Optional[str]) -> GrantExpenditure` — **locks the grant line first** (`get_line_in_org(..., for_update=True)`, the same reason `GrantService._lock_budget_item` exists: an insert takes a shared FK lock on the line, and two concurrent inserts each then upgrading to the exclusive lock in the recompute deadlock), then looks up (`entity_type`, `entity_id`) and returns the existing row unchanged; otherwise inserts with `source=FINANCE`, `application_id` from the line, `created_by=paid_by`, then `recompute_line_totals`, then `log_audit_event(db, "grant_expenditure_recorded_from_finance", "finance", "info", {...ids and amount...})`.
  - `async def remove_finance_spend(db, org_id, entity_type: FinanceEntityType, entity_id: str) -> bool` — reads the row's line id, locks that line, then deletes the matching row if any, recomputes its line, logs `grant_expenditure_removed_by_void`; returns whether a row was removed.
- `GrantService._update_budget_item_spent` becomes a one-line delegate to `recompute_line_totals`; `GrantService.update_budget_item` computes remaining with committed.

- [ ] **Step 1: Write failing tests** (`@pytest.mark.integration`, class `TestGrantCharges`, fixtures building an org, an `awarded` grant with `amount_awarded=1000` and one line `amount_budgeted=600`):
  - `test_adjust_reserved_moves_committed_and_remaining`: `+250` → committed 250, remaining 350; `-250` → 0, 600.
  - `test_adjust_reserved_over_budget_warns_and_does_not_raise`: `+700` returns a list containing "over its $600.00 budget"; committed is 700.
  - `test_record_finance_spend_twice_writes_one_row`: two calls with the same (`purchase_request`, id) → one row, `amount_spent == amount` once, second call returns the first row's id.
  - `test_preview_warnings_sums_a_documents_charges_against_the_award`: award 100, two lines budgeted 100 each, `{line_a: 60, line_b: 60}` → exactly one warning, the award one ("$20.00 over the $100.00 awarded").
  - `test_concurrent_spends_on_one_line_do_not_deadlock`: two sessions call `record_finance_spend` for different entities on the same line via `asyncio.gather` (each its own session and transaction, as `test_capacity_locking.py` does); both commit, `amount_spent` is the sum.
  - `test_expenditure_description_is_bounded`: a 900-character purpose → 500 characters ending in `…`; blank → the fallback.
  - `test_remove_finance_spend_recomputes_the_line`: record 100, remove → spent 0, remaining 600, returns True; second remove returns False.
  - `test_assert_grant_line_chargeable_refuses_closed_and_other_org`: a `closed` grant's line → ValueError containing "cannot take new charges"; another org's line → "Grant line not found".
  - `test_manual_expenditure_remaining_counts_committed`: reserve 100, then `GrantService.create_expenditure` 50 → remaining 450.
  - In `backend/tests/` unit file for `grant_spending` (find the existing one, else add `test_grant_spending_warnings.py`, `pytest.mark.unit`): `test_charge_warnings_names_grant_and_line_overs` with exact strings.
- [ ] **Step 2: Run; expect FAIL** (import error). `python -m pytest tests/test_grant_finance_charges.py -k TestGrantCharges -v`
- [ ] **Step 3: Implement** the functions above.
- [ ] **Step 4: Run; expect PASS**, plus `python -m pytest tests/test_grant_detail_writes.py -q` still green.
- [ ] **Step 5: Commit** — `feat(grants): one owner for Finance-driven grant line writes`

---

### Task 3: Charging a grant from Finance documents (validation, picker, delete guards)

**Files:**

- Modify: `backend/app/schemas/finance.py`, `backend/app/services/finance_service.py`, `backend/app/api/v1/endpoints/finance.py`, `backend/app/services/grant_service.py`, `backend/app/api/v1/endpoints/grants.py`
- Test: `backend/tests/test_grant_finance_charges.py` (class `TestChargingAGrant`)

**Interfaces:**

- Consumes: `assert_grant_line_chargeable` (Task 2).
- Produces:
  - `grant_budget_item_id: Optional[str] = None` on `PurchaseRequestCreate/Update`, `CheckRequestCreate/Update`, `ExpenseLineItemCreate/Update`, declared **after** `budget_id` and `fund_campaign_id`, with a `field_validator("grant_budget_item_id")` that reads `info.data` and raises `"Charge a grant line or a department budget line, not both"` / `"…or a restricted fund, not both"` — so the 422 `loc` is `["body", "grantBudgetItemId"]`.
  - On every matching Response (`PurchaseRequestResponse`, `CheckRequestResponse`, `ExpenseLineItemResponse`): `grant_budget_item_id`, `grant_title: Optional[str]`, `grant_line_name: Optional[str]`.
  - `FinanceService._assert_single_charge_target(merged: dict) -> None` — the same rule against the stored row merged with the update, `ValueError` with the same messages (400). Called in `update_purchase_request`, `update_check_request`, `update_expense_line_item`.
  - `_validate_finance_fks` gains: `grant_budget_item_id` present and truthy → `await assert_grant_line_chargeable(self.db, org_id, id)`. Like `budget_id`, only checked on create or on a change of value.
  - `create_reimbursement_report` copies `grant_budget_item_id=pr.grant_budget_item_id` onto the line it builds.
  - `_refuse_advance_charges` and `_refuse_reimbursement_changes` also refuse a truthy `grant_budget_item_id`, with their messages saying "budget line, grant line or fund": a cash advance and a reimbursement check charge nothing themselves (their expense report does), so a grant charge on either would count the spend twice.
  - `GET /finance/grant-lines` → `list[GrantChargeOptionResponse]`, permissions as `GET /finance/funds`. `GrantChargeOptionResponse` (camelCase): `grant_id`, `grant_title`, `lines: list[GrantChargeLineOption]` with `id`, `name` (description, else the category label), `category`. Nothing else — no amounts, no funder. Backed by `async def chargeable_grant_lines(db, org_id) -> list[GrantChargeOptionResponse]` in `grant_charges.py`, grants in open statuses only, sorted by title then `sort_order`.
  - `GrantService.delete_budget_item` and `delete_application`: before deleting, if any PR / CR / expense line references the line (or any line of the application), raise `GrantLineChargedError` (a `ValueError` subclass in `grant_charges.py`); the endpoints map it to 409 with "Finance documents are charged to this grant line; cancel or move them first."

- [ ] **Step 1: Write failing tests** (class `TestChargingAGrant`, integration, via the service and the HTTP client the existing finance tests use):
  - `test_purchase_request_can_charge_an_open_grant_line`
  - `test_charging_a_closed_grant_is_refused` (400, "cannot take new charges")
  - `test_charge_to_another_orgs_grant_line_is_refused` (400 "Grant line not found"; nothing stored)
  - `test_cash_advance_cannot_charge_a_grant_line` (create and update both refused) and `test_reimbursement_check_cannot_take_a_grant_line` (update refused)
  - `test_grant_and_budget_in_one_payload_is_a_field_error` (422, `loc[-1] == "grantBudgetItemId"`), and the same for `fundCampaignId`
  - `test_update_adding_a_grant_line_to_a_budgeted_draft_is_refused` (stored `budget_id`, payload only `grantBudgetItemId` → 400)
  - `test_check_request_and_expense_line_can_charge_a_grant_line`
  - `test_reimbursement_report_line_copies_the_grant_charge`
  - `test_grant_lines_picker_shows_names_only_to_a_requester` — a user with only `finance.request`: 200; the JSON keys are exactly `{"grantId","grantTitle","lines"}` and line keys `{"id","name","category"}`; a `denied` grant is absent; a user with neither finance permission gets 403.
  - `test_deleting_a_charged_grant_line_is_refused_with_a_message` (409) and `test_deleting_a_charged_grant_application_is_refused_with_a_message` (409).
- [ ] **Step 2: Run; expect FAIL.** `python -m pytest tests/test_grant_finance_charges.py -k TestChargingAGrant -v`
- [ ] **Step 3: Implement** schemas, service checks, picker endpoint, delete guards, response name enrichment (one query mapping line id → (title, line name), applied wherever `fund_name` is filled today).
- [ ] **Step 4: Run; expect PASS**, plus `python -m pytest tests/test_finance_restricted_funds.py -q` and `python3 ../scripts/check_endpoint_permissions.py --strict` from `backend/`'s parent.
- [ ] **Step 5: Commit** — `feat(finance): charge a Finance document to a grant line`

---

### Task 4: Reserving on approval, releasing on cancel

**Files:**

- Modify: `backend/app/services/finance_service.py`
- Test: `backend/tests/test_grant_finance_charges.py` (class `TestReservation`)

**Interfaces:**

- Consumes: `adjust_reserved` (Task 2).
- Produces (private to `FinanceService`):
  - `async def _reserve_grant(self, line_id: Optional[str], amount: Decimal, org_id: str) -> list[str]` — no-op `[]` for `None`.
  - `async def _report_grant_charges(self, er_id: str) -> dict[str, Decimal]` — like `_report_line_charges`, grouped by `ExpenseLineItem.grant_budget_item_id`.
  - Hooks:
    - `_finalize_approval`: PR → `_reserve_grant(pr.grant_budget_item_id, estimated_amount)`; check request → `_reserve_grant(cr.grant_budget_item_id, cr.amount)`; expense report → inside `_commit_report_lines`, reserve each grant line from `_report_grant_charges`, **skipped** when `er.purchase_request_id` is set (the PR's own approval reserved it — same rule the budget side follows).
    - `cancel_purchase_request` (approved/ordered/received) → release the estimate.
    - `cancel_check_request` when `status == APPROVED` → release `cr.amount`.
    - `_release_report_lines` → release each grant line (it already runs only for committed reports).
    - Grant lines are adjusted in sorted line-id order, after any `_mutate_budget` calls in the same method.

- [ ] **Step 1: Write failing tests** (`TestReservation`), each asserting `amount_committed` and `amount_remaining` on the line:
  - `test_pr_approval_reserves_its_estimate`
  - `test_pr_denial_reserves_nothing`
  - `test_cancelling_an_approved_pr_releases_the_reservation`
  - `test_check_request_approval_reserves_and_cancel_releases`
  - `test_expense_report_approval_reserves_each_grant_line_and_cancel_releases`
  - `test_reimbursement_report_approval_does_not_reserve_twice`
  - `test_approval_over_the_grant_line_still_approves` (status APPROVED, committed > budgeted)
- [ ] **Step 2: Run; expect FAIL.** `python -m pytest tests/test_grant_finance_charges.py -k TestReservation -v`
- [ ] **Step 3: Implement** the hooks.
- [ ] **Step 4: Run; expect PASS**, plus `python -m pytest tests/ -k "finance and (approval or cancel)" -q`.
- [ ] **Step 5: Commit** — `feat(finance): reserve grant lines on approval`

---

### Task 5: Spending on payment, undoing on void

**Files:**

- Modify: `backend/app/services/finance_service.py`
- Test: `backend/tests/test_grant_finance_charges.py` (class `TestPayment`)

**Interfaces:**

- Consumes: `adjust_reserved`, `record_finance_spend`, `remove_finance_spend`, `lock_lines`, `expenditure_description` (Task 2).
- Produces (hooks; all in the existing transaction, after the existing `_mutate_budget` calls):
  - Expenditure date: the payment's own timestamp in the department's timezone — `local_date(ts, await resolve_scheduling_timezone(self.db, org_id))` (`app/utils/org_timezone.py`; the same timezone `generate_export`'s `local_day` dates the payment with), where `ts` is `pr.paid_at` for a purchase request, `cr.check_date` for a check (it may be backdated), and the `paid_at` passed to `_settle_report` for a report. Never today's date: the two ledgers must put a payment in the same period.
  - `mark_pr_paid` (signature unchanged; `acted_by` is the payer): `adjust_reserved(-estimated_amount)` then `record_finance_spend(entity_type=PURCHASE_REQUEST, entity_id=pr.id, amount=paid, description=pr.title, vendor=pr.vendor, invoice_number=None, payment_method="purchase request", paid_by=acted_by)`.
  - `issue_check` for a plain grant-charged check: `adjust_reserved(-cr.amount)`, `record_finance_spend(CHECK_REQUEST, cr.id, cr.amount, description=expenditure_description(cr.purpose, f"Check to {cr.payee_name}"), vendor=cr.payee_name, invoice_number=cr.check_number, payment_method="check", paid_by=acted_by)`.
  - `void_check`: `remove_finance_spend(CHECK_REQUEST, cr.id)` only. A voided check is terminal (`VOIDED`), so nothing is re-reserved.
  - Lock order: `_settle_report` and `_unsettle_report` first call `lock_lines` with the union of the report's grant lines and its claimed purchase's grant line, then make their writes. Report line items are ordered by creation, not by grant line, so writing in item order alone lets two reports charging the same lines in opposite order deadlock.
  - `_settle_report(er, org_id, paid_at, payment_method, paid_by: Optional[str] = None)` — new keyword, passed by `mark_expense_paid` and `issue_check`: for each grant-charged line, release it when `er.budget_committed_at` is set, then `record_finance_spend(EXPENSE_LINE, item.id, item.amount, description=expenditure_description(item.description, er.title), vendor=item.vendor if present, payment_method=payment_method, paid_by=paid_by)`; when `er.purchase_request_id` is set and the PR has `grant_budget_item_id`, release the PR's estimate.
  - `_unsettle_report`: for each grant-charged line, `remove_finance_spend(EXPENSE_LINE, item.id)` and re-reserve it when `er.budget_committed_at` is set; when the reopened PR has a grant line, re-reserve its estimate.
- The payment endpoints (`mark paid`, `mark expense paid`, `issue check`) return the GF-7 warnings computed after the write on the response's `grant_warnings` (Task 6 adds the field; this task stores the list on the returned ORM object as a transient attribute `_grant_warnings` that Task 6 reads).

- [ ] **Step 1: Write failing tests** (`TestPayment`):
  - `test_mark_paid_releases_and_writes_one_linked_expenditure` (committed 0, spent = actual amount, row has `source="finance"`, `finance_entity_type="purchase_request"`, `created_by` = payer)
  - `test_mark_paid_twice_spends_the_grant_once` (second call raises the existing status error; still one row) and `test_record_is_idempotent_under_a_replayed_spend_call` (call `record_finance_spend` again for the paid PR: one row)
  - `test_paying_more_than_the_estimate_spends_the_actual`
  - `test_issuing_a_grant_check_spends_and_voiding_removes_it` (after void: no row, spent 0, committed 0)
  - `test_backdated_check_dates_the_expenditure_on_the_check_date` (issue with `check_date` three days ago → `expenditure_date` is that local day)
  - `test_expense_report_payment_writes_one_expenditure_per_grant_line`
  - `test_reimbursement_settlement_releases_the_pr_and_keys_spend_to_the_line` (spend rows keyed `expense_line`; none keyed `purchase_request`)
  - `test_voiding_a_reimbursement_check_removes_spend_and_re_reserves_the_pr`
  - `test_paying_after_the_grant_closed_still_records_the_spend`
  - `test_payment_with_long_purpose_and_300_char_payee_records_the_spend` (a 900-character check purpose and a 300-character payee: the check issues, description 500 characters, vendor whole)
  - `test_concurrent_settlements_in_reversed_line_order_do_not_deadlock` (two reports each charging grant lines A and B, created in opposite order, settled concurrently in separate sessions: both commit)
- [ ] **Step 2: Run; expect FAIL.** `python -m pytest tests/test_grant_finance_charges.py -k TestPayment -v`
- [ ] **Step 3: Implement** the hooks.
- [ ] **Step 4: Run; expect PASS**, plus `python -m pytest tests/ -k "finance and (paid or check or reimburs or settle)" -q`.
- [ ] **Step 5: Commit** — `feat(finance): payment records the grant expenditure`

---

### Task 6: Warnings on approval and payment responses

**Files:**

- Modify: `backend/app/schemas/finance.py`, `backend/app/api/v1/endpoints/finance.py`, `backend/app/services/finance_service.py`
- Test: `backend/tests/test_grant_finance_charges.py` (class `TestWarnings`)

**Interfaces:**

- Consumes: `preview_warnings` (Task 2), `_grant_warnings` transient (Task 5).
- Produces: `grant_warnings: list[str] = []` on `PendingApprovalResponse`, `UnroutedApprovalResponse`, `PurchaseRequestResponse`, `CheckRequestResponse`, `ExpenseReportResponse`.
  - `async def FinanceService.unreserved_grant_charges(self, kind: str, entity, org_id: str) -> dict[str, Decimal]` — per grant line, what this document will still add to the line beyond what is already reserved for it: its charge (a PR's estimate, a check's amount, an expense report's lines summed per grant line) minus the reservation already standing for it, floored at zero. What stands: nothing for an undecided document; its own charge once it is approved (Task 4 reserved it); and, for an expense report that claims back a purchase request, that purchase's estimate on the purchase's grant line, at every status — Task 4 never reserves such a report, so its excess over the purchase is unreserved until it is paid. A reimbursement check (`expense_report_id` set) has no grant line of its own — `issue_check` spends its report's lines through `_settle_report` — so it returns its linked report's `unreserved_grant_charges` instead.
  - Filled with one `preview_warnings(db, org_id, await service.unreserved_grant_charges(...))` call per document, for every undecided document (`_UNDECIDED_STATUSES`) and every payable one (PR `approved`/`ordered`/`received`, check request `approved`, expense report `approved`): in `_with_approval_steps`, which builds the detail response the approval screen and the payment dialogs load, and beside each `fund_shortfall` fill in the pending and unrouted lists (`finance_service.py` ~4412 and ~4878). For an approved PR or check request the map is all zeros, so the warning is the line's current state, which already counts its reservation.
  - A payment response carries the transient list from Task 5.
- [ ] **Step 1: Write failing tests**: `test_pending_approval_row_carries_grant_warning_when_it_would_go_over`, `test_pending_approval_row_has_no_warning_when_it_fits`, `test_multi_line_expense_report_warns_when_its_lines_together_pass_the_award`, `test_reimbursement_report_preview_does_not_count_the_purchase_twice` (grant $100, $80 purchase approved, $80 reimbursement report pending → no warning), `test_approved_reimbursement_report_warns_for_spend_beyond_the_purchase` (grant $100, $80 purchase reserved, $120 reimbursement report approved → detail response warns $20 over the award), `test_reimbursement_check_warns_with_its_reports_grant_charges` (the same report paid by an approved reimbursement check → the check's detail response carries the same warning before it is issued), `test_mark_paid_response_carries_the_overspend_warning`, `test_approved_pr_detail_warns_the_treasurer_before_payment` (approved PR whose reservation takes the line over: detail response `grantWarnings` non-empty).
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** — `feat(finance): show grant overspend warnings to approvers and the treasurer`

---

### Task 7: Accounting export and functional classes

**Files:**

- Modify: `backend/app/services/finance_service.py` (`_resolve_export_accounts`, `generate_export`'s `line_accounts` / `check_accounts` and their callers), `backend/app/services/functional_expenses.py`, `backend/app/services/finance_report_service.py` (~865), `backend/app/api/v1/endpoints/finance.py` (~3622), `backend/app/services/quickbooks_sync_service.py` (`_Payment`, the builders near lines 687–769, the account lookup near 804–813, `_purchase_body`)
- Test: `backend/tests/test_grant_finance_export.py`

**Interfaces:**

- Produces:
  - `def grant_line_key(line_id: str) -> str` returning `f"grant:{line_id}"` in `finance_service.py`; the resolved-accounts dict keys grant lines by it, so its return type is unchanged.
  - Each `sources` select in `generate_export` gains a third column (`grant_budget_item_id`). `_resolve_export_accounts` reads triples: a row with a grant line resolves from that line's `qb_account_name` / `qb_offset_account_name` (org-scoped through the application); missing either adds the issue `"grant '{title}' line '{line}' has no account"` / `"... has no offset account"`, and an account starting with `=`, `+`, `-` or `@` adds the same unsafe-name issue categories get. A grant-charged row no longer counts as "no budget line".
  - Live QuickBooks Online posting (`quickbooks_sync_service.py`) builds its own payment lines from `budget_id` alone and refuses a line with none. `_Payment.lines` becomes `list[tuple[Optional[str], Optional[str], Decimal]]` (budget line id, grant line id, amount); each builder fills the grant line id from the document or expense line; the account lookup resolves grant lines from their own account/offset with the same problem codes; `_purchase_body` refuses only a line with neither id, and names the grant and line when a grant line has no account.
  - `line_accounts(budget_id, grant_line_id)` — grant first, else budget.
  - `FunctionalClassifier.load` also loads `{line_id: functional_class}` for the org's grant lines; `resolve(override, budget_id, grant_budget_item_id: Optional[str] = None)` — override, else grant line class, else category class. Both callers pass the document's / line's `grant_budget_item_id`.
  - Owner decision 2026-12-16: a treasurer may hold `finance.manage` without any fundraising permission, so posting is set from Finance, not only from the grant page. `GET /finance/grant-accounts` (`finance.manage`) → `list[GrantAccountsGrantResponse]`: grants in `awarded`, `active`, `reporting` or `closed` (a closed grant's earlier payments still export), each `grant_id`, `grant_title`, `status`, and `lines` with `id`, `name`, `category`, `qb_account_name`, `qb_offset_account_name`, `functional_class`. No amounts, funder or application details.
  - `PUT /finance/grant-lines/{line_id}/posting` (`finance.manage`; the line resolved org-scoped through its application), body `GrantBudgetItemPostingUpdate` (`qb_account_name`, `qb_offset_account_name`, `functional_class`, all optional, update semantics via `apply_updates`; account names stripped and rejected if they start with `=`, `+`, `-`, `@`). `GrantBudgetItemResponse` gains `amount_committed`, `qb_account_name`, `qb_offset_account_name`, `functional_class`.
- [ ] **Step 1: Write failing tests**: `test_export_posts_a_grant_payment_to_its_line_accounts`, `test_export_refuses_a_grant_line_with_no_offset_naming_grant_and_line`, `test_functional_class_falls_back_to_the_grant_line`, `test_posting_endpoint_needs_finance_manage` (fundraising.manage only → 403), `test_grant_accounts_list_serves_a_finance_only_treasurer` (a user with `finance.manage` and no fundraising permission: 200, keys exactly the ones above, a `denied` grant absent), `test_posting_endpoint_refuses_a_formula_account_name` (422), `test_quickbooks_online_posts_a_grant_payment_to_its_line_accounts` and `test_quickbooks_online_refuses_a_grant_line_with_no_account` (following the fakes in the existing QuickBooks sync tests).
- [ ] **Step 2: Run; expect FAIL.** `python -m pytest tests/test_grant_finance_export.py -v`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS**, plus `python -m pytest tests/test_finance_export_stream.py tests/test_finance_functional_expenses.py tests/test_quickbooks_online_sync.py tests/test_finance_quickbooks_export.py -q`.
- [ ] **Step 5: Commit** — `feat(finance): post grant payments to the grant line's accounts`

---

### Task 8: Grant side — read-only Finance rows, hand entry for `finance.manage`

**Files:**

- Modify: `backend/app/api/v1/endpoints/grants.py`, `backend/app/services/grant_service.py`, `backend/app/schemas/grant.py`
- Test: `backend/tests/test_grant_detail_writes.py`

**Interfaces:**

- Produces:
  - `POST/PUT/DELETE` expenditure endpoints require `finance.manage` (not `fundraising.manage`); docstrings updated so `check_endpoint_permissions.py --strict` passes.
  - `GrantService.update_expenditure` / `delete_expenditure` raise `FinanceExpenditureReadOnlyError(ValueError)` (in `grant_charges.py`) for `source == FINANCE`; endpoints → 409, message `"This spending was recorded by {Purchase request PR-…|Check request CK-…|Expense report ER-…}; change it there."` (number looked up org-scoped).
  - `create_expenditure` always stores `source=MANUAL`; the create schema does not accept `source` or the link fields.
  - `GrantExpenditureResponse` gains `source`, `finance_entity_type`, `finance_entity_id`, `finance_document_number: Optional[str]`, `finance_document_id: Optional[str]` (for an `expense_line`, the report's id and number).
- [ ] **Step 1: Write failing tests**: `test_fundraising_manager_alone_cannot_record_spending` (403), `test_finance_manager_records_manual_spending` (201, `source == "manual"`), `test_finance_expenditure_cannot_be_edited_or_deleted_from_the_grant` (409 both, message names the document number), `test_expenditure_list_links_finance_rows_to_their_document`.
- [ ] **Step 2: Run; expect FAIL.** Existing tests in the file that record spending as a `fundraising.manage` user will also fail; change their user to `finance.manage` in this commit and say so in the commit message (the permission change is the behaviour under test).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS.** `python -m pytest tests/test_grant_detail_writes.py tests/test_grant_finance_charges.py -q` and `python3 scripts/check_endpoint_permissions.py --strict` from the repo root.
- [ ] **Step 5: Commit** — `feat(grants): Finance spending is read-only on the grant; hand entry needs finance.manage`

---

### Task 9: Frontend — "Paid from grant" on the three Finance forms

**Files:**

- Create: `frontend/src/modules/finance/components/GrantLineSelect.tsx`, `GrantLineSelect.test.tsx`
- Modify: `frontend/src/modules/finance/types/*` (the file declaring `PurchaseRequest`, `CheckRequest`, `ExpenseLineItem`, `PendingApproval`), `frontend/src/modules/finance/services/api.ts`, `pages/PurchaseRequestFormPage.tsx`, `pages/CheckRequestFormPage.tsx`, `components/ExpenseLineDialog.tsx`, `pages/ApprovalsPage.tsx`, `pages/PurchaseRequestDetailPage.tsx`, `pages/CheckRequestDetailPage.tsx`, `pages/ExpenseReportDetailPage.tsx`, `components/MarkPaidDialog.tsx`
- Tests: co-located `*.test.tsx` beside each changed page/dialog

**Interfaces:**

- Consumes: `GET /finance/grant-lines`, the new request/response fields (camelCase).
- Produces:
  - Types: `interface GrantChargeLineOption { id: string; name: string; category: string }`, `interface GrantChargeOption { grantId: string; grantTitle: string; lines: GrantChargeLineOption[] }`; `grantBudgetItemId?: string | null | undefined`, `grantTitle?: string | null`, `grantLineName?: string | null`, `grantWarnings?: string[]` on the document types.
  - `grantLinesService.list(): Promise<GrantChargeOption[]>` in the finance `api.ts`.
  - `GrantLineSelect: React.FC<{ id: string; value: string; onChange: (lineId: string) => void; options: GrantChargeOption[]; error?: string | undefined }>` — a `FormField` with a grant `<select>` then a line `<select>`; empty value = "Not paid from a grant". Uses `form-input`.
  - Each form: when a grant line is chosen, the budget-line and `FundSelect` controls are hidden and their values cleared (`setValue(..., '', { shouldDirty: true })`); create payloads use `|| undefined`, update payloads use `blankToNull` for `grantBudgetItemId`, `budgetId`, `fundCampaignId`. A 422 on `grantBudgetItemId` lands on the picker via `useFieldErrors`.
  - `GrantWarningsNotice: React.FC<{ warnings: string[] | undefined }>` (new, `components/GrantWarningsNotice.tsx`) — an `alert-warning` list, renders nothing for an empty list.
  - It is shown on `ApprovalsPage` rows; on the three detail pages near the approve and pay actions; inside `MarkPaidDialog` (purchase request and expense report payment); and inside the check-issue `PromptDialog` on `CheckRequestDetailPage` (~568–585), which is where a check is actually issued — `PayByCheckDialog` only raises a reimbursement check request and needs nothing. A payment response's warnings are shown in a `toast` after success.
- [ ] **Step 1: Write failing tests**: `GrantLineSelect` lists only the given grants' lines and calls `onChange` with the line id; `PurchaseRequestFormPage` hides budget and fund controls once a grant line is chosen and sends `grantBudgetItemId` without `budgetId`; editing a draft that clears the grant sends `grantBudgetItemId: null`; `CheckRequestFormPage` and `ExpenseLineDialog` the same; `ApprovalsPage` renders a row's `grantWarnings`; `CheckRequestDetailPage` shows an approved grant-charged check's warnings inside the issue dialog before it is confirmed; `MarkPaidDialog` shows them before payment.
- [ ] **Step 2: Run; expect FAIL.** `cd frontend && npx vitest run src/modules/finance`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS**, then `npm run typecheck` and `npm run lint` from `frontend/`.
- [ ] **Step 5: Commit** — `feat(finance): pick a grant line on Finance forms`

---

### Task 9b: Frontend — grant accounts on Finance's QuickBooks settings

**Files:**

- Create: `frontend/src/modules/finance/components/GrantAccountsSection.tsx`, `GrantAccountsSection.test.tsx`
- Modify: `frontend/src/modules/finance/pages/QuickBooksExportSettingsPage.tsx` (render the section, `finance.manage` only, as the page's other account sections are), `frontend/src/modules/finance/services/api.ts`, the finance types file

**Interfaces:**

- Consumes: `GET /finance/grant-accounts`, `PUT /finance/grant-lines/{line_id}/posting` (Task 7); `POST` grant expenditure (Task 8, `finance.manage`).
- Produces:
  - Types `GrantAccountsGrant { grantId; grantTitle; status; lines: GrantAccountsLine[] }`, `GrantAccountsLine { id; name; category; qbAccountName: string | null; qbOffsetAccountName: string | null; functionalClass: string | null }`.
  - `grantAccountsService.list(): Promise<GrantAccountsGrant[]>`, `grantAccountsService.updatePosting(lineId: string, data: { qbAccountName?: string | null; qbOffsetAccountName?: string | null; functionalClass?: string | null }): Promise<GrantAccountsLine>`.
  - `GrantAccountsSection: React.FC` — one row per line (grant title, line name, account, offset, class, a "missing account" badge when either account is empty), an edit `Modal` with two `form-input`s and `FunctionalClassControl`, and a "Record outside spending" `Modal` (date, amount, description, vendor, invoice) that posts a manual expenditure to that line. A table here follows Pitfall #39 (`data-label` on every cell, tier from a measurement, a table-fit spec).
  - The export's "set accounts" refusal for a grant line names this screen.
- [ ] **Step 1: Write failing tests**: lists lines and flags a missing account; saving sends typed values and a cleared field as `null`; recording outside spending posts the typed values; the section is absent for a user without `finance.manage`.
- [ ] **Step 2: Run; expect FAIL.** `cd frontend && npx vitest run src/modules/finance/components/GrantAccountsSection.test.tsx`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS**; `npm run typecheck`, `npm run lint`; the table-fit spec in Chromium and Mobile Safari with `--repeat-each=3`.
- [ ] **Step 5: Commit** — `feat(finance): set grant line accounts and record outside spending from Finance`

---

### Task 10: Frontend — grant detail page

**Files:**

- Modify: `frontend/src/modules/grants-fundraising/pages/GrantDetailPage.tsx`, `frontend/src/modules/grants-fundraising/types/index.ts`, `frontend/src/modules/grants-fundraising/services/api.ts`
- Test: `frontend/src/modules/grants-fundraising/pages/GrantDetailPage.financeSpend.test.tsx` (new)

**Interfaces:**

- Consumes: Task 7 and Task 8 fields and endpoints.
- Produces:
  - Types: `GrantBudgetItem` gains `amountCommitted`, `qbAccountName`, `qbOffsetAccountName`, `functionalClass`; `GrantExpenditure` gains `source: 'manual' | 'finance'`, `financeEntityType`, `financeDocumentId`, `financeDocumentNumber`.
  - The posting modal calls `grantAccountsService.updatePosting` from the finance module (Task 9b), so both screens write through one endpoint.
  - Budget table: a **Reserved** column between Budgeted and Spent (the table already reflows per Pitfall #39 — add `data-label="Reserved"`; re-measure its tier and update its table-fit spec if the measurement moves it). For `finance.manage` holders (`checkPermission('finance.manage')`), a per-line "Posting" action opening a `Modal` with account, offset and `FunctionalClassControl`.
  - Expenditures table: a Source cell — "Finance" linking to `/finance/purchase-requests/:id`, `/finance/check-requests/:id` or `/finance/expense-reports/:id` (use the routes the Finance module already registers), or "Recorded outside Finance"; edit/delete actions only on manual rows; "Add expenditure" and manual edit/delete only for `finance.manage`.
- [ ] **Step 1: Write failing tests**: shows the Reserved amount; a fundraising-only manager sees no "Add expenditure" button; a finance row links to its document and has no edit/delete; a finance manager can save a line's posting accounts (service called with the typed values, a cleared field as `null`).
- [ ] **Step 2: Run; expect FAIL.** `cd frontend && npx vitest run src/modules/grants-fundraising`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS**; `npm run typecheck`, `npm run lint`; if the budget table's tier changed, run its table-fit spec in Chromium (and Mobile Safari per Pitfall #38/#39).
- [ ] **Step 5: Commit** — `feat(grants): show reservations and Finance-recorded spending on the grant`

---

### Task 11: Documentation and the full gate

**Files:**

- Modify: `docs/FINANCE_MODULE.md` (replace the stale grant-dashboard section, ~2237–2241), `docs/GRANTS_FUNDRAISING_MODULE.md` (expenditures: source, permissions, reservations), `docs/KNOWN_LIMITATIONS.md` (Restricted Funds' "Grants are not funds here" note → points at this flow; new "Owner Decisions of 2026-12-16 — grant spending goes through Finance" entry naming: per-line accounts, any requester may charge with names-only picker, local match out of scope, reimbursement keyed to the expense line, hand entry for `finance.manage` only)

- [ ] **Step 1: Write the docs.** Run the Docs Link Check script if links moved.
- [ ] **Step 2: Run the completion gate**:
  - `cd backend && flake8` on every modified Python file → no output
  - `cd backend && python -m pytest tests/test_grant_finance_charges.py tests/test_grant_finance_export.py tests/test_grant_finance_migration.py tests/test_grant_detail_writes.py tests/test_finance_restricted_funds.py tests/test_finance_export_stream.py tests/test_finance_functional_expenses.py -q` → all pass
  - `cd backend && python -m pytest tests/ -k "finance or grant" -q` → no new failures
  - `cd frontend && npm run typecheck && npm run lint && npx vitest run src/modules/finance src/modules/grants-fundraising` → clean
  - `sh scripts/check-migration-heads.sh` → single head
- [ ] **Step 3: Commit** — `docs: grant spending goes through Finance`
- [ ] **Step 4: Push** to `ccr-90fc8ac8-1jp8si` and update PR #5394's body (Summary / Changes / Testing).
