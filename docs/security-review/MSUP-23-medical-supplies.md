# Security Review — Medical Supplies

**Prefix:** `MSUP` · **Iteration:** 23 · **Reviewed:** 2026-08-26 (pass 1, PR
#1905), 2026-08-30 (pass 2, PR #2075; audit-trail follow-up, PR #2076),
2026-09-06 (pass 3 through pass 10, all on PR #2301), 2026-09-11 (pass 11, PR
#2489), 2026-10-03 (pass 12, PR #2877), 2026-10-07 (pass 13, PR #2981),
2026-10-17 (pass 14, PR #3352), 2026-10-20 (pass 15, PR #3455),
2026-10-24 (pass 16, PR #3635), 2026-10-27 (pass 17, PR #3766),
2026-10-30 (pass 18, PR #3848), 2026-11-03 (pass 19, PR #3976),
2026-11-11 (pass 20, PR #4228), 2026-11-21 (pass 21, PR #4504),
2026-11-25 (pass 22, PR #4698), 2026-11-30 (pass 23, PR #4799),
2026-12-03 (pass 24, PR #4901), 2026-12-06 (pass 25, PR #5002),
2026-12-15 (pass 26, PR #5253), 2026-12-30 (pass 27, PR #PENDING)

## Pass 27 (2026-12-30) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** `ListAgents` found no reachable agents — the dedicated
loop session for this rotation is not running. `gh api
repos/thegspiro/the-logbook/pulls -f state=open -f per_page=100` returned zero
PRs with a `claude/security-review-` head; PR #5930 (Feature 21, Admin hours,
pass 21) had merged into `main` at `2026-12-30T05:56:21Z`, touching only
`docs/security-review/AH-21-admin-hours.md` and `PROGRESS.md` (2 files
changed, confirmed via `gh api .../pulls/5930`), so nothing further to record
from it beyond clearing the Open PR row. Row 23 (Medical supplies) confirmed
as the next `⬜` row against a freshly fetched `origin/main` (`56fb8f327`).
`alembic heads` (run before starting): a single head, `b7d2c49e61a8` — no
forked chain to fix first.

**Scope check — re-enumerated by AST, not diffed.** Walked every `@router.`
decorator in `medical_supplies.py` with a standalone AST script: **30 routes,
up from 29 at pass 26** — the new `GET /items/{item_id}/stock-movements`
(an item's on-hand-count ledger, newest first). Printed each route's method,
path and `require_permission(...)` arguments individually, not just counted:
every route still carries `Depends(require_permission(...))`, the new one
included — gated `inventory.manage_medical`/`inventory.manage` (the stricter
pair; this router gates every other `GET` on `.view_medical`/`.view`, so the
new route is over-gated relative to the house pattern, never under-gated).
`backend/tests/permissionless_route_baseline.txt`: 0 entries for
`medical_supplies.py` (grepped directly).

**Unlike every pass since 24, this one's own files actually changed.**
`git diff --stat 456c0fa8e..HEAD` (pass 26's merge commit, 50 commits in
range) touching this feature's own files and the shared service methods its
router calls: `medical_supplies.py` (+94/−?), `app/mcp/tools/
medical_supplies.py` (+12/−?), `models/inventory.py` (+100/−?),
`schemas/inventory.py` (+173/−?), `inventory_service.py` (+3299/−?,
mostly general-inventory hunks not reachable from this router — see below),
`equipment_check_service.py` (+2277/−?, same caveat), `scheduled_tasks.py`
(+1638/−?, same caveat), and 10 files under
`frontend/src/modules/medical-supplies/`. The real, reachable delta:

- **New stock ledger (INV2-12, owner decision 2026-12-16).**
  `InventoryStockMovement` (`models/inventory_stock_movement.py`, new file) is
  written by a `before_flush`/`after_flush` session-hook pair that diffs every
  touched `InventoryItem`/`InventoryLot`'s `quantity` against its pre-flush
  value and inserts a row for the difference — not by any individual
  write path, so a future caller that changes a count cannot forget to log
  it; `tests/test_stock_movement_ledger.py` fails if a raw Core `UPDATE` of
  either quantity column is ever added (there is none in the tree today).
  `InventoryService.list_stock_movements` (`inventory_service.py:11153`)
  backs the new route: filters `item_id` **and** `organization_id` on both
  the count and the page query (XC-3), and the route validates `item_id` is
  a medical item in this org first via `_require_medical_item` (line 2118 of
  the endpoint file, confirmed present) before calling it (XC-1 on the
  path id). Response schema (`StockMovementResponse`) carries only display
  names (`member_name`/`actor_name`, resolved server-side, empty once the
  user is deleted) and ledger facts — no PHI, no raw ids beyond the row's
  own. Migration `20261222_1600_7c1e5b92d0a4_inventory_stock_movements.py`:
  guarded on `has_table` (Pitfall #26), both `member_id`/`actor_id`
  `ondelete="SET NULL"` columns are `nullable=True` (Pitfall #2). **No
  finding; verified good**, mechanism and guard test named.
- **Idempotency keys threaded onto this router's two stock-adding routes
  (INV2-13, owner decision).** `add_medical_item_lot`
  (`POST /items/{item_id}/lots`) and `receive_medical_delivery`
  (`POST /lots/bulk`) now accept `idempotency_key` and pass it to
  `InventoryService.add_lot`/`add_lots_bulk`, which claim it through
  `_claim_stock_request` (`inventory_service.py:5283`) — an insert into the
  new `inventory_stock_requests` table, unique on
  `(organization_id, kind, idempotency_key)`
  (`uq_inventory_stock_request_key`, confirmed in both the model and its
  migration), with the `IntegrityError` path falling back to a **locking**
  re-read (`with_for_update()`) rather than a plain `SELECT`, so a second
  request that loses the insert race still sees the first one's committed
  `result_ids` once it is unblocked — the exact Pitfall #27/#36 shape (lock,
  then a locking read, not a snapshot read). A key reused against a
  different target raises `StockRequestKeyReusedError`, caught at the route
  and turned into a 400. The frontend half
  (`frontend/src/utils/retryKey.ts`'s `withRetryKey`, called from
  `medicalSuppliesService.ts`'s `postOnce`) is itself a bounded, evicting
  cache (`MAX_KEYS = 50`, a 10-minute `KEY_LIFETIME_MS`, satisfying Pitfall
  #9) keyed on `${url} ${JSON.stringify(payload)}` and cleared once an
  outcome is known, with a secure-random key (`crypto.randomUUID`/
  `crypto.getRandomValues`, `requestId.ts`) — not something a client could
  make collide on purpose. **No finding; verified good**, both halves read
  directly and a guard test (`tests/test_stock_request_keys.py`) confirmed
  present.
- **Optimistic concurrency on quantity edits (INV2-11).**
  `InventoryItemUpdate`/`InventoryLotUpdate` gained an `expected_quantity`
  field; `update_item` and `update_lot` (both in `inventory_service.py`)
  re-read the row **under its row lock** before comparing it to what the
  client loaded, and raise `LotQuantityChangedError`/return a descriptive
  `ValueError` — turned into a 409 at both routes
  (`update_medical_item`/`update_medical_lot`) — rather than silently
  overwriting a count a crew drew down while the form was open. The
  comparison happens after the lock is taken (`_get_item_locked`/
  `get_lot_locked`), not before, so this is the Pitfall #27 shape and not a
  read-then-write race dressed up as one. The frontend sends
  `expected_quantity` only when `quantity` is actually being changed
  (`MedicalItemFormModal.tsx`, `MedicalItemLotsModal.tsx`) and re-syncs the
  form from a fresh read on a 409. **No finding; verified good.**
- **Lot deletion now refuses one that still holds units (INV2-14), both
  server-side (`LotHoldsUnitsError`, caught at `delete_medical_lot` and
  turned into 409) and client-side (`MedicalItemLotsModal.tsx`'s `remove`
  short-circuits before even opening the confirm dialog) — a correctness
  fix, not a security boundary, since the server enforces it regardless of
  what the client checks first. No finding.**
- **A recalled lot is now excluded from `InventoryLotResponse`/
  `ExpiringLotResponse`'s on-hand totals** (`recalled: bool`, stamped by
  `InventoryService.list_lots` from `recalled_lot_keys`, which filters
  `organization_id` — confirmed at `inventory_service.py:2766`). Additive
  and org-scoped; does not change who can call any route. No finding.
- **The low-stock alert task (`run_inventory_low_stock_alerts`,
  `scheduled_tasks.py`) now splits its audience by stock domain before
  rendering, rather than mailing one mixed table to everyone who owns
  either gear or medical stock** (`_stock_alert_audiences`,
  `scheduled_tasks.py:1178`) — "mailing a copy of the data is the same
  disclosure as serving it" per its own docstring. Reachable from this
  feature because the alert covers medical items (`MEDICAL_STOCK_PERMISSIONS`
  includes `inventory.manage_medical`), so a department that splits gear and
  medical stock ownership no longer has a medical-only officer's daily email
  carry gear item names and counts the API itself would refuse them. This is
  Feature 31 (Scheduled tasks)/Feature 11 (Inventory)'s file, not newly
  declared into this row's scope, but checked here since it is this
  feature's own data being disclosed. **No finding; a disclosure
  improvement, verified good** by reading `_stock_alert_audiences` and its
  caller in full.
- **`app/mcp/tools/medical_supplies.py`'s `quantity`/`counted_from_lots`
  fix** is a correctness change (a lot-stocked item's MCP-reported quantity
  now matches what the page shows, rather than the stale item-level column)
  to an already-reviewed, unchanged-permission tool
  (`VIEW_PERMISSIONS`/`MEDICAL_ITEM_TYPES` domain pin both confirmed
  unchanged). No finding.
- **The bulk of `inventory_service.py`/`equipment_check_service.py`/
  `scheduled_tasks.py`'s diffs are general-inventory and equipment-check
  robustness fixes not reachable from this router** — confirmed by checking
  every method this router actually calls on each service (`grep` for every
  call site in `medical_supplies.py`, then checked whether that method's own
  line range falls inside a changed hunk). `apparatus_expiring_stock` and
  `get_item_deployments` (both called by this router) **did** change this
  pass and were read in full at their current lines (checked above and
  below); every other hunk in those two files sits outside both methods'
  line ranges, confirmed by cross-referencing hunk `@@` new-file line
  numbers against each method's declared range, not assumed from pass 26's
  "unreachable" conclusion.

**`apparatus_expiring_stock` and `get_item_deployments`, re-read in full at
their current lines (both changed this pass):**

- Every query in both filters `organization_id` directly
  (`EquipmentCheckTemplate.organization_id`, `InventoryItem.organization_id`,
  `CheckItemDeployedLot.organization_id`, `Apparatus.organization_id`) —
  XC-3 holds on every branch, including the lot-number search branch.
- `apparatus_expiring_stock`'s `lot_number` filter uses
  `like_pattern(needle)` with `escape=LIKE_ESCAPE_CHAR` on all three
  `ilike()` calls (Pitfall #25) — unchanged shape, re-confirmed at the
  current lines (`inventory_service.py` lines ~5894–5912 of this file).
  `search_medical_lots`'s own `find_lots_by_number` (unchanged by this
  pass's diff) does the same. **No finding.**
- `catalog` (the item-id → name/size map both methods build) is filtered by
  both `organization_id` and the caller's `item_types`
  (`MEDICAL_ITEM_TYPES`), so a recall/expiry/placement lookup cannot be
  made to resolve a gear item or another org's item through either method.
  **No finding.**

**Re-verified directly against current code, not re-cited from pass 26's
prose:**

- **MSUP-4 and MSUP-11, re-read at their current lines.** `list_lots`
  (`inventory_service.py:11130`) and `get_expiring_lots` still have no
  `limit`/pagination and both still filter `organization_id` — unchanged,
  both still owner-accepted (2026-10-05) and recorded in
  `docs/KNOWN_LIMITATIONS.md`.
- **CSV safety (§4):** `grep -c "SafeCsvWriter" medical_supplies.py`: 4,
  unchanged; the two bare-StreamingResponse export routes now additionally
  wrap their output in `for_excel`/`stream_for_excel`
  (`app/utils/csv_export.py`) — a formula-injection-safety helper used
  alongside `SafeCsvWriter`, not instead of it (`export_medical_items_csv`
  still writes through `SafeCsvWriter`; the other two routes build their
  rows by hand and wrap the finished buffer).
- **Frontend (HIPAA/PII, §5):** `UNCACHEABLE_PREFIXES`
  (`frontend/src/utils/apiCache.ts`) still excludes `/medical-screening/`
  and not `/medical-supplies/` — unchanged, still the correct split. `grep
-rn "window\.\(confirm\|alert\|prompt\)("` and `dangerouslySetInnerHTML`
  over `frontend/src/modules/medical-supplies/`: 0 hits for both. The new
  stock-movements UI (`StockMovementsSection`, shared with general
  inventory) is shown only `canManage && lots` — a UI-only gate; the route
  itself requires `inventory.manage_medical`/`.manage` regardless.

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact or not
reachable from this feature. MSUP-4 and MSUP-11 remain the only open items,
both owner-accepted and unchanged. The scope reviewed above (stock ledger,
idempotency keys, optimistic concurrency, lot-delete refusal, recall
exclusion from totals, and the low-stock audience split) is new since pass
26 and was read end to end rather than assumed safe because it landed
elsewhere in the rotation.

### Completion gate (pass 27)

| Check                                                                                                                  | Result                                                           |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, reinstalled at CI's pin)                                                  | ✅ clean                                                         |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version)                                              | ✅ clean — 4563 files unchanged                                  |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)                                           | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                      | ✅ 991 revisions, single head `b7d2c49e61a8`                     |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                      | ✅ 374 routes, 0 errors, 0 warnings                              |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                   | ✅ 2,620 documented handlers, 0 errors, 0 warnings               |
| `python3 scripts/generate_schema_docs.py --check`                                                                      | ✅ `DATABASE_SCHEMA.md` up to date                               |
| `python3 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall or stock_movement or stock_request"` | ✅ 260 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                     | ✅ 0 errors                                                      |
| `cd frontend && npm run lint`                                                                                          | ✅ exit 0, 0 warnings                                            |
| `npx vitest run src/modules/medical-supplies`                                                                          | ✅ 219 passed (10 files, up from 211 at pass 26)                 |

The worktree had no `node_modules` installed at the start of this pass (a
fresh checkout, not a defect in the diff); `npm ci` from the repo root — the
documented, lockfile-trusting install, never `rm package-lock.json && npm
install` — fixed it before `typecheck`/`lint`/`vitest` were run.

## Pass 26 (2026-12-15) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** This iteration is a scheduled watchdog check-in
(`trig_01CxV322bfq6t1uP25FjfiWh`, every 30 minutes) confirming the dedicated
loop session for this rotation is making progress. `ListAgents` found no
reachable agents (the dedicated loop session,
`session_011T1ZyyLrD5HagusgK9uDw2`, is not running), consistent with every
prior watchdog pickup in this log. `gh api repos/thegspiro/the-logbook/pulls
-f state=open -f per_page=100` returned zero PRs with a
`claude/security-review-` head — PR #5245 (Feature 22, Grants & fundraising,
pass 20) had just merged (`merged_at: 2026-12-15T04:44:29Z`), touching only
`docs/security-review/GF-22-grants-fundraising.md` and `PROGRESS.md` (no
`backend/**`/`frontend/**`), so there is nothing of substance to record from
it beyond clearing that row (already plain `✅` in `PROGRESS.md`'s rotation
table). Row 23 (Medical supplies) confirmed as the next `⬜` row against a
freshly fast-forwarded `origin/main` (`6c9b75931`, 5 commits ahead of this
session's prior checkout).

**Scope check — re-enumerated by AST, not diffed.** Walked every `@router.`
decorator in `medical_supplies.py` with a standalone AST script: **29
routes**, unchanged from pass 25. Every one still carries
`Depends(require_permission(...))` in its signature — printed per-route and
checked individually, not just counted — with the same sensitivity split
this router has used since pass 1 (`.view_medical`/`.view` OR-gate on every
`GET`, `.manage_medical`/`.manage` OR-gate on every `POST`/`PATCH`/`DELETE`
and on both CSV exports). `backend/tests/permissionless_route_baseline.txt`:
0 entries for `medical_supplies.py` (grepped directly).

`git diff --stat b378e87c7..HEAD` (pass 25's own merge commit, `b378e87c7`,
PR #5002 — 774 commits in range) restricted to this feature's own files and
the shared service methods its router calls (`medical_supplies.py`,
`app/mcp/tools/medical_supplies.py`, `models/inventory.py`,
`schemas/inventory.py`, `inventory_service.py`, `equipment_check_service.py`,
`scheduled_tasks.py`, `frontend/src/modules/medical-supplies/`) found **zero**
changes to `medical_supplies.py`, `app/mcp/tools/medical_supplies.py` or
`models/inventory.py` (confirmed by an empty diffstat for all three, not
assumed). The real delta is confined to four files, each traced to a
different, already-✅ feature or verified additive-and-safe for this one:

- **`schemas/inventory.py` (+13 lines)** — adds a future-date validator to
  `CheckOutCreate` and `EquipmentRequestFulfill` (INV2-43, an overdue-on-
  arrival loan from a backdated checkout/fulfilment). `grep -n
"CheckOutCreate\|EquipmentRequestFulfill\|checkout_item\|assign_item_to_user"
medical_supplies.py`: 0 hits — this router exposes no checkout or
  fulfilment route. **No finding against this feature; not reachable from
  it.**
- **`inventory_service.py` (+182/−10 lines, several unrelated hunks)** — a
  run of INV2-38/39/40/43/44/45/47/48 fixes (kit-issue atomicity, blocking
  "Return to service" while a holding is still open, a repair/completion
  no longer undoing a retirement, a blank-after-trim vendor name, blocking
  delete of a reorder with stock received, pool items rejected from
  per-unit assign/issue, a pin double-insert race). Checked which of these
  methods this feature's router actually calls: `grep -n "service\.\(assign_item_to_user\|update_item\|update_vendor\|pin_item\|delete_reorder_request\|record_maintenance\|issue_kit_to_member\|issue_from_pool\|issue_item\)"
medical_supplies.py` — only `update_item` (line 1822, `PATCH
/items/{item_id}`). Read `update_item` at its new lines
  (`inventory_service.py:4010-4025`): the new guard
  (`_item_has_open_holding`, INV2-39) only tightens a transition to
  `AVAILABLE` while an assignment or checkout is still open — additive, does
  not change who can call the route (still
  `require_permission("inventory.manage_medical", "inventory.manage")`,
  unchanged) or what fields it accepts. **No finding; verified good** — a
  shared-code fix that protects this feature's own `PATCH` route along with
  general inventory's.
- **`equipment_check_service.py` (+3/−0 lines)** — the single hunk
  (`checked_by` added to a `_reconcile_count_observation` call, so a short
  restock count names who counted it) sits inside the shift-completion
  count-reconciliation path, not `apparatus_expiring_stock` or
  `get_item_deployments` — the only two methods this feature calls on that
  service (confirmed unchanged: a single hunk in the whole file's diff, well
  away from either method's line range). Belongs to Equipment check & shifts
  (Feature 14, already ✅). **No finding against this feature.**
- **`frontend/.../pages/MedicalSuppliesPage.tsx` (+30/−8 lines, this
  feature's own file)** — adds a module-enablement gate: when the org has
  switched Medical Supplies off, the page now shows an `EmptyState` instead
  of letting every section's fetch fail individually with a generic error.
  The gate is UX only; the enforcement it reacts to is pre-existing and
  unchanged — `api.py:324` already mounts this router with
  `dependencies=module_gate("medical_supplies", "Medical Supplies")`
  (confirmed by an empty diff against `api.py` in this same range), which
  raises 403 `LB-ORG-002` (`ErrorCode.ORG_MODULE_DISABLED`,
  `dependencies.py:855-868`) before any route body runs. The new
  `isModuleDisabledError()` check only recognizes that existing code and
  stops polling; it adds no new trust decision. **No finding; verified
  good.**

No other commit in range touches this feature's tables: `git log
b378e87c7..HEAD --oneline -- backend/alembic/versions/` lists 87 new
migration files, none matching `medical_suppl`/`lot_recall`/`inventory_lot`
in their filename or content (grepped each).

**Re-verified directly against current code, not re-cited from pass 25's
prose:**

- **Tenant isolation (§3):** `InventoryService.record_lot_recall`/
  `lift_lot_recall` untouched by this range's diff (grepped the diff for
  both names: 0 hits) — still org-filtered and lock-then-locking-read per
  Pitfall #27, unchanged since pass 9's INV2-6 fix.
- **MSUP-4 and MSUP-11, re-read at their current lines.** `list_lots`
  (`inventory_service.py:10008-10021`) and `get_expiring_lots`
  (`inventory_service.py:10600-10620+`) both still have no `limit`/
  pagination and both still filter `organization_id` — unchanged, both
  still owner-accepted (2026-10-05) and still recorded in
  `docs/KNOWN_LIMITATIONS.md`.
- **CSV safety (§4):** `grep -c "SafeCsvWriter" medical_supplies.py`: 4,
  unchanged.
- **MCP tools:** `app/mcp/tools/medical_supplies.py` byte-identical to pass
  25 (empty diffstat, confirmed above).
- **Frontend (HIPAA/PII, §5):** `UNCACHEABLE_PREFIXES`
  (`frontend/src/utils/apiCache.ts`) still excludes `/medical-screening/`
  and not `/medical-supplies/` — unchanged, still the correct split. `grep
-rn "window\.\(confirm\|alert\|prompt\)("` and `dangerouslySetInnerHTML`
  over `frontend/src/modules/medical-supplies/`: 0 hits for both.

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact or not
reachable from this feature. MSUP-4 and MSUP-11 remain the only open items,
both owner-accepted and unchanged.

### Completion gate (pass 26)

| Check                                                                                     | Result                                                                               |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1 — reinstalled at CI's pin; sandbox had 7.5.0) | ✅ clean                                                                             |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version)                 | ✅ clean — 3941 files unchanged                                                      |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)              | ✅ clean                                                                             |
| `python3 scripts/validate_migrations.py --strict`                                         | ✅ 906 revisions, single head `df95a3406a8d`                                         |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                         | ✅ 355 routes, 0 errors, 0 warnings                                                  |
| `python3 scripts/generate_schema_docs.py --check`                                         | ✅ `DATABASE_SCHEMA.md` up to date                                                   |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"`    | ✅ 216 passed, 1 pre-existing environment-only skip (`py_vapid`)                     |
| `cd frontend && npm run typecheck`                                                        | ✅ 0 errors                                                                          |
| `cd frontend && npm run lint`                                                             | ✅ 0 errors, 0 warnings                                                              |
| `npx vitest run src/modules/medical-supplies`                                             | ✅ 211 passed (10 files, up from 210 at pass 25 — the new module-disabled-gate test) |

No source file of this feature's own was modified by this pass — a true
re-verification pass. The real delta since pass 25 (a run of general-
inventory robustness fixes, one equipment-check count-reconciliation
attribution change, and this feature's own additive module-disabled-gate
UX, none weakening a control this feature relies on) was already merged to
`main` by other, non-rotation work and is reviewed clean above.

## Pass 25 (2026-12-06) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** The orchestrating session confirmed Step 0 before
handing this iteration off: `gh api repos/thegspiro/the-logbook/pulls
-f state=open -f per_page=100` returned zero PRs with a
`claude/security-review-` head branch — PR #4999 (Feature 22, Grants &
fundraising, pass 19) had just merged as `2512d97c6`. Row 23 (Medical
supplies) confirmed as the first `⬜` row in `PROGRESS.md`'s rotation table
against a freshly fetched `origin/main`.

**Scope check — re-enumerated by AST, not diffed.** Walked every `@router.`
decorator in `medical_supplies.py` with a standalone AST script (not grep),
extracting each route's method, path and the `require_permission(...)`
dependency embedded in its signature: **29 routes**, unchanged from pass 24.
Every one carries `Depends(require_permission(...))`, and the sensitivity
split is unchanged — a `.view_medical`/`.view` OR-gate on every `GET`, a
`.manage_medical`/`.manage` OR-gate on every `POST`/`PATCH`/`DELETE` and on
both CSV export routes (exports require `.manage`, not merely `.view`, the
one place this router intentionally diverges from "reads get `.view`").
`backend/tests/permissionless_route_baseline.txt`: 0 entries for
`medical_supplies.py` (grepped directly).

`git diff --stat 3daa487ce..origin/main` (pass 24's own merge commit,
`3daa487ce`, PR #4901) restricted to this feature's own files and the
shared service methods its router calls (`medical_supplies.py`,
`app/mcp/tools/medical_supplies.py`, `models/inventory.py`,
`schemas/inventory.py`, `inventory_service.py`,
`equipment_check_service.py`, `scheduled_tasks.py`,
`frontend/src/modules/medical-supplies/`) found **zero** changes to
`medical_supplies.py`, `app/mcp/tools/medical_supplies.py`,
`models/inventory.py`, `schemas/inventory.py`, `inventory_service.py` or
the frontend module — confirmed by an empty diffstat for all six, not
assumed. The real delta is confined to two files, neither reachable from
this feature's own router:

- **`equipment_check_service.py` (+112/−35 lines, whole hunk above line
  3340 of the pre-image):** reworks `get_last_check_results` and the seal
  prefill to share a new `_latest_finished_check` helper (ordering the "last
  check" by completion time rather than start time, and requiring a
  standalone check to have covered every checkable template item before it
  counts as "the last check"). `medical_supplies.py` calls exactly two
  methods on this service — `apparatus_expiring_stock` (line 4520 in the
  current file) and `get_item_deployments` (line 4396) — confirmed by grep
  for every call site in `medical_supplies.py` and by line position in
  `equipment_check_service.py`: every hunk in this diff sits at lines
  3189–3340 of the pre-image, well above both methods, and neither method
  calls `_latest_finished_check`/`get_last_check_results`. Belongs to
  Equipment check & shifts (Feature 14, already ✅). **No finding against
  this feature.**
- **`scheduled_tasks.py` (+643/−429 lines across the window):** `grep -ic
"medical_suppl\|lot_recall"` against the diff text itself: 0 hits. The 16
  lines matching a bare `medical` substring are all `medical_screening`
  (Feature 09, a different feature — member PHI, not department stock) —
  `run_medical_screening_appointment_reminders`, a new scheduled task for a
  day-before screening-appointment email, plus its `SCHEDULE`/
  `TASK_RUNNERS`/`TASK_INTERVALS_SECONDS` registrations. No medical-supplies
  symbol appears anywhere in this file's diff.

No other commit in range touches any of this feature's files; no new
migration touches `inventory_lot_recalls`, `InventoryLot`, `InventoryItem`
or any medical-supplies table (`git log 3daa487ce..origin/main --oneline --
backend/alembic/versions/` lists 10 new migration files, none for this
feature — confirmed by name and by grep for `medical_suppl`/`lot_recall` in
each, 0 hits; all 10 belong to short links, recruitment-pause retention, or
medical-_screening_ appointment reminders).

**Re-verified directly against current code, not re-cited from pass 24's
prose:**

- **Tenant isolation (§3):** `InventoryService.record_lot_recall`/
  `lift_lot_recall` (`inventory_service.py:2585-2657`) re-read in full:
  both filter `organization_id` directly, and `record_lot_recall` locks the
  item row (`with_for_update()`) before the duplicate-active-recall check,
  which is itself a locking read rather than a plain `SELECT` — the
  Pitfall #27 shape, unchanged since pass 9's INV2-6 fix.
- **MSUP-4 and MSUP-11, re-read at their current lines, not cited.**
  `list_lots` (`inventory_service.py:9912-9925`) and `get_expiring_lots`
  (`inventory_service.py:10504-10547`) both still have no `limit`/
  pagination and both still filter `organization_id` on every branch —
  the gap is exactly as described (checklist §6, "List endpoints and
  exports are bounded"), unchanged, and both remain owner-accepted
  (2026-10-05) in `docs/KNOWN_LIMITATIONS.md`.
- **CSV safety (§4):** `grep -n "SafeCsvWriter" medical_supplies.py`: 4 hits
  (the import plus the 3 call sites — item export, lot export, import
  template), unchanged.
- **MCP tools:** `app/mcp/tools/medical_supplies.py` re-read in full
  (byte-identical to pass 24) — all four tools remain read-only, gated on
  `VIEW_PERMISSIONS`, pinned to `MEDICAL_ITEM_TYPES` and the caller's own
  `organization_id` via `org_uuid(principal)`.
- **Frontend (HIPAA/PII, §5):** `UNCACHEABLE_PREFIXES`
  (`frontend/src/utils/apiCache.ts`) still excludes `/medical-screening/`
  and not `/medical-supplies/` — unchanged, still the correct split
  (department stock data here, not member PHI). `grep -rn
"window\.\(confirm\|alert\|prompt\)("` and `dangerouslySetInnerHTML` over
  `frontend/src/modules/medical-supplies/`: 0 hits for both.
- **MSUP-15's fix (general-inventory `ItemFormModal.tsx` hiding the
  Quantity input for a lot-stocked item) spot-checked still present:**
  `isLotStocked` guard confirmed in the medical-domain-specific
  `MedicalItemFormModal.tsx:137`, unchanged.

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact. MSUP-4
and MSUP-11 remain the only open items, both owner-accepted (2026-10-05,
confirmed still recorded in `docs/KNOWN_LIMITATIONS.md`) and unchanged.

### Completion gate (pass 25)

| Check                                                                                  | Result                                                                                                            |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pinned version)                      | ✅ clean                                                                                                          |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version)              | ✅ clean — 3725 files unchanged                                                                                   |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)           | ✅ clean                                                                                                          |
| `python3 scripts/validate_migrations.py --strict`                                      | ✅ 866 revisions, single head `1a54c458c998`                                                                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                      | ✅ 351 routes, 0 errors, 0 warnings                                                                               |
| `python3 scripts/generate_schema_docs.py --check`                                      | ✅ `DATABASE_SCHEMA.md` up to date                                                                                |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"` | ✅ 216 passed, 1 pre-existing environment-only skip (`py_vapid`)                                                  |
| `cd frontend && npm run typecheck`                                                     | ✅ 0 errors                                                                                                       |
| `cd frontend && npm run lint`                                                          | ✅ 0 errors, 5 pre-existing warnings in an unrelated file (`ShiftBoard.test.tsx`), well under `--max-warnings 10` |
| `npx vitest run src/modules/medical-supplies`                                          | ✅ 210 passed (10 files)                                                                                          |

No source file was modified by this pass itself — a true re-verification
pass. The real delta since pass 24 (an equipment-check "last check" prefill
rework belonging to a different, already-✅ feature, a medical-_screening_
appointment-reminder task belonging to a different, already-✅ feature, and
ten new migrations none of which touch this feature's tables) was already
merged to `main` by other, non-rotation work and is reviewed clean above.

## Pass 24 (2026-12-03) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** The orchestrating session confirmed Step 0 before
handing this iteration off: `gh api repos/thegspiro/the-logbook/pulls?state=open`
returned zero PRs with a `claude/security-review-` head branch — PR #4900
(Feature 22, Grants & fundraising, pass 18) had just merged as `219b17ba7`.
Re-confirmed independently in this iteration with the same query (0 results)
before proceeding. Row 23 (Medical supplies) confirmed as the first `⬜` row
in `PROGRESS.md`'s rotation table against a freshly fetched `origin/main`.

**Scope check — re-enumerated by AST, not diffed.** Walked every `@router.`
decorator in `medical_supplies.py` with a standalone AST script (not grep):
**29 routes**, unchanged from pass 23. Cross-checked every one's
`Depends(require_permission(...))` directly against the source: all 29 carry
it, with the same sensitivity split this router has used since pass 1 — a
`.view_medical`/`.view` OR-gate on every `GET`, a `.manage_medical`/`.manage`
OR-gate on every `POST`/`PATCH`/`DELETE` and on both CSV export routes
(exports require `.manage`, not merely `.view`, the one place this router
intentionally diverges from "reads get `.view`"). Also checked
`backend/tests/permissionless_route_baseline.txt`: 0 entries for
`medical_supplies.py` (its two hits are both `medical_screening.py`, a
different feature).

`git diff --stat 92a7fe7bb..origin/main` (pass 23's own merge commit,
`92a7fe7bb`, PR #4799) restricted to this feature's own files and the shared
service methods its router calls (`medical_supplies.py`,
`app/mcp/tools/medical_supplies.py`, `models/inventory.py`,
`schemas/inventory.py`, `inventory_service.py`, `equipment_check_service.py`,
`frontend/src/modules/medical-supplies/`) found changes in three files only:

- **`medical_supplies.py` (+2/−0 lines)** — `retire_medical_item` and
  `bulk_retire_medical_items` now pass `retired_by=current_user.id` into
  `InventoryService.retire_item`. This is this feature's own call site into
  shared service code, so it was read directly rather than waved through:
  `retire_item` (`inventory_service.py:4039-4108`) forwards it to
  `log_audit_event(... user_id=str(retired_by) if retired_by else None,
organization_id=str(organization_id))` on its own internal
  `inventory_item_retired` audit event — previously logged with no actor and
  no org id at all. This is additive and strictly improves auditability; it
  does not change who can call the route (still gated by
  `require_permission("inventory.manage_medical", "inventory.manage")`,
  unchanged) or what gets written to the item. The router's own separate
  `medical_item_retired` audit event (immediately below the `retire_item`
  call, unchanged by this diff) already carried `user_id`/`username`, so this
  closes a gap specifically in the _shared_ method's own event, not a gap in
  this feature's route. Traced to commit `a3f9acdfa` ("fix(app-review): B3
  inventory pass 7"), finding **INV2-23** in `docs/app-review/inventory.md` —
  an already-reviewed, already-tested fix from the app-review rotation (a
  different rotation from this one), re-verified here against this feature's
  own call sites rather than re-derived. **No finding; verified good.**
- **`inventory_service.py` (+24/−1 lines)** — besides the `retire_item`
  audit-event change traced above, the rest of this hunk is entirely inside
  `write_off_item` (closing open checkouts on write-off, and clearing
  `item.active` on a `RETIRED`-status write-off approval) — also traced to
  commit `a3f9acdfa`, findings **INV2-18**/**INV2-19**. `medical_supplies.py`
  has no write-off route at all (`grep -n "write_off\|writeoff\|WriteOff"
backend/app/api/v1/endpoints/medical_supplies.py`: 0 hits) — write-off is
  exposed only on the generic Inventory router (Feature 11, already ✅), so
  this half of the hunk is not a call site of this feature. **No finding
  against this feature.**
- **`equipment_check_service.py` (+6/−1 lines)** — the full hunk sits inside
  `_apply_replacement_date` (line ~1681), which stops forwarding a check
  submission's own `photo_urls` and always starts the row with none (photos
  now arrive only through the dedicated, EXIF/GPS-scrubbing photo endpoint).
  `medical_supplies.py` calls exactly two methods on this service —
  `apparatus_expiring_stock` (`medical_supplies.py:4455`→
  `equipment_check_service.py:4460`) and `get_item_deployments`
  (`medical_supplies.py:2065`→`equipment_check_service.py:4336`) — confirmed
  by grep for every call site in `medical_supplies.py` and by line position
  in `equipment_check_service.py`: both are thousands of lines below
  `_apply_replacement_date` and neither calls it. Traced to commit
  `554a4e332` ("Keep check-submission photos out; sweep every store-as-given
  call"), belonging to Equipment check & shifts (Feature 14, already ✅).
  **No finding against this feature.**

`models/inventory.py`, `schemas/inventory.py`, `app/mcp/tools/medical_supplies.py`
and `frontend/src/modules/medical-supplies/` are byte-identical to pass 23
(confirmed by an empty `git diff --stat` for all four, not assumed).

**Re-verified directly against current code, not re-cited from pass 23's
prose:**

- **Tenant isolation (§3):** `InventoryService.record_lot_recall`/
  `lift_lot_recall` (`inventory_service.py:2585-2657`) re-read in full: both
  filter `organization_id`, and both lock the row before the
  snapshot-sensitive duplicate/already-lifted check (Pitfall #27's shape),
  unchanged since pass 22.
- **CSV safety (§4):** `grep -n "SafeCsvWriter" medical_supplies.py`: 4 hits
  (the import plus the 3 call sites — item export, lot export, import
  template), unchanged.
- **MCP tools:** `app/mcp/tools/medical_supplies.py` re-read in full
  (byte-identical to pass 23) — all four tools remain read-only, gated on
  `VIEW_PERMISSIONS`, pinned to `MEDICAL_ITEM_TYPES` and the caller's own
  `organization_id` via `org_uuid(principal)`, and paginated through
  `clamp_limit`/`clamp_offset`.
- **Frontend (HIPAA/PII, §5):** `UNCACHEABLE_PREFIXES`
  (`frontend/src/utils/apiCache.ts`) still excludes `/medical-screening/` and
  not `/medical-supplies/` — unchanged, still the correct split (department
  stock data here, not member PHI).

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact. MSUP-4 and
MSUP-11 remain the only open items, both owner-accepted (2026-10-05,
confirmed still recorded in `docs/KNOWN_LIMITATIONS.md`) and unchanged.

### Completion gate (pass 24)

| Check                                                                                  | Result                                                           |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pinned version)                      | ✅ clean                                                         |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version)              | ✅ clean — 3678 files unchanged                                  |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)           | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                      | ✅ 857 revisions, single head `f4a8c2e6b9d1`                     |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                      | ✅ 348 routes, 0 errors, 0 warnings                              |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                   | ✅ 2397 handlers, 0 errors, 0 warnings                           |
| `python3 scripts/generate_schema_docs.py --check`                                      | ✅ `DATABASE_SCHEMA.md` up to date                               |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"` | ✅ 216 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                     | ✅ 0 errors                                                      |
| `cd frontend && npm run lint`                                                          | ✅ 0 errors, 0 warnings                                          |
| `npx vitest run src/modules/medical-supplies`                                          | ✅ 210 passed (10 files)                                         |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                           | ✅ 12 passed                                                     |

No source file was modified by this pass itself — a true re-verification
pass. The real delta since pass 23 (an app-review audit-trail/write-off fix
on shared `inventory_service.py` and a check-submission photo-scrubbing fix
on `equipment_check_service.py`, both already merged to `main` by other,
non-rotation work) is reviewed clean above: the one hunk that is this
feature's own call site (`retired_by` threaded into `retire_item`'s audit
event) strictly improves auditability and changes no authorization or
tenancy behavior, and the rest belongs to Inventory and Equipment
check/shifts, both already `✅` in the rotation.

## Pass 23 (2026-11-30) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** PR #4794 (Feature 22, Grants & fundraising, pass 17) had
just merged (`pull_request.closed`/`outcome: merged`, CI green on the final
head SHA). A fresh `list_pull_requests` (state=open) found no
`claude/security-review-` head branch among the open PRs (#4788, #4791,
#4793, #4795–#4798, all unrelated). Row 23 (Medical supplies) confirmed as
the first `⬜` row in `PROGRESS.md`'s rotation table on a freshly fetched
`origin/main`.

**Scope check — re-enumerated by AST, not diffed.** Walked every `@router.`
decorator in `medical_supplies.py` directly via an AST script that also
extracts each route's `Depends(...)` default: **29 routes**, unchanged from
pass 22. Every one of the 29 carries a `require_permission(...)` dependency,
and every gate matches the sensitivity split this router has used since pass
1 — a `.view_medical`/`.view` OR-gate on every `GET`, a
`.manage_medical`/`.manage` OR-gate on every `POST`/`PATCH`/`DELETE` and on
both CSV export routes (`export_medical_items_csv`, `export_medical_lots_csv`
— exports require `.manage`, not merely `.view`, which is the one place this
router intentionally diverges from "reads get `.view`").

`git diff --stat 6ecb751804..origin/main` (pass 22's own merge commit,
`6ecb751804`, PR #4698) restricted to this feature's own files and the
shared service methods its router calls
(`medical_supplies.py`, `app/mcp/tools/medical_supplies.py`,
`models/inventory.py`, `schemas/inventory.py`, `inventory_service.py`,
`equipment_check_service.py`, `scheduled_tasks.py`,
`frontend/src/modules/medical-supplies/`) found **zero** changes to
`medical_supplies.py`, `app/mcp/tools/medical_supplies.py`,
`models/inventory.py`, `schemas/inventory.py` or `inventory_service.py` —
confirmed by an empty diffstat for all five, not assumed. The real delta is
confined to three files, none of them this feature's own backend surface:

- **`equipment_check_service.py` (+138/−35 lines, 173 changed) — traced call-by-call
  against this feature's own router, not the whole file.** `medical_supplies.py`
  calls exactly two methods on this service: `apparatus_expiring_stock`
  (line 4455) and `get_item_deployments` (line 4331). Every hunk in this
  window (`@@` markers at lines 9, 1538-1552, 1861, 2524, 2558, 2637, 2676,
  2902 of the pre-image) sits strictly above line 4331, inside
  `_resolve_expiration`, the new `_failure_alert_items` helper,
  `submit_standalone_check`, the new `_standalone_replay`, and
  `complete_incomplete_check` — the equipment-check-failure-alert and
  idempotent-replay work (EC2-15/16/17, Pitfall #36's shape: a
  `client_submission_id` is looked up before any write, and a duplicate
  `IntegrityError` on the unique key replays to the row the first attempt
  already filed rather than erroring or double-filing). None of these
  methods is in either of the two this feature's router calls — confirmed by
  line position, not by trusting the commit message. Belongs to Equipment
  check/shifts (Feature 14, already ✅). **No finding against this feature.**
- **`scheduled_tasks.py` (+220/−83 lines, 303 changed):** every `@@` hunk in this window
  falls inside `run_action_item_reminders`, `run_event_reminders`,
  `run_guest_headcount_reminders`, `run_end_of_shift_checklist_reminders`,
  `run_crr_resident_details_retention`, `run_publish_scheduled_messages` and
  `run_rolling_recurrence_extend` — action items, events, CRR retention,
  messages and recurrence, none of which is a medical-supplies task. `grep
-c "medical\|suppl\|lot_recall"` against the diff text itself: 0 hits.
- **Frontend (1 file) — the card-mode sort control pass (Pitfall #39),
  already reviewed on other modules:** `MedicalSuppliesPage.tsx` (+15
  lines) adds a `CardSortControl` (`tier="wide"`) above the stock table so
  the existing sort state/handler is reachable in card mode on a phone or a
  tablet with the sidebar open — the same `7d2ec055d9` commit that did the
  impact planner and grant applications. Read the full diff: no new API
  call, no new `fetch`/`axios`, no `window.confirm`/`alert`/`prompt`, no
  `dangerouslySetInnerHTML`, no `localStorage` use (`grep -niE
"fetch\(|axios|api\.|window\.\(confirm\|alert\|prompt\)|
dangerouslySetInnerHTML|localStorage"` over the diff: 0 hits). Pure
  layout/UX, no behavior or security-relevant change.

**Re-verified directly against current code, not re-cited from pass 22's
prose** (all five scope files byte-identical to pass 22, so these are
guaranteed unchanged, confirmed rather than assumed by direct read/grep):

- **Tenant isolation (§3):** `InventoryService.record_lot_recall`/
  `lift_lot_recall` (`inventory_service.py:2569-2657`) re-read directly:
  both filter `organization_id`, and both lock the row before the
  snapshot-sensitive duplicate/already-lifted check — the Pitfall #27 shape.
  `delete_lot` (`:10316`) resolves its target through the already-org-scoped
  `_get_lot(lot_id, organization_id)`. File byte-identical to pass 22, so
  this is a direct re-read, not a re-citation.
- **CSV safety (§4):** all three CSV endpoints/template route still
  construct through `SafeCsvWriter` (`grep -n "SafeCsvWriter"
medical_supplies.py`: 4 hits — the import plus 3 call sites — unchanged).
- **MCP tools:** `app/mcp/tools/medical_supplies.py` re-read in full — all
  tools remain read-only, gated on `VIEW_PERMISSIONS`, and every query is
  pinned to `MEDICAL_ITEM_TYPES` and the caller's own `organization_id`.
- **Frontend (HIPAA/PII, §5):** `UNCACHEABLE_PREFIXES`
  (`frontend/src/utils/apiCache.ts`) still excludes `/medical-screening/`
  and not `/medical-supplies/` — unchanged, still the correct split
  (department stock data here, not member PHI).

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact (file
byte-identical to pass 22, so line citations are unchanged). MSUP-4 and
MSUP-11 remain the only open items, both owner-accepted (2026-10-05,
`docs/KNOWN_LIMITATIONS.md`) and unchanged.

### Completion gate (pass 23)

| Check                                                                                  | Result                                                           |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pinned version)                      | ✅ clean                                                         |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version)              | ✅ clean — 3599 files unchanged                                  |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)           | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                      | ✅ 849 revisions, single head `88464fe57186`                     |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                      | ✅ 345 routes, 0 errors, 0 warnings                              |
| `python3 scripts/generate_schema_docs.py --check`                                      | ✅ `DATABASE_SCHEMA.md` up to date                               |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"` | ✅ 216 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                     | ✅ 0 errors                                                      |
| `cd frontend && npm run lint`                                                          | ✅ 0 errors, 0 warnings                                          |
| `npx vitest run src/modules/medical-supplies`                                          | ✅ 210 passed (10 files)                                         |

No source file was modified by this pass itself — a true re-verification
pass. The real delta since pass 22 (an equipment-check failure-alert/replay
idempotency fix belonging to a different, already-✅ feature, six unrelated
scheduled-tasks reminder functions, and a one-file card-mode sort control
addition) was already merged to `main` by other, non-rotation work and is
reviewed clean above.

## Pass 22 (2026-11-25) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable. PR #4697 (Feature
22, Grants & fundraising, pass 16) had just merged (`e2e6467d8`); a fresh
`list_pull_requests` (state=open) found no `claude/security-review-` head
branch. Row 23 (Medical supplies) confirmed as the first `⬜` row in
`PROGRESS.md`'s rotation table on a freshly fetched `main`.

**Scope check — re-enumerated by AST, not diffed.** Walked every `@router.`
decorator in `medical_supplies.py` directly via an AST script: **29 routes**,
unchanged from pass 21, every one carrying an auth/permission dependency in
its signature.

`git diff --stat b739fcae7..HEAD` (pass 21's own merge commit) restricted to
this feature's files and the shared service methods its router calls found
`medical_supplies.py`, `app/mcp/tools/medical_supplies.py`,
`models/inventory.py` and `schemas/inventory.py` byte-identical to pass 21 —
confirmed by an empty diffstat for all four, not assumed. The real delta is
entirely in `inventory_service.py` (shared with Inventory/Feature 11 and
Equipment check/Feature 14, both already ✅), `scheduled_tasks.py`, and three
frontend files:

- **`inventory_service.py` — traced call-by-call against this feature's own
  router, not the whole file:**
  - **`create_item` refactored into `validate_new_item` + `create_item`**
    (for the CSV import dry-run, workflow review W43-5). Read both functions
    in full: `validate_new_item` runs the exact same checks in the exact same
    order (date, category requirements, in-org FK assertion, pool-quantity
    guard, serial/identifier uniqueness, status/condition state) and returns
    the same error strings; `create_item` now calls it first and, if clean,
    continues with the unchanged purchase-price/barcode/style/color/commit
    logic. Behaviorally identical. `medical_supplies.py` calls
    `service.create_item(...)` directly at two call sites (receiving a
    delivery, creating an item) and `create_item_if_absent` at a third — all
    three still reach the same validation path. **No finding.**
  - **`record_lot_recall`/`lift_lot_recall` gained row locking**
    (INV2-6): the supply item row is locked first, then the "already
    recalled" duplicate check is itself a locking read rather than a plain
    `SELECT` — closing the exact read-then-write race Pitfall #27 describes
    (two officers recalling the same lot at once could otherwise both pass
    the duplicate check). `medical_supplies.py`'s own two recall routes call
    these methods directly (`service.record_lot_recall`/`lift_lot_recall`) —
    this is this feature's own surface, verified good, not merely read.
  - **`_consume_from_lots`/the pool repay path and `get_never_inspected`/the
    reorder `reject_null_for_required` guard are NOT reachable from
    `medical_supplies.py`.** Traced the call chain: `_consume_from_lots` is
    only called from `issue_from_pool`, and `get_never_inspected` and the
    reorder-update guard have no caller in `medical_supplies.py` either —
    grepped directly, zero hits. These belong to Inventory's/Equipment
    check's own pool-issuance and maintenance surfaces (Features 11/14,
    already ✅). Noted only because the file is shared; no finding against
    this feature.
  - **The impact-plan PDF helper's new `identity`/`report_number` fields**
    are on `render_impact_plan_pdf`, which `medical_supplies.py` does not
    call (it belongs to the grants/fundraising impact-plan print, Feature 22,
    just reviewed clean). No finding.
- **`scheduled_tasks.py` (+149/−0 lines):** `git diff` restricted to this
  file has zero lines matching `medical|suppl|lot_recall|expiring_stock` —
  both new scheduled tasks (`training_approval_reminders`,
  `apparatus_seat_request_lapse`) belong to other domains (Training core,
  Scheduling/Apparatus), confirmed by grepping the diff text itself.
- **Frontend (3 files) — the table-reflow `min-w-0` wrapping pattern
  (Pitfall #39), already reviewed on other modules:** `LotRecallsPanel.tsx`,
  `MedicalSuppliesPage.tsx` and `MedicalCategoriesPage.tsx` (+its test) wrap
  cell content in `min-w-0` divs so long text wraps inside a flex row instead
  of forcing the row wide, plus one `card-grid`/`break-words` swap on the
  categories list. Read every diff line: zero new API calls, zero banned
  patterns (`grep -riE "fetch\(|axios|api\.|window\.(confirm|alert|prompt)|
dangerouslySetInnerHTML|localStorage"` over the diff — no hits). Pure
  layout, no behavior change.

**Re-verified directly against current code, not re-cited from pass 21's
prose** (all four scope files byte-identical to pass 21, so these are
guaranteed unchanged, confirmed rather than assumed by direct grep):

- **Tenant isolation (§3):** unchanged — file byte-identical.
- **CSV safety (§4):** all three CSV endpoints/template route still construct
  through `SafeCsvWriter` (`grep -n "SafeCsvWriter"`: 3 hits, unchanged).
- **Recall routes, MCP tools:** `medical_supplies.py` and
  `app/mcp/tools/medical_supplies.py` byte-identical to pass 21.
- **Frontend (HIPAA/PII, §5):** `UNCACHEABLE_PREFIXES` still excludes
  `/medical-screening/` and not `/medical-supplies/` — unchanged, still the
  correct split (department stock data here, not member PHI).

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact (file
byte-identical to pass 21, so line citations are unchanged). MSUP-4 and
MSUP-11 remain the only open items, both owner-accepted (2026-10-05,
`docs/KNOWN_LIMITATIONS.md`) and unchanged.

### Completion gate (pass 22)

| Check                                                                                  | Result                                                                                |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pinned version)                      | ✅ clean                                                                              |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version)              | ✅ clean                                                                              |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)           | ✅ clean                                                                              |
| `python3 scripts/validate_migrations.py --strict`                                      | ✅ 844 revisions, single head `e9cf8ab7e4e4`                                          |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                      | ✅ 344 routes, 0 errors, 0 warnings                                                   |
| `python3 scripts/generate_schema_docs.py --check`                                      | ✅ `DATABASE_SCHEMA.md` up to date                                                    |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"` | ✅ passed (see PR for exact count), 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                     | ✅ 0 errors                                                                           |
| `cd frontend && npm run lint`                                                          | ✅ 0 errors, 0 warnings                                                               |
| `npx vitest run src/modules/medical-supplies`                                          | ✅ passed (see PR for exact count)                                                    |

No source file was modified by this pass itself — a true re-verification
pass. The real delta since pass 21 (a dry-run-friendly `create_item` refactor,
a lot-recall locking fix, two unrelated scheduled tasks, and a three-file
table-reflow layout pass) was already merged to `main` by other, non-rotation
work and is reviewed clean above.

## Pass 21 (2026-11-21) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable. PR #4503 (Feature
22, Grants & fundraising, pass 15) had just merged (`fd8cc24c`); a fresh
`list_pull_requests` (state=open) found no `claude/security-review-` head
branch. Row 23 (Medical supplies) confirmed as the first `⬜` row in
`PROGRESS.md`'s rotation table on a freshly fetched `main`.

**Scope check — re-enumerated by AST, not diffed.** Walked every `@router.`
decorator in `medical_supplies.py` directly: **29 routes**, unchanged from
pass 20. All 29 individually confirmed to carry
`Depends(require_permission(...))` in their signature.

`git log c0baae03..main` (pass 20's own baseline) restricted to this
feature's own files and the shared service methods its router calls
(`medical_supplies.py`, `inventory_service.py`, `equipment_check_service.py`,
`models/inventory.py`, `schemas/inventory.py`, `schemas/equipment_check.py`,
`app/mcp/tools/medical_supplies.py`, `frontend/src/modules/medical-supplies/`,
`scheduled_tasks.py`) found zero changes to `medical_supplies.py`,
`app/mcp/tools/medical_supplies.py`, `models/inventory.py` or
`schemas/inventory.py` (confirmed by `git diff --stat`, no entry for any of
the four). The real delta is entirely in three other places, none of them
this feature's own backend surface:

- **`inventory_service.py` (+1 line, unrelated domain):** a printed
  shift-staffing plan's metadata gains `"logo": org.logo if org else None` —
  a different method entirely (the plan-printing helper, not any
  medical-supplies-domain method); read in full, no query, no new surface.
- **`equipment_check_service.py` (shared file; equipment-check _failure_
  alert recipients, not the medical-domain truck-stock methods this feature
  owns):** `226930a2`, "Alert the roles the panel shows when equipment-check
  alerts were never saved" (CLAUDE.md Pitfall #19/#29 — a config switch with
  no reader). Reads the stored `equipment_check_alerts` JSON through the new
  `EquipmentCheckAlertSettings.from_stored` (`schemas/organization.py:680`)
  instead of raw `dict.get()`, and resolves `notify_roles` through the new
  `app/services/position_recipients.current_holder_ids` helper instead of a
  hand-rolled `Role`/`user_positions` join. Read both in full: `from_stored`
  degrades any malformed stored value to the model's default rather than
  raising (matches Pitfall #19's "read free-form JSON defensively"), and
  `current_holder_ids` filters `Position.organization_id`,
  `User.organization_id`, `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` and
  `User.deleted_at.is_(None)` together (org-scoped and current-member-only,
  matching Pitfall #32). This is the equipment-check-failure notifier
  (belongs to Feature 14, already ✅), not `apparatus_expiring_stock` (the
  truck-stock method this feature's own `/expiring-stock` route reads) —
  `git show 226930a2` touches no method this router calls. Noted only
  because the file is shared; no finding against this feature.
- **`scheduled_tasks.py` (+411/−83 lines across the window):** `git diff`
  restricted to this file has zero lines matching `medical|suppl` — every
  hunk belongs to other domains (leave-request reminders, a running-header
  fix's unrelated test touch-ups, etc.). Confirmed by grep against the diff
  text itself, not by trusting the commit subjects.
- **Frontend (9 files, 802/−229 lines) — the forms-rollout pattern, batches
  19–20, already reviewed on four other modules:** `MedicalImportExportModal.tsx`,
  `MedicalItemLotsModal.tsx`, `MedicalSupplyItemPicker.tsx`,
  `ReceiveDeliveryModal.tsx`, `MedicalCategoriesPage.tsx` (plus their four
  test files) adopt `FormField`/`useFieldErrors`/`useDiscardGuard` and, on
  `MedicalItemLotsModal.tsx` and `MedicalCategoriesPage.tsx`, the new shared
  `saveExceptRefused`/`firstRefused` helper (`utils/saveExceptRefused.ts`,
  the owner's 2026-11-05 "save with an error" rule). Read every diff in
  full, not spot-checked:
  - **Create vs. update (Pitfall #1), re-confirmed at every call site:**
    `ReceiveDeliveryModal`'s delivery-entry create still omits blanks;
    `MedicalItemLotsModal.saveEdit`/`MedicalCategoriesPage.handleSubmit`'s
    update path still sends `blankToNull`/`numberOrNull` plus an explicit
    `null` for a cleared box, and the new partial-save retry
    (`saveExceptRefused`) **deletes** a refused field's key from the body
    rather than nulling it — read `saveExceptRefused.ts:54-60` directly: the
    `without()` helper does `delete body[key]`, which the backend's
    `exclude_unset`/`apply_updates` already reads as "leave this field
    alone" — the correct action for a field the _server_ refused, since
    nulling it would clear a value the server just said is invalid to
    change. Not a new write path; it is the same `PATCH`/`PUT` endpoint,
    retried once with a smaller body.
  - **No `window.confirm`/`alert`/`prompt`:** `MedicalItemLotsModal`'s new
    `cancelEdit` uses the existing `useConfirm()` (Pitfall #16); `grep -rn
"window\.\(confirm\|alert\|prompt\)("` over
    `frontend/src/modules/medical-supplies/`: 0 hits.
  - **No new request path or client-trusted field:** every new helper writes
    to the same service methods (`updateLot`, `updateCategory`,
    `importItemsCsv`) that existed before this pass; `MedicalSupplyItemPicker`'s
    added `controlProps` prop only spreads `FormField`'s `id`/`aria-*`/`required`
    plumbing onto the existing search input, not a new field.
  - Error text renders as plain React children throughout (JSX
    auto-escapes); no `dangerouslySetInnerHTML` introduced.

**Re-verified directly against current code, not re-cited from pass 20's
prose:**

- **Tenant isolation (§3):** `InventoryService.find_lots_by_number` and
  `get_expiring_lots`/`list_lots` (MSUP-4/MSUP-11, below) still filter
  `organization_id` directly; file byte-identical to pass 20.
- **CSV safety (§4):** all three CSV endpoints/template route still
  construct through `SafeCsvWriter`; file byte-identical to pass 20.
- **Recall routes, MCP tools:** `medical_supplies.py` and
  `app/mcp/tools/medical_supplies.py` are byte-identical to pass 20 — no
  re-reading needed beyond the AST route count above.
- **Frontend (HIPAA/PII, §5):** `UNCACHEABLE_PREFIXES` still excludes
  `/medical-screening/` and not `/medical-supplies/` — unchanged, still the
  correct split (department stock data here, not member PHI).

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact. MSUP-4 and
MSUP-11 remain the only open items, both owner-accepted (2026-10-05,
`docs/KNOWN_LIMITATIONS.md`) and unchanged at their current signatures
(`inventory_service.py:9820`-area, `:10412`-area — line numbers shift
slightly release to release as the file grows; not re-measured byte-exact
here since the file itself did not change in this window).

### Completion gate (pass 21)

| Check                                                                                  | Result                                                                    |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pinned version)                      | ✅ clean                                                                  |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version)              | ✅ clean — 3374 files unchanged                                           |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)           | ✅ clean                                                                  |
| `python3 scripts/validate_migrations.py --strict`                                      | ✅ 804 revisions, single head `3daf47506e9e` (unchanged)                  |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                      | ✅ 329 routes, 0 errors, 0 warnings (unchanged)                           |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"` | ✅ 216 passed, 1 pre-existing environment-only skip (`py_vapid`)          |
| `cd frontend && npm run typecheck`                                                     | ✅ 0 errors                                                               |
| `cd frontend && npm run lint`                                                          | ✅ 0 errors, 0 warnings                                                   |
| `npx vitest run src/modules/medical-supplies`                                          | ✅ 210 passed (10 files; up from pass 20's 196 — the forms-rollout tests) |

No source file was modified by this pass itself — a true re-verification
pass. The real delta since pass 20 (an unrelated plan-metadata field, the
equipment-check-alert-recipients fix belonging to a different, already-✅
feature, and the forms-rollout rewrite of five frontend files) was already
merged to `main` by other, non-rotation work and is reviewed clean above.

## Pass 20 (2026-11-11) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
remained unreachable (per the task brief). PR #4226 (Feature 22, Grants &
fundraising, pass 14) had just merged
(`43aec40f3b1db32507cf40b8ff00fbd0a27a29af`). A fresh `list_pull_requests`
(state=open) found 7 open PRs, none with a `claude/security-review-` head
branch, so this iteration starts the next feature rather than tending one.
Row 23 (Medical supplies) confirmed as the first `⬜` row in
`PROGRESS.md`'s rotation table on a freshly fetched `main` (carrying PR
#4226's merge).

**Scope check — re-enumerated by AST, not diffed.** Walked every
`@router.` decorator in `medical_supplies.py` with an AST script rather
than trusting pass 19's count: **29 routes**, unchanged. All 29 carry
`Depends(require_permission(...))` (29 `require_permission(` occurrences
for 29 decorators — `grep -c` agreement, as every prior pass).

`git log d3f04ebdc..origin/main` (pass 19's own merge, PR #3976) restricted
to this feature's own files and the shared service methods its router
calls (`medical_supplies.py`, `inventory_service.py`,
`equipment_check_service.py`, `models/inventory.py`, `schemas/inventory.py`,
`schemas/equipment_check.py`, `app/mcp/tools/medical_supplies.py`,
`frontend/src/modules/medical-supplies/`, `scheduled_tasks.py`) found real
delta, all from other rotation/owner-decision work rather than this
pass's own edits:

- **`medical_supplies.py` (+3 lines):** `list_medical_categories` now calls
  the new `InventoryService.flag_duplicate_category_names` before
  returning, stamping a `duplicate_name` bool (not a column — a
  type-checker-only attribute, confirmed in `models/inventory.py`'s
  `TYPE_CHECKING` block) on each category. Read in full:
  `flag_duplicate_category_names` (`inventory_service.py:1065-1100`
  area) counts every **active** category in the org by a
  `(name.casefold(), parent_id, medical-domain)` key and marks a category
  `duplicate_name=True` only when its own key's count exceeds 1 — filters
  `InventoryCategory.organization_id == str(organization_id)` directly, no
  cross-org read possible. Non-mutating (a GET-path read), so no new write
  surface.
- **`_assert_category_name_free` / category create+update (owner decision
  2026-11-01, refuse new duplicate category names):** new sibling-name
  check on `create_category` and `update_category`, under a per-department
  advisory lock (`lock_organization_scope(..., INVENTORY_CATEGORY_NAMES)`)
  taken before a **locking** sibling read (`.with_for_update()`) — the
  Pitfall #27 shape (lock before the snapshot-sensitive read), read
  directly rather than assumed from the docstring. Both the lock and the
  read are scoped to the caller's own `organization_id`; `update_category`
  only re-checks when the edit actually moves the category onto a new key
  (rename/reparent/domain-change/reactivation), not on every resend of an
  unchanged name — confirmed by re-reading the `moved` / `new_active`
  branch, not cited from the comment. Medical-category creation
  (`create_medical_category`, unchanged route) reaches this through the
  shared `InventoryService.create_category` it already called; no new
  route, no new permission shape.
- **Item date plausibility (`app/utils/item_dates.py`, new, owner
  decision 2026-11-01):** pure validation, no DB access — takes the
  caller's already-resolved `today` (`resolve_org_today`, org-scoped) and
  refuses an implausible purchase/warranty/inspection date or a
  warranty-before-purchase pair. Wired into `InventoryService.create_item`
  and `update_item`, both of which the medical item create/update routes
  call — re-read directly, not assumed: `create_item` checks every date in
  the payload, `update_item` checks only dates the update actually changes
  (against the stored other half of a pair), matching the module's own
  docstring. No tenant-isolation surface — it never queries the database.
- **Sighting trail (`app/services/inventory_sightings.py`, new; migration
  `d1165a97b48e`, owner decisions W44-2 / "Count it"):**
  `record_creation_sightings` is called from `InventoryService.create_item`,
  `create_items_bulk`-type bulk-create, and the CSV-import create path — all
  three reached by the medical item create/import routes. `add_sighting`
  takes `organization_id` from its caller (always the already-authenticated
  caller's own org at every call site checked) and writes a plain insert
  with no query of its own, so it carries no cross-org read risk; it does
  not check permissions itself (by design — "callers decide whether a
  sighting is recorded at all," per its own docstring), which is correct
  because every call site already sits behind the route's own
  `require_permission`. The migration (`d1165a97b48e`) widens an existing
  MySQL ENUM (two new values, `created`/`barcode_put_away`), is guarded on
  `_has_table()` per Pitfall #26, and is a non-narrowing change so Pitfall
  #35's "settle existing rows first" does not apply — widening an ENUM does
  not reject any value already stored.
- **`scheduled_tasks.py` (+382/-? lines, almost entirely other domains):**
  the only hunk touching anything this router reads is a flake8-only
  rewrite of `_stock_alert_audiences`/`_stock_alert_recipients`'s
  `User.is_active == True` to `.is_(True)` (shared with gear alerts) — no
  behavior change, confirmed by reading both functions end to end; neither
  gained or lost a filter. Every other hunk in this file (medical
  _screening_ expiry reminders, program milestones, fiscal-year/advance
  statement emails, QuickBooks sync, dues reminders, a call-type
  roll-up) belongs to other features and does not reference any
  medical-_supplies_ symbol (`grep -c medical_suppl` against the diff: 0).
- **Frontend — `MedicalItemFormModal.tsx` (+604/-?, forms review F-2/F-3/
  F-6, batch 16) and `MedicalCategoriesPage.tsx`/`MedicalSuppliesPage.tsx`
  (cosmetic — `btn-secondary`, `rwd-table-wide`, the new duplicate-name
  badge):** a server-error-on-field / discard-guard rewrite shared with
  Inventory, Apparatus, Facilities and the Store. Read in full for the two
  rules this checklist cares about:
  - **Create still uses `|| undefined`**, **update still uses
    `blankToNull`/`numberOrNull` plus an explicit `null`**, matching
    Pitfall #1 exactly as before — re-confirmed at the current line numbers,
    not cited from memory of pass-18/19's text.
  - **The new "single-save" partial-update retry** (on a 422 the update
    first tries whole, then strips exactly the fields the 422 named via
    `placeApiError` and resends) sends a request with those keys **omitted**,
    which the backend already reads as "leave this field alone"
    (`apply_updates`/`exclude_unset`) — this is Pitfall #1's own update
    semantics, applied by the retry rather than bypassing it. No new
    endpoint, no new permission; it is a client-side retry shape against the
    existing `PATCH /items/{item_id}`.
  - `useFieldErrors`/`placeApiError`/`FormField`/`useDiscardGuard` (shared
    hooks under `frontend/src/hooks/` and `components/ux/`, used by five+
    other modules) render error text as plain React children (JSX
    auto-escapes) and only ever display a 422's own `detail` array, which
    the backend already produces through `safe_error_detail`/Pydantic
    messages — no new raw-HTML or `dangerouslySetInnerHTML` sink.
  - `grep -rn "window\.\(confirm\|alert\|prompt\)("` over
    `frontend/src/modules/medical-supplies/`: 0 hits (unchanged).
- **`DuplicateCategoryNameBadge.tsx` (new, shared with Inventory's own
  category list):** a stateless, prop-less `<span>` — no injection surface.

No other commit in the window touches this feature's own files or the
service methods its router reaches.

**Re-verified directly against current code, not re-cited from pass 19's
prose:**

- **Tenant isolation (§3):** `InventoryService.find_lots_by_number` (backs
  `GET /lots/search`) still filters `InventoryLot.organization_id` and
  builds its pattern with `like_pattern(...)`/`escape=LIKE_ESCAPE_CHAR`;
  `get_expiring_lots`/`list_lots` (MSUP-4/MSUP-11, below) still filter
  `organization_id` directly, line numbers re-confirmed
  (`inventory_service.py:9820`, `:10412`).
- **CSV safety (§4):** all three CSV endpoints/template route still
  construct through `SafeCsvWriter` (`medical_supplies.py:1037, 1174,
1203`); no bare `csv.writer`/`csv.DictWriter` anywhere in the endpoint
  file.
- **Recall routes:** `GET /recalls`, `POST /recalls`,
  `POST /recalls/{recall_id}/lift` unchanged since pass 17 — same
  permissions, same `with_for_update()` locking, same migration.
- **MCP tools:** `app/mcp/tools/medical_supplies.py` has zero diff in this
  window (`git diff d3f04ebdc..origin/main` on that path is empty); all
  four tools remain read-only, gated and org-scoped.
- **Frontend (HIPAA/PII, §5):** `frontend/src/utils/apiCache.ts`'s
  `UNCACHEABLE_PREFIXES` still excludes `/medical-screening/` and not
  `/medical-supplies/` — unchanged, and still the correct split.

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact. MSUP-4
and MSUP-11 remain the only open items, both owner-accepted
(2026-10-05, `docs/KNOWN_LIMITATIONS.md`) and unchanged at their current
line numbers (`inventory_service.py:9820`, `:10412`).

### Completion gate (pass 20)

| Check                                                                                                | Result                                                                    |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pinned version)                                    | ✅ clean                                                                  |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version, via `python3.13 -m black`) | ✅ clean — 3106 files unchanged                                           |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)                         | ✅ clean                                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                    | ✅ 756 revisions, single head `8b1cf6f55425`                              |
| `python3 scripts/generate_schema_docs.py --check`                                                    | ✅ up to date                                                             |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                    | ✅ 305 routes, 0 errors, 0 warnings                                       |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"`               | ✅ 216 passed, 1 pre-existing skip (`pywebpush`/`py_vapid`, unrelated)    |
| `cd frontend && npm run typecheck`                                                                   | ✅ 0 errors                                                               |
| `cd frontend && npm run lint`                                                                        | ✅ 0 errors, 0 warnings                                                   |
| `npx vitest run src/modules/medical-supplies`                                                        | ✅ 196 passed (10 files; up from pass 19's 190 — new duplicate-name test) |

No source file was modified by this pass itself — a true re-verification
pass. The real delta since pass 19 (category-name dedup, item-date
plausibility, the sighting trail, and the forms-review form rewrite) was
already merged to `main` by other, non-rotation work and is reviewed clean
above.

## Pass 19 (2026-11-03) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (confirmed via
`ListAgents` — no reachable agents). `list_pull_requests` (state=open)
showed exactly one open PR with a `claude/security-review-` head branch:
PR #3962 (Feature 22, Grants & fundraising, pass 13). It carried the base
migration-fork CI red that landed on `main` between PRs #3965/#3966 (two
independent merge revisions each rejoining the same fork, stranding two
heads once `main`'s History-tables migration landed on top of one of
them) — not caused by that PR's own diff (two docs files). The fix,
PR #3967, had already merged by the time this iteration started (single
head `82944d255c0c`, confirmed by `validate_migrations.py --strict`
below); merging `main` into PR #3962 brought it back to a fully green,
`mergeable_state: clean` run across all 24 checks, so this iteration
merged it rather than opening a second tend cycle for a conflict that no
longer existed. Its own commit had already recorded row 22 ✅ and cleared
the Open PR note, so nothing further rides along here beyond that
already-committed state. Row 23 (Medical supplies) confirmed as the first
`⬜` row in `PROGRESS.md`'s rotation table on a freshly fetched `main`
(head `6b816dfb`, carrying PR #3962's merge).

**Scope check — re-enumerated by AST, not diffed.** **29 routes** in
`medical_supplies.py`, unchanged from pass 18's 29 (re-derived by walking
the module's route decorators directly; all 29 carry
`Depends(require_permission(...))`, individually confirmed by the same
walk rather than a regex count).

`git log 3ec282223..origin/main` (pass 18's own merge commit) restricted
to this feature's files (`medical_supplies.py`, `inventory_service.py`,
`equipment_check_service.py`, `models/inventory.py`, `schemas/inventory.py`,
`schemas/equipment_check.py`, `app/mcp/tools/medical_supplies.py`,
`frontend/src/modules/medical-supplies/`, `scheduled_tasks.py`) found
**six** non-merge commits, all outside this feature's own domain code —
`medical_supplies.py`, `models/inventory.py`, `schemas/inventory.py`,
`schemas/equipment_check.py`, `app/mcp/tools/medical_supplies.py` and the
frontend module itself carry **zero** changes in this window:

- `66d878e14` — moves `InventoryService.overdue_checkout_clause` from a
  `@staticmethod` to a module-level function in `inventory_service.py` (so
  a test that mocks the service class still exercises real SQL). The WHERE
  clause itself — `organization_id` filter plus the overdue predicate — is
  byte-identical before and after; purely a call-site refactor, re-read to
  confirm no clause changed.
- `7f0ef2c1d` — same file, adds `InventoryService.item_ids_in_low_stock_categories`
  for a dashboard-tile deep link (DASH-37). Filters `organization_id` and
  `active` directly (`inventory_service.py:5398-5428`) — correctly scoped —
  but wired only into `api/v1/endpoints/inventory.py`'s `low_stock_categories`
  query param (`grep -rn low_stock_categories backend/app/api/v1/endpoints/`:
  3 hits, all in `inventory.py`, 0 in `medical_supplies.py`). That endpoint
  belongs to Feature 11 (Inventory, already ✅), not this feature; noted here
  only because it shares `InventoryService`, and because `medical_supplies.py`
  does not call it, this feature's own surface is unaffected.
- `540fabea7` (CRON-41, app-review) — `run_inventory_overdue_alerts` in
  `scheduled_tasks.py` now dedupes its "Overdue Equipment" email via a
  `NotificationLog` sent-log keyed on the department's calendar day, instead
  of resending on every scheduler restart. This task emails members holding
  _any_ overdue `CheckOutRecord`, which includes medical-item checkouts
  (`assign_item_to_user`/`checkout_item`, MSUP-23 pass 9) alongside gear —
  read in full: the dedup query (`_members_emailed_since`) filters
  `NotificationLog.organization_id`, and the record-after-send ordering
  matches Pitfall #36 (at-least-once; a duplicate reminder is a nuisance,
  not a correctness defect). The commit's own message records the
  "low-stock, supply-expiry … digests have the same gap" as a separate,
  already-tracked open item (CRON-42) under the scheduled-tasks feature's
  own prefix, not this one — confirmed no medical-expiry-digest code is
  touched by this diff (`git show 540fabea7 -- backend/app/services/scheduled_tasks.py`
  has zero lines matching `medical|expir|supply`).
- `c45f5d8b5` (evaluations email notices) and `4cb2afc77` (Zeffy donations
  integration, Feature 22's own pass-13 delta, already reviewed) — both
  touch `scheduled_tasks.py` for unrelated domains (shift evaluations,
  fundraising payments); neither diff mentions a medical-supplies symbol.

No other commit in range touches any of this feature's files. This is a
true near-zero-delta pass on the medical-supplies domain itself — the one
item worth recording (`item_ids_in_low_stock_categories`) belongs to a
different, already-reviewed feature and isn't reachable from this one.

**Re-verified directly against current code, not re-cited from pass 18's
prose:**

- **Tenant isolation (§3):** `InventoryService.find_lots_by_number` (backs
  `GET /lots/search`) still filters `InventoryLot.organization_id` and still
  builds its pattern with `like_pattern(...)`/`escape=LIKE_ESCAPE_CHAR` — file
  unchanged since pass 3.
- **CSV safety (§4):** all three CSV endpoints still construct
  `SafeCsvWriter(...)` — file unchanged since pass 17.
- **Recall routes:** `GET /recalls`, `POST /recalls`,
  `POST /recalls/{recall_id}/lift` unchanged since pass 17 — same
  permissions, same `with_for_update()` locking, same migration.
- **MCP tools:** all four tools in `app/mcp/tools/medical_supplies.py`
  unchanged, still read-only, still gated and org-scoped.
- **Frontend (HIPAA/PII, §5):** `frontend/src/utils/apiCache.ts`'s
  `UNCACHEABLE_PREFIXES` still excludes `/medical-screening/` and not
  `/medical-supplies/` — unchanged, and still the correct split (department
  stock data here vs. member PHI there). `grep -rn "window\.\(confirm\|alert\|prompt\)("`
  over `frontend/src/modules/medical-supplies/`: 0 hits.

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact (no code
changed in the domain's own files). MSUP-4 and MSUP-11 remain the only open
items, both owner-accepted (2026-10-05, `docs/KNOWN_LIMITATIONS.md`) and
unchanged at their current signatures.

### Completion gate (pass 19)

| Check                                                                                  | Result                                                                 |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                          | ✅ clean                                                               |
| `black --check app/ tests/ alembic/`                                                   | ✅ clean — 2865 files unchanged                                        |
| `isort --check-only app/ tests/ alembic/`                                              | ✅ clean                                                               |
| `python3 scripts/validate_migrations.py --strict`                                      | ✅ 709 revisions, single head `82944d255c0c`                           |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"` | ✅ 216 passed, 1 pre-existing skip (`pywebpush`/`py_vapid`, unrelated) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                      | ✅ 298 routes, 0 errors, 0 warnings                                    |
| `cd frontend && npm run typecheck`                                                     | ✅ 0 errors                                                            |
| `cd frontend && npm run lint`                                                          | ✅ 0 errors, 0 warnings                                                |
| `npx vitest run src/modules/medical-supplies`                                          | ✅ 190 passed (10 files)                                               |

## Pass 18 (2026-10-30) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (confirmed via
`ListAgents`). `search_pull_requests` (`is:open head:claude/security-review-`)
returned 0 results — no security-review PR was open. PR #3847 (Feature 22,
Grants & fundraising, pass 12) had merged since the prior iteration; its own
commit already recorded row 22 and cleared the Open PR note, so nothing rides
along here beyond that already-committed state. Row 23 (Medical supplies)
confirmed as the first `⬜` row in `PROGRESS.md`'s rotation table on a freshly
fetched `main` (head `f16fd9cb`).

**Scope check — re-enumerated by AST, not diffed.** **29 routes** in
`medical_supplies.py`, unchanged from pass 17's 29 (full list re-derived by
walking the module's route decorators, not read off the prior pass's table).
All 29 carry `Depends(require_permission(...))` — 29 occurrences for 29
decorators, each checked individually against its handler's sensitivity
(view-permission gates on every read route, manage-permission gates on every
write route and both CSV exports — `export_medical_items_csv` and
`export_medical_lots_csv` require `inventory.manage_medical`/`inventory.manage`,
not merely `.view`, matching the rest of this router's convention).

`git log 69963418..origin/main` (pass 17's own merge commit) restricted to
this feature's files (`medical_supplies.py`, `inventory_service.py`,
`equipment_check_service.py`, `models/inventory.py`, `schemas/inventory.py`,
`schemas/equipment_check.py`, `app/mcp/tools/medical_supplies.py`,
`frontend/src/modules/medical-supplies/`, `scheduled_tasks.py`) found **two**
non-merge commits touching any of those paths, both outside this feature's own
domain logic:

- `b48d63f2` ("Encrypt email columns and add fingerprint columns to the
  models") — widens `InventoryVendorContact.email` from `String(255)` to
  `EncryptedText`, part of a repo-wide email-encryption-at-rest sweep. Vendor
  contacts are shared between the medical and gear sides of inventory; the
  column already sat beside an `EncryptedText` `phone` column, so this is a
  deliberate narrowing (less exposure, not more) and not specific to the
  medical-supplies domain. Re-verified: `InventoryVendorContact` carries no
  `organization_id` of its own and is reached only through an
  already-org-scoped `InventoryItem`/vendor lookup, unchanged by this edit.
- `b4d9388a` ("Cap the refusals that join a list from data") — in
  `equipment_check_service.py` (shared with gear equipment checks), replaces
  two f-string `ValueError` messages that joined an unbounded,
  client-influenced id list (`', '.join(sorted(unknown))`) with
  `list_within_detail_limit(...)`, which truncates and appends "and N more".
  This is itself a checklist §5 ("error responses… no SQL, paths, or
  tracebacks") hardening applied by another pass, already landed and tested;
  re-confirmed here only because the file is shared with this feature's own
  `apparatus_expiring_stock`/recall-lookup code, which this commit does not
  touch (`git show b4d9388a` — a 6-line, 2-hunk diff, both hunks inside
  `_validate_submitted_items`, unrelated to the medical-supplies-domain
  methods this review covers).

No other commit in range touches any of this feature's files. This is a true
zero-delta pass on the medical-supplies domain itself.

**Re-verified directly against current code, not re-cited from pass 17's
prose:**

- **Tenant isolation (§3):** `InventoryService.find_lots_by_number` (backs
  `GET /lots/search`) filters `InventoryLot.organization_id == organization_id`
  directly and builds its `ilike` pattern with
  `like_pattern(needle), escape=LIKE_ESCAPE_CHAR` — re-read at
  `inventory_service.py:10092-10135`, unchanged since pass 3.
- **CSV safety (§4):** all three CSV endpoints (`/items/export`, `/lots/export`,
  and the import-template download) still construct their writer via
  `SafeCsvWriter(buffer)`/`SafeCsvWriter(output)` (`medical_supplies.py:1034,
1171, 1200`) — no bare `csv.writer` introduced.
- **Recall routes (pass 17's own addition):** `GET /recalls`, `POST /recalls`,
  `POST /recalls/{recall_id}/lift` unchanged since pass 17 — same permissions,
  same row-locking (`with_for_update()`) ahead of the duplicate-active-recall
  and already-lifted checks, same migration (`3d67883cd461`, `_has_table()`
  guarded, `SET NULL` columns `nullable=True`). No new commit touches
  `inventory_lot_recalls` or its service methods in this window.
- **MCP tools (`app/mcp/tools/medical_supplies.py`):** no commits in range;
  re-read in full regardless — all four tools (`get_medical_supply_summary`,
  `list_medical_supply_items`, `list_low_stock_medical_supplies`,
  `list_expiring_medical_lots`) are read-only, gated on
  `VIEW_PERMISSIONS = ("inventory.view_medical", "inventory.view")`, and every
  query is scoped by `org_uuid(principal)`/`principal.organization_id` and
  pinned to `MEDICAL_ITEM_TYPES` — a reorder/mutation tool does not exist for
  this domain, matching the module docstring's stated design ("Read-only — a
  reorder request for a medical item is refused whatever the switch says").
- **Frontend (HIPAA/PII, §5):** `medicalSuppliesService.ts`'s own header
  comment states, and `frontend/src/utils/apiCache.ts`'s `UNCACHEABLE_PREFIXES`
  confirms, that `/medical-supplies/` is deliberately **not** excluded from
  caching — this endpoint carries department stock data (item names, lot
  numbers, quantities), not member PHI; the similarly-named
  `/medical-screening/` (a different feature, Feature 14) remains excluded.
  Re-confirmed by reading both files directly, not assumed from the comment
  alone. `MedicalSuppliesPage.tsx` uses `useConfirm()` (Pitfall #16), not
  `window.confirm`/`window.prompt` — `grep -rn "window\.\(confirm\|alert\|prompt\)("`
  over `frontend/src/modules/medical-supplies/`: 0 hits.

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact (no code
changed in the domain's own files). MSUP-4 and MSUP-11 (no row cap on
`get_expiring_lots`/`list_lots`) remain the only open items, both
owner-accepted (2026-10-05, `docs/KNOWN_LIMITATIONS.md`) and unchanged at
their current signatures.

### Completion gate (pass 18)

| Check                                                                                  | Result                                                                 |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pinned version)                      | ✅ clean                                                               |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pinned version)              | ✅ clean — 2743 files unchanged                                        |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pinned version)           | ✅ clean                                                               |
| `python3 scripts/validate_migrations.py --strict`                                      | ✅ 678 revisions, single head `f90b1124e6f4`                           |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"` | ✅ 216 passed, 1 pre-existing skip (`pywebpush`/`py_vapid`, unrelated) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                      | ✅ 280 routes, 0 errors, 0 warnings                                    |
| `cd frontend && npm run typecheck`                                                     | ✅ 0 errors                                                            |
| `cd frontend && npm run lint`                                                          | ✅ 0 errors, 0 warnings                                                |
| `npx vitest run src/modules/medical-supplies`                                          | ✅ 190 passed (10 files)                                               |

## Pass 17 (2026-10-27) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (confirmed via
`ListAgents`, no reachable agents). No security-review PR was open —
confirmed via `search_pull_requests`, 0 matching results, after PR #3765
(Feature 22, Grants & fundraising, pass 11) merged. Row 23 (Medical
supplies) confirmed as the first ⬜ row in `PROGRESS.md`'s rotation table on
a freshly fetched `main` (head `fdfa0d83`).

**Scope check — re-enumerated by AST, not diffed.** **29 routes**, up from
pass 16's 26. `git log c1fc4894..origin/main` (pass 16's own merge)
restricted to this feature's paths
(`medical_supplies.py`, `inventory_service.py`,
`equipment_check_service.py`, `app/mcp/tools/medical_supplies.py`,
`frontend/src/modules/medical-supplies/`, `scheduled_tasks.py`) found nine
commits; seven are other features' own work that merely touch a shared
file (compliance report retry/idempotency in `scheduled_tasks.py`, an EVOC
delete-message wording fix and a bulk-checklist-item `MissingGreenlet` fix
in `equipment_check_service.py`, the Member ID Cards admin page's
`scheduled_tasks.py` purge job) — each confirmed to touch no
medical-supplies-domain code by reading its diff. The real delta is two
commits, already flagged as unreviewed by pass 16 (which found PR #3627
open, not yet merged, and noted it for whichever pass picked the rotation
up after it landed):

- `4808afbd` — **lot recalls** (merged PR #3627): a recall names a supply
  and a lot number; while active, the units stop counting as stock
  (`InventoryService._usable_lot`, backing on-hand totals, Low stock,
  reorder, issuing and the on-hand sort), can't be swapped onto a truck,
  and are listed first on the Expiring tab whatever their date. Three new
  routes, a new table (`inventory_lot_recalls`, migration `3d67883cd461`),
  and a lookup/panel on the frontend.
- `15285883` — a frontend-only fix: the Recalls panel now checks the
  response is a list before mapping it, so an unexpected shape shows its
  own error instead of taking the page down through the ErrorBoundary.
  No backend change; reviewed for completeness, not a security finding.

**The three new routes, read end to end:**

- `GET /recalls` (`inventory.view_medical`/`inventory.view`),
  `POST /recalls` (`inventory.manage_medical`/`inventory.manage`),
  `POST /recalls/{recall_id}/lift` (same manage permissions) —
  domain-first, matching every other route on this router.
- **Tenant isolation (§3):** every query service-side filters
  `organization_id` directly —
  `InventoryService.record_lot_recall`/`lift_lot_recall`/`list_lot_recalls`/
  `recalled_lot_keys`/`get_recalled_shelf_lots` all take and apply it.
  `record_medical_lot_recall` calls `_require_medical_item` (404, not 403,
  on a cross-org or cross-domain id — matches this router's existing
  convention) before recording. `lift_medical_lot_recall` resolves the
  target through `_recall_responses`, which is itself domain-scoped via
  `list_lot_recalls`'s `item_types` filter, so a gear recall or another
  org's recall reads as absent (404) to a medical-only officer — re-read
  directly, not assumed.
- **Capacity/race (Pitfall #27):** `record_lot_recall` locks the supply row
  (`with_for_update()`) before its duplicate-active-recall check, so two
  officers recording the same lot at once cannot both pass it and leave
  two active rows. `lift_lot_recall` locks the recall row itself before
  checking `lifted_at`, for the same reason (two lifts racing would
  otherwise both "win" and the second's note would silently overwrite the
  first's). Both re-read directly from the current code, not cited from
  the PR body.
- **Migration (Pitfall #2, #26):** `3d67883cd461` — the two
  `ondelete="SET NULL"` columns (`recalled_by`, `lifted_by`) are
  `nullable=True`; the two `ondelete="CASCADE"` columns are
  `nullable=False`, correctly. Guarded with `_has_table()` so a database
  `create_all` already built (the model declares the same table) is a
  no-op — Pitfall #26's shape, confirmed by reading the guard, not assumed
  from the docstring's claim.
- **Validation/abuse resistance (§4, §6):** `LotRecallCreate.lot_number`
  (1–100 chars, blank rejected by a `field_validator`) and `.reason`
  (≤1000 chars, optional); `LotRecallLift.note` (1–1000 chars, blank
  rejected). No unbounded free-text field reaches the database untrimmed.
- **Frontend (Pitfall #1, #16):** `recordRecall` sends
  `reason: reason || undefined` on a **create** payload — the correct
  operator for this side (Pitfall #1 distinguishes create from update; this
  is a create). Both the recall and lift actions go through `PromptDialog`
  (Pitfall #16), not `window.confirm`/`window.prompt`. Lot numbers and
  reasons render as plain React text (no `dangerouslySetInnerHTML`), so no
  new XSS surface.
- **Audit logging:** both mutations call `log_audit_event` with
  `medical_lot_recalled` / `medical_lot_recall_lifted`, recording the
  recall id, item id, lot number and reason/note — these are structured
  audit-log rows (not a `logger.info` text line), so Pitfall #33's
  format-string hazard does not apply, and the content is operational
  (a lot number, a stated reason) rather than PHI.
- **Shared read path (`EquipmentCheckService.apparatus_expiring_stock`'s
  `include_recalled` branch):** `recalled_lot_keys` is itself org-scoped
  (filters `InventoryLotRecall.organization_id`), and the truck-side
  "is this unit recalled" check in `_recall_responses` keys off
  `(inventory_item_id, lot_number_key)` pairs drawn from that org-scoped
  set — re-read directly in `equipment_check_service.py:4459-4461` and
  `medical_supplies.py:2442-2446`.

**Re-verified directly, not re-cited from pass 16's prose:** all 29 routes
carry `Depends(require_permission(...))` (29 `require_permission(`
occurrences for 29 decorators); `SafeCsvWriter` still backs both CSV
exports, untouched by this delta; MSUP-4 and MSUP-11 (no row cap on
`get_expiring_lots`/`list_lots`, owner-accepted in
`docs/KNOWN_LIMITATIONS.md`) re-checked at their current signatures —
unchanged, still open, still owner-accepted; no new seeded grant, no new
JSON column, no SMS path added by this delta.

**0 new findings.** MSUP-1 through MSUP-27 all re-verified intact. MSUP-4
and MSUP-11 remain the only open, flagged items.

### Completion gate (pass 17)

| Check                                                                                  | Result                                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                          | ✅ clean                                                                                                                                                                |
| `black --check app/ tests/ alembic/`                                                   | ✅ clean — 2695 files unchanged                                                                                                                                         |
| `isort --check-only app/ tests/ alembic/`                                              | ✅ clean                                                                                                                                                                |
| `python3 scripts/validate_migrations.py --strict`                                      | ✅ 663 revisions, single head `c616fa1bd492`                                                                                                                            |
| `python3.13 -m pytest tests/ -q -k "medical_supplies or medical_supply or lot_recall"` | ✅ 215 passed, 1 pre-existing skip (`pywebpush`/`py_vapid`, unrelated)                                                                                                  |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                      | ✅ 279 routes, 0 errors, 0 warnings                                                                                                                                     |
| `cd frontend && npm run typecheck`                                                     | ✅ 0 errors (after `npm ci` from the repo root — sandbox `node_modules` predated the `@simplewebauthn/browser` passkeys dependency; environment gap, not a code defect) |
| `cd frontend && npm run lint`                                                          | ✅ 0 errors, 0 warnings                                                                                                                                                 |
| `npx vitest run src/modules/medical-supplies`                                          | ✅ 190 passed (10 files)                                                                                                                                                |

## Pass 16 (2026-10-24) — 0 fixed, 0 new findings

**Watchdog run.** `search_pull_requests` (`head:claude/security-review-`)
returned no open PR before this pass began; row 23 (MSUP) was confirmed as
the first ⬜ row in `docs/security-review/PROGRESS.md`'s rotation table on a
freshly fetched `main` (head `dbf2d64b`, carrying PR #3633's merge, Feature
22 Grants & fundraising pass 10).

**Scope check — re-enumerated by AST, not diffed.** Walked every
`@router.` decorator in `medical_supplies.py` directly rather than trusting
the previous pass's count (per this skill's "re-enumerate every pass" rule):
**26 routes**, up from pass 15's 25. Diffing the two function-name sets
(pass 15's commit `dce89db1` vs. current) shows exactly one addition —
`search_medical_lots` (`GET /lots/search`) — and no removal.

`git log dce89db1..origin/main` restricted to this feature's own paths
(`backend/app/api/v1/endpoints/medical_supplies.py`,
`backend/app/mcp/tools/medical_supplies.py`,
`frontend/src/modules/medical-supplies/`, plus the shared
`inventory_service.py` / `equipment_check_service.py` methods the router
calls, and `scheduled_tasks.py`'s medical-supply alert email) found six
substantive commits since pass 15, all reviewed in full below:

- `c75e0cea` — **the lot recall lookup**, `GET /lots/search`
  (`inventory.view_medical`/`inventory.view`; `lot_number` query param,
  `min_length=2`). Added `InventoryService.find_lots_by_number` (shelf half)
  and `EquipmentCheckService.apparatus_expiring_stock`'s new `lot_number`
  filter (truck half).
- `6b952406` — truck rows in the Expiring tab and the lookup gain a
  "Swap or restock" link to Inventory's own apparatus-inventory page;
  display-only, no new backend surface.
- `048d189b` — a Low stock tab, reusing the existing `low_stock` filter;
  the daily low-stock email links medical rows to `?tab=low`. No new route.
- `54a04340`, `4e1ff7ac` — sort-by-next-expiry on the items list/export,
  an uncounted-positions filter/count, and truck lots added to the lot
  export and the look-ahead window widened to 30/60/90 days. No new route;
  extends `get_items_page`'s existing `sort_values` mechanism and the two
  CSV exports.
- `b3e72495` — the weekly "Supplies to Replace" email gains a
  "Not yet counted on apparatus" table via the new
  `EquipmentCheckService.uncounted_supply_positions`.

Confirmed empty beyond that: no commits since `dce89db1` touch
`app/mcp/tools/medical_supplies.py` specifically (the one hit in the path
list, `de919551`, is a merge commit with no content change on that file —
checked via `git show --stat`).

**The one new route, read end to end:**

- `search_medical_lots` (`medical_supplies.py:2304-2351`) carries
  `require_permission("inventory.view_medical", "inventory.view")`, matching
  every other read route on this router. The caller's `lot_number` is
  stripped and re-checked for `len < 2` server-side (the `Query(...,
min_length=2)` constraint is additionally enforced in code, not trusted to
  FastAPI validation alone).
- **Injection (§4):** `InventoryService.find_lots_by_number`
  (`inventory_service.py:9846-9888`) builds its `ilike` with
  `like_pattern(needle)` and `escape=LIKE_ESCAPE_CHAR` — Pitfall #25
  respected. `EquipmentCheckService.apparatus_expiring_stock`'s new
  `lot_number` branch (`equipment_check_service.py:4382-4399`) does the
  same, on both halves of its `or_()` (the position's own `lot_number` and
  the `CheckItemDeployedLot` subquery), and additionally re-checks the match
  in Python (`_wanted`'s `needle in str(number).casefold()`) before a row is
  emitted — the "matched_field" corollary the tenancy rule calls for,
  applied even though the SQL side is already escaped.
- **Tenant isolation (§3):** `find_lots_by_number` filters
  `InventoryLot.organization_id == organization_id` directly.
  `apparatus_expiring_stock`'s position query filters
  `EquipmentCheckTemplate.organization_id` and `InventoryItem.organization_id`
  in its `position_filters` list (unchanged by this delta — the new filter
  only appends to that list, it does not replace it), and the
  `CheckItemDeployedLot` subquery the lot-number branch adds filters
  `CheckItemDeployedLot.organization_id == organization_id` on its own,
  rather than relying on the outer query's scope — re-read directly, not
  assumed. Both halves are also domain-pinned: the route passes
  `MEDICAL_ITEM_TYPES` through to each, so a gear officer's recall lookup
  (if they also held `inventory.view`) still could not surface a medical
  item through this path, and vice versa.
- **Abuse resistance (§6):** no new unbounded surface — `find_lots_by_number`
  has no `limit`, but a lot number is typed by a human (≥2 chars) and the
  practical result size is bounded by how many lots a department holds for
  one number; not treated as a new instance of MSUP-4/MSUP-11 (those are
  about unfiltered "list everything" routes with no search term at all).
- **Data exposure (§5):** the row shape (`MedicalExpiringStockRow`) is the
  same one `/expiring-stock` already returns — department stock locations
  and lot numbers, not PII/PHI — so no new `UNCACHEABLE_PREFIXES` need and
  none of this module's routes are listed there today, consistent with
  every prior pass.

**The email delta (`b3e72495`), checked for notification-channel and
escaping rules:** the new "Not yet counted" section renders through
`_html.escape()` on both the item name+size string and each path segment
before joining with a literal `&rsaquo;` entity — no raw interpolation.
`unseen = uncounted if DOMAIN_MEDICAL in domains else []` gates the section
to medical-domain recipients only, matching the existing split this doc's
pass 15 re-confirmed. Email-only, no SMS path added — Pitfall #18 unaffected.
(Noted, not a security finding: a department whose _only_ outstanding item
is uncounted positions does not get this week's email at all, because the
function's early-return guard (`if not emails or (not deployed and not
rows): continue`) does not consider `uncounted`. That is a product/completeness
question for `docs/app-review/`, not a vulnerability — raised here only so it
is not lost.)

**Re-verified directly, not re-cited from pass 15's prose:**

- All 26 routes carry `Depends(require_permission(...))`, confirmed by an
  AST walk cross-referencing decorator count against `require_permission(`
  occurrences per function (26/26), domain-first throughout.
- `get_items_page`'s `sort_by` stays allowlisted
  (`InventoryService._SORTABLE_COLUMNS`, `inventory_service.py:2193-2201`);
  an unrecognized key (including anything the new `next_expiry` sort-values
  path or the CSV export's `sort_by` query param could pass) falls through
  `_sort_expression` to a name-sort rather than reaching an unvalidated
  column — no SQL-injection or arbitrary-column-read surface was opened by
  the new sort/export options.
- Both CSV export routes (`items/export`, `lots/export`) still build through
  `SafeCsvWriter`, including the newly appended "On Apparatus", "Uncounted
  Positions", "Next Expiry"/"Next Expiry Where" and "Kept on Apparatus Only"
  columns — no bare `csv.writer` introduced.
- MSUP-4 (`InventoryService.get_expiring_lots`, no row cap — now at
  `inventory_service.py:9891-9897`) and MSUP-11 (`InventoryService.list_lots`,
  no row cap — now at `inventory_service.py:9305-9318`) re-checked at their
  current signatures: still open, unchanged, still owner-accepted
  (`docs/KNOWN_LIMITATIONS.md`, 2026-10-05). Line numbers moved only because
  the file grew; neither method gained a `limit`/pagination parameter.
- No new `ondelete="SET NULL"` column, no new JSON column, no new seeded
  grant touching this feature. `inventory_lot_recalls` (a new table) belongs
  to **PR #3627**, "Medical supplies: record lot recalls" — **open, not
  merged**, `mergeable_state: clean` as of this check — so it is not yet
  part of `main` and out of scope for this pass; flagged below as a note
  for whichever pass picks the rotation up after it lands, since it adds
  three new write/read routes (`GET /recalls`, `POST /recalls`,
  `POST /recalls/{id}/lift`) this findings file has not yet reviewed.

**0 new findings.** No source file was modified by this pass — the full
delta since pass 15 was already merged to `main` by other, non-rotation
work and is reviewed clean above. MSUP-4 and MSUP-11 remain the only open,
flagged items; MSUP-1 through MSUP-27 all re-verified intact.

### Completion gate (pass 16)

| Check                                                      | Result                                                                                                                |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                              | ✅ clean                                                                                                              |
| `black --check app/ tests/ alembic/`                       | ✅ clean — 2606 files unchanged                                                                                       |
| `isort --check-only app/ tests/ alembic/`                  | ✅ clean                                                                                                              |
| `python3 scripts/validate_migrations.py --strict`          | ✅ 649 revisions, single head `a0195b397bf3`                                                                          |
| `pytest tests/ -q -k "medical_supplies or medical_supply"` | ✅ 203 passed, 1 pre-existing skip (unrelated)                                                                        |
| `cd frontend && npm run typecheck`                         | ✅ 0 errors (after `npm ci` from repo root — this sandbox's `node_modules/` was empty; no `package-lock.json` change) |
| `cd frontend && npm run lint`                              | ✅ (see PR body)                                                                                                      |

## Pass 15 (2026-10-20) — 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup.** Re-checked `search_pull_requests`
(`head:claude/security-review-`) immediately before starting: no open
security-review PR existed. Confirmed row 23 (MSUP) was the first ⬜ row in
`docs/security-review/PROGRESS.md`'s rotation table.

**Scope check.** `git log dfa2d748..origin/main` restricted to this feature's
own files (`backend/app/api/v1/endpoints/medical_supplies.py`,
`backend/app/mcp/tools/medical_supplies.py`,
`frontend/src/modules/medical-supplies/`, plus the shared
`inventory_service.py`/`equipment_check_service.py` methods this router
calls) found one substantive commit since pass 14: `dce89db1`, "Medical
Supplies: truck stock in Next expiry, apparatus-only in CSV, old lots left
out" (merged via PR #3356, landed after pass 14 closed). Read in full,
diff and resulting code:

- **Next expiry now counts the trucks.** `_soonest_aboard` /
  `_set_next_expiry` (`medical_supplies.py:521-566`) take the soonest of the
  shelf (`next_lot_expirations`) and the apparatus
  (`EquipmentCheckService.apparatus_expiring_stock`, now accepting
  `item_ids` and an open `days_ahead=None` window) and report
  `next_expiration_location` / `next_expiration_where`.
  `apparatus_expiring_stock` keeps its existing
  `EquipmentCheckTemplate.organization_id == organization_id` /
  `InventoryItem.organization_id == organization_id` filters
  (`equipment_check_service.py:4113-4150`) — the new `item_ids` filter is
  additive, not a replacement, so org scoping is unchanged.
- **CSV gains "Kept on Apparatus Only".** Export writes Yes/No
  (`_medical_export_row`); the template offers the column; the import
  (`_parse_medical_extras`) accepts Yes/No/Y/N/True/False/1/0 and **refuses**
  any other value rather than defaulting to No — consistent with the
  existing refuse-don't-guess pattern on this same parser's other fields.
  An apparatus-only row is correctly blocked from also carrying lot columns,
  and a lot row cannot name a supply already marked apparatus-only
  (`item_ids_kept_in_stock`, itself org- and domain-scoped at
  `inventory_service.py:9687-9704`).
- **Old shelf lots of an apparatus-only supply are excluded** from the
  expiring list, the tiles and Next expiry via the new
  `InventoryService._shelf_lots_count` filter
  (`inventory_service.py:2156-2172`), applied in both `get_expiring_lots`
  and `next_lot_expirations`. The filter's own subquery
  (`_category_ids_of_type`) is independently org-scoped
  (`InventoryCategory.organization_id == str(organization_id)`) rather than
  relying on the outer query alone — re-read directly per Pitfall #14's
  "resolve through an org-scoped parent" shape, not assumed from the
  docstring.
- No schema or migration change (`InventoryItem.apparatus_only` and
  `also_called` predate this commit); `InventoryItemResponse` gained two new
  `Optional` fields (`next_expiration_location: Literal["shelf",
"apparatus"] | None`, `next_expiration_where: str | None`), both
  transient/computed, never persisted, so no Pitfall #12 JSON-mutation
  concern and no new PII/PHI exposure (department stock locations, not
  member data).
- Frontend side (`MedicalSuppliesPage.tsx`, `MedicalImportExportModal.tsx`,
  `eventServices.ts`'s shared `InventoryItem` type) is additive display of
  the two new fields through JSX (auto-escaped) and copy-only changes; no
  new form field, so no `||`/`??` coercion surface was added.

**Re-verified against all seven CHECKLIST.md dimensions on the full current
file** (not just the delta), reading `medical_supplies.py` end to end
(2190 lines) plus its service-layer call targets:

- **Authentication/authorization:** all 25 routes still carry
  `Depends(require_permission(...))`, domain-first
  (`inventory.manage_medical`/`inventory.view_medical` OR'd against the
  broad `inventory.manage`/`inventory.view`) — re-counted by direct read,
  matching pass 14's count.
- **Tenant isolation (XC-3):** every by-id route resolves its target through
  `_require_medical_item`/`_require_medical_category`/`lot_in_domain` before
  acting, and the mutating service calls repeat the domain/org check under
  the row's own lock via `required_item_types=MEDICAL_ITEM_TYPES`
  (`update_item`, `retire_item`, `update_lot`, `add_lot`, `add_lots_bulk`,
  `delete_lot`) — the MSUP-25 pattern, still intact.
- **XC-1:** `move_items_to`, CSV-imported category/vendor names, and
  `receive_medical_delivery`'s bulk item-id list are all validated in-org/
  in-domain before any write (`items_in_domain` checked once for the whole
  delivery before the loop, matching the capacity-locking rule's "lock once,
  not per row" shape for abuse resistance, not a literal capacity cap here).
- **Injection:** no raw `csv.writer` (`SafeCsvWriter` throughout); no new
  `.like()`/`.ilike()` call site introduced by the delta; the general
  `get_items` search path remains the one already covered by
  `tests/test_like_escaping.py`'s repo-wide sweep.
- **Abuse resistance:** no new unbounded list surface — the one unbounded
  pattern touched by this delta (`get_expiring_lots`) is the pre-existing,
  already-flagged MSUP-4, not a new instance.
- **Notifications (Pitfall #18):** confirmed the low-stock alert
  (`scheduled_tasks.py::run_inventory_low_stock_alerts`,
  `_stock_alert_audiences`) remains email-only, with no SMS path anywhere
  in `inventory_service.py`/`medical_supplies.py`, and correctly splits
  recipients by domain (`DOMAIN_GEAR`/`DOMAIN_MEDICAL`, resolved from each
  user's own permissions, org-scoped) so a medical-only officer's email
  never carries gear rows and vice versa — unchanged by this pass's delta,
  re-read directly to confirm it still holds.
- **Date handling:** `expiration_date`/`received_date` stay plain `date`
  columns (no time component, correctly) and every "today" comparison goes
  through `resolve_org_today()` (the department's timezone), including the
  new truck-stock comparisons — no raw `date.today()` introduced.

**0 new findings.** MSUP-4 (`get_expiring_lots`, no row cap,
`inventory_service.py:9439-9478`) and MSUP-11 (`list_lots`, no row cap,
`inventory_service.py:8977-8990`) re-checked at their current line numbers
and remain open, unchanged — both are owner-accepted (2026-10-05, see
`docs/KNOWN_LIMITATIONS.md`), not re-opened for a fix here. No stale-finding
corrections needed this pass — MSUP-15's pass-14 correction still holds on
re-read.

### Completion gate (pass 15)

| Check                                                      | Result                                       |
| ---------------------------------------------------------- | -------------------------------------------- |
| `flake8 app/ tests/ alembic/`                              | ✅ clean                                     |
| `black --check app/ tests/ alembic/`                       | ✅ clean — 2476 files unchanged              |
| `isort --check-only app/ tests/ alembic/`                  | ✅ clean                                     |
| `python3 scripts/validate_migrations.py --strict`          | ✅ 631 revisions, single head `ca0c2111466f` |
| `pytest tests/ -q -k "medical_supplies or medical_supply"` | ✅ 162 passed, 1 pre-existing skip           |
| `cd frontend && npm run typecheck`                         | ✅ 0 errors                                  |
| `cd frontend && npm run lint`                              | ✅ (see PR body)                             |

No source file was modified by this pass — it is a re-verification pass; the
one real delta since pass 14 (commit `dce89db1`) was already merged to `main`
by other work and reviewed clean above.

MSUP-4 and MSUP-11 remain the only open, flagged items. MSUP-1 through
MSUP-27 all re-verified intact at their current citations.

## Pass 14 (2026-10-17) — 0 fixed, 0 new findings, 1 stale-finding correction (watchdog pickup)

**Watchdog pickup.** PR #3339 (Feature 22, Grants & fundraising, pass 8)
merged 2026-10-16 23:11 UTC with nothing started for Feature 23 in the ~2.5
hours since — confirmed via `list_pull_requests` (state=open, empty) and
`search_pull_requests` (`head:claude/security-review-`, empty) that no
security-review PR was open before this pass began.

**Scope check.** `git log df5f0b3c..origin/main` restricted to this
feature's own files (`backend/app/api/v1/endpoints/medical_supplies.py`,
`backend/app/mcp/tools/medical_supplies.py`,
`frontend/src/modules/medical-supplies/`) found substantial real delta since
pass 13 — this is not a near-zero-delta pickup:

- **A supply can be kept on the apparatus only** (`InventoryItem.apparatus_only`),
  with the department's stock figure now counting shelf **and** truck stock
  together for medical supplies specifically (gear still judges the shelf
  alone) — `InventoryService.stock_breakdown`
  (`inventory_service.py:8561-8604`).
- **CSV import/export** for medical items and lots, plus an import template,
  sharing the general inventory import's row parser (`_coerce_csv_row`) so a
  column cannot mean two things on the two pages.
- **Permanent category delete** (`DELETE /categories/{id}`), with an optional
  `move_items_to` to relocate items first.
- **Bulk retire** (`POST /items/bulk-retire`), sort/filter/list-by-category on
  `GET /items`, and a storage-options read (`GET /storage-options`) so a
  medical-only officer can file and find supplies without general inventory
  access.
- **An opt-in MCP read switch** (`backend/app/mcp/tools/medical_supplies.py`)
  sharing summary/list/low-stock/expiring-lot data with Claude, gated behind
  the organization's own module+permission+MCP-switch checks.
- Fuzzy catalog matching and an "Also called" aliases field, shared with the
  general inventory's checklist-linking flow.

**Reviewed against all seven CHECKLIST.md dimensions, reading the real code
rather than spot-checking:**

- **Route count: 15 → 25, re-enumerated individually, not regex-counted.**
  All 25 carry `Depends(require_permission(...))` — confirmed by both a
  direct read of every route (this pass) and `grep -c` agreement between
  `@router.` decorators (25) and `require_permission(` calls (25). Every
  write route stays domain-first: `inventory.manage_medical` OR'd against
  the broad `inventory.manage`, matching every prior pass.
- **XC-3 (tenant isolation) and the domain pin, on every new by-id route:**
  `delete_medical_category` resolves both the target and (when given)
  `move_items_to` through `_require_medical_category` before calling
  `delete_category_permanently`, which itself re-checks
  `organization_id`/`item_type` under a row lock
  (`inventory_service.py:1090-1208`) — both category rows locked in id order
  (no deadlock), and the item/child counts are locking reads per Pitfall
  #27, because the route's own preflight already opened this transaction's
  snapshot. `bulk_retire_medical_items` and `receive_medical_delivery` both
  resolve their whole id list through `items_in_domain` in one query before
  writing anything, so a partially-received shipment or a spurious bulk
  failure can't come from checking one id at a time.
- **XC-1 (client-supplied FK validation):** `move_items_to` is validated
  in-domain before use; the CSV import validates every category/vendor match
  against the caller's own org before storing it, and a category name that
  belongs to a gear/uniform category on the same org is refused for the row
  rather than silently duplicated.
- **Abuse resistance:** `ItemBulkRetireRequest.item_ids` and
  `InventoryLotBulkCreate.entries` are both capped at 200
  (`schemas/inventory.py:916`, `:1409`); the CSV import is read through
  `read_upload_limited` (10MB cap) and `reject_if_malicious` before parsing,
  matching the general inventory import.
- **Injection & untrusted output:** all three new CSV export/template routes
  use `SafeCsvWriter`, never bare `csv.writer`.
- **Data exposure, MCP tool:** `backend/app/mcp/tools/medical_supplies.py` is
  read-only (no write tool registered for this module at all — a reorder
  request is refused "whatever the switch says", per the module's own
  docstring) and every tool is registered through `logbook_tool` with
  `gate="medical_supplies"` and an explicit `permissions` tuple matching the
  page's own view routes. Read `gate_allows()`
  (`app/mcp/registry.py:90-117`) directly: it requires the org's module
  enablement, the connected member's own permission, **and** the org's MCP
  switch (`principal.expose_medical_supplies`) — all three, not an OR — so
  an OAuth-connected member with no view permission gets refused before the
  org's switch is even consulted. Every new helper the MCP tools and the
  page's new list extras call (`stock_breakdown`, `storage_paths_for`,
  `item_ids_stored_in`, `item_ids_kept_in_stock`, `apparatus_places_for_items`,
  `apparatus_expiring_stock`) filters `organization_id` on every join,
  re-read directly rather than assumed from their docstrings.
- **Schema & migration integrity:** `apparatus_only`, `also_called` and the
  category-delete path all read as additive, org-scoped changes with no new
  `ondelete="SET NULL"` column; `validate_migrations.py --strict` below
  confirms a single head with no duplicate revision ids.

**0 new findings.**

**Stale-finding correction: MSUP-15 is now FIXED, not open.** Pass 13 (and
every pass since pass 11) carried MSUP-15 as open — "the general inventory
`ItemFormModal.tsx`'s Quantity field has no lot-stocked awareness, unlike
this module's own `MedicalItemFormModal.tsx`." Reading the file now
(`frontend/src/modules/inventory/components/ItemFormModal.tsx:297,446,1043`)
shows it has since gained exactly that: `isLotStocked` reads
`editItem?.is_lot_stocked`, the Quantity field under it is suppressed when
true, `quantity` is sent as `undefined` rather than a stale number on save,
and a read-only line reports `editItem?.lot_stock` with the same
"adjust by receiving a delivery or editing the item's lots" guidance
`MedicalItemFormModal.tsx` already gave. This repo's git history has a known
reshaping artifact (noted in pass 13) that makes `git log -L`/blame on this
file unreliable for dating the change precisely; what is confirmed directly
against current code is that the gap pass 11 found no longer exists. MSUP-4
(`get_expiring_lots` has no row cap,
`inventory_service.py:9413-9453`) and MSUP-11 (`list_lots` has no row cap,
`inventory_service.py:8951-8964`) were re-checked at their current line
numbers and remain open, unchanged — both re-flagged as owner decisions, not
fixed here.

### Completion gate (pass 14)

| Check                                                                   | Result                                                                                                                                        |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                           | ✅ clean                                                                                                                                      |
| `black --check app/ tests/ alembic/`                                    | ✅ clean — 2391 files unchanged                                                                                                               |
| `isort --check-only app/ tests/ alembic/`                               | ✅ clean                                                                                                                                      |
| `python3 scripts/validate_migrations.py --strict`                       | ✅ 611 revisions, single head `64bf75298e89`                                                                                                  |
| `pytest tests/ -q -k "medical_supplies or medical_supply or inventory"` | ✅ 1484 passed, 1 pre-existing skip                                                                                                           |
| `cd frontend && npm run typecheck`                                      | ✅ 0 errors (after `npm ci` — this sandbox's `node_modules/` was missing unrelated packages, e.g. `@tiptap/*`; no `package-lock.json` change) |
| `cd frontend && npm run lint`                                           | ✅ 0 errors, 0 warnings                                                                                                                       |

No source file was modified by this pass itself — this pass is a
re-verification plus the MSUP-15 doc correction above; the new surface it
reviewed was all already merged to `main` by other work.

MSUP-4 and MSUP-11 remain the only open, flagged items. MSUP-15 is now
fixed (this pass). MSUP-25 remains fixed (pass 13). MSUP-1 through MSUP-27
all re-verified intact at their current citations.

## Pass 13 (2026-10-07) — 0 fixed by this pass, 0 new findings (watchdog pickup)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session had
merged Feature 22's pass 7 (PR #2980, Grants & fundraising) at 11:30 UTC and
started nothing for Feature 23 in the 73 minutes since. Confirmed via
`list_pull_requests` (state=open, empty) and `search_pull_requests`
(`head:claude/security-review-`) that no security-review PR was open before
this pass began.

**Real delta since pass 12 (`a9db9aae`, PR #2877, merged 2026-10-03):** two
commits touch `medical_supplies.py`/`inventory_service.py` by path, but only
one is real content:

- **`57e81e4d` (merged via PR #2918, "KNOWN_LIMITATIONS cleanup, open-entry
  fixes, and owner decisions", 2026-10-05) fixes MSUP-25 outright** — the
  owner-decision item pass 9/10 left flagged (every medical-domain write's
  preflight-then-mutate TOCTOU, plus the maintenance-completion RETIRED
  bypass). `InventoryService._items_in_domain_locked` now re-validates
  domain membership under each mutation's own lock (`update_item`, `add_lot`,
  `add_lots_bulk` — raising `ItemOutsideDomainError`, mapped to the route's
  404 — `update_lot`, `delete_lot`), every medical route passes
  `required_item_types=MEDICAL_ITEM_TYPES`, and `create_maintenance_record`/
  `update_maintenance_record` now refuse a `condition_after` of RETIRED with
  the same message `update_item` gives. Already recorded in place in this
  doc's own Pass 9 section (MSUP-25's "Fixed 2026-10-05" callout) by that
  same PR — re-verified here directly against current code rather than
  trusted from that callout: `_items_in_domain_locked` (`inventory_service.py:
7894-7939`) locks item rows in id order and reads each category with
  `category_in_domain(..., for_update=True)`; all five medical routes
  (`update_medical_item`, `add_medical_item_lot`, `receive_medical_delivery`,
  `update_medical_lot`, `delete_medical_lot`) pass `MEDICAL_ITEM_TYPES`
  through to the service; `_retires_via_maintenance` blocks both maintenance
  write paths. `MSUP-25` is now ✅ FIXED, not open — this pass closes it out
  of the "confirmed still open" list below.
- **`959610c0` is not a real content change** — it is a parentless (root)
  commit introducing both files in full, an artifact of this repository's
  git history having been reshaped at some point rather than a genuine
  edit landing on 2026-10-05. Confirmed via `git log -1 --format=%P`
  (no parents) and that its diff is a pure addition of the files' entire
  current contents with no overlap against the real history above it;
  disregarded.

No commits touched the module's frontend files
(`frontend/src/modules/medical-supplies/`,
`frontend/src/services/medicalSuppliesService.ts`) or the cross-feature
surfaces pass 12 checked (`scheduled_tasks.py`'s alert audiences,
`app/mcp/tools/writes.py`'s `create_reorder_request` domain guard) since pass
12 — confirmed by `git log a9db9aae..origin/main` on each path, empty.

**Re-verified directly against current code, not re-cited from pass 12's
prose:**

- **Route count and auth coverage: still 15/15.** Every route enumerated
  individually (not spot-checked) — all 15 carry
  `Depends(require_permission(...))`, still domain-first
  (`inventory.view_medical`/`inventory.manage_medical` OR'd against the
  broad `inventory.view`/`inventory.manage`), matching the router's own
  module docstring and every prior pass.
- **MSUP-4** (`get_expiring_lots` has no row cap) — still open, unchanged;
  confirmed at its current signature (`inventory_service.py:8400-8406`), no
  `limit`/pagination parameter.
- **MSUP-11** (`list_lots` has no row cap) — still open, unchanged; confirmed
  at its current signature (`inventory_service.py:7952-7965`).
- **MSUP-15** (the general inventory `ItemFormModal.tsx`'s Quantity field has
  no lot-stocked awareness) — still open, unchanged; confirmed
  `frontend/src/modules/inventory/components/ItemFormModal.tsx` still has no
  `is_lot_stocked`/`isLotStocked` reference, unlike this module's own
  `MedicalItemFormModal.tsx` (pass 11 already confirmed that file is
  lot-stocked-aware).
- Domain pinning (`category_in_domain`/`item_in_domain`/`items_in_domain`/
  `lot_in_domain`) still org-scoped on both sides of their joins and fail
  closed.

**No new findings.**

### Completion gate (pass 13)

| Check                                                 | Result                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                         | ✅ clean                                                     |
| `black --check app/ tests/ alembic/`                  | ✅ clean — 2027 files unchanged                              |
| `isort --check-only app/ tests/ alembic/`             | ✅ clean                                                     |
| `python3 scripts/validate_migrations.py --strict`     | ✅ 538 revisions, single head `8c4f2a6e1d93`                 |
| `pytest tests/ -q -k "inventory or medical_supplies"` | ✅ 1205 passed, 1 pre-existing skip (up from pass 12's 1194) |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors                                                  |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings                                      |

No source file was modified by this pass itself — documentation-only
re-verification (this section, and clearing MSUP-25 from the "confirmed
still open" list).

MSUP-4, MSUP-11, and MSUP-15 remain the only open, flagged items. MSUP-25 is
now fixed (landed 2026-10-05, re-verified this pass). MSUP-1 through MSUP-27
all re-verified intact.

## Pass 12 (2026-10-03) — 0 fixed by this pass, 0 new findings

**Scope check.** Per-file `git log` on `medical_supplies.py` and
`inventory_service.py` (the shared file; pass 11's own method precisely, not
the whole file) since pass 11's merge (PR #2489, 2026-09-11) found:

- **`docs(workflow-review): W47 medical supplies — 5 fixed, 1 flagged`**
  (2026-09-30, `docs/workflow-review/W47-medical-supplies.md`) — a full
  browser-driven pass over this exact module. **W47-4 landed directly in
  this feature's scope**: `InventoryService.get_expiring_lots` did not
  filter retired items, so a retired supply's lots stayed on the Expiring
  Stock tab and in the summary counts after retirement — fixed by adding
  `InventoryItem.active.is_(True)` to the query (confirmed present at its
  current location, `inventory_service.py:8251-8291`), with a new
  integration test (`test_expiring_lots_retired_items.py`) that fails
  against the old query. The other four W47 fixes are frontend-only
  (`StockLotsPanel.tsx`'s ready/expired split, named lot controls, named
  delivery lines, a linked category page) — confirmed present by direct
  read, not re-cited from the workflow-review doc. **W47-6** (dashboard
  "Low stock" counting a lot-stocked medical category as empty) is flagged,
  not fixed, and confirmed mirrored into `docs/KNOWN_LIMITATIONS.md`.
- **`6850d691f`** (org-local-"today" sweep) — `medical_supplies.py`'s two
  date-dependent routes (`list_expiring_medical_lots`, `medical_supply_summary`)
  now resolve "today" via `resolve_org_today(db, current_user.organization_id)`
  instead of a bare server clock, org-scoped on the caller's own org. No new
  finding.
- **A new MCP write tool since pass 11**: `app/mcp/tools/writes.py`'s
  `create_reorder_request` (not present in any prior pass's scope) can open
  an inventory reorder request from an AI connection, and explicitly refuses
  one that reaches the medical domain by id, category, or **name** — the
  third check is new, via a new `InventoryService.name_in_domain` helper.
  Verified directly: all three checks resolve against
  `principal.organization_id` (from the bound MCP service-key principal,
  via `org_uuid()`, never a client-supplied value), and `name_in_domain`
  itself queries both `InventoryItem.name` and `InventoryCategory.name`
  scoped to `organization_id` and `item_types=MEDICAL_ITEM_TYPES`. This is
  the exact invariant this module's own docstring states ("the inventory
  tools never show [medical stock], so a reorder must not be able to reach
  it either") — correctly enforced for the one new way to reach it since
  pass 11. A full review of the MCP write-tool surface itself is Feature 27
  (Integrations)'s scope, not re-litigated here; this pass verified only
  the medical-domain boundary this new tool crosses.
- Two inventory-labels commits (`68cad931c`, `c1e30031f`) touched
  `inventory_service.py` at lines 5689-6508 — the labels feature, well
  outside the medical-domain method ranges pass 11 enumerated
  (798-957, 2560-2897, 7329-8001). Confirmed by diff line numbers, not
  assumed. No finding.
- One commit (`28934f50c`) touched `inventory_service.py` at
  `get_return_requests` (a type-annotation widening, unrelated feature,
  general inventory return requests). No finding.

**Re-verified by direct code read, not re-cited from pass 11's prose:**

- Route count: still 15/15, all still `Depends(require_permission(...))`
  OR'd domain-first against the broad inventory permissions.
- `category_in_domain`/`item_in_domain`/`items_in_domain`/`lot_in_domain`
  (now at `inventory_service.py:7686-7857`, shifted from pass 11's line
  numbers by unrelated growth elsewhere in the file) — all still fail
  closed, still org-scoped on both sides of their join; `category_in_domain`'s
  `for_update` parameter still defaults `False` and is still passed `True`
  only by `retire_item`'s post-lock re-check.
- MSUP-4 (`get_expiring_lots` has no row cap) — still open, unchanged;
  W47-4's fix added a filter, not a cap.
- MSUP-11, MSUP-15, MSUP-25 — re-read at their current lines, still
  accurately described; no drift.

**No new findings.**

### Completion gate (pass 12)

| Check                                             | Result                              |
| ------------------------------------------------- | ----------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ clean                            |
| `black --check app/ tests/ alembic/`              | ✅ clean, unchanged                 |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                            |
| `python3 scripts/validate_migrations.py --strict` | ✅ single head                      |
| `pytest -k "inventory or medical_supplies"`       | ✅ 1194 passed, 1 pre-existing skip |
| `cd frontend && npm run typecheck`                | ✅ 0 errors                         |
| `cd frontend && npm run lint`                     | ✅ 0 errors, 0 warnings             |

No source file was modified by this pass itself — documentation-only
re-verification.

---

**Backend:** `app/api/v1/endpoints/medical_supplies.py` (pass 1: 667 L, 15
endpoints; pass 2: 670 L, 14 routes — no route added or removed). No
dedicated service — every route delegates to the already-audited
`InventoryService` (`app/services/inventory_service.py`, pass 1: ~7,450 L,
pass 2: ~8,200 L; covered in full by `docs/security-review/INV-11-inventory.md`).
**Frontend:** not reviewed this pass — backend only, per rotation scope.
**Migrations:** none in either pass — pass 1's fix was service-layer
null-handling only; pass 2's fixes (MSUP-2/MSUP-3) are a new bulk
domain-check method and reusing an existing alert-scan method for a domain
count, also model/schema-free.

---

## Scope

No prior module-audit or app-review pass exists for this feature — the first
review of `medical_supplies.py`. Read the file in full directly (rather than
via parallel background agents): at 667 lines it doesn't need the fan-out
this rotation uses for larger files, and its only service dependency
(`InventoryService`) was already read end-to-end by the INV-11 security-review
pass three weeks prior.

`medical_supplies.py` is a thin, domain-pinned wrapper: every route resolves
`InventoryService` methods already covered by INV-11's tenant-isolation sweep,
scoped to `MEDICAL_ITEM_TYPES` (`frozenset({ItemType.MEDICAL})`) so an EMS
supply officer's grant (`inventory.view_medical` / `inventory.manage_medical`)
never reaches gear/uniform stock. This pass does not re-derive INV-11's
findings — it verifies the domain-pinning mechanism itself is sound, and reads
every `InventoryService` method this router actually calls (rather than
trusting INV-11's coverage of the file by name) for anything that pass's
tenant-isolation lens wouldn't have caught.

## Verified good ✅

- **Domain pinning is real, not cosmetic.** Every by-id write
  (`update_medical_category`, `update_medical_item`, `add_medical_item_lot`,
  `receive_medical_delivery`, `update_medical_lot`, `delete_medical_lot`)
  re-checks the target is _in_ the medical domain via
  `_require_medical_item`/`_require_medical_category`/`service.lot_in_domain`
  before touching it — a permission grants access to a domain, not to a row.
  `category_in_domain`/`item_in_domain`/`lot_in_domain`
  (`inventory_service.py:5241-5301`) are all org-scoped and fail closed (an
  unresolvable or wrong-domain id returns `False`, never raises past the
  caller).
- **The domain is never client-supplied.** `create_medical_category` forces
  `data["item_type"] = "medical"` regardless of what the payload claims;
  `update_medical_category` explicitly rejects any attempt to reclassify a
  category's `item_type` out of `medical` (400, not a silent drop).
- **The `category_id: null` escape hatch is closed.** `update_medical_item`
  checks key _presence_ (`"category_id" in data`), not truthiness — an
  earlier version's `data.get("category_id")` truthiness check would have let
  `{"category_id": null}` through `exclude_unset`, clearing the column and
  stranding the item as uncategorized (visible to neither domain's list
  filter). The existing guard test
  (`test_an_explicit_null_category_is_refused`) pins this; re-confirmed
  correct, not re-derived.
- **404, not 403, on a cross-domain id** (`_require_medical_item`'s own
  docstring states the reasoning) — to a medical-only officer, a uniform
  item's id does not exist; a 403 would confirm the id is real. Consistent
  across every by-id route.
- **`get_items`'s `item_types`/`exclude_item_types` filtering is genuinely
  server-side and org-scoped**, including inside the `_category_ids_of_type`
  subquery (commented specifically against the risk of matching another
  org's category of the same type) — re-verified directly rather than
  trusted from INV-11's summary table, since this is the one query every
  medical list/summary route depends on.
- **Scheduled-task alert audiences are domain-split.** Both
  `run_inventory_low_stock_alerts` and the expiring-supplies alert
  (`scheduled_tasks.py`) build one rendered email per audience
  (`_stock_alert_audiences`), so a medical-only officer's low-stock/expiring
  email contains only medical rows — mailing gear item names to someone the
  API refuses them to would be the same disclosure the API prevents. Item
  names are HTML-escaped before going into the table (`_html.escape`).
- **No SQL injection, no unescaped LIKE** in anything this router reaches.

## Findings

### MSUP-1 — MED — three shared `InventoryService` update methods used blind `setattr` loops instead of `apply_updates` — ✅ FIXED

**What:** `update_category`, `update_item`, and `update_lot` all applied
their update payload with a hand-rolled loop
(`for key, value in data.items(): setattr(instance, key, value)`, two of the
three additionally guarded by `hasattr`) instead of `apply_updates`. All
three are reachable from `medical_supplies.py` (`update_medical_category`,
`update_medical_item`, `update_medical_lot`) as well as the main
`inventory.py` router — not a medical-specific bug, but directly exercised by
this feature's own routes, and not previously flagged: INV-11's audit lens
was tenant isolation (XC-1/XC-3), not Pitfall #1 null-handling, so this
pattern was out of scope there.
**Where:** `app/services/inventory_service.py` — `update_category` (was
`hasattr`-guarded setattr inside a `try/except Exception` that swallows the
resulting `IntegrityError` into a generic `str(e)`), `update_item` (same
shape, no `hasattr` guard at all), `update_lot` (worst of the three: no
`try/except` anywhere in the method — an explicit null against a NOT NULL
column reached `commit()` and raised **unhandled**, a genuine 500, not a
softened one).
**Failure scenario:** a supply officer edits a medical category/item/lot and
the client sends an explicit `null` for a NOT NULL field (`name` on a
category or item; `quantity` on a lot — all three are `Optional`-typed on
their respective `*Update` schemas with no server-side status restriction
stopping the client from sending null). `update_category`/`update_item`
degrade to a generic sanitized error (`sanitize_error_message` strips the raw
`IntegrityError` text as an unsafe pattern, so the officer sees "An
unexpected error occurred" instead of "name cannot be empty").
`update_lot`'s call sites (`update_medical_lot` in this router,
`update_item_lot` in `inventory.py`) had no `try/except` at all, so this one
was a genuine unhandled 500 with no clean error path whatsoever.
**Fix:** all three now route through `apply_updates(instance, data,
skip={"id", "organization_id", ...})`, matching the convention already used
elsewhere in this same file (`update_vendor`, `update_vendor_contact`). An
explicit null against a NOT NULL column now raises a clean `ValueError`
("Field 'x' cannot be cleared") instead of reaching `commit()`.
`update_category`/`update_item`'s existing `try/except Exception` already
converts that into their established `(None, error_string)` return shape, so
no endpoint-layer change was needed for those two. `update_lot` has no error
channel in its return type (`Optional[InventoryLot]`, not a tuple) — its two
callers (`update_medical_lot`, `update_item_lot`) gained a
`try/except ValueError: raise HTTPException(400, ...)`, matching the
existing convention on this exact router for `add_lots_bulk`'s `ValueError`.

## Confirmed still open — flagged, not fixed

None found this pass that need a product decision — the domain-pinning
mechanism this feature exists for is sound, and the one real gap found
(MSUP-1) had a mechanical fix.

## Schema & migration notes

None — no model or migration changes this iteration.

## Guard tests added

- `tests/test_inventory_service.py`:
  - `TestUpdateCategory::test_update_category_rejects_null_name`
  - `TestUpdateItem::test_update_item_rejects_null_name`
  - `TestUpdateLot` (new class) — `test_update_lot_rejects_null_quantity`
    (asserts `ValueError`, since `update_lot` has no error-string return
    channel), `test_update_lot_success`, `test_update_lot_missing_returns_none`
- `tests/test_medical_supplies_domain.py`:
  - `TestLotDomainPinning::test_clearing_lot_quantity_is_a_clean_400` —
    asserts the router converts `update_lot`'s new `ValueError` into a 400,
    not an unhandled 500.

## Completion gate (pass 1)

| Check                                                | Result                               |
| ---------------------------------------------------- | ------------------------------------ |
| `flake8` (changed files)                             | clean                                |
| `black --check` (changed files)                      | clean                                |
| `isort --check-only` (changed files)                 | clean                                |
| `python3 scripts/validate_migrations.py --strict`    | PASSED (no migrations)               |
| backend tests, scope (`inventory` + `medical_suppl`) | 553 passed, 1 skipped (pre-existing) |
| backend tests, full suite                            | 8897 passed, 22 skipped              |

## Pass 2 — 2026-08-30

The endpoint file grew by only 3 lines since pass 1 (667 L → 670 L, no route
added or removed) — the growth is `medical_supply_summary`'s `_on_hand`
helper and its low-stock calc, which reconciles `quantity` against
`_attach_lot_stock`'s per-item lot totals; a pre-existing correctness fix,
not new since pass 1, and not security-relevant (it reads from an already
org-scoped item list). `inventory_service.py` itself grew substantially
(~7,450 L → 8,200 L) from other reviews/features touching it, so every
method this router calls was re-read directly rather than trusting the file
hasn't moved.

Re-verified directly against current code:

- **MSUP-1's fix holds.** `update_category`, `update_item`, and `update_lot`
  all still route through `apply_updates`, not a hand-rolled `setattr` loop.
- **Domain pinning is unchanged and still real.** `item_in_domain`,
  `category_in_domain`, `lot_in_domain` all still join/filter on
  `organization_id` on both sides of the join and fail closed.
- **`get_items`'s domain filter (`item_types`/`exclude_item_types`) and its
  `_category_ids_of_type` subquery are still org-scoped inside the
  subquery**, not just the outer query.
- **`add_lots_bulk`'s XC-1 check still resolves every `inventory_item_id` in
  one org-scoped query before writing any lot** — a delivery naming another
  org's item id is rejected whole, not partially applied.
- **`get_items`'s free-text search still uses `like_pattern` +
  `escape=LIKE_ESCAPE_CHAR`** on every `ilike` clause (Pitfall #25).

Codex's review of the first commit caught two real bugs and corrected a
misstatement in this doc's own first draft; all three below.

### MSUP-2 — LOW — `receive_medical_delivery` validated domain membership one query per line — ✅ FIXED

**What:** the per-line loop calling `_require_medical_item` (one
`item_in_domain` query per entry) ran _before_ `add_lots_bulk`'s own
single-query org check, so a delivery near the schema's 200-entry cap
(`InventoryLotBulkCreate.entries`, `max_length=200`) cost up to 200
sequential round trips instead of one. Checklist §6: "no N+1 loop issuing a
query per row."
**Fix:** added `InventoryService.items_in_domain` — the bulk counterpart of
`item_in_domain`, resolving every id in one org+domain-scoped query — and
switched the router to call it once instead of looping. Behavior is
unchanged (still all-or-nothing, still 404 on any non-medical or foreign
line); only the query count changes. Guard test:
`test_a_delivery_checks_domain_in_one_query_not_one_per_line` pins that
`items_in_domain` is called and the old `item_in_domain` is not.

### MSUP-3 — LOW/MED — `medical_supply_summary`'s `low_stock` count silently dropped items past the 500th — ✅ FIXED

**What:** `medical_supply_summary` called `get_items(..., limit=500)` and
computed `low_stock` by walking the returned page, while `total_items` used
the query's separate, uncapped count. A department with more than 500
active medical items got a `low_stock` tile that undercounted — any
low-stock item sorted past the 500th was invisible to the headline number
while the table below it (which paginates properly) still showed it.
**Fix (round 1, superseded):** raising the internal `limit` to 10000 closed
the undercount for any realistic department, but Codex correctly flagged it
as still materializing up to 10000 full `InventoryItem` rows (with three
eager-loaded relationships) merely to derive a count — real database and
memory cost for a routine dashboard load, and still not exact above the new
cap.
**Fix (round 2):** replaced the raised cap with
`InventoryService.get_low_stock_items_for_alerts` — an existing method
(already used by the low-stock alert email) that filters on `reorder_point
IS NOT NULL` _before_ loading any rows, so the candidate set is only the
items that can ever be "low," not the whole domain. Added an `item_types`
parameter to scope it to `MEDICAL_ITEM_TYPES` (optional, so the alert
email's existing whole-org call is unaffected) and `low_stock` is now
`len()` of that result — no page, no cap, exact at any org size.
`total_items` no longer needs the item rows either: `get_items` is now
called with `limit=1`, using only its separate, always-uncapped count.
Guard tests: `test_low_stock_comes_from_the_uncapped_domain_scoped_scan`,
`test_total_items_does_not_depend_on_the_low_stock_scan`. No
`KNOWN_LIMITATIONS.md` entry needed — there is no residual cap to record.

**Round 3 (efficiency, not fixed — convergence stop):** Codex's third
comment on this same finding asks for a bare `COUNT(*)`/aggregate query in
place of `get_low_stock_items_for_alerts`, since that method still
materializes every candidate `InventoryItem` row (select-in-loading
category, joining lot totals) to produce a number the endpoint only
`len()`s. True, and a real optimization for a department with thousands of
reorder-tracked items — but this is the third round on one finding, and
rounds 1→2 fixed a genuine correctness bug (an undercount) while round 2→3
asks for a pure performance rewrite of already-correct, already-shared,
already-tested logic. Building a bespoke aggregate would mean
re-deriving `get_low_stock_items_for_alerts`'s on-hand rule (lots vs.
`quantity`, expired lots excluded) a second time in raw SQL — a duplicate
implementation to maintain in lockstep, for a dashboard load, not a
latency-critical path. Per this rotation's own precedent for a
finding that stops converging (GF-22 pass 2, GF-27→GF-27a — "not chasing a
further variant"), this is the stopping point: not fixed, noted here as a
possible future optimization, not a correctness or security concern.

### Correction — this doc's first draft mischaracterized baseline medical-supply visibility

The first commit on this PR claimed "a rank-and-file member does not get
medical-supply visibility for free" because `_LINE_MEMBER_PERMISSIONS`
grants only `inventory.view`, never `inventory.view_medical`. That is true
of the permission grant but false as a conclusion: every medical **view**
route (`list_medical_categories`, `list_medical_items`, `get_medical_item`,
`list_medical_item_lots`, `list_expiring_medical_lots`,
`medical_supply_summary`) OR-gates `inventory.view_medical` against the
broad `inventory.view` — and `_LINE_MEMBER_PERMISSIONS` grants that broad
permission to every firefighter/EMT baseline. So every rank-and-file member
_can_ already view medical-supply categories, items, lots, and expirations,
via the broad grant every member already holds.

This is the router module docstring's own stated design, not a gap: "Access
is OR-logic against the broad inventory permissions, so a department that
runs everything through one quartermaster keeps working unchanged," and the
permission definitions' comment states plainly that "the broad
`inventory.manage` still covers medical stock" — additive by design, not a
narrowing. It is also benign: this domain is physical stock (dressings,
AEDs, oxygen) with no PHI, unlike the separate `medical_screening` domain
(feature 09) that holds member fitness-for-duty records. The
`inventory.view_medical` / `inventory.manage_medical` split governs _manage_
authority (letting a department appoint a narrower EMS supply officer
without also handing over the uniform closet) — it was never meant to
restrict baseline _view_ access, and the two-domain permission design
doesn't claim otherwise anywhere else in the codebase. No code change; this
doc's own "Verified good" wording (below) is corrected instead.

### MSUP-4 — LOW, flagged (not fixed) — `get_expiring_lots` has no row cap

**What:** `get_expiring_lots` (used by `GET /lots/expiring` directly, and
internally by `medical_supply_summary` to derive `expiring_soon`/`expired`)
has no `limit`/pagination — for a department that never clears old
zero-or-positive-quantity expired lots, the query returns every matching row
back to the beginning of the `days_ahead` window, unbounded. Checklist §6:
"List endpoints and exports are bounded."
**Why flagged, not fixed:** `get_expiring_lots` is a shared `InventoryService`
method — it also backs the main (non-medical) inventory router and the
low-stock/expiring alert email in `scheduled_tasks.py`. Adding a cap changes
those callers' contracts too (would the alert email now silently omit rows
past the cap? what page size is right for each caller?), which is a product
decision spanning outside this feature's scope, not a mechanical
medical-supplies patch. Mirrored into `KNOWN_LIMITATIONS.md`.

### MSUP-5 — LOW-MED — medical category/item **updates** were the only writes on this router with no audit trail — ✅ FIXED

**What:** `create_medical_category` and `create_medical_item` both call
`log_audit_event` on success. Their `update_medical_category` and
`update_medical_item` counterparts did not — an edit to a medical supply
category or item (rename, reorder, reclassify a field, change a reorder
point) left no audit record at all. This is the inverse of what the data's
sensitivity would suggest: `inventory.py`'s general-purpose `update_category`
(`inventory.py:400-411`) and `update_item` (`inventory.py:1553-1564`) **do**
audit their updates — so the medical-scoped router, arguably the
higher-sensitivity path (EMS/controlled-substance-adjacent stock, run by its
own officer), was the one place in the whole inventory feature where an
update left no trail.

**Where:** `app/api/v1/endpoints/medical_supplies.py` —
`update_medical_category`, `update_medical_item`.

**Failure scenario:** a medical supply officer's `update_medical_item` call
silently changes an item's reorder point or name. Nothing in
`audit_logs` records who changed what or when — an after-the-fact question
("who lowered this item's reorder point last month?") has no answer, unlike
the identical question for a gear item on the general inventory page, or for
the medical item's own creation.

**Fix:** both routes now call `log_audit_event` after a successful update,
mirroring the exact pattern already used by this file's own create routes
and by `inventory.py`'s `update_category`/`update_item` —
`event_type="medical_category_updated"` /
`"medical_item_updated"`, `event_category="inventory"`,
`event_data={"category_id"/"item_id", "fields_updated": list(data.keys())}`.
No new dependency, no schema change — `log_audit_event` was already
imported in this file for the create paths.

**Scope note — lot endpoints not touched.** `add_medical_item_lot`,
`receive_medical_delivery`, `update_medical_lot`, and `delete_medical_lot`
also don't audit, but neither do their exact equivalents in `inventory.py`
(`add_item_lot`, `add_lots_bulk`, `update_item_lot`, `delete_item_lot`) — this
is a pre-existing, cross-cutting gap in the shared lot-management code, not
a medical-specific asymmetry the way the category/item gap was. Left alone
rather than expanded into a broader inventory-module audit-coverage pass,
which is out of this feature's scope.

**Guard tests added:** `tests/test_medical_supplies_domain.py` —
`TestCategoryDomainPinning::test_update_logs_an_audit_event`,
`TestItemDomainPinning::test_update_logs_an_audit_event`. Both assert
`log_audit_event` is awaited once with the expected `event_type`; verified to
fail against the pre-fix router (0 awaits) and pass after.

### MSUP-6 — LOW — MSUP-5's own audit event could report the DB column name instead of the field the caller changed — ✅ FIXED

**What:** Codex's review of the MSUP-5 commit caught a real bug in the fix
itself. `InventoryService.update_category()` renames a `"metadata"` key to
the DB column name `"extra_data"` inside the _same_ `update_data` dict it was
given, in place (`inventory_service.py:743-745`). `update_medical_category`
passes its own `data` dict to that call by reference and then, after the
call returns, builds the audit event's `fields_updated` from
`list(data.keys())` — so an update that changed `metadata` recorded
`extra_data` in the audit trail instead, the exact internal detail an audit
record shouldn't leak. `inventory.py`'s general-purpose `update_category`
route doesn't share this bug: it happens to call
`update_data.model_dump(exclude_unset=True)` a second time for its own audit
event, which re-derives a fresh dict from the untouched Pydantic model rather
than reading back the one the service mutated.

**Where:** `app/api/v1/endpoints/medical_supplies.py` —
`update_medical_category`.

**Fix:** snapshot `fields_updated = list(data.keys())` before calling
`service.update_category(...)`, so the audit event reflects what the caller
actually sent rather than whatever the service renamed it to afterward.
`update_medical_item` was checked for the same shape and doesn't have it —
`InventoryService.update_item` performs no key renames on its `update_data`.

**Guard test added:** `tests/test_medical_supplies_domain.py` —
`TestCategoryDomainPinning::test_update_audit_reports_metadata_not_the_db_column_name`,
which mocks `update_category` with the same in-place rename the real service
performs and asserts the audit event still reports `"metadata"`; verified to
fail against the pre-fix endpoint (`fields_updated == ["extra_data"]`) and
pass after.

## Guard tests added (pass 2)

- `tests/test_medical_supplies_domain.py`:
  - `TestSummaryCounts::test_low_stock_comes_from_the_uncapped_domain_scoped_scan`
    and `::test_total_items_does_not_depend_on_the_low_stock_scan` (MSUP-3)
  - `TestLotDomainPinning::test_a_delivery_checks_domain_in_one_query_not_one_per_line`
    (MSUP-2 — asserts `items_in_domain` is called and the old `item_in_domain`
    loop is not)
  - `TestCategoryDomainPinning::test_update_logs_an_audit_event` and
    `TestItemDomainPinning::test_update_logs_an_audit_event` (MSUP-5)
  - `TestCategoryDomainPinning::test_update_audit_reports_metadata_not_the_db_column_name`
    (MSUP-6)

## Completion gate (pass 2)

| Check                                                                                                                                                                   | Result                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                           | clean                   |
| `black --check app/ tests/ alembic/`                                                                                                                                    | clean                   |
| `isort --check-only app/ tests/ alembic/`                                                                                                                               | clean                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                       | PASSED (no migrations)  |
| `pytest tests/test_inventory_service.py tests/test_medical_supplies_domain.py tests/test_inventory_lot_stock_levels.py tests/test_inventory_low_stock_email_only.py -q` | 112 passed              |
| backend tests, full suite                                                                                                                                               | 9270 passed, 22 skipped |

### Completion gate — MSUP-5 audit-trail follow-up (same day)

| Check                                                 | Result                              |
| ----------------------------------------------------- | ----------------------------------- |
| `flake8` (changed files)                              | clean                               |
| `black --check` (changed files)                       | clean                               |
| `isort --check-only` (changed files)                  | clean                               |
| `python3 scripts/validate_migrations.py --strict`     | PASSED — 394 revisions, single head |
| `tests/test_endpoint_auth_coverage.py`                | 1 passed                            |
| backend tests, scope (`medical_supplies`/`inventory`) | 577 passed, 1 pre-existing skip     |
| backend tests, full suite                             | 9273 passed, 22 pre-existing skips  |

### Completion gate — MSUP-6 tend fix (same day)

| Check                                                 | Result                             |
| ----------------------------------------------------- | ---------------------------------- |
| `flake8` (changed files)                              | clean                              |
| `black --check` (changed files)                       | clean                              |
| `isort --check-only` (changed files)                  | clean                              |
| new guard test, verified fail-before/pass-after       | confirmed                          |
| backend tests, scope (`medical_supplies`/`inventory`) | 577 passed, 1 pre-existing skip    |
| backend tests, full suite                             | 9273 passed, 22 pre-existing skips |

## Pass 3 — 2026-09-06

The endpoint file grew from 670 L to 699 L since pass 2 — no route added or
removed (still 14 routes), and diffing the growth shows it is entirely
explanatory comments (the module docstring's domain-pinning rationale, the
`_require_medical_item`/`_require_medical_category` docstrings, and inline
notes on the MSUP-5/MSUP-6 audit-snapshot and MSUP-2 bulk-domain-check
fixes) — no logic changed. `inventory_service.py` grew substantially
(~8,200 L → ~9,995 L) from unrelated inventory work landing since pass 2
(e.g. the fulfillment-options feature), so every method this router calls
was re-read directly against current line numbers rather than trusted from
the prior pass's summary:

- **MSUP-1's fix holds.** `update_category`, `update_item`, and `update_lot`
  (`inventory_service.py:853`, `:1884`, `:6841`) all still route through
  `apply_updates`, not a hand-rolled `setattr` loop.
- **Domain pinning is unchanged and still real.** `category_in_domain`
  (`:6360`), `item_in_domain` (`:6425`), `items_in_domain` (`:6447`), and
  `lot_in_domain` (`:6478`) all still filter/join on `organization_id` on
  both sides and fail closed (an unresolvable or wrong-domain id returns
  `False`/empty, never raises past the caller).
- **`get_items`'s domain filter and its `_category_ids_of_type` subquery
  are still org-scoped inside the subquery** (`:1607`), not just the outer
  query; its free-text search still uses `like_pattern` +
  `escape=LIKE_ESCAPE_CHAR` on every `ilike` clause (Pitfall #25); its
  `ORDER BY` still carries `InventoryItem.id` as a tie-breaker.
- **`add_lots_bulk`'s XC-1 check still resolves every `inventory_item_id`
  in one org-scoped query before writing any lot** (`:6640-6656`) — a
  delivery naming another org's item id is rejected whole, not partially
  applied — and `receive_medical_delivery` still validates the whole
  line-list's domain membership through `items_in_domain` in one query
  (MSUP-2), not a per-line loop.
- **`medical_supply_summary`'s `low_stock`/`total_items` split still holds**
  (MSUP-3): `low_stock` comes from `get_low_stock_items_for_alerts`
  (uncapped, `reorder_point IS NOT NULL`-filtered before any row loads),
  `total_items` from `get_items(..., limit=1)`'s separate always-uncapped
  count — neither depends on a page-size cap.
- **MSUP-5/MSUP-6's audit trail on category/item updates still fires**, and
  the `fields_updated` snapshot in `update_medical_category` is still taken
  _before_ `service.update_category()`'s in-place `metadata` →
  `extra_data` rename, so the audit event still reports what the caller
  sent rather than the DB column name.
- **MSUP-4 re-confirmed still open, unchanged.** `get_expiring_lots`
  (`inventory_service.py:6894`) still has no `limit`/pagination — still a
  shared `InventoryService` method backing the main inventory router and
  the alert email, so a cap remains a cross-cutting product decision, not a
  medical-specific patch. `docs/KNOWN_LIMITATIONS.md`'s MSUP-4 row is
  unchanged and accurate.

All 110 scoped tests (`test_medical_supplies_domain.py` +
`test_inventory_service.py`) passed unmodified at this point, confirming
every pass-1/pass-2 fix and guard test still held against the current code
with zero drift in the logic this router and its domain-pinning helpers
depend on — but this pass's own "no new finding" conclusion was wrong. A
Codex review round on PR #2301 caught three real gaps that a
tenant-isolation/domain-pinning lens does not cover, all in the same
shared `InventoryService` methods this router calls. All three fixed.

### MSUP-7 — MED — a generic item PATCH could deactivate an item while it was still assigned, checked out, or pool-issued — ✅ FIXED

**What:** `InventoryItemUpdate` carries `active: Optional[bool]`, and
`update_medical_item`/the general `inventory.py` `update_item` route pass
it straight to `InventoryService.update_item`, which committed it via
`apply_updates` with no check at all. The dedicated retire endpoint
(`retire_item`) blocks deactivation while the item is assigned, has an
active checkout, or (for a pool item) has an unreturned issuance — none of
that ran on this path.

**Where:** `app/services/inventory_service.py` — `update_item`.

**Failure scenario:** a medical supply officer sends
`PATCH /medical-supplies/items/{item_id}` with `{"active": false}` on a
device currently issued to a member. `update_item` commits it directly:
the item disappears from every active list and picker while the member
still physically holds it, with no error and no record of why it left
active inventory (unlike `retire_item`, which logs a dedicated audit event
and sets `status`/`condition` to `RETIRED` consistently). Reachable from
both `medical_supplies.py` and the general `inventory.py` router — a
cross-cutting gap in the shared service method, not medical-specific, but
directly exercised by this feature's own `update_medical_item` route.

**Fix (superseded by MSUP-12 below):** the first attempt extracted the
three checks `retire_item` already ran (assignment, active checkout,
unreturned pool issuance) into a shared `_deactivation_block_reason(item,
verb)` helper and ran it in `update_item` whenever `active` was set to
`False`. A further Codex round found this still-conditional check
insufficient on its own — see MSUP-12 for the two remaining gaps and the
final fix, which replaces the conditional check with an outright rejection
of `active` in this method. `_deactivation_block_reason` remains, used
only by `retire_item` now.

### MSUP-8 — LOW/MED — the single-item detail response never attached lot stock — ✅ FIXED

**What:** `get_items` (the list endpoint) calls `_attach_lot_stock` on
every row it returns, but `get_item_by_id` — used by both
`get_medical_item` and the general `inventory.py` `get_item` route — never
did. `InventoryItemResponse.lot_stock`/`is_lot_stocked` therefore came
back at their `None`/`False` defaults on the detail view.

**Where:** `app/services/inventory_service.py` — `get_item_by_id`.

**Failure scenario:** an item stocked purely through dated lots (the
supply-officer workflow this feature exists for) has a stale or zero
`quantity` column, because lots and `quantity` are separate ledgers and
receiving a lot never touches the column. The list view correctly reports
the lot-derived on-hand count; opening that same item's detail page
reported the stale column instead, disagreeing with the screen the officer
just came from.

**Fix:** `get_item_by_id` gained an `attach_lot_stock: bool = False`
parameter, off by default since most of its 9 call sites are write paths
(`update_item`, `retire_item`, assignment/checkout flows,
`create_item_if_absent`) with no use for the extra query.
`get_medical_item` and `inventory.py`'s `get_item` — the two single-item
detail responses — now pass `attach_lot_stock=True`.

**Guard tests:** `TestGetItemByIdAttachesLotStockOnRequest` in
`test_inventory_lot_stock_levels.py` (3 cases) — default omits the
lot-totals query entirely (no behavior change for the 9 existing
callers), `attach_lot_stock=True` populates `is_lot_stocked`/`lot_stock`,
and a missing item still short-circuits without querying lots.

### MSUP-9 — LOW/MED — `get_categories`'s 200-row default silently truncated a department's category list — ✅ FIXED

**What:** none of `get_categories`' three real callers (the medical and
gear category pickers, and the CSV-import name-to-id lookup) pass
`skip`/`limit` — each treats the result as the organization's complete
category set, and no frontend screen offers a way to page through
categories. The method's `limit: int = 200` default silently dropped every
category past the 200th, with no error surfaced anywhere.

**Where:** `app/services/inventory_service.py` — `get_categories`.

**Failure scenario:** a department with more than 200 active categories in
either domain (a plausible ceiling after years of use, sub-categorization,
or a large multi-station department) finds categories past the 200th
absent from the picker in both `list_medical_categories` and the general
`list_categories` — items already filed under them show an unresolved
category and cannot be filtered by it, with nothing in the UI indicating
the list is incomplete.

**Fix:** raised the default `limit` from 200 to 5000. Categories are a
curated, hand-built structure — closer to positions or roles than to a
per-transaction table like donations or line items — so a high ceiling
that will not realistically be reached is the correct bound for a picker
with no pagination contract, unlike a genuinely unbounded table (the
inverse of MSUP-4, which is unbounded on purpose because a cap there would
need real pagination semantics its callers don't have either).

**Guard test:** `TestGetCategoriesDefaultLimit` in
`test_inventory_service.py` — captures the compiled statement with literal
binds and asserts `LIMIT 5000`, not `LIMIT 200`. Verified
fail-before/pass-after.

A second Codex round on the same commit caught one more real bug and one
more real gap, neither covered by the first round's findings above.

### MSUP-10 — MED — `add_lot` could invent or lose units in an item's opening-balance lot under a concurrent quantity edit — ✅ FIXED

**What:** `add_lot` loads the target item with an unlocked `_get_item`
read, then calls `_carry_forward_column_stock`, which re-selects the same
row `.with_for_update()` to move any pre-existing `quantity` into a new
opening-balance lot before the item's first real lot is recorded. The
locking re-select had no `populate_existing=True` — the exact identity-map
pitfall `_get_item_locked`'s own docstring already documents elsewhere in
this file. The lock is acquired at the SQL level and the `quantity > 0`
filter is evaluated against the live row, but the Python object the code
then reads `item.quantity` from is the one `_get_item` cached moments
earlier, in the same session.

**Where:** `app/services/inventory_service.py` — `_carry_forward_column_stock`.

**Failure scenario:** a supply officer corrects an item's hand-counted
`quantity` (via `update_item`) in the moment between another officer's
`add_lot` call reading the item and that call reaching the carry-forward
step. If the edit changes `quantity` to a different positive number, the
row still matches the `quantity > 0` filter, so the stale cached object is
still returned — the opening-balance lot is created with the pre-edit
quantity, inventing or losing units relative to what the edit actually
set. (An edit down to exactly zero is already caught by the filter itself,
which is likely why this survived pass 1 and pass 2's review — the
narrower zero case reads as handled and the general case was not checked
separately.)

**Fix:** added `.execution_options(populate_existing=True)` to the locking
re-select, matching `_get_item_locked`'s own established pattern. No
behavior change outside the race window — an uncontended call reads the
same row either way.

**Guard test:** `test_add_lot_carries_forward_the_current_quantity_not_a_stale_cache`
in `test_inventory_identity_map_staleness.py`, following that file's own
two-real-session pattern (a mock has no identity map to demonstrate this
against). Session A performs the unlocked read `_get_item` does inside
`add_lot`; session B independently commits a quantity edit; session A's
subsequent `add_lot` call must carry forward B's committed value. Verified
to fail against the pre-fix code (asserted `10 == 3`, the stale cached
value instead of the concurrently-committed one) and pass after.

### MSUP-11 — LOW, flagged (not fixed) — a single item's stock-lot list has no row cap

**What:** `list_lots` (backing `GET /medical-supplies/items/{id}/lots` and
the equivalent gear-side route) has no `limit`/pagination — for an item
restocked frequently over a long enough history without its depleted lots
ever being deleted, the query returns every lot ever recorded against it.
Checklist §6: "List endpoints and exports are bounded."

**Why flagged, not fixed:** same shape as MSUP-4. `list_lots` is a shared
`InventoryService` method with two callers (medical and general gear), and
neither frontend screen has any pagination UI to receive a page beyond the
first — both treat the result as the item's complete lot history. Adding a
cap changes what "an item's lots" means to both screens with nowhere for
the rest to go, which is a product decision (a page-size control? a
"showing latest N" note? a separate history view?), not a mechanical
medical-supplies patch. Mirrored into `KNOWN_LIMITATIONS.md`.

A third Codex round, against the commit that fixed MSUP-7, found two
further gaps in that fix specifically — not new findings against the
router, but against the fix itself.

### MSUP-12 — MED — MSUP-7's own fix still left a race and a status-desync gap — ✅ FIXED (supersedes MSUP-7's original fix)

**What:** MSUP-7's first fix gated `update_item` clearing `active` on the
same three checks `retire_item` runs, but two gaps survived:

1. **Unlocked check, race intact.** `active` was never added to
   `needs_lock`'s trigger set, so the blocker check ran against an
   unlocked `get_item_by_id` read. A concurrent `assign_item_to_user` or
   `checkout_item` call — both of which lock the item row before writing —
   could acquire the lock, create the assignment/checkout, and commit in
   the window between this call's blocker check and its own commit,
   leaving a newly-held item marked inactive anyway.
2. **No status/condition sync.** A successful deactivation through this
   path left `status` at whatever it already was (e.g. `AVAILABLE`)
   instead of `RETIRED` the way `retire_item` sets it. `assign_item_to_user`
   and `checkout_item` both gate on `status`, not `active` — so a
   "deactivated" item could be assigned or checked out again immediately
   afterward, recreating the exact hidden-held state MSUP-7 exists to
   prevent, just by a different route.

**Where:** `app/services/inventory_service.py` — `update_item`.

**Why the conditional check couldn't be patched further:** closing gap 1
needs locking (routing through `_get_item_locked`); closing gap 2 needs
either replicating `retire_item`'s full status/condition/audit contract
inline, or defining a new "reactivation" semantics for the opposite
direction — and nothing in this codebase reactivates a retired item today,
so that direction has no existing behavior to preserve or extend.

**Fix:** `update_item` now rejects `active` outright — `"active" in
update_data` returns a clean error directing the caller to the retire
action, before any other validation runs. No frontend screen currently
sends `active` through this path (confirmed by search), so this changes
nothing for any existing caller. `_deactivation_block_reason` remains,
used only by `retire_item`, which already closes both gaps atomically
(locked fetch, status/condition/active set together, dedicated audit
event).

**Guard tests:** `TestUpdateItemRejectsActive` (replaces
`TestUpdateItemDeactivationGuard`) in `test_inventory_service.py` (4
cases) — rejects clearing `active` regardless of whether anything would
have blocked retiring, rejects setting it to `True` too, and confirms an
update that never mentions `active` is unaffected. Verified
fail-before/pass-after: reverted to a no-op and confirmed the first three
cases regressed to a silent commit.

### Completion gate (pass 3, after all three Codex rounds)

| Check                                                                                                                                               | Result                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `flake8` (medical_supplies.py, inventory.py, inventory_service.py, all three touched test files)                                                    | clean                                |
| `black --check` (same files)                                                                                                                        | clean                                |
| `isort --check-only` (same files)                                                                                                                   | clean                                |
| `python3 scripts/validate_migrations.py --strict`                                                                                                   | PASSED — single head                 |
| `tests/test_endpoint_auth_coverage.py`                                                                                                              | 1 passed                             |
| `test_medical_supplies_domain.py` + `test_inventory_service.py` + `test_inventory_lot_stock_levels.py` + `test_inventory_identity_map_staleness.py` | 134 passed                           |
| `pytest -k "inventory or medical_supplies"` (full scoped run)                                                                                       | 728 passed, 1 pre-existing skip      |
| `pytest tests/` (full backend suite)                                                                                                                | 11,449 passed, 21 pre-existing skips |

No migration, no schema change. MSUP-4 and MSUP-11 remain the only open,
flagged items (both unchanged/new cross-cutting product decisions) —
MSUP-8/9/10 and the final MSUP-12 (which supersedes MSUP-7's first fix)
are new fixes, not re-verifications, and MSUP-1 through MSUP-6 all
re-verified intact as described earlier in this Pass 3 section.

## Pass 4 — 2026-09-06

A fourth Codex round on the same PR found that MSUP-12's own fix — the
`"active" in update_data` reject — still had a gap in the same shape, plus a
display-side companion to MSUP-8 and a locking gap in `retire_item` itself.

### MSUP-13 — MED — MSUP-12 blocked `active` but not a `status`/`condition`

### pair of RETIRED, and `retire_item` re-read the item unlocked — ✅ FIXED (supersedes MSUP-12)

**What:** Two gaps, both closed by the same investigation:

1. **The RETIRED status/condition pair bypassed MSUP-12 entirely.**
   `update_item` rejects `"active" in update_data`, but a caller could send
   `{"status": "retired", "condition": "retired"}` with no `active` key at
   all. That pair passes `_validate_item_state` — RETIRED has no
   assigned-user rule blocking it in `_REQUIRES_ASSIGNED_USER` — with none
   of `retire_item`'s blocker checks (assignment/checkout/pool-issuance),
   no lock, and no `active` sync. An item could be marked RETIRED in every
   externally-visible way while `active` stayed `True` and none of the
   guards MSUP-7/MSUP-12 exist for ever ran.
2. **`retire_item` had its own unlocked read**, independent of the
   `update_item` gaps above: it called `get_item_by_id` (no lock) before
   its blocker checks, so a concurrent `assign_item_to_user` or
   `checkout_item` — both of which lock the item row before committing —
   could land between `retire_item`'s check and its own commit, over the
   same transaction's stale, pre-race read. This is the same class of bug
   as MSUP-10 (CLAUDE.md pitfall #27: a locking re-read is required, not
   just a lock), just on the one write path here that had never picked up
   `_get_item_locked` at all.

**Where:** `app/services/inventory_service.py` — `update_item`,
`_deactivation_block_reason`, `retire_item`.

**Fix:**

- `update_item`'s reject condition now also covers
  `update_data.get("status") == ItemStatus.RETIRED.value` and
  `update_data.get("condition") == ItemCondition.RETIRED.value`, alongside
  the existing `active` check — all three routes to deactivating an item
  outside `retire_item` are rejected with the same "use the retire action"
  error.
- `retire_item` now fetches the item via `_get_item_locked` instead of
  `get_item_by_id`, closing the same class of race MSUP-10 closed for
  `add_lot`.
- `_deactivation_block_reason` dropped its `verb` parameter (it is now only
  ever called with `"retire"`, from `retire_item` alone) and its docstring
  was rewritten to say plainly that `update_item` does not call it and
  never will — replicating retire_item's locked/blocker-checked/
  status-synced/audited contract inline was already rejected as the wrong
  shape when MSUP-12 was fixed; the old docstring describing it as "shared
  by retire_item and update_item" was stale the moment MSUP-12 landed and a
  Codex reviewer flagged it as misleading (P1) for exactly that reason.

**Guard tests:**

- `TestUpdateItemRejectsActive` (`test_inventory_service.py`) gained
  `test_rejects_the_retired_status_condition_pair_even_without_active`,
  `test_rejects_retired_condition_alone`, and
  `test_a_non_retired_status_change_is_still_allowed` — the first two mock
  `service._get_item_locked` rather than `service.get_item_by_id`, since a
  `status`/`condition` payload makes `needs_lock` true and the real
  `update_item` calls the locked fetch for it.
- `TestRetireItem` (pre-existing, 6 cases) now mocks
  `service._get_item_locked` instead of `service.get_item_by_id`, matching
  the method `retire_item` actually calls.
- `test_inventory_identity_map_staleness.py` gained
  `test_retire_item_sees_a_concurrent_assignment_not_its_own_stale_cache`:
  two real database sessions (matching this file's established pattern —
  a mock has no identity map, and the shared-connection savepoint
  `db_session` fixture cannot show a genuine cross-transaction commit
  becoming visible to a lock acquired afterward). Session A peeks the item
  unassigned with an unlocked read; session B independently assigns it and
  commits; session A's own `retire_item` call must see B's committed
  assignment and refuse, not the pre-race snapshot it read before B ran.
  Confirmed failing (item retired over a live assignment) against
  `get_item_by_id`, passing against `_get_item_locked`.

**A one-time test-database cleanup this fix required:** the fail-before run
of the new staleness test above, against the _unfixed_ `retire_item`,
correctly reproduced the bug — `retire_item` incorrectly succeeded over the
concurrent assignment — which meant it ran all the way through
`retire_item`'s success path, including its `log_audit_event` call and
`self.db.commit()`, _before_ the test's own assertion caught the wrong
result and failed. That committed one permanent row into the shared
`intranet_test.audit_logs` table (this file's own `_cleanup` helper deletes
the org/user/item rows it creates, but had no reason to know about audit
rows until now). `retire_item`'s `log_audit_event` call stamps neither
`organization_id` nor `user_id`, so the row was also unreachable by every
existing org-scoped cleanup query.

That single orphaned row broke 8 unrelated tests across
`test_audit_shipping.py`, `test_audit_org_scoping.py`, and
`test_audit_retention_archival.py` — all of it downstream of
`archive_expired_logs`'s `head` query
(`select(AuditLog).order_by(AuditLog.id).limit(1)`), which is intentionally
unscoped in production (retention has to walk from the _true_ head of the
table) but means any test assuming it owns a clean table breaks the moment
one other row exists anywhere with a lower id. Root-caused by reproducing
the 8 failures against a fully clean `git stash` of every uncommitted
change (same 8 failures, ruling out this PR's code as the cause), then
confirming a single row (`id=2059`, `organization_id=NULL`, event
`inventory_item_retired`, `event_data->>'$.item_id'` matching this test's
item) was the entire table's contents. Deleting that row immediately fixed
all 8. Fixed at the root rather than just deleted once: `_cleanup` now
takes an optional `item_id` and, when given, deletes
`audit_logs` rows by `JSON_UNQUOTE(JSON_EXTRACT(event_data, '$.item_id'))`
matching this test's own fresh `uuid4()` — safe against any other
concurrently-running test's rows, and it means a future fail-before run of
this same test (or any new real-session test in this file that reaches a
`log_audit_event` call) cleans up after itself instead of corrupting
shared test-database state for unrelated suites again.

### MSUP-14 — LOW/MED — the general item detail page still displayed a

### lot-stocked pool item's stale `quantity` column, not its lot-derived on-hand — ✅ FIXED

**What:** MSUP-8 made the single-item detail _response_ attach `lot_stock`
for a lot-stocked item, but `frontend/.../pages/ItemDetailPage.tsx`'s "Qty
On Hand" field still read `item.quantity` directly — the same raw ledger
column that `add_lot`/`_carry_forward_column_stock` treat as a
best-effort mirror, not the source of truth, for a lot-stocked item. A
department viewing a lot-stocked item's detail page saw a different number
than the one `InventoryItemsPage.tsx` and `PoolItemsPage.tsx` already
computed correctly via the shared `onHandQuantity()` helper.

**Where:** `frontend/src/modules/inventory/pages/ItemDetailPage.tsx`.

**Fix:** the "Qty On Hand" field now calls
`onHandQuantity(item)` (`../utils/onHand.ts`) — the same canonical
lot-vs-`quantity` helper already used by the two list pages and the
medical-supplies module — instead of reading `item.quantity` directly.
`medicalSuppliesService.getItem` (MSUP-8's other call site) has no live
frontend caller today, so this page is the only one with a visible effect
right now; the fix is applied at the shared display layer rather than
duplicated so any future caller gets it for free.

**Guard tests:** `ItemDetailPage.test.tsx` gained two cases — a
lot-stocked pool item with `quantity: 0, lot_stock: 12` renders "12", not
"0"; a non-lot-stocked item still falls back to `quantity` unchanged.

### MSUP-15 — LOW, flagged (not fixed) — the item edit form's "Quantity"

### field has no lot-stocked awareness

**What:** `ItemFormModal.tsx`'s edit form always shows a plain, editable
"Quantity" input pre-filled from `editItem.quantity` and saves whatever the
admin types back to that same column — with no indication that for a
lot-stocked item, `quantity` is a best-effort mirror and the real on-hand
figure is the sum of that item's lots (now correctly shown as "Qty On
Hand" on the detail page per MSUP-14). An admin who opens the edit form for
a lot-stocked item, sees "Quantity: 0" (or whatever the mirror currently
holds), and — reasonably, given the detail page right next to it says
"12" — "corrects" it by typing 12 and saving, writes a number into the
mirror column with no lot backing it, at least until the next lot-driven
carry-forward silently overwrites it again.

**Why flagged, not fixed:** this is a product/UX question, not a
mechanical bug — should the Quantity field be hidden, disabled, or
relabeled ("Mirror — read-only") for a lot-stocked item, and if editable,
should the change go through a lot adjustment instead of the raw column?
Any of those changes whoever's-facing behavior in a way that should be a
deliberate product decision, not a security-review guess. No data
corruption occurs today from this alone (no code path treats the edited
mirror value as authoritative over the lots), so this is not gated as a
security finding.

**Recommendation:** either disable/hide the Quantity input when
`is_lot_stocked` is true (matching how the detail page already treats it
as derived), or relabel it to make clear it is not the authoritative
on-hand count.

### Completion gate (pass 4)

| Check                                                                                                                                                                | Result                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `flake8` (inventory_service.py, both touched backend test files)                                                                                                     | clean                                |
| `black --check` (same files)                                                                                                                                         | clean                                |
| `isort --check-only` (same files)                                                                                                                                    | clean                                |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                    | PASSED — single head                 |
| `test_inventory_service.py` + `test_inventory_identity_map_staleness.py` + `test_inventory_lot_stock_levels.py`                                                      | all passing                          |
| `test_audit_shipping.py` + `test_audit_org_scoping.py` + `test_audit_retention_archival.py` (the 8 discovered failures, root-caused to a leaked test row, now clean) | 20 passed                            |
| `pytest tests/` (full backend suite)                                                                                                                                 | 11,453 passed, 21 pre-existing skips |
| Frontend: `ItemDetailPage.test.tsx`                                                                                                                                  | 7 passed (5 existing + 2 new)        |
| Frontend: `npm run typecheck`, `eslint` on both touched files                                                                                                        | clean                                |

MSUP-4, MSUP-11, and the new MSUP-15 remain the only open, flagged items.
MSUP-13 and MSUP-14 are new fixes; MSUP-1 through MSUP-12 all re-verified
intact.

## Pass 5 — 2026-09-06

A fifth Codex round, reviewing the commit that fixed MSUP-13, found one
functional regression the fix chain itself had introduced, plus a comment
in `update_item` that had drifted into review chronology instead of a
durable explanation.

### MSUP-16 — MED — closing the `active`/RETIRED bypass left medical-only managers with no way to retire a medical item at all — ✅ FIXED

**What:** Every route on `medical_supplies.py` grants `inventory.manage_medical`
the same access as the broader `inventory.manage` — that OR-permission
pattern is the whole point of the router, letting a supply officer manage
medical stock without also holding blanket inventory access. The one
exception was retirement: the only retire route lived on the general
inventory router (`POST /inventory/items/{id}/retire`), gated on
`inventory.manage` alone, with no domain-pinned equivalent on
`medical_supplies.py`. Before MSUP-7, a medical-only manager could still
reach deactivation indirectly through `PATCH /medical-supplies/items/{id}`
with `{"active": false}` (unsafe, but reachable); MSUP-7 → MSUP-12 → MSUP-13
progressively closed that path for good reason (it bypassed retire_item's
blocker checks, locking, and status sync), but none of those fixes added a
replacement — so as of MSUP-13, a caller holding only
`inventory.manage_medical` had **no way to retire a medical item at all**.
This is a real regression this PR's own fix chain introduced, not a
pre-existing gap: MSUP-7's first commit is what started removing the only
path such a caller had.

**Where:** `app/api/v1/endpoints/medical_supplies.py`.

**Fix:** added `POST /medical-supplies/items/{item_id}/retire`
(`retire_medical_item`), gated on the router's usual
`require_permission("inventory.manage_medical", "inventory.manage")`,
domain-checked via the existing `_require_medical_item` before delegating
to `InventoryService.retire_item` — a thin wrapper, not a second
implementation, mirroring `inventory.py`'s own retire route (same
`ItemRetireRequest` schema, same `if error: raise 400` shape) behind this
router's domain pin.

**Guard tests:** `TestItemDomainPinning` in `test_medical_supplies_domain.py`
gained 3 cases — retiring a gear item is a 404 with `retire_item` never
awaited (domain pinning holds here too), a successful retire delegates to
`service.retire_item` with the request's notes and logs a
`medical_item_retired` audit event, and a blocker error from `retire_item`
(e.g. still assigned) surfaces as a clean 400 with no audit event.

### MSUP-17 — LOW, comment hygiene — `update_item`'s rejection comment read as review chronology, not a durable invariant — ✅ FIXED

**What:** The comment above `update_item`'s `active`/RETIRED rejection
described "a first attempt", enumerated "three gaps a Codex review
caught", and narrated how each fix round closed them. That is accurate
history, but it belongs in this findings doc and the PR description
(both already carry it) — not in the code, where it reads as unstable
process narrative that will drift the moment the guard changes again, and
obscures the one thing a future reader actually needs: _why_ this method
must not attempt retirement inline.

**Fix:** rewritten to state the durable invariant directly — retirement
requires a locked fetch, the blocker checks, `status`/`condition`/`active`
set together, and a dedicated audit event, and `update_item` has none of
that machinery and must not approximate it. No review chronology, no
enumerated fix history.

### Completion gate (pass 5)

| Check                                                                                                                          | Result                                 |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| `flake8` / `black --check` / `isort --check-only` (medical_supplies.py, inventory_service.py, test_medical_supplies_domain.py) | clean                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                              | PASSED — single head, no schema change |
| `test_medical_supplies_domain.py`                                                                                              | 30 passed (27 existing + 3 new)        |
| `test_endpoint_auth_coverage.py` (new route registered correctly)                                                              | 1 passed                               |
| `pytest -k "inventory or medical_supplies"` (full scoped run)                                                                  | 735 passed, 1 pre-existing skip        |

MSUP-4, MSUP-11, and MSUP-15 remain the only open, flagged items. MSUP-16
is a new fix (a genuine functional regression introduced by this same PR's
earlier rounds, not a pre-existing gap); MSUP-17 is comment hygiene, no
behavior change.

## Pass 6 — 2026-09-06

A sixth Codex round, reviewing the commit that added the medical retire
route (MSUP-16) and the earlier locking fixes, found two P1 concurrency
gaps in code this PR's own rounds had already touched, plus a P2 TOCTOU
gap in the route MSUP-16 just added.

### MSUP-18 — MED — `_carry_forward_column_stock`'s locking SELECT excluded zero-quantity rows from the lock entirely — ✅ FIXED

**What:** The locking SELECT that decides whether an item's `quantity`
needs to be carried into an opening-balance lot filtered
`InventoryItem.quantity > 0` _inside the same `FOR UPDATE` query_ — so an
item currently at 0 was never matched, and therefore never locked. A
concurrent quantity edit raising it to a positive number in the narrow
window between that decision and this call's own commit takes no lock
either (nothing was holding one), commits freely, and is never revisited:
this call already decided, correctly for the instant it ran, that there
was nothing to carry. The edited units then sit in the `quantity` column
forever unread, because the delivery lot this call creates for the item
makes every reader stop consulting that column for it — the exact
disappearing-stock failure mode MSUP-10 closed for the "quantity changes
to a different positive number while already matched and locked" case,
but here for the "quantity starts at zero and is never locked at all"
case, which MSUP-10's fix did not reach.

**Where:** `app/services/inventory_service.py` —
`_carry_forward_column_stock`.

**Fix:** the locking SELECT now locks every target item unconditionally
(`id`/`organization_id` only in its `WHERE`), and the `quantity > 0`
decision moved to a Python filter over the refreshed, post-lock rows.
Every target item is now serialized on before this call decides whether
it has anything to carry, regardless of what its `quantity` read before
the lock was acquired.

**Guard tests:** `TestFirstLotLedgerTransition` in `test_capacity_locking.py`
gained `test_the_lock_is_not_conditioned_on_quantity`, asserting the
locking SELECT's `WHERE` clause does not reference `InventoryItem.quantity`
— verified fail-before (failed against the reverted `quantity > 0` filter)
/ pass-after, matching this file's existing static-inspection convention
for this exact method (`test_the_item_rows_are_locked`,
`test_both_reads_are_locking`).

### MSUP-19 — MED — `retire_item`'s blocker counts were plain reads, invisible to a concurrent checkout/issuance committed while retirement waited on the lock — ✅ FIXED

**What:** `retire_item` locks the item row via `_get_item_locked` before
checking blockers (MSUP-13's fix), which does force a concurrent
`assign_item_to_user`/`checkout_item` — both of which lock the item before
inserting their holding record — to block until this transaction commits.
But `_deactivation_block_reason`'s two blocker counts (active checkouts,
unreturned pool issuances) were plain `SELECT COUNT(...)` queries. Under
InnoDB's default REPEATABLE READ (CLAUDE.md pitfall #27), a plain SELECT
answers from the snapshot taken at this transaction's _first_ read, which
predates the item lock — locking the item does not, by itself, refresh
what a later plain read within the same transaction sees. So even though
the concurrent checkout is forced to wait and its row genuinely exists by
the time retirement's counts run, those counts could still report zero and
let retirement proceed over a holding that, by then, is already real and
committed.

**Where:** `app/services/inventory_service.py` — `_deactivation_block_reason`.

**Fix:** both count queries now add `.with_for_update()`, making them
locking reads that see the latest committed data rather than the
transaction's first-read snapshot — the same fix MSUP-27-class capacity
checks elsewhere in this file already apply (a lock alone is necessary and
not sufficient; the read that decides has to be locking too).

**Guard tests:** new `TestRetireItemBlockerCounts` in
`test_capacity_locking.py` asserts both counts in
`_deactivation_block_reason` are locking reads (`with_for_update()` appears
twice), matching this file's established convention for pinning this exact
class of invariant.

### MSUP-20 — LOW/MED — the new medical retire route validated domain membership before the lock, not under it — ✅ FIXED

**What:** MSUP-16's `retire_medical_item` calls `_require_medical_item`
(an unlocked preflight, matching every other route on this router) before
delegating to `service.retire_item`. If a broad `inventory.manage` caller
reclassifies the item to a gear category in the window between that
preflight and `retire_item` acquiring its row lock, the medical-only
caller's retirement would still proceed — the service never rechecked the
category once locked. A caller holding only `inventory.manage_medical`
could, under this narrow race, retire an item outside the domain their
permission grants them.

**Where:** `app/api/v1/endpoints/medical_supplies.py` —
`retire_medical_item`; `app/services/inventory_service.py` —
`retire_item`.

**Fix:** `retire_item` gained an optional `required_item_types` parameter.
When given, it re-validates domain membership (via the existing
`category_in_domain` helper) against the item's `category_id` _after_
`_get_item_locked` returns — by which point no concurrent write to this
item's `category_id` can land until this transaction commits, so the
answer cannot go stale under it the way the preflight check could.
`retire_medical_item` now passes `required_item_types=MEDICAL_ITEM_TYPES`
alongside its existing preflight (kept as a fast-fail for the common,
non-race case, consistent with every sibling route on this router). The
general `inventory.py` retire route passes nothing, so this adds no
behavior or query cost there.

**Guard tests:** `TestRetireItem` in `test_inventory_service.py` gained 3
cases — a failing domain re-check returns "Item not found" without ever
reaching a commit, a passing check proceeds normally, and omitting
`required_item_types` (the general route's call shape) skips the check
entirely (`category_in_domain` never awaited). `TestItemDomainPinning` in
`test_medical_supplies_domain.py` was extended to assert
`retire_medical_item` passes `required_item_types=MEDICAL_ITEM_TYPES`
through to the service.

### Completion gate (pass 6)

| Check                                                                                                                                                                            | Result                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `flake8` / `black --check` / `isort --check-only` (inventory_service.py, medical_supplies.py, all touched tests)                                                                 | clean                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                | PASSED — single head, no schema change |
| `test_inventory_service.py` + `test_medical_supplies_domain.py` + `test_capacity_locking.py` + `test_inventory_identity_map_staleness.py` + `test_inventory_lot_stock_levels.py` | 169 passed                             |
| `test_endpoint_auth_coverage.py`                                                                                                                                                 | 1 passed                               |
| `pytest -k "inventory or medical_supplies"` (full scoped run)                                                                                                                    | 738 passed, 1 pre-existing skip        |
| `pytest tests/` (full backend suite)                                                                                                                                             | 11,461 passed, 21 pre-existing skips   |

MSUP-4, MSUP-11, and MSUP-15 remain the only open, flagged items. MSUP-18,
MSUP-19, and MSUP-20 are new fixes; MSUP-1 through MSUP-17 all re-verified
intact (no code in this round touched their fixes beyond the two methods
named above).

## Pass 7 — 2026-09-06

A seventh Codex round, reviewing the commit that fixed MSUP-20, found that
fix's own re-check still had a gap in the same shape as MSUP-19.

### MSUP-21 — LOW/MED — MSUP-20's domain re-check locked the item but not the separate category row it queried — ✅ FIXED (supersedes MSUP-20)

**What:** MSUP-20 made `retire_item`'s domain re-check read the _locked_
item's `category_id`, which is correct — but the `category_in_domain`
call it then made was still a plain (non-locking) read against the
_separate_ `InventoryCategory` row. Locking `InventoryItem` does not lock
`InventoryCategory`, and `retire_medical_item`'s own preflight
(`_require_medical_item`) already executes a plain read before
`retire_item` is even called — under REPEATABLE READ, that preflight read
is what establishes this transaction's snapshot (the snapshot is taken at
the transaction's _first_ read, not per-statement). So a plain
`category_in_domain` read later in the same transaction, no matter how
late, still answers from that same pre-race snapshot: if a broad
`inventory.manage` caller changes the _category's own_ `item_type` (medical
→ gear) while this retirement is in flight, the re-check could still see
the old, medical `item_type` and let the retirement through. This is
exactly the same root cause as MSUP-19 (a lock on one row does not make an
unrelated plain read of another row current), just found one call site
later — the category check MSUP-20 added had the identical gap MSUP-19 had
already fixed for the checkout/issuance counts on the very same PR.

**Where:** `app/services/inventory_service.py` — `category_in_domain`,
`retire_item`.

**Fix:** `category_in_domain` gained an optional `for_update: bool = False`
parameter (default unchanged — every other caller is a stateless preflight
with nothing of its own to lock, so a plain read stays the default and
this adds no cost or behavior change to them). `retire_item`'s domain
re-check now passes `for_update=True`, making that read bypass the
transaction's snapshot the way `_get_item_locked` and MSUP-19's blocker
counts already do.

**Guard tests:** new `TestCategoryInDomainForUpdate` in
`test_inventory_service.py` (2 cases, compiled-SQL capture matching
`TestGetCategoriesDefaultLimit`'s pattern) — the default call compiles
with no `FOR UPDATE`, `for_update=True` compiles with it. Verified
fail-before (failed against the plain read) / pass-after.
`test_retire_item_rechecks_domain_under_the_lock` updated to assert
`category_in_domain` is now called with `for_update=True`.

### Completion gate (pass 7)

| Check                                                                                                                                                                            | Result                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `flake8` / `black --check` / `isort --check-only` (inventory_service.py, test_inventory_service.py)                                                                              | clean                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                | PASSED — single head, no schema change |
| `test_inventory_service.py` + `test_medical_supplies_domain.py` + `test_capacity_locking.py` + `test_inventory_identity_map_staleness.py` + `test_inventory_lot_stock_levels.py` | 171 passed                             |
| `pytest -k "inventory or medical_supplies"` (full scoped run)                                                                                                                    | 740 passed, 1 pre-existing skip        |
| `pytest tests/` (full backend suite)                                                                                                                                             | 11,463 passed, 21 pre-existing skips   |

MSUP-4, MSUP-11, and MSUP-15 remain the only open, flagged items. MSUP-21
is a new fix (supersedes MSUP-20); MSUP-1 through MSUP-20 all re-verified
intact.

## Pass 8 — 2026-09-06

An eighth Codex round, reviewing the commit that fixed MSUP-21, found that
MSUP-16's backend retire route had no frontend consumer — the capability
it exists to restore was still unreachable through the shipped app.

### MSUP-22 — MED — the medical retire route MSUP-16 added had no frontend caller, so a medical-only manager still had no way to retire an item through the app — ✅ FIXED

**What:** MSUP-16 added `POST /medical-supplies/items/{id}/retire` because
closing the `active`/RETIRED bypass (MSUP-7→13) left a caller holding only
`inventory.manage_medical` with no way to retire a medical item at all.
But `medicalSuppliesService.ts` had no `retireItem` method, and
`MedicalSuppliesPage.tsx`'s per-row actions offered only Edit. The
existing `inventoryService.retireItem` calls the _general_ inventory
route, which still requires the broader `inventory.manage` — so a
medical-only manager using the shipped SPA still had no path to retire an
item. The backend fix was real but invisible: the regression MSUP-16
exists to close was still present from that manager's actual vantage
point, the app.

**Where:** `frontend/src/services/medicalSuppliesService.ts`,
`frontend/src/modules/medical-supplies/pages/MedicalSuppliesPage.tsx`.

**Fix:** added `medicalSuppliesService.retireItem(itemId, notes?)`,
posting to the medical-domain route MSUP-16 added. Added a Retire action
next to Edit in the medical supplies table (same `canManage` gate as
Edit), behind a `useConfirm()` dialog (Pitfall #16 — never
`window.confirm`) since retirement cannot be undone, with the existing
`react-hot-toast` success/error pattern this module's own item form modal
already uses.

**Guard tests:** `MedicalSuppliesPage.test.tsx` gained 2 cases — a Retire
button is offered per row to a manager, and confirming it calls
`medicalSuppliesService.retireItem` with the item's id (posting to the
medical-domain route, not the general one `inventoryService.retireItem`
would have hit).

### Completion gate (pass 8)

| Check                                                                                | Result                          |
| ------------------------------------------------------------------------------------ | ------------------------------- |
| Frontend: `npm run typecheck`                                                        | clean                           |
| Frontend: `eslint` (medicalSuppliesService.ts, MedicalSuppliesPage.tsx and its test) | clean                           |
| `MedicalSuppliesPage.test.tsx`                                                       | 49 passed (47 existing + 2 new) |
| `vitest run src/modules/medical-supplies`                                            | 65 passed                       |

MSUP-4, MSUP-11, and MSUP-15 remain the only open, flagged items. MSUP-22
is a new fix, completing MSUP-16's originally-intended capability end to
end; MSUP-1 through MSUP-21 are backend-only and unaffected by this
frontend-only change.

## Pass 9 — 2026-09-06

A ninth Codex round found two more real, mechanically-fixable bugs, and one
finding broad enough that it needs a scoped follow-up rather than a patch
in this already nine-round PR.

### MSUP-23 — MED — `assign_item_to_user`, `checkout_item`, and `issue_from_pool` locked the item with a duplicated inline SELECT missing `populate_existing` — ✅ FIXED

**What:** These three methods each had their own inline
`select(InventoryItem)...with_for_update()` instead of calling the shared
`_get_item_locked` helper — identical in shape to the exact bug MSUP-10
fixed for `add_lot` and MSUP-13 fixed for `retire_item`. `distribute_items`
(the scan/distribution batch flow) preloads a candidate item unlocked via
`_lookup_by_item_id`/`lookup_by_code`, in the same session/transaction,
before calling into whichever of these three the item's tracking type
routes it to. Without `populate_existing`, a concurrent write racing that
window (e.g. a retirement committing while the batch request waited on the
lock) would be invisible: SQLAlchemy's identity map hands back the stale,
pre-race Python object from the preload rather than the row the locking
SELECT itself just fetched — letting an assignment, checkout, or pool
issuance land on a now-retired item, the exact hidden-held state this
whole PR exists to prevent, from the opposite direction.

**Where:** `app/services/inventory_service.py` — `assign_item_to_user`,
`checkout_item`, `issue_from_pool`.

**Fix:** all three now call `_get_item_locked(item_id, organization_id)`
instead of duplicating the inline SELECT, matching `unassign_item` and the
maintenance-completion paths, which already did.

**A test-writing pitfall worth recording:** the first version of this
fix's regression test used `assert peek.scalar_one().status == ...` —
matching `retire_item`'s own staleness test's style — and it passed
against the _unfixed_ code, silently proving nothing. The two tests are
demonstrating different mechanisms: `retire_item`'s original bug
(pre-MSUP-13) was an entirely **unlocked** read (`get_item_by_id`, no
`FOR UPDATE` at all) — plain Pitfall #27 snapshot staleness, which persists
for the whole transaction regardless of whether the peeked Python object
is still referenced. This bug is **identity-map object** staleness: the
locking SELECT's SQL genuinely fetches current data, but SQLAlchemy only
overwrites an _already-loaded_ cached object's attributes when
`populate_existing=True` is set. Testing that requires an object that is
still loaded — and SQLAlchemy's identity map holds it by weak reference,
so an unreferenced peek (`peek.scalar_one().status == ...`, matching the
retire_item test's shape) is garbage-collected the moment the statement
finishes, and the next query then legitimately builds a fresh object
regardless of the bug. Confirmed empirically: the same peek query with
and without binding its result to a kept-alive local variable gave
opposite outcomes against identical unfixed code. Fixed by binding the
peek to `cached_item` and keeping it referenced through the rest of the
test, matching MSUP-10's own `add_lot` staleness test
(`test_add_lot_carries_forward_the_current_quantity_not_a_stale_cache`),
which already does this correctly. The lesson: an identity-map-staleness
test needs a _referenced_ stale object to demonstrate anything; a
snapshot-staleness test (no lock at all) does not.

**Guard tests:** `test_capacity_locking.py` gained
`TestLockedMutationsUseTheSharedHelper.test_assign_checkout_and_issue_use_get_item_locked`
(static, asserts all three call `_get_item_locked`, not an inline SELECT).
`test_inventory_identity_map_staleness.py` gained
`test_checkout_item_sees_a_concurrent_retirement_not_its_own_stale_cache`
(the two-real-session, kept-alive-reference test described above) —
verified failing against the reverted inline-SELECT code and passing
after.

### MSUP-24 — MED — the pool-issuance retirement check was skipped once an item's tracking type was switched away from POOL — ✅ FIXED

**What:** `_deactivation_block_reason`'s unreturned-pool-issuance check
ran only `if item.tracking_type == TrackingType.POOL`. `tracking_type` is
an ordinary field on the generic `update_item` PATCH with no check against
outstanding holdings, so a caller could switch a pool item to `individual`
specifically to skip this check, then retire the item over units a member
still has checked out — an `ItemIssuance` row persists independently of
whatever tracking_type the item is relabeled to later, so gating the
check on the item's _current_ value was never correct.

**Where:** `app/services/inventory_service.py` — `_deactivation_block_reason`.

**Fix:** the pool-issuance count now runs unconditionally, matching the
active-checkout count just above it (which was never gated). An
individual-tracked item with no issuance history simply gets a harmless
zero-row count.

**Guard tests:** `TestRetireItem` in `test_inventory_service.py` gained
`test_retire_blocked_by_a_pool_issuance_even_after_tracking_type_changed`.
`test_capacity_locking.py` gained
`TestRetireItemBlockerCounts.test_the_pool_issuance_check_is_not_gated_on_tracking_type`
(static, asserts `TrackingType.POOL` no longer appears in
`_deactivation_block_reason`'s source).

### MSUP-25 — LOW/MED, ✅ FIXED 2026-10-05 — every other medical-domain write shares retire_item's original preflight-then-mutate TOCTOU shape

> **Fixed 2026-10-05 (owner chose the per-method under-lock recheck).**
> `InventoryService._items_in_domain_locked` generalizes `retire_item`'s
> recheck: it locks the item rows (id order) so `category_id` cannot move,
> then reads each category with `category_in_domain(..., for_update=True)`.
> `update_item` (which now always locks for a domain caller, and also
> rechecks a target `category_id`), `add_lot`, `add_lots_bulk` (raises
> `ItemOutsideDomainError`, mapped to the route's 404, and receives nothing),
> `update_lot` and `delete_lot` take `required_item_types`, and every
> medical-supplies write route passes `MEDICAL_ITEM_TYPES`. Callers that pass
> nothing are unchanged. The maintenance-completion bypass is closed too:
> `create_maintenance_record` and `update_maintenance_record` refuse a
> `condition_after` of RETIRED with the same message `update_item` gives,
> and the maintenance form no longer offers it. Tests:
> `tests/test_medical_supply_domain_under_lock.py`,
> `tests/test_medical_supplies_domain.py::TestEveryWriteRechecksUnderTheLock`,
> `InventoryMaintenancePage.test.tsx`.

**What:** `update_medical_item`, `add_medical_item_lot`,
`receive_medical_delivery`, `update_medical_lot`, and `delete_medical_lot`
all validate domain membership via a plain-read preflight
(`_require_medical_item`/`_require_medical_category`) _before_ calling
into the underlying `InventoryService` mutation, exactly like
`retire_medical_item` did before MSUP-20/21. If a broad `inventory.manage`
caller reclassifies the item or its category between that preflight and
the mutation's own lock (where one exists), a medical-only caller could
mutate a row that raced out of their domain in the same narrow window
MSUP-20/21 closed for retirement specifically.

**Why flagged, not fixed here:** this is the same root shape as
MSUP-20/21, but generalizing the fix means auditing and instrumenting five
more mutation paths individually — `update_item`'s `needs_lock` branching,
`add_lot`'s two-phase locked carry-forward, `add_lots_bulk`'s per-line
loop, and `update_lot`/`delete_lot`, which mutate `InventoryLot` rows and
may not lock the parent `InventoryItem` at all today. Each needs its own
locked re-validation designed against its own transaction shape, the way
`retire_item`'s was — not a single mechanical patch. The severity is also
genuinely lower than retirement's: these are same-organization,
non-destructive field edits (rename, quantity, lot dates), not an
irreversible removal from active inventory, and the race requires a
category reclassification to land in the same narrow window as a
non-destructive edit — narrower, lower-impact, and effort-disproportionate
to fix as a ninth-round patch on a PR already this deep into the same
question. Recorded here so it is not silently dropped; a follow-up pass
should design one shared "validate domain under this mutation's own lock"
contract and apply it to all five, rather than resolving each ad hoc.

### Completion gate (pass 9)

| Check                                                                                                                                                                            | Result                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `flake8` / `black --check` / `isort --check-only` (inventory_service.py, all touched backend test files)                                                                         | clean                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                | PASSED — single head, no schema change |
| `test_inventory_service.py` + `test_capacity_locking.py` + `test_inventory_identity_map_staleness.py` + `test_medical_supplies_domain.py` + `test_inventory_lot_stock_levels.py` | 175 passed                             |
| `pytest -k "inventory or medical_supplies"` (full scoped run)                                                                                                                    | 742 passed, 1 pre-existing skip        |
| `pytest tests/` (full backend suite)                                                                                                                                             | 11,467 passed, 21 pre-existing skips   |

MSUP-4, MSUP-11, MSUP-15, and the new MSUP-25 are the only open, flagged
items. MSUP-23 and MSUP-24 are new fixes; MSUP-1 through MSUP-22 all
re-verified intact.

## Pass 10 — 2026-09-06

A tenth Codex round found that MSUP-13's own fix broke two already-shipped
frontend flows outright, plus one more bypass in the same shape as
MSUP-25's flagged class.

### MSUP-26 — MED — MSUP-13's status/condition-RETIRED rejection deterministically broke two shipped frontend flows — ✅ FIXED

**What:** `InventoryItemsPage.tsx`'s "Bulk Status Change" picker and
`ItemFormModal.tsx`'s Condition dropdown both still offered `Retired` as a
selectable option and, on selection, submitted exactly the
`status`/`condition` RETIRED pair MSUP-13 made `update_item` reject
outright. Both controls shipped before MSUP-7 through MSUP-13 existed;
none of those rounds' frontend-caller searches caught them because they
don't literally send `active` — same shape as MSUP-16/22 (a real
capability broken by this PR's own fix chain, not a pre-existing gap), but
here the break is a guaranteed 400 on every use of two already-shipped
controls, not a narrow permission-holder's missing path.

**Where:** `frontend/src/modules/inventory/pages/InventoryItemsPage.tsx`
(bulk status picker), `frontend/src/modules/inventory/components/ItemFormModal.tsx`
(Condition picker).

**Fix:** both pickers now filter `retired` out of their options
(`STATUS_OPTIONS`/`ITEM_CONDITION_OPTIONS` themselves are untouched, since
both are also used for filter dropdowns and label lookups elsewhere that
still need `retired` to remain a valid, displayable value). Retiring
continues to be reachable only through the dedicated Retire action
already present in both pages' per-row actions.

**Guard tests:** `ItemFormModal.test.tsx`'s
`test_derives_a_retired_status_from_a_retired_condition` (which exercised
the now-removed option) was replaced with a test asserting `Retired` is
absent from the rendered options.
`InventoryItemsPage.test.tsx` gained the equivalent assertion for the bulk
status picker.

### MSUP-27 — MED — `update_item` let a caller silently reopen an already-retired item's status — ✅ FIXED

**What:** MSUP-13's reject condition only catches a payload _entering_
retirement (`active` present, or a `status`/`condition` pair of RETIRED).
It says nothing about an _already-retired_ item's `status`/`condition`
being changed to something else — `PATCH {"status": "available",
"condition": "good"}` on a retired item touches neither of the guarded
values, so it passes through untouched. Since `active` is never mentioned
in that payload, it stays `false` while `status` becomes `available` —
and `assign_item_to_user`/`checkout_item` gate on `status`, not `active`,
so the item could be handed to a member while remaining hidden from every
active-inventory listing. Nothing in this codebase reactivates a retired
item (re-confirmed again this round), so there was never a legitimate
transition here to preserve.

**Where:** `app/services/inventory_service.py` — `update_item`.

**Fix:** added a second reject condition: if the item is currently
inactive (`not item.active`) and the update touches `status` or
`condition` at all, reject with a clear error. Fields unrelated to
status/condition (name, storage location, notes, etc.) remain editable on
a retired item for record-keeping.

**Guard tests:** `TestUpdateItemRejectsActive` gained
`test_rejects_reopening_a_retired_items_status` (verified fail-before/
pass-after) and `test_a_retired_items_unrelated_fields_stay_editable`
(confirms the guard is scoped to status/condition, not every field).

**Also discovered, folded into MSUP-25's flagged scope rather than fixed
separately:** the maintenance-completion path
(`complete_maintenance`/`InventoryMaintenancePage.tsx`'s "Condition After
Work" picker) can independently write a RETIRED condition, and
`_enforce_state_invariant`'s auto-correction then sets `status = RETIRED`
too — entirely outside `update_item` and this round's guard, with none of
`retire_item`'s locking, blocker checks, or audit trail, and leaving
`active` untouched (`True`). This is the same systemic shape MSUP-25 already
flags (a write path other than `retire_item` producing retirement-equivalent
state); recorded here as a concrete second instance for the same follow-up
pass to address, not fixed now for the same scope/severity reasons MSUP-25
was flagged rather than fixed.

### Completion gate (pass 10)

| Check                                                                                               | Result                                 |
| --------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `flake8` / `black --check` / `isort --check-only` (inventory_service.py, test_inventory_service.py) | clean                                  |
| `python3 scripts/validate_migrations.py --strict`                                                   | PASSED — single head, no schema change |
| `test_inventory_service.py`                                                                         | 97 passed                              |
| `pytest -k "inventory or medical_supplies"` (full scoped run)                                       | 744 passed, 1 pre-existing skip        |
| `pytest tests/` (full backend suite)                                                                | 11,469 passed, 21 pre-existing skips   |
| Frontend: `npm run typecheck`, `eslint`                                                             | clean                                  |
| `InventoryItemsPage.test.tsx` + `ItemFormModal.test.tsx`                                            | 52 passed                              |

MSUP-4, MSUP-11, MSUP-15, and MSUP-25 (now covering a second concrete
instance, the maintenance-completion path) are the only open, flagged
items. MSUP-26 and MSUP-27 are new fixes; MSUP-1 through MSUP-24 all
re-verified intact.

## Pass 11 — 2026-09-11

Routine rotation re-verification, not triggered by a Codex round on an open
PR — pass 10 closed out its own PR (#2301) five days prior, and the general
inventory feature's own security review (INV-11 pass 4, PR #2422, merged
2026-09-08) already independently re-verified this same fix chain from its
side. This pass re-reads the router, every `InventoryService` method it
calls, and the frontend module against current code, rather than trusting
either prior write-up.

### Scope

Read in full: `backend/app/api/v1/endpoints/medical_supplies.py` (still 763
L, still 15 routes — up one route from pass 3's 14, per MSUP-16's retire
route added at pass 5). Re-read directly against current line numbers
(`inventory_service.py` grew again, ~9,995 L at pass 3/4 to 11,169 L now,
from unrelated inventory features and INV-11's own pass 4 fixes landing
since): `create_category`/`get_categories`/`update_category` (:798-957),
`get_item_by_id`/`_get_item_locked`/`update_item`/
`_deactivation_block_reason`/`retire_item` (:2560-2897),
`get_low_stock_items_for_alerts`/`category_in_domain`/`item_in_domain`/
`items_in_domain`/`lot_in_domain`/`list_lots`/
`_carry_forward_column_stock`/`add_lot`/`add_lots_bulk`/`update_lot`/
`delete_lot`/`get_expiring_lots` (:7329-8001). Also read, for the first time
at this depth in this rotation's own MSUP-23 file (prior passes covered the
backend only, per each pass's own stated scope): the five frontend files
under `frontend/src/modules/medical-supplies/` plus
`frontend/src/services/medicalSuppliesService.ts`.

Every route enumerated for its auth dependency and permission string (not
spot-checked) — all 15 still carry `Depends(get_db)` +
`Depends(require_permission(...))`, still domain-first
(`inventory.view_medical`/`inventory.manage_medical` OR'd against the broad
`inventory.view`/`inventory.manage`), matching the router's own module
docstring.

### Re-verified against current code — all fixes hold

Every prior fix (MSUP-1 through MSUP-24, MSUP-26, MSUP-27) was re-read at
its current location, not assumed from the line numbers in earlier passes:

- **MSUP-1** (`apply_updates`, not `setattr` loops) — `update_category`
  (:915), `update_item` (:2763), `update_lot` (:7933) all still route
  through it.
- **Domain pinning** (`category_in_domain`/`item_in_domain`/
  `items_in_domain`/`lot_in_domain`, :7405-7548) — all four still
  org-scoped on both sides of their join, fail closed.
- **MSUP-2/9** — `items_in_domain`'s bulk one-query domain check (:605 in
  the router) and `get_categories`' `limit: int = 5000` default (:834)
  both unchanged.
- **MSUP-3** — `medical_supply_summary`'s `low_stock`/`total_items` split
  (router :752-758) still reads `low_stock` from
  `get_low_stock_items_for_alerts` (uncapped,
  `reorder_point IS NOT NULL`-filtered before any row loads) and
  `total_items` from a separate `limit=1` call — neither depends on a
  page-size cap.
- **MSUP-5/6** — `update_medical_category`/`update_medical_item` still
  audit on success (router :228, :443), and the `fields_updated` snapshot
  in `update_medical_category` (:213) is still taken _before_
  `service.update_category()`'s in-place `metadata` → `extra_data` rename.
- **MSUP-7/12/13/27** — `update_item` (:2629) still rejects `active`, a
  `status`/`condition` RETIRED pair, and (MSUP-27) any `status`/`condition`
  change on an already-inactive item (:2702-2722); `retire_item` alone sets
  the triple (`status`/`condition`/`active`) together (:2875-2877).
- **MSUP-8/14** — `get_item_by_id`'s `attach_lot_stock` parameter (:2564)
  still defaults `False` and `get_medical_item` still passes `True`
  (router :334); confirmed the frontend companion (MSUP-14,
  `ItemDetailPage.tsx`'s `onHandQuantity()` call) separately, see below.
- **MSUP-10/18** — `_carry_forward_column_stock`'s locking SELECT (:7623)
  still locks unconditionally (`quantity > 0` filtered in Python _after_
  the lock, :7635) with `populate_existing=True` (:7630).
- **MSUP-16/22** — `retire_medical_item` (router :458) still exists,
  still domain-checked via `_require_medical_item` plus
  `required_item_types=MEDICAL_ITEM_TYPES` passed to `retire_item`
  (:490-496); `medicalSuppliesService.retireItem` and
  `MedicalSuppliesPage.tsx`'s Retire action (confirmed directly, see
  below) still call the medical-domain route, not the general one.
- **MSUP-19** — both blocker counts in `_deactivation_block_reason`
  (:2797, :2813) still add `.with_for_update()`.
- **MSUP-20/21** — `retire_item`'s domain re-check (:2863-2869) still
  passes `for_update=True` into `category_in_domain` (:7410), which still
  defaults `for_update=False` for every other (stateless-preflight)
  caller.
- **MSUP-23** — `assign_item_to_user` (confirmed at :2921) still calls
  `_get_item_locked`, not a duplicated inline `SELECT ... FOR UPDATE`.
- **MSUP-24** — the pool-issuance blocker count (:2813-2819) still runs
  unconditionally, with no `tracking_type == POOL` gate in its source.
- **MSUP-26** — not independently re-verified this pass (frontend files
  outside this module's own directory were not re-read); no reason to
  suspect drift, since nothing in `inventory_service.py`'s diff since pass
  10 touches `ItemStatus`/`ItemCondition` option lists.

No regression, no drift, and — checking the one commit that landed in
`inventory_service.py` between pass 10 and today
(`4648783098`, "only an inspection may move an item's inspection clock",
2026-09-11) — no interaction with anything this router or its domain-pinning
helpers depend on: that fix is confined to `create_maintenance_record`'s
inspection-date logic, a different method entirely.

### Frontend module, read for the first time at this depth

`medical_supplies.py`'s own docstring and prior passes' "Frontend: not
reviewed this pass — backend only" note left the module's five component/
page files and its service wrapper unread by this rotation's own findings
file until now (MSUP-14/22 touched specific frontend files as fixes, but
neither pass read the whole module). All read in full this pass:

- **`services/medicalSuppliesService.ts`** — every method goes through the
  shared, cached `apiClient` (not a bespoke instance missing the auth/CSRF
  interceptors, the shape Pitfall #7 warns about). Its own header comment
  states the caching rationale correctly and consistently with the
  domain's own "Verified good" note above: this is department stock (item
  names, lot numbers, quantities), not PHI, unlike the similarly-named
  `/medical-screening/` endpoints — confirmed against
  `frontend/src/utils/apiCache.ts`'s `UNCACHEABLE_PREFIXES`, which excludes
  `/medical-screening/` but not `/medical-supplies/`, matching the stated
  design.
- **`MedicalItemFormModal.tsx`** — uses `blankToNull`/`numberOrNull` on the
  update path and `|| undefined` on the create path (Pitfall #1, both
  directions correct). **Already lot-stocked-aware**: `isLotStocked` hides
  the editable Quantity input behind a read-only "N from stock lots" note
  and omits `quantity` from the update payload entirely when the item is
  lot-stocked (`...(isLotStocked ? {} : { quantity: numberOrNull(...) })`).
  This is the medical-domain-specific counterpart to MSUP-15's flagged gap
  in the _general_ inventory module's `ItemFormModal.tsx` — confirmed by
  direct comparison that the general file (`modules/inventory/components/
ItemFormModal.tsx`) has no `is_lot_stocked`/`isLotStocked` reference
  anywhere in it, so MSUP-15's gap is real and unchanged there, but does
  **not** reach a medical item through this module's own screens
  (`MedicalSuppliesPage.tsx` renders only this file's modal, never the
  general one). It is still reachable for a medical item through the
  _general_ Inventory page, since a broad `inventory.manage` holder's
  `ItemDetailPage.tsx`/`ItemFormModal.tsx` flow is not domain-filtered
  (`GET /inventory/items/{id}` and `PATCH /inventory/items/{id}` both take
  `inventory.manage`/`inventory.view` alone, with no
  `exclude_item_types=MEDICAL_ITEM_TYPES` the _list_ routes carry) —
  additive by the router's own stated design (`inventory.manage` covers
  medical stock too), not a new gap, but worth stating precisely since
  MSUP-15's original write-up did not scope which module the risk actually
  lives in. KNOWN_LIMITATIONS.md's MSUP-15 row, added this pass (it was
  never mirrored there before), records this precisely.
- **`MedicalCategoriesPage.tsx`**, **`MedicalSupplyItemPicker.tsx`**,
  **`ReceiveDeliveryModal.tsx`**, **`MedicalSuppliesPage.tsx`** — all use
  `blankToNull`/`numberOrNull` or `|| undefined` correctly per their
  create/update distinction; retirement goes through `useConfirm()` (never
  `window.confirm`, Pitfall #16); every manage-gated control checks
  `checkPermission('inventory.manage_medical') ||
checkPermission('inventory.manage')`, matching the backend's OR-gate
  exactly; `ReceiveDeliveryModal.tsx`'s "blank row vs. incomplete row"
  validation matches the backend's own all-or-nothing delivery semantics.
  No new finding in any of the four.

### Documentation drift found and corrected — not a code finding

**`docs/KNOWN_LIMITATIONS.md`'s row for MSUP-11 was labeled MSUP-10.** The
row (added at pass 3) describes `list_lots` having no row cap — which pass
3's own findings doc numbers **MSUP-11** — but its trailing citation and
inline "see ... MSUP-10" both said MSUP-10, which is pass 3's _other_,
already-fixed finding (the `add_lot` opening-balance race in
`_carry_forward_column_stock`). A reader following the KNOWN_LIMITATIONS
citation to "MSUP-10" would land on the wrong section and could
mistakenly conclude `list_lots`'s cap gap was fixed. Corrected in place;
no code or behavior change.

**MSUP-15 and MSUP-25 were never mirrored into `KNOWN_LIMITATIONS.md` at
all**, across passes 4 (MSUP-15) and 9/10 (MSUP-25) — both are genuine
owner-decision items per CLAUDE.md's step 6/7 instructions ("mirror any
owner-decision items into KNOWN_LIMITATIONS.md"), and this pass adds them
(see the two new rows described above, and their exact text in the diff).

### Findings

None. This pass found no new code defect, confirmed every prior fix
(MSUP-1 through MSUP-27) still holds against current code with no drift,
and confirmed the four still-open flagged items (MSUP-4, MSUP-11, MSUP-15,
MSUP-25) remain accurately described. The only changes this pass makes are
the two `KNOWN_LIMITATIONS.md` corrections above — both documentation
accuracy, not security fixes.

### Completion gate (pass 11)

| Check                                                                                                                                                                            | Result                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                    | clean                                              |
| `black --check app/ tests/ alembic/`                                                                                                                                             | clean — 1581 files unchanged                       |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                        | clean                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                | PASSED — 443 revisions, single head `0533644945cd` |
| `test_medical_supplies_domain.py` + `test_inventory_service.py` + `test_capacity_locking.py` + `test_inventory_identity_map_staleness.py` + `test_inventory_lot_stock_levels.py` | 180 passed                                         |
| `test_endpoint_auth_coverage.py`                                                                                                                                                 | 1 passed                                           |
| `pytest -k "inventory or medical_supplies"` (full scoped run)                                                                                                                    | 849 passed, 1 pre-existing skip                    |
| Frontend: `npm run typecheck`                                                                                                                                                    | clean                                              |
| Frontend: `npm run lint`                                                                                                                                                         | clean — exit 0                                     |

No migration, no schema change, no source-code change. Only
`docs/KNOWN_LIMITATIONS.md` (two corrections/additions) and this findings
file changed. MSUP-4, MSUP-11, MSUP-15, and MSUP-25 remain the only open,
flagged items; MSUP-1 through MSUP-27 all re-verified intact.
