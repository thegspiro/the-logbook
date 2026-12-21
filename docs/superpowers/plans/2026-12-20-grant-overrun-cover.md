# Grant Overrun Cover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A purchase request or check request charged to a grant line that is short can name a department budget line to cover the difference; that line's owner approves first; at final approval the grant takes what it can still pay and the cover line the rest, and every money path follows that split.

**Architecture:** Two new columns pairs on `purchase_requests` and `check_requests` (`cover_budget_id`, `grant_portion`, `cover_portion`) and a new `grant_cover_approvals` table holding the owner's decision. Submit holds chain routing until the cover is approved, so the existing chain machinery is untouched. The split is computed once, in `_finalize_approval`, under the grant-line lock, and stored; payment, cancel, void, exports and reports read the stored portions.

**Tech Stack:** FastAPI, async SQLAlchemy 2.1, Alembic, Pydantic v2 (finance schemas are camelCase), React 19 + strict TS, Vitest, pytest.

**Spec:** `docs/superpowers/specs/2026-12-20-grant-overrun-cover-design.md`

## Global Constraints

- Scope is purchase requests and check requests only. Expense lines get the figure-free warning and no cover.
- Requester copy, exact: "This request is more than this grant line has left. Add a second account to cover the difference." (form) and "This request is more than its grant line has left." (figure-free warning elsewhere).
- Full grant figures only for viewers holding any of `fundraising.view`, `finance.view`, `finance.approve`, `finance.manage`; everyone else gets the figure-free warning.
- Available = `min(line.amount_remaining, award − (grant spent + committed))`, never below 0; an award of None means the line alone decides.
- `grant_portion = min(amount, available)`; `cover_portion = amount − grant_portion`. Computed at final approval with the grant line locked (`lock_lines`), budget rows locked before grant lines.
- Payment applies grant first up to `grant_portion`, then cover up to `cover_portion`, then any excess to the grant line (warns, GF-7). A department line is never pushed over (`_mutate_budget` stays fail-closed).
- Cover line must: be in the org, pass `assert_may_charge` for the requester, have an effective owner (`resolve_owner`), and not be owned by a position the requester holds. Checked at create/update and again at submit.
- Cover approval: acted on by a holder of the line's effective owner position (resolved when acting), never the requester; override by `may_override` users with a reason. Denial denies the document. `manual_approve` refuses while a cover approval is pending.
- Overspending a grant line with no cover still warns and never blocks.
- Migration chains from the current head (`3c12c630ac5a` when written — re-check with `sh scripts/check-migration-heads.sh`), idempotent, with a working downgrade; regenerate `docs/DATABASE_SCHEMA.md`.
- Project rules: org-scope every query; DB tests `pytest.mark.integration`; no `# noqa`/`ts-ignore`/casts; log messages formatted once; no CHANGELOG entry; `npm run typecheck`, `npm run typecheck:tests`, `npm run lint`, flake8, black all clean.

## Review Focus

1. The grant line's remaining drops between submit and final approval (another document reserved meanwhile) → split reflects the remaining at approval. Test in Task 5.
2. Cover line has too little budget at final approval → approval refused with the existing over-budget error, and nothing is reserved on the grant line. Test in Task 5.
3. The requester comes to hold the cover line's owner position after submit → they still cannot approve the cover. Test in Task 4.
4. A split purchase request is cancelled after approval, before payment → both the grant reservation and the cover encumbrance return to their pre-approval values. Test in Task 5.
5. Paid amount below `grant_portion` → cover line's encumbrance fully released and nothing spent on it. Test in Task 5.

---

### Task 1: Data model, migration and schemas

**Files:**

- Modify: `backend/app/models/finance.py` (PurchaseRequest, CheckRequest; new `GrantCoverApproval`, `CoverApprovalStatus`)
- Create: `backend/alembic/versions/<generated>_grant_overrun_cover.py`
- Modify: `backend/app/schemas/finance.py`, `docs/DATABASE_SCHEMA.md` (regenerated), the spec's "Data" section (record the separate-table ruling)
- Test: `backend/tests/test_grant_overrun_cover_schema.py`

**Interfaces:**

- Produces: `PurchaseRequest.cover_budget_id: Optional[str]`, `.grant_portion: Optional[Decimal]`, `.cover_portion: Optional[Decimal]` (same on `CheckRequest`); `CoverApprovalStatus` (`pending`, `approved`, `denied`, `cancelled`); `GrantCoverApproval(id, organization_id, entity_type: ApprovalEntityType, entity_id, cover_budget_id, status, acted_by, acted_at, reason, overridden: bool, created_at)`, unique `(entity_type, entity_id)`; schema fields `coverBudgetId` on PR/CR Create/Update/Response, `coverBudgetName`, `grantPortion`, `coverPortion`, `coverApproval: CoverApprovalResponse | None` on responses.

- [ ] **Step 1: Write failing tests** — `test_cover_needs_a_grant_line` (Create with `coverBudgetId` and no `grantBudgetItemId` → ValidationError "A second account only covers a grant line."), `test_cover_with_budget_line_refused` (`coverBudgetId` + `budgetId` → ValidationError), `test_migration_round_trip_keeps_rows` (integration: upgrade with a PR row present, downgrade, upgrade; row survives; `grant_cover_approvals` exists only after upgrade).
- [ ] **Step 2: Run, see them fail.** `cd backend && python -m pytest tests/test_grant_overrun_cover_schema.py -v`
- [ ] **Step 3: Implement** the columns (`cover_budget_id` FK `budgets.id` `ondelete="RESTRICT"`, nullable; portions `Numeric(12, 2)` nullable), the table (FKs: org CASCADE, budget RESTRICT, `acted_by` users SET NULL nullable), the migration guarded on table existence, and the schema validators beside `_one_charge_target`.
- [ ] **Step 4: Run the tests and the migration guards** (`tests/test_alembic_migrations.py tests/test_migration_create_all_tables.py`); `alembic upgrade head` on the dev DB; `python scripts/generate_schema_docs.py`.
- [ ] **Step 5: Commit.**

### Task 2: Availability, the short check, the cover picker and charge validation

**Files:**

- Modify: `backend/app/services/grant_charges.py`, `backend/app/services/finance_service.py`, `backend/app/api/v1/endpoints/finance.py`, `backend/app/schemas/finance.py`
- Test: `backend/tests/test_grant_overrun_cover_charging.py`

**Interfaces:**

- Consumes: Task 1 fields.
- Produces: `grant_charges.available_for(db, org_id: str, line_id: str) -> Decimal`; `POST /finance/grant-lines/{line_id}/shortfall-check` body `{amount}` → `{short: bool}` (`finance.request`); `GET /finance/cover-lines` → `[{id, name, categoryName}]` (`finance.request`); `FinanceService._assert_cover_line_allowed(org_id, requester_id, cover_budget_id) -> None` raising `ValueError` with the messages below.

- [ ] **Step 1: Write failing tests** — `test_available_is_the_lesser_of_line_and_award` (line remaining 300, award left 120 → 120), `test_available_never_negative`, `test_shortfall_check_says_short_without_figures` (response keys == `{"short"}`), `test_cover_lines_leave_out_ownerless_and_own_lines`, `test_cover_line_refusals` covering: other org ("That budget line was not found."), no owner ("That budget line has no owner to approve covering this request."), requester holds owner position ("You answer for that budget line, so it cannot cover your own request."), restricted charge access (existing `BudgetChargeRefusedError` message), and the same refusal at submit when ownership changed after the draft was saved.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** `available_for` reads without locking; `_finalize_approval` will call it under lock in Task 5. Validation runs in create/update PR/CR when `cover_budget_id` changes and in `submit_purchase_request` / `submit_check_request`.
- [ ] **Step 4: Run tests; `python3 scripts/check_endpoint_permissions.py --strict` from repo root.**
- [ ] **Step 5: Commit.**

### Task 3: Figure-free warnings for request-only viewers

**Files:**

- Modify: `backend/app/utils/grant_spending.py`, `backend/app/api/v1/endpoints/finance.py` (`_with_approval_steps`, `_with_payment_warnings`, pending/unrouted list builders if a request-only viewer can reach them)
- Test: `backend/tests/test_grant_warnings_redaction.py`

**Interfaces:**

- Produces: `grant_spending.FIGURE_FREE_WARNING = "This request is more than its grant line has left."`; `grant_spending.warnings_for_viewer(viewer: User, warnings: list[str]) -> list[str]` (full list for the four permissions in Global Constraints; otherwise `[FIGURE_FREE_WARNING]` if any warning, else `[]`).

- [ ] **Step 1: Write failing tests** — a requester holding only `finance.request` reads their over-line PR detail and expense report detail: `grantWarnings == ["This request is more than its grant line has left."]` and no `$` in the response body; a `finance.view` holder sees the dollar warnings unchanged.
- [ ] **Step 2: Run, see them fail** (requester currently sees `$`).
- [ ] **Step 3: Implement** and apply at every place `grant_warnings` is set on a response.
- [ ] **Step 4: Run tests plus `pytest tests -k "grant and warning"`.**
- [ ] **Step 5: Commit.**

### Task 4: The cover approval

**Files:**

- Modify: `backend/app/services/finance_service.py`, `backend/app/api/v1/endpoints/finance.py`, `backend/app/core/audit.py` (event names), `backend/app/schemas/finance.py`
- Test: `backend/tests/test_grant_cover_approval.py`

**Interfaces:**

- Consumes: Tasks 1–2.
- Produces: `FinanceService.pending_cover_approvals(org_id, user) -> list[GrantCoverApproval]`; `approve_cover(approval_id, org_id, user, reason: Optional[str]) -> GrantCoverApproval`; `deny_cover(approval_id, org_id, user, reason: str) -> GrantCoverApproval`; endpoints `GET /finance/cover-approvals/pending`, `POST /finance/cover-approvals/{id}/approve`, `POST /finance/cover-approvals/{id}/deny` (any authenticated `finance.request` holder; the service decides who may act); audit events `finance_cover_approved`, `finance_cover_denied`.

- [ ] **Step 1: Write failing tests** — submit with a cover creates one PENDING approval and **no** `ApprovalStepRecord`s, document status `pending_approval`; the owner-position holder approves → chain records now exist as an ordinary submit would make them (or `_finalize_approval` runs when no chain applies and nothing else blocks — see next test); `test_manual_approve_refused_while_cover_pending`; a non-holder gets 403; the requester gets 403 even after being given the owner position (Review Focus 3); override by a `may_override` user requires a reason and stamps `overridden`; denial sets the document `denied` and the approval `denied`; cancelling a document with a pending cover marks it `cancelled`; approving twice is a no-op error ("This cover has already been decided."), row locked `FOR UPDATE` so two approvers racing make one decision.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** Submit: if `cover_budget_id`, create the approval and stop before chain routing; `approve_cover` runs the same routing submit would have (factor it into one private method each for PR and CR rather than duplicating). Match the actor with `held_positions_query` against the line's `effective_owner_position_id` resolved at the time of acting; reuse `assert_different_person` for the requester check.
- [ ] **Step 4: Run tests and `pytest tests -k "approval and finance"`.**
- [ ] **Step 5: Commit.**

### Task 5: The split, and purchase request money

**Files:**

- Modify: `backend/app/services/finance_service.py` (`_finalize_approval`, `mark_pr_paid`, `cancel_purchase_request`, `_settle_report` / `_unsettle_report` for a report claiming a split PR)
- Test: `backend/tests/test_grant_cover_money_pr.py` (integration)

**Interfaces:**

- Consumes: `available_for` (Task 2).
- Produces: `FinanceService._split_for_cover(org_id, line_id, amount) -> tuple[Decimal, Decimal]` (call only with the grant line locked).

- [ ] **Step 1: Write failing tests** — with line remaining 400 and a 1,000 request covered: approval stores 400/600, grant committed +400, cover encumbered +600; Review Focus 1 (another document reserves 150 after submit → 250/750); Review Focus 2 (cover line has 500 free → `BudgetLimitExceededError`, grant committed unchanged); paid 1,000 → grant spent 400 (one `GrantExpenditure` of 400), cover spent 600, both reservations zero; paid 1,100 → grant 500, cover 600; Review Focus 5 (paid 300 → grant 300, cover spent 0, cover encumbrance released 600); Review Focus 4 (cancel after approval → both back to before); a covered request where available ≥ amount → 1,000/0, cover line untouched; an expense report claiming a split PR releases by the stored portions and the report's lines carry the spend.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement** in the existing lock order (budget rows, then grant lines). Uncovered grant documents behave exactly as today.
- [ ] **Step 4: Run tests and `pytest tests -k "finance and (grant or budget)"`.**
- [ ] **Step 5: Commit.**

### Task 6: Check request money

**Files:**

- Modify: `backend/app/services/finance_service.py` (`_finalize_approval` CR branch, `issue_check`, `void_check`, `cancel_check_request`)
- Test: `backend/tests/test_grant_cover_money_cr.py` (integration)

- [ ] **Step 1: Write failing tests** — approval stores the split and reserves `grant_portion` only (check requests encumber no budget at approval today); issue spends grant then cover per the payment rule, refusing with the over-budget error if the cover line cannot take its part; void reverses the spend on both (grant expenditure removed, cover spent reduced); cancel after approval releases the grant reservation.
- [ ] **Step 2–4:** fail, implement, pass (`pytest tests -k "check_request"`).
- [ ] **Step 5: Commit.**

### Task 7: Exports, QuickBooks Online and reports

**Files:**

- Modify: `backend/app/services/finance_service.py` (`_resolve_export_accounts`, `line_accounts`, `generate_export`, `list_budget_transactions`), `backend/app/services/quickbooks_sync_service.py`, `backend/app/services/finance_report_service.py`, `backend/app/services/functional_expenses.py` if it is called per document
- Test: `backend/tests/test_grant_cover_exports.py`

- [ ] **Step 1: Write failing tests** — CSV/IIF export of a paid split PR has two journal lines (grant line's accounts for the grant part, cover line's for the rest) summing to the paid amount; QBO `_Payment.lines` has two entries; budget-vs-actual counts the cover part against the cover line; the cover line's transaction list shows the document with the cover amount.
- [ ] **Step 2–4:** fail, implement, pass (`pytest tests -k "export or quickbooks or budget_vs_actual"`).
- [ ] **Step 5: Commit.**

### Task 8: Frontend — the form

**Files:**

- Modify: `frontend/src/modules/finance/types/*`, `frontend/src/modules/finance/services/api.ts`, `pages/PurchaseRequestFormPage.tsx`, `pages/CheckRequestFormPage.tsx`
- Create: `frontend/src/modules/finance/components/GrantCoverPicker.tsx` (+ test)

**Interfaces:**

- Consumes: Task 2 endpoints.
- Produces: `GrantCoverPicker` props `{ grantLineId: string; amount: string; value: string; onChange: (id: string) => void }`; it calls the shortfall check (debounced, `CONFIG` constant), shows the exact form copy and a select of cover lines when short, and clears its value when not short.

- [ ] **Step 1: Write failing Vitest tests** — short → copy and select shown; not short → nothing shown and `onChange('')`; failed check → no copy, no crash; the form sends `coverBudgetId` only when chosen (create: `|| undefined`; update: `blankToNull`).
- [ ] **Step 2–4:** fail, implement, pass (`npx vitest run src/modules/finance`; `npm run typecheck`, `npm run typecheck:tests`, `npm run lint`).
- [ ] **Step 5: Commit.**

### Task 9: Frontend — detail pages and the approvals page

**Files:**

- Modify: `pages/PurchaseRequestDetailPage.tsx`, `pages/CheckRequestDetailPage.tsx`, `pages/ApprovalsPage.tsx`
- Create: `components/CoverApprovalsSection.tsx` (+ test)

- [ ] **Step 1: Write failing tests** — detail shows "Covered by <line name>" and the cover approval's status, and shows portions only when present in the response; Approvals page lists pending covers with Approve and Deny (Deny asks for a reason via `PromptDialog`), refreshing after each; no `window.confirm`.
- [ ] **Step 2–4:** fail, implement, pass; any new table follows Pitfall #39.
- [ ] **Step 5: Commit.**

### Task 10: Docs, gate, PR

**Files:** `docs/FINANCE_MODULE.md`, `docs/GRANTS_FUNDRAISING_MODULE.md`, `docs/KNOWN_LIMITATIONS.md` (owner decisions of 2026-12-20; the yes/no probe limit; expense reports out of scope), `wiki/` page for Finance approvals if one documents the approvals screen.

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2:** Full gate: backend `pytest tests -k "finance or grant" -m "not slow and not docker"`; flake8/black on changed files; `npm run typecheck`, `npm run typecheck:tests`, `npm run lint`; finance Vitest; migration heads.
- [ ] **Step 3:** Commit, push, open the PR.
