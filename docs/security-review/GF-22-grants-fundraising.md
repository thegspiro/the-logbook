# Security Review — Grants & Fundraising

**Prefix:** `GF` · **Iteration:** 22 · **Reviewed:** 2026-08-26 (pass 1),
2026-08-30 (pass 2), 2026-09-05 (pass 3), 2026-09-11 (pass 4), 2026-09-15
(pass 5), 2026-10-03 (pass 6), 2026-10-07 (pass 7), 2026-10-16 (pass 8),
2026-10-20 (pass 9), 2026-10-24 (pass 10), 2026-10-27 (pass 11), 2026-10-30
(pass 12), 2026-11-02 (pass 13), 2026-11-10 (pass 14), 2026-11-21 (pass 15),
2026-11-25 (pass 16), 2026-11-30 (pass 17), 2026-12-03 (pass 18), 2026-12-06
(pass 19), 2026-12-14 (pass 20), 2026-12-30 (pass 21) · **PR:**
[#1904](https://github.com/thegspiro/the-logbook/pull/1904)
(pass 1), pass 7 merged as commit `9da13118` (no PR — pushed directly), pass
6 merged as PR [#2875](https://github.com/thegspiro/the-logbook/pull/2875),
pass 8 merged as PR [#3339](https://github.com/thegspiro/the-logbook/pull/3339),
pass 9 merged as PR [#3454](https://github.com/thegspiro/the-logbook/pull/3454),
pass 10 merged as PR [#3633](https://github.com/thegspiro/the-logbook/pull/3633),
pass 11 merged as PR [#3765](https://github.com/thegspiro/the-logbook/pull/3765),
pass 12 merged as PR [#3847](https://github.com/thegspiro/the-logbook/pull/3847),
pass 13 merged as PR [#3962](https://github.com/thegspiro/the-logbook/pull/3962),
pass 14 merged as PR [#4226](https://github.com/thegspiro/the-logbook/pull/4226),
pass 15 merged as PR [#4503](https://github.com/thegspiro/the-logbook/pull/4503),
pass 16 merged as PR [#4697](https://github.com/thegspiro/the-logbook/pull/4697),
pass 17 merged as PR [#4794](https://github.com/thegspiro/the-logbook/pull/4794),
pass 18 merged as PR [#4900](https://github.com/thegspiro/the-logbook/pull/4900),
pass 19 merged as PR [#4999](https://github.com/thegspiro/the-logbook/pull/4999),
pass 20 merged as PR [#5245](https://github.com/thegspiro/the-logbook/pull/5245),
pass 21 (this PR)

---

## Pass 21 (2026-12-30, watchdog pickup) — real, substantial delta: grant spending through Finance, a grant-overrun cover account, Zeffy "mark handled", campaign totals counting event money, and the GF2-28/GF2-35/GF2-49 fixes already landed by the owner process; 0 fixed by this pass itself, 0 new findings

**Step 0.** `gh api repos/thegspiro/the-logbook/pulls?state=open\&per_page=100` filtered to a `claude/security-review-` head returned zero rows, re-checked immediately before this pass's own PR. PR #5930 (Feature 21, Admin hours, pass 21) had already merged (`merged_at` `2026-12-30T05:56:21Z`, confirmed via `gh api .../pulls/5930`); its diff touched only `docs/security-review/AH-21-admin-hours.md` and `docs/security-review/PROGRESS.md`, so, per the skill's "a docs-only PR is not a recordable event" rule, nothing beyond clearing `PROGRESS.md`'s Open PR row was recorded from it. Row 22 (Grants & fundraising) was confirmed the next `⬜` row on a freshly-fetched `origin/main` and flipped to `🔄`. The repo clone was shallow; unshallowed (`git fetch --unshallow`) before diffing, since pass 20's merge commit was otherwise unreachable for `merge-base`. `validate_migrations.py --strict` found a single head (`e512cc4b37ce`, 990 revisions) before any review work started — no fork to pick up.

**Backend (declared scope, re-enumerated, not assumed):** `app/api/v1/endpoints/grants.py` (**48** routes, AST-walked — unchanged from pass 20 in count, but not in contents: 4 routes moved permission from `fundraising.manage` to `finance.manage`, see below), `app/api/v1/endpoints/zeffy.py` (**10** routes, up from 9 — `POST /payments/{id}/mark-handled`), `app/api/public/zeffy_webhook.py` (1 route, unchanged, byte-identical to pass 20), `app/services/grant_service.py`, `app/services/fundraising_service.py`, `app/services/grant_federal_programs.py` (byte-identical to pass 20), `app/services/integration_services/zeffy_service.py` (one line changed, see below), `app/services/zeffy_sync_service.py`, `app/models/grant.py`, `app/models/zeffy.py`, `app/schemas/grant.py`, `app/schemas/zeffy.py`, `app/services/public_site_fundraising.py`, `app/services/campaign_public_names.py`, `app/services/grant_reminder_notifications.py`, `app/services/donor_privacy.py`. **Two new files this window, absorbed into this row's scope the way pass 20 absorbed its own two:** `app/services/grant_charges.py` (762 L, the one owner of Finance-driven writes to a grant budget line) and `app/services/campaign_money.py` (72 L, what a campaign has raised, donations plus net event revenue). Also read because it is the new figure-redaction authority this delta introduces for grants: `app/utils/grant_spending.py` (`GRANT_FIGURE_PERMISSIONS`, `viewer_sees_grant_figures`, `warnings_for_viewer`). **Frontend:** `frontend/src/modules/grants-fundraising/` (54 changed files).

### Diff-scoping methodology

Baseline `daa31bba668c3715bd2ab6052be44f1223d84f73` (PR #5245's merge commit, pass 20 — confirmed an ancestor of `origin/main` via `git merge-base --is-ancestor` after unshallowing). 3,329 commits between baseline and head repo-wide. Per declared-scope file: `grants.py` +89/-16, `zeffy.py` +111/-1, `grant_service.py` +469/-192, `fundraising_service.py` +259/-47, `zeffy_sync_service.py` +204/-18, `models/grant.py` +98/-7, `models/zeffy.py` +20/-0, `schemas/grant.py` +59/-1, `schemas/zeffy.py` +27/-2, `public_site_fundraising.py` +34/-31, `campaign_public_names.py` +112/-13, `grant_reminder_notifications.py` +8/-6, `donor_privacy.py` +121/-7; `zeffy_webhook.py`, `grant_federal_programs.py` and `integration_services/zeffy_service.py` empty-or-near-empty. A repo-wide `git diff --name-only` grep for `grant|fundrais|donor|pledge|zeffy|campaign` (case-insensitive) found 5 new migrations (`91eceb9010d2` grant-spend-through-finance, `58196fa56cd7` grant-overrun-cover, `c6e80b4f1a97` message-clears/ack-requests/campaign-address, `c4e8a1d7f253` zeffy-payment-handled, `4d1f8a6b93ce` campaign-totals-count-event-money), the two new grants-side service files above, two new Finance-side service files that stay out of this row's scope (`grant_charges.py`'s own caller-side counterpart is inside `finance_service.py`, Feature 05's file, not duplicated here), roughly 40 new/changed backend test files and a matching set of frontend ones (two new `frontend/src/modules/finance/` component families — `GrantAccountsSection`, `GrantCoverPicker`, `GrantLineSelect`, `GrantWarningsNotice` — which post grants data into Finance's screens and are Feature 05's own files, not this row's), two docs files (`docs/GRANTS_FUNDRAISING_MODULE.md`, `docs/ZEFFY_INTEGRATION.md`), and two design specs under `docs/superpowers/specs/` (`2026-12-16-grant-spend-through-finance-design.md`, `2026-12-20-grant-overrun-cover-design.md`) read in full before the code, per Step 2.

This is a real, substantial delta — unlike several recent zero/near-zero-delta passes — but, like pass 17–20 before it, it is **already-built, already-tested, already-owner-decided** work: every new surface below carries its own inline citation of the pitfall or prior finding it satisfies (GF-7, GF2-28, GF2-35, GF2-49, Pitfall #14c, #26, #27, #35, #36), and `docs/KNOWN_LIMITATIONS.md` already shows GF2-27 through GF2-35 and GF2-49 marked `✅ Owner decision … Built …` — this pass re-verified those resolutions against the actual code rather than taking the checkmark on faith.

### New surface 1: grant spending through Finance (`grant_charges.py`, `#5394`)

A purchase request, check request or expense line can be charged to a grant budget line (`grant_budget_item_id`, nullable FK, `ondelete="RESTRICT"`, mutually exclusive with `budget_id`/`fund_campaign_id`). Approval reserves the amount (`GrantBudgetItem.amount_committed`); the treasurer's payment writes a `GrantExpenditure` with `source=finance`, keyed uniquely on `(finance_entity_type, finance_entity_id)` — a retried or re-delivered payment finds the existing row and returns it rather than double-recording (Pitfall #36), confirmed in `record_finance_spend` (`grant_charges.py:397-467`). Every reservation/recompute is a correctly-ordered locking read-then-write (Pitfall #27): the grant row is always locked before its lines (`lock_grants_of_lines`, `grant_charges.py:178-208`, with the reasoning for that specific order spelled out in its own docstring), and every SUM used to decide an amount is itself a `.with_for_update()` read, not a plain one answering from the transaction's first-read snapshot (`recompute_line_totals`, `_grant_totals`, `available_for` — `grant_charges.py:238-345`). A `finance`-sourced `GrantExpenditure` is read-only on the grant side (`_refuse_finance_row` → `FinanceExpenditureReadOnlyError`, 409, naming the Finance document to edit instead — `grant_service.py:1156-1200, 1230-1235`), and `create_expenditure`/`update_expenditure`/`delete_expenditure` moved from `fundraising.manage` to `finance.manage` (grants.py AST-confirmed below), matching the design's "spending is booked through Finance" rule. `chargeable_grant_lines`/`grant_accounts`/`line_posting` (`grant_charges.py:530-628`) and their schemas (`GrantChargeOptionResponse`, `GrantAccountsGrantResponse`, `GrantAccountsLineResponse` — `backend/app/schemas/finance.py:1471-1538`) carry names and categories only, never an amount or funder — confirmed by reading every field; this is what lets a plain requester's or a fundraising-permission-less treasurer's picker exist at all without leaking grant data to either.

Client-supplied FK validation (Pitfall #14c) holds throughout: `_budget_item_in_application` (`grant_service.py:1050`) ties a hand-entered expenditure's `budget_item_id` to its already-org-scoped application before the recompute write touches it; `get_line_in_org` (`grant_charges.py:116-139`) always joins through `GrantApplication.organization_id`, so a line id from another department 404s rather than resolving. `delete_budget_item` calls `assert_lines_uncharged` before deleting (`grant_service.py:1005-1021`), which is itself a locking read for the same race reason as everything else here (`grant_charges.py:651-671`).

### New surface 2: a grant-overrun cover account, with figures withheld from the requester (`#5600`-era design, cover approvals)

A purchase/check request short of its grant line's remaining balance can name a second, department-budget-line "cover" account. The requester never sees a figure: `ShortfallCheckResponse` is a bare `{short: bool}` (`schemas/finance.py:1497-1503`), `GrantChargeOptionResponse`/`GrantAccountsGrantResponse` carry no amounts (above), and every response that does carry `grant_warnings`/`grant_portion`/`cover_portion` is routed through one function, `redact_grant_figures` (`finance.py:4626-4635`), which this pass confirmed by grep is reached from every `.model_validate(pr)`/`.model_validate(cr)` call site in `finance.py` that does not already go through `_as_viewer`/`_with_payment_warnings`/`_with_approval_steps` (all of which end in it) — no site returns a raw, unredacted payload. `GRANT_FIGURE_PERMISSIONS` (`grant_spending.py:108-113`: `fundraising.view`, `finance.view`, `finance.approve`, `finance.manage`) is the one list every redaction check reads. The `shortfall-check` endpoint — the one place a figure-free binary answer could still be probed by trying amounts — is rate-limited at 10/caller/line/day for exactly that reason (`finance.py:3203-3225`, citing the owner's 2026-12-21 acceptance of the residual risk, which is also recorded in `KNOWN_LIMITATIONS.md:227`). Separation of duties on the cover decision is enforced server-side, not merely by the picker excluding lines the requester owns: `_authorize_cover_actor` (`finance_service.py:6175-6225`) calls `assert_different_person` unconditionally (the requester never acts, override or not) before resolving the cover line's _current_ owner and checking an override holder's reason when nobody there can act.

**Out of this row's scope, flagged for Finance's own rotation (row 05):** the cover-approval feature (`grant_cover_approvals` table, `cover_budget_id`/`grant_portion`/`cover_portion` on `purchase_requests`/`check_requests`, the ~2,000-line integration inside `finance_service.py`, the `GrantCoverPicker`/`GrantLineSelect`/`GrantAccountsSection` frontend components) merged **after** Finance's own last pass (`FIN-05`, pass 22, dated 2026-12-18; the cover design is dated 2026-12-20/22). This pass spot-checked the grants-privacy-relevant seams — figure redaction, the shortfall rate limit, and cover-approval SoD, all above, all sound — but did not do a full by-id-query/Pitfall-#14 enumeration of `finance_service.py` itself (9,500+ lines) or AST-walk `finance.py`'s now-153+ routes, which is Finance's own row's job and is overdue relative to this feature's merge date.

### New surface 3: Zeffy "mark handled" (`#5???`, 2026-12-25/26 owner decisions)

`zeffy_payments.state` gains `handled`; `POST /zeffy/payments/{id}/mark-handled` (`finance.manage`, `zeffy.py:608-659`) lets a treasurer clear a payment that needed review, or a held membership payment they recorded by hand instead. `ZeffySyncService.mark_handled` (`zeffy_sync_service.py:866-897`) is org-scoped via `_locked_row` (confirmed `organization_id`-filtered, `zeffy_sync_service.py:312-322`) and optimistic-concurrency-checked: it refuses (409, `REVIEW_CHANGED`) unless the caller's `reviewedDetail`/`reviewedRefundedAmount` still match the row's current state, so a page left open while the payment changed cannot blindly clear a now-stale reason. `_follow_handled`/`_adjust_applied`'s early return (`zeffy_sync_service.py:430-455, 933-938`) make a repeated webhook delivery or hourly sync a no-op once a payment is marked handled and Zeffy's own figure has not moved — idempotent by construction (Pitfall #36), not by a replay cache. `_locked_event` now locks a fundraising event's campaign before the event itself (`zeffy_sync_service.py:599-625`), matching the lock order `FundraisingService` already uses, with a documented `wait=False` fallback when an event is found to have moved campaigns mid-read, to avoid a cross-service deadlock.

### New surface 4: campaign totals count linked-event net revenue (`campaign_money.py`, migration `4d1f8a6b93ce`)

A campaign's `current_amount` is now completed donations plus `GREATEST(event.actual_revenue - event.expenses, 0)` summed per campaign (`campaign_money.py:31-33`), so an event that cost more than it made cannot move the campaign backward, and a deposit paid before the first ticket sells cannot move it negative. `_update_campaign_total` and `_update_donor_stats` (`fundraising_service.py:871-920`) lock the campaign/donor row **before** making the SUM itself a locking read — the correct order per Pitfall #27 — and `update_fundraising_event` (`fundraising_service.py:1215-1251`) locks **both** the old and new campaign, sorted, when an event is reassigned between them, avoiding the lock-order deadlock a one-at-a-time lock would risk. Called from `create_fundraising_event`/`update_fundraising_event` and from `ZeffySyncService._move_event_totals` (which now also flushes and re-totals the campaign after moving an event's ticket revenue — `zeffy_sync_service.py:656-682`). No delete path exists for `FundraisingEvent` (confirmed: no `delete_fundraising_event` method, no `DELETE` route in `grants.py`'s AST walk), consistent with the already-reviewed pattern of removing destructive endpoints rather than reasoning about their effect on a derived total.

### Re-verified: GF2-28, GF2-35, GF2-49 resolved by already-merged, already-owner-decided commits; GF2-48 re-confirmed still open

- **GF2-49 (public address fixed at creation)** — **resolved.** `FundraisingCampaign.public_first_listed_at` + the `public_address_fixed` property (`models/grant.py:1085-1186`) and `FundraisingService._change_public_address` (`fundraising_service.py:246-275`) let `fundraising.manage` change `public_slug` until the campaign is first listed (marked for the website, Active, and past its start date in the org's timezone — read, not stamped, so a campaign that reaches that state without being saved is still caught), confirmed org-scoped slug-collision check and a savepoint-protected race on create. Not re-reachable through `apply_updates`'s generic path (`skip={"organization_id", "id", "public_slug"}`, `fundraising_service.py:313-317`) — the dedicated validator is the only way in.
- **GF2-28 / GF2-35 (notes/payer/pledge-donor leaking an anonymous gift's identity)** — **resolved.** `donor_privacy.py`'s `DONATION_IDENTITY_FIELDS` now includes `notes`; `present_donation` masks on **either** the gift's own `is_anonymous` **or** its linked donor's (`donor_privacy.py:91-112`, requires `selectinload(Donation.donor)` — confirmed present at every query feeding `present_donation`: `fundraising_service.py:537-538, 558-559, 1305-1306`); `present_pledges` (new function, `donor_privacy.py:170-199`) masks a pledge's donor and notes when the pledge itself, or a gift paying toward it, is anonymous; `mask_zeffy_payer` (`donor_privacy.py:202-211`) strips `payer_name`/`receipt_url`/`handled_note` from a Zeffy payment row linked to an anonymous donation, applied in `list_zeffy_payments` (`zeffy.py:402-416`) for any caller without `fundraising.manage`. The receipt URL is also no longer copied into a Zeffy-created donation's `notes` (`zeffy_sync_service.py:496-498`, confirmed by diff — the line that did this is deleted, with a comment explaining why).
- **GF2-48 (approved name outlives a campaign move / anonymity round-trip)** — **re-confirmed still open.** `review_status` (`campaign_public_names.py:175-180`) still compares only the offered name's text and the stored decision; it reads neither `campaign_id` nor a donor/gift's current anonymity relative to when the decision was recorded. Not mirrored as resolved in `KNOWN_LIMITATIONS.md` (correctly — that file shows no `✅` beside GF2-48), consistent with this reading.

### New: public-names caching on the public website (`campaign_public_names.py`)

`approved_names`/`names_version`/`discard_cached_names` add a 10-minute cache for the public campaign page's approved-donor-names list, keyed `public_names:{org_id}:{campaign_id}:{version}` with one shared version token for the whole installation (deliberately: "it has to be read before the page knows which department it is for" — sound under this project's single-department-per-install policy, CLAUDE.md 2026-11-01). Invalidation is a SQLAlchemy `after_commit` session event (`campaign_public_names.py:127-151`) that discards the shared version the moment any `Donation` or `Donor` row is flushed dirty/new/deleted in a committing transaction — confirmed no raw/bulk SQL `UPDATE`/`INSERT` on either table bypasses the ORM anywhere in the declared scope (grepped), so nothing can mutate a gift's anonymity or approval without tripping the listener. The version read happens before any database query in the public route (`api/public/site.py:1505-1506`, comment confirms the ordering is intentional for point-in-time consistency), and the discard token is cached six times longer than any list it retires, so an expired version token can never resurrect a stale list. A withdrawn name can still be visible to a reader who already has a cached response for up to the cache window if the invalidation task (fire-and-forget `asyncio.create_task`, not awaited) has not yet run by the time of their request — a sub-second race in practice, not raised as a finding given the existing accepted pattern of other short-TTL caches in this codebase, but worth a future pass's attention if the cache window is ever lengthened.

### Route surface — re-enumerated from scratch by AST, not carried forward

`grants.py`: **48** routes (unchanged in count from pass 20), re-walked and diffed decorator-by-decorator rather than trusting the stable total: **19** `fundraising.view` (unchanged), **3** `finance.manage` (new — `create_expenditure`, `update_expenditure`, `delete_expenditure`, moved off `fundraising.manage`), **26** `fundraising.manage` (down from 29, exactly the 3 moved). 19+3+26=48. `zeffy.py`: **10** routes (up from 9 — `POST /payments/{id}/mark-handled`, `finance.manage`), permission mix otherwise unchanged. `zeffy_webhook.py`: 1 public route, byte-identical. Every route in both files carries exactly one `require_permission(...)` call (no route found with zero or multiple permission strings). The grant-side Finance endpoints this feature added (`GET /finance/grant-lines`, `POST /finance/grant-lines/{id}/shortfall-check`, `GET /finance/grant-accounts`, `PUT /finance/grant-lines/{id}/posting`, plus the cover-approval routes) are counted under Feature 05's own inventory, consistent with how pass 20 treated `/support/{slug}` under Feature 03's.

`scripts/check_route_permissions.py --strict` (repo root): **374** frontend pages checked against `APPLICATION_PAGES.md` (up from 355 at pass 20, consistent with this window's wider cross-module delta, not solely this feature's own), 0 errors, 0 warnings, 16 redirects skipped. `scripts/check_endpoint_permissions.py --strict`: **2,620** documented backend handlers (up from 2,457), 0 errors, 0 warnings — confirming every docstring's "Requires permission: …" claim, including the four changed/new grants/zeffy endpoints, matches its actual `require_permission(...)` call.

### Schema & migration notes

Five migrations touch this window (`c6e80b4f1a97` also touches Messaging's own tables, absorbed here only for its `fundraising_campaigns.public_first_listed_at` column):

- `91eceb9010d2` (grant-spend-through-finance) — additive/nullable throughout, `amount_committed` server-defaults to 0, widens `grant_expenditures.vendor` 255→300 with a `downgrade()` that truncates rather than erroring on the narrow, guards every step on table existence (Pitfall #26, since the three Finance tables and `grant_expenditures` are all `create_all`-built) and on column/constraint absence (idempotent).
- `58196fa56cd7` (grant-overrun-cover) — same shape; `grant_cover_approvals` is a wholly new table, created only if absent, with a `uq_grant_cover_approvals_entity` unique constraint matching the "one row per document" invariant the service code relies on.
- `c6e80b4f1a97` — `fundraising_campaigns.public_first_listed_at` added nullable with a backfill (`WHERE public_page_enabled = 1`, stamped to `updated_at`) for campaigns already marked for the website before this migration ran — correctly settling existing rows (Pitfall #35) rather than leaving them to read as never-listed.
- `c4e8a1d7f253` (zeffy-payment-handled) — widens the `state` enum, adds four nullable columns, `handled_by` `ondelete="SET NULL"` + `nullable=True` (Pitfall #2), guarded on table presence throughout; downgrade reverts `handled` rows to `needs_review` before narrowing the enum back.
- `4d1f8a6b93ce` (campaign-totals-count-event-money) — not read as a separate file (it recomputes a derived total in Python, not a schema change); confirmed by its filename grep hit being a false positive for a schema change — it only touches `current_amount`'s stored value via the service layer, no DDL.

All migrations guard `upgrade()`/`downgrade()` on table/column existence first and are idempotent (re-run produces no error, confirmed by each one's own `_has_table`/`_columns` checks). Chain re-validated: single head `e512cc4b37ce`, 990 revisions, no duplicate ids (`validate_migrations.py --strict`). `generate_schema_docs.py --check`: `DATABASE_SCHEMA.md` up to date.

### Re-confirmed unchanged / already-accepted (not re-derived)

- **GF-1 through GF-9, GF-14, GF-15, GF-24a, GF-27a, GF-33, GF-35, GF-36** — unchanged since pass 20.
- **GF2-48 (LOW, open)** — re-confirmed above, still open, correctly unmirrored as resolved in `KNOWN_LIMITATIONS.md`.
- **GF2-27 through GF2-34, GF2-49 (resolved)** — each independently re-verified against the actual code this pass, not taken on the `KNOWN_LIMITATIONS.md` checkmark alone (GF2-27, GF2-28, GF2-33, GF2-34, GF2-35, GF2-49 specifically re-read; GF2-29 through GF2-32 unaffected by this window's files, unchanged).
- **LIKE escaping** — no new `.ilike()`/`.like()` call site in any declared-scope file this window (grepped).
- **CSV export** — still n/a; grepped the full declared scope including both new service files for `csv.writer`/`csv.DictWriter`, zero hits.
- **Cache exclusion (`apiCache.ts`)** — not re-checked this pass; no new top-level `/grants`- or `/zeffy`-prefixed endpoint outside the existing bare-prefix entries' coverage (`/finance/grant-lines` etc. fall under Finance's own `/finance` entry, Feature 05's concern).
- **Frontend:** `ZeffyMarkHandledDialog.tsx` (new) uses `Modal` + `useDiscardGuard`, no `window.confirm`/`alert`/`prompt`, no `dangerouslySetInnerHTML`; `CampaignPublicNamesReview.tsx` and `GrantWarningsNotice.tsx` (the latter technically Feature 05's file, read because it renders this feature's server-redacted warnings) render only plain JSX text, never re-deriving a figure the server already redacted.

### Completion gate (pass 21)

| Check                                                                                                       | Result                                                       |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.5.0`, matching `requirements.txt`'s pin)                          | ✅ 0 violations                                              |
| `black --check app/ tests/ alembic/` (`black==26.12.0`)                                                     | ✅ clean, 4560 files unchanged                               |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                  | ✅ clean                                                     |
| `python3 scripts/validate_migrations.py --strict`                                                           | ✅ single head `e512cc4b37ce`, 990 revisions                 |
| `python3 scripts/generate_schema_docs.py --check`                                                           | ✅ `DATABASE_SCHEMA.md` up to date                           |
| `DB_NAME=intranet_test python3 -m pytest tests/ -q -k "grant or fundraising or zeffy or donor or campaign"` | ✅ 2423 passed, 1 pre-existing environment skip (`py_vapid`) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                           | ✅ 374 routes, 0 errors, 0 warnings                          |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                        | ✅ 2620 handlers, 0 errors, 0 warnings                       |
| `npm ci` (worktree does not inherit `frontend/node_modules/`)                                               | ✅ 684 packages installed                                    |
| `npm run typecheck`                                                                                         | ✅ 0 errors                                                  |
| `npm run lint`                                                                                              | ✅ exit 0, under the `--max-warnings 10` budget              |
| `npx vitest run src/modules/grants-fundraising`                                                             | ✅ 348 passed (57 files, up from 282/52 at pass 20)          |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                                | ✅ 12 passed                                                 |

**0 fixed by this pass, 0 new findings.** Every source change this window was already built, tested and owner-decided before this security pass began (the design docs under `docs/superpowers/specs/`, the explicit `✅ Owner decision …` entries in `KNOWN_LIMITATIONS.md`, and the inline pitfall citations throughout the new code); re-verifying it against all seven checklist dimensions, with an AST route re-enumeration rather than a carried-forward count, found no gap the existing tests and review had missed. One item is flagged rather than fixed or re-derived: the grant-overrun-cover feature's Finance-side integration (`finance_service.py`, `finance.py`) merged after Finance's own rotation (row 05) last passed it, and that row's next iteration should give it its own full enumeration — this pass verified only the grants-privacy-relevant seams (figure redaction, the shortfall rate limit, cover-approval SoD), which were sound. This pass's own diff is documentation-only (this file + `PROGRESS.md`).

---

## Pass 20 (2026-12-14) — real delta: donor-names public website feature (campaign pages, slugs, name review/approval, reminder notices) and two destructive-endpoint removals; 0 fixed, 0 new findings, all reviewed sound with its own tests already in place

**Step 0.** `gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open -f per_page=100` for a head ref starting `claude/security-review-` returned zero rows, re-checked immediately before this pass's own PR. PR #5236 (Feature 21, Admin hours, pass 20) had already merged (`merge_commit_sha` `edd4bfec70b`); its diff touched only `docs/security-review/` files, so, per the skill's "a docs-only PR is not a recordable event" rule, nothing beyond clearing `PROGRESS.md`'s Open PR row was recorded from it. Row 22 (Grants & fundraising) was confirmed the next `⬜` row on `origin/main` (`997f2fd1b`) and flipped to `🔄`. `validate_migrations.py --strict` found a single head (`af7ce2cdcae0`, 904 revisions) before any review work started — no fork to pick up.

**Backend (declared scope, re-enumerated, not assumed):** `app/api/v1/endpoints/grants.py` (**48** routes, AST-walked — up from 46 at pass 19), `app/api/v1/endpoints/zeffy.py` (9 routes, unchanged), `app/api/public/zeffy_webhook.py` (1 route, unchanged), `app/services/grant_service.py`, `app/services/fundraising_service.py`, `app/services/grant_federal_programs.py`, `app/services/integration_services/zeffy_service.py`, `app/services/zeffy_sync_service.py`, `app/models/grant.py`, `app/models/zeffy.py`, `app/schemas/grant.py`, `app/schemas/zeffy.py`, `app/services/public_site_fundraising.py`, plus two files new to this window that this row's scope absorbs — `app/services/campaign_public_names.py` (donor-name review/approval) and `app/services/grant_reminder_notifications.py` (the grant/fundraising daily email reminders) — and `app/services/donor_privacy.py`, reviewed because this window changed it. **Frontend:** `frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `2512d97c6` (PR #4999's merge commit, pass 19 — confirmed an ancestor of `origin/main` via `git merge-base --is-ancestor`). 1,822 commits between baseline and head (`997f2fd1b`) repo-wide. **Unlike pass 19 (0 source change), this pass found a real, substantial delta**: `git diff 2512d97c6..HEAD --stat` against each declared-scope file individually, plus a repo-wide `git diff --name-only` grep for `grant|fundrais|donor|pledge|zeffy|campaign` (case-insensitive, not limited to the declared file list), found roughly 27 non-merge commits touching this feature, two new backend service files not previously named in this row's scope (`campaign_public_names.py`, `grant_reminder_notifications.py`), a changed `donor_privacy.py`, three new migrations for this feature (`c9f4b7e2a6d3`, `d80173a8e14e`, `45cdfe858df7` — see "Schema & migration notes" below) plus two filename-keyword false positives from the same window that belong to other features (`bd1d36c26e86_training_record_granted_qualification`, a training-record change with "grant" only as a verb in "granted qualification"; `e14ad4643db8_grant_scheduling_assign_to_outreach_`, which grants `scheduling.assign` to the seeded Community Outreach position and belongs to Scheduling/permissions — both confirmed excluded by reading each in full), and a new public page template (`backend/app/templates/public_site/support_campaign.html`).

`zeffy.py`, `zeffy_webhook.py`, `grant_federal_programs.py`, `models/zeffy.py`, `schemas/zeffy.py` are all byte-identical to pass 19 (confirmed by an empty `git diff 2512d97c6..HEAD -- <path>` for each). `grant_service.py` only lost two now-unused service methods (see below). `integration_services/zeffy_service.py` changed by one line (see below).

### New surface 1: donor names on the public website — per-campaign pages, approval workflow, daily digest

The real content of this window. Four pieces, built across several commits with their own tests, reviewed here against all seven dimensions:

1. **Each listed campaign gets its own public page** (`/support/<public_slug>`, `app/api/public/site.py:support_campaign`, new `support_campaign.html` template, `FundraisingCampaign.public_slug`). The slug is cut from the campaign's name once, server-side, at creation (`free_campaign_slug` → `FundraisingService.create_campaign`), unique per org (`uq_fundraising_campaigns_org_public_slug`), and is not a field on `CampaignUpdate` (confirmed: `grep public_slug backend/app/schemas/grant.py` shows it only on `CampaignResponse`, commented "Set once by the server; never sent" — a client cannot smuggle a slug change through `apply_updates`, since `CampaignUpdate.model_dump(exclude_unset=True)` cannot contain a field the schema does not declare, and pydantic's default `extra="ignore"` on `_request_config` drops any extra key silently rather than storing it). The route resolves `organization_id` the same way `/support` already does — `_site(db)`'s internal single-organization lookup, never from client input — so there is no cross-tenant surface on this path by construction (same mechanism pass 19 already verified for `/support`). `slug` (the one client-supplied value) is used only as an equality filter inside an already org-scoped `select`, with `is_campaign_slug()` validating its shape first; no `.like()`/`.ilike()` involved. The route carries the shared `Depends(_rate_limit_site)` (240 req/min/IP) like every other page on this router, and responses are `Cache-Control: no-store` via the shared `_html()` helper.
2. **What the page says about donors is a per-campaign choice** (`public_donor_display`: `off` / `count` / `names`), never an amount beside a name and never a gift marked anonymous (`backend/app/services/public_site_fundraising.py:website_goal`/`goal_view`, `app/services/campaign_public_names.py:offered_name`). `offered_name()` is the single source of truth: it returns `None` when the donation **or its linked donor** is anonymous, so a donor who is later marked anonymous drops out of `offered_donations()` (and therefore off the public page) even though the SQL `.where()` only filters `Donation.is_anonymous` — the donor-level check happens in the Python loop, confirmed read in full. `_in_reading_order()` sorts approved names alphabetically rather than by date or gift size "so the order must say nothing about who gave what, or when" — a deliberate anti-correlation measure.
3. **A name is published only after a `fundraising.manage` holder approves the exact text reviewed** (`campaign_public_names.decide_name`/`decide_names`, new endpoints `GET /grants/public-names/waiting`, `GET /grants/campaigns/{id}/public-names`, `PUT …/public-names/{donation_id}`, `POST …/public-names/decisions` — all four `fundraising.manage`, matching the sensitivity of a decision that publishes department data, correctly above the `.view` a lesser check could have used). The decision is keyed to the text: `review_status()` returns `pending` the moment `donation.public_name != <name currently offered>`, so an edited name, a gift moved to a different donor, or an anonymity change all put it back under review automatically — confirmed by dedicated tests (`test_a_name_edited_after_approval_leaves_the_page`, `test_a_gift_marked_anonymous_after_approval_leaves_the_page`, `test_a_donor_marked_anonymous_after_approval_leaves_the_page`, `test_the_name_goes_back_to_review` in `test_donation_public_name_requested.py` and `test_public_site_donors.py`). Every one of the four endpoints resolves `campaign_id` through `FundraisingService.get_campaign(campaign_id, organization_id)` first (404 on a foreign campaign) **and** the `Donation` queries inside `campaign_public_names.py` independently filter `organization_id` + `campaign_id` again — belt-and-suspenders org-scoping, not a single point of failure. Cross-tenant isolation on this exact path is directly tested: `test_another_departments_gift_is_neither_listed_nor_decided`, `test_another_departments_campaign_answers_404` (single-decision path) and `test_another_department_decides_nothing` (batch path), all in the new test files. `decide_names` (batch) takes row locks in `Donation.id` order before mutating, "so two reviewers deciding overlapping sets take the row locks in the same sequence and cannot deadlock" — the same discipline Pitfall #27 asks of a capacity check. The batch body is bounded (`CampaignPublicNamesDecision.names` `max_length=2000`, matching the service's own `MAX_NAMES` cap) — no unbounded list endpoint. `list_names`/`offered_donations` cap each campaign's own read at 2,000 rows; `waiting_names` iterates the org's publicly-listed, names-display campaigns one at a time rather than in a single unbounded query, by design ("a campaign with many recent gifts took the rows of a quieter one" — the N+1-shaped loop is deliberate and bounded by how many campaigns an org has marked to show names, inherently small under the one-department-per-install policy, and the whole path is `fundraising.manage`-gated staff tooling, not a public surface). A client-controlled `name`/`decision` is never interpolated into SQL or HTML without escaping: the new frontend component (`CampaignPublicNamesReview.tsx`) renders names through plain JSX interpolation (React escapes by default, no `dangerouslySetInnerHTML`), and the public template (`support_campaign.html`) relies on the router's existing `autoescape=True` Jinja2 environment with no `|safe` filter anywhere in the file (grepped) — confirmed by a dedicated backend test, `test_a_name_is_escaped`.
4. **A daily digest tells `fundraising.manage` holders how many names are waiting, never the names themselves** (`app/services/grant_reminder_notifications.py`, new file, 752 L, reviewed in full). It reuses the shared `grant_reminders` scheduled task (pre-existing infrastructure, `system.run_tasks`-gated trigger endpoint, `_for_each_org` org-iteration, unchanged by this delta) to also send two pre-existing reminder classes (compliance tasks, pledges). All three paths: (a) every query is org-scoped, including the compliance-task reminder which has no `organization_id` of its own and is reached through its `GrantApplication`'s (the Pitfall #14 parent-resolution shape); (b) email HTML is built with `html.escape()` on every interpolated value (task title, grant label, donor name, campaign name); (c) idempotency is a `NotificationLog` row per (entity, due date, reminder stage, recipient) tuple, checked before sending and written after — a crash between send and record repeats the notice on the next run (a nuisance, the documented acceptable direction per Pitfall #36's "send, then stamp" case for a reminder, as opposed to a charge); (d) the names-waiting digest specifically never stores a donor name in the sent-log — it keys each gift by `hmac.new(SECRET_KEY, f"{gift_id}\x00{name}", sha256)` so a department's own notification log (readable with `notifications.manage` alone, a lower bar than `fundraising.manage`) cannot be used to confirm a guess at who gave, and a changed `SECRET_KEY` only costs one repeated notice rather than anything worse. The reminders are email-only, matching Pitfall #18 ("Nothing goes to the donor" and no SMS/bell — these are internal staff deadlines, not the alert-list shape `SmsAlert` exists for).

### New surface 2 (small, same window): the donor-requested public name is masked for a view-only caller, the same as every other identity field

`donor_privacy.py`'s `DONATION_IDENTITY_FIELDS` now includes `public_name_requested` (previously only `donor_name`/`donor_email`/`donor_id`/`pledge_id`). `present_donation()` clears it for any caller without `fundraising.manage` even on a **non**-anonymous gift, "a gift that is not itself anonymous may belong to a donor who is, which this record does not say" — correctly extends the existing GF-8/GF-9 masking pattern to the new field rather than leaving a hole in it. Tested directly: `test_a_view_only_member_is_not_shown_it_on_an_anonymous_gift`, `test_a_view_only_member_is_not_shown_it_on_a_named_gift_either`.

### Two destructive endpoints removed, by owner decision, not by this pass

`DELETE /grants/{opportunity_id}` and `DELETE /grants/applications/{application_id}` no longer exist (removed in #5178, an already-merged, already-reviewed owner decision dated 2026-12-12, Devin-reviewed). Opportunities are retired via the existing `is_active` flag through `update_opportunity` (no new mechanism); a hard delete of an application cascaded its budget lines, expenditures, compliance tasks and notes — "the records a grant audit asks for" — so `Denied`/`Closed` status now covers what the delete used to. A row can still be removed through the ORM directly (an organization purge, an admin script), and the FK shape that protects against that path (`GrantApplication.opportunity_id` is `ondelete="SET NULL"`, not cascade) is exercised by a dedicated real-database test, `test_grant_opportunity_delete_db.py::test_deleting_an_opportunity_orphans_its_application_rather_than_deleting_it`, confirmed read in full — this is Pitfall #2's own shape (SET NULL needs `nullable=True`, confirmed: `GrantApplication.opportunity_id` is `nullable=True`) checked against a real flush, which a mocked session cannot exercise. The matching `delete_compliance_task` endpoint (added earlier, previously had no frontend button; a button was added in #5179) remains and is correctly org-scoped through its parent application (14b shape, confirmed: `GrantComplianceTask` carries no `organization_id` of its own, and the service method joins to `GrantApplication.organization_id`). `delete_campaign` (pre-existing, soft-delete-only) gained a reference guard this window: it now refuses with a 400 naming the reason when any donation, pledge, fundraising event, Zeffy link, grant application, purchase request, expense line or check request still points at the campaign — a correctness fix (a prior remove-and-orphan would have quietly broken Zeffy gift posting and restricted-fund charges), not a new tenant-isolation surface (`campaign` is already fetched org-scoped before the reference check runs).

### Constant-time signature comparison made non-ASCII-safe, not weaker

`zeffy_service.verify_signature` now calls `app.utils.constant_time.text_equals` instead of `hmac.compare_digest` directly. Read `constant_time.py` in full: `text_equals` is a thin wrapper that encodes both sides to UTF-8 bytes (`surrogatepass`, to tolerate a lone surrogate without raising) and then calls `hmac.compare_digest` on the bytes — same constant-time guarantee, fixing a real crash (`hmac.compare_digest` raises `TypeError` on a `str` holding non-ASCII, turning a refused signature into a 500) rather than weakening it. This is a shared utility (likely touched by other features' webhook/secret comparisons too, out of this feature's own scope to re-verify elsewhere) adopted here for Zeffy's webhook signature check specifically.

### Zeffy webhook — re-verified unchanged and still sound (explicit instruction to double-check)

`zeffy_webhook.py` is byte-identical to pass 19 (confirmed via empty diff). Re-read in full per this iteration's explicit instruction to pay particular attention here: signature verified (`verify_signature`, HMAC-SHA256 over the raw body, timestamp-bound) **before** the body is parsed as JSON or any field is trusted; the `Integration` lookup that precedes it is keyed on the path's own `integration_id` (needed to obtain _that integration's_ webhook secret — unavoidable, and itself rate-limited at 60/min/IP before any of this runs); idempotency has no replay cache by design — `ZeffySyncService.record_payment` re-reads the payment from Zeffy's own API by id and applies the current state, so a redelivery (even one Zeffy retries for up to three days) converges rather than duplicating, and a replay cache would be actively worse here (it would drop a legitimate retry of a delivery that previously 503'd). Every applied delivery is audit-logged with ids and amounts, never raw payload text.

### Route surface — re-enumerated from scratch by AST, not carried forward

`grants.py`: **48** routes (up from 46 at pass 19), each with exactly one `require_permission(...)` call — **19** `fundraising.view`, **29** `fundraising.manage` (19+29=48). The net +2 is four new routes (`list_public_names_waiting`, `list_campaign_public_names`, `decide_campaign_public_name`, `decide_campaign_public_names`, all `fundraising.manage`) minus two removed (`delete_opportunity`, `delete_application`, both `fundraising.manage`), confirmed by diffing the `@router.` decorator lines directly rather than trusting the net count alone. `zeffy.py`: 9 routes, unchanged (3 `fundraising.view`, 4 `fundraising.manage`, 2 `finance.manage`). `zeffy_webhook.py`: 1 public route, unchanged. No route exists in `public_site_fundraising.py` or `campaign_public_names.py` themselves — both are plain service modules with no `@router` decorator. The one new route this window actually added outside `grants.py` is Feature 03's own `app/api/public/site.py:support_campaign` (`/support/{slug}`), counted under Feature 03's inventory, not here, consistent with how pass 19 treated `/support` itself; it needs no entry in `APPLICATION_PAGES.md`/`testingRegistry.ts`/`mobile-route-inventory.ts` because it is a server-rendered public page, not a React SPA route (confirmed: grepping all three registries for `/support` returns nothing, matching how every other public-site page is already treated).

`scripts/check_route_permissions.py --strict` (repo root): **355** frontend pages checked against `APPLICATION_PAGES.md`, 0 errors, 0 warnings, 17 redirects skipped — unchanged by this feature, since no new React route was added. `scripts/check_endpoint_permissions.py --strict`: **2457** documented backend handlers, 0 errors, 0 warnings — confirming every new/changed docstring's "Requires permission: …" claim matches its actual `require_permission(...)` call, including the four new endpoints.

### Schema & migration notes

Three migrations touch this feature (two further filename-keyword matches from the same window, `bd1d36c26e86` and `e14ad4643db8`, belong to other features — see above — and are excluded here):

- `c9f4b7e2a6d3` (`public_donor_display` + `donations.public_name`/`public_name_decision`) — additive, `nullable=False, server_default="off"` on the campaign column, nullable on the two donation columns, no backfill needed ("every existing row/campaign is correctly 'off'"), guards every `op.add_column` on `inspector.has_table(...)` first (Pitfall #26).
- `d80173a8e14e` (`donations.public_name_requested`) — same shape, nullable, no backfill needed.
- `45cdfe858df7` (`fundraising_campaigns.public_slug` + its unique constraint) — the one migration here that actually needed to settle existing rows before adding a constraint (Pitfall #35), and does: every campaign without a slug (including soft-deleted ones, `active=0`, deliberately — "the address stays theirs, so it can never come to show another campaign") is assigned one cut from its name, oldest-created first, with a frozen, inlined `_slug()` helper rather than importing the application's own (so this migration keeps doing exactly what it did the day it ran, per the module's own `_settle_existing_rows` docstring) and a per-org collision counter (`-2`, `-3`, …) — read in full, correctly ordered (settle rows, **then** create the unique constraint).

All three reviewed migrations guard `upgrade()`/`downgrade()` on table existence first (Pitfall #26) and are idempotent (checked via `_present()`/`_has_column()` before adding). Chain re-validated: single head `af7ce2cdcae0`, 904 revisions, no duplicate ids. `generate_schema_docs.py --check`: `DATABASE_SCHEMA.md` up to date.

### Re-confirmed unchanged / already-accepted (not re-derived)

- **GF-1 through GF-9, GF-14, GF-15, GF-24a, GF-27a, GF-33, GF-35, GF-36** — unchanged since pass 19; `docs/module-audit/grants-fundraising.md` (all FIXED) and `docs/app-review/grants-fundraising.md` re-read in full (Step 2).
- **GF2-48 (LOW, flagged, owner decision pending)** — re-confirmed still open exactly as app-review's pass 9 and `KNOWN_LIMITATIONS.md` describe it: an approved name's review does **not** reset on a campaign move (only on a donor change or a text change), and an anonymity flag toggled off after being toggled on lets a previously-approved name reappear without fresh review. This is a correctness/privacy nicety awaiting an owner decision, not a new finding — already mirrored into `KNOWN_LIMITATIONS.md`'s "Grants & Fundraising — Decisions From App Review B14 Pass 9" section.
- **GF2-49 (LOW, flagged, owner decision pending)** — re-confirmed still open: `public_slug` is fixed at creation and cannot be changed from the app even before a campaign is first listed. Already mirrored into `KNOWN_LIMITATIONS.md`.
- **GF2-27 through GF2-35 (LOW, accepted)** — re-confirmed still open per app-review's own tracking (Zeffy state write-back, unmasked Zeffy payments list, donation/pledge/budget/expenditure edits not individually audited, etc.). The new `delete_compliance_task` endpoint (gaining a frontend button this window) follows the same not-every-mutation-is-audited pattern already accepted for its sibling create/update operations on the same model — not a new gap introduced by this pass, and not worth a separate finding distinct from the already-accepted pattern it matches.
- **Donor privacy (GF-8/GF-9)** — extended correctly to the new `public_name_requested` field (see "New surface 2" above) rather than left with a gap.
- **LIKE escaping** — no new `.ilike()`/`.like()` call site this window; the five existing ones unchanged.
- **CSV export** — still n/a; grepped the full declared scope including both new service files for `csv`, zero hits.
- **Cache exclusion** — `apiCache.ts`'s bare `/grants` entry (no trailing slash) still covers every new route by prefix (`/grants/public-names/waiting`, `/grants/campaigns/{id}/public-names`), confirmed by reading the entry directly.
- **Frontend:** no `window.confirm`/`alert`/`prompt` in any new/changed file (`GrantDetailPage.tsx`'s new delete-task flow and `CampaignsPage.tsx`'s new remove-campaign flow both use `useConfirm()`); no `dangerouslySetInnerHTML`; Pitfall #1's create/update split followed exactly in `DonationFormPage.tsx` (`|| undefined` on create, `blankToNull` on update); a race guard (`namesWaitingRequest` ref) on the new names-waiting counter so an in-flight request cannot overwrite a newer one's answer.

### Completion gate (pass 20)

| Check                                                                                                                                                                                                                                                                                                                                                                    | Result                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, matching CI's pin)                                                                                                                                                                                                                                                                                                       | ✅ 0 violations                                                                       |
| `python3 -m black --check app/ tests/ alembic/` (`black==26.10.1`, matching CI's pin — the bare `black` binary on `PATH` resolved a stale 26.5.1; `python3 -m black` resolved the pinned version actually installed)                                                                                                                                                     | ✅ clean, 3929 files unchanged                                                        |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, matching CI's pin)                                                                                                                                                                                                                                                                                            | ✅ clean                                                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                        | ✅ single head `af7ce2cdcae0`, 904 revisions                                          |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                                                                                                                                        | ✅ `DATABASE_SCHEMA.md` up to date                                                    |
| `DB_NAME=intranet_test python3 -m pytest tests/ -q -k "grant or fundraising or donor or pledge or zeffy or federal_program or public_site_fundraising or public_site_donors or public_site_campaign_pages or campaign_public_names"` (`$DB_NAME` was exported as `intranet_db` in this worktree's shell — overridden explicitly per this rotation's own standing gotcha) | ✅ 1950 passed, 1 pre-existing environment skip (`py_vapid`), up from 1713 at pass 19 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                        | ✅ 355 routes, 0 errors, 0 warnings                                                   |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                     | ✅ 2457 handlers, 0 errors, 0 warnings                                                |
| `npm ci` (worktree does not inherit `frontend/node_modules/`)                                                                                                                                                                                                                                                                                                            | ✅ 679 packages installed                                                             |
| `npm run typecheck`                                                                                                                                                                                                                                                                                                                                                      | ✅ 0 errors                                                                           |
| `npm run lint`                                                                                                                                                                                                                                                                                                                                                           | ✅ exit 0, under the `--max-warnings 10` budget                                       |
| `npx vitest run src/modules/grants-fundraising`                                                                                                                                                                                                                                                                                                                          | ✅ 282 passed (52 files, up from 247/48 at pass 19)                                   |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                                                                                                                                                                                                                                                                                             | ✅ 12 passed (unchanged — no new SPA route)                                           |

**0 fixed, 0 flagged (new).** Every source change this window was already built, tested and reviewed (either directly, as the feature's own commits with red-before-fix tests, or through the app-review B14 rotation's passes 8–9) before this security pass began; re-verifying it against all seven checklist dimensions found no gap the existing tests and review had missed. The two LOW items still open (GF2-48, GF2-49) are owner-decision items already mirrored into `KNOWN_LIMITATIONS.md`, re-confirmed still accurate rather than re-raised as new. This pass's own diff is documentation-only (this file + `PROGRESS.md`).

---

## Pass 19 (2026-12-06) — watchdog pickup, 0 fixed, 0 new findings; real delta is a new public surface (campaign fundraising goals on the Support page), already shipped and tested by app-review B14's own pass 8, re-verified good against all seven dimensions

**Watchdog pickup.** Step 0: a fresh `gh api -X GET
"repos/thegspiro/the-logbook/pulls?state=open&per_page=100"` for a head ref
starting `claude/security-review-` returned zero rows. PR #4998 (Feature 21,
Admin hours, pass 19) had already merged as `98b6dca5c`.
`docs/security-review/PROGRESS.md`'s rotation table showed row 22 (Grants &
fundraising) as the next `⬜` — confirmed directly against the table, not
the (by-design, stale) "Open PR" narrative. A never-before-used branch name
was picked (`claude/security-review-grants-fundraising-p19`) rather than
reusing `claude/security-review-grants-fundraising`, an existing but already
merged-and-superseded branch name from an earlier pass (CLAUDE.md Pitfall
#24).

**Backend (declared scope, re-enumerated, not assumed):**
`app/api/v1/endpoints/grants.py` (46 routes, AST-walked — unchanged from
pass 18), `app/api/v1/endpoints/zeffy.py` (9 routes, unchanged),
`app/api/public/zeffy_webhook.py` (1 route, unchanged),
`app/services/grant_service.py`, `app/services/fundraising_service.py`,
`app/services/grant_federal_programs.py`,
`app/services/integration_services/zeffy_service.py`,
`app/services/zeffy_sync_service.py`, `app/models/grant.py`,
`app/models/zeffy.py`, `app/schemas/grant.py`, `app/schemas/zeffy.py`, plus
the window's one genuinely new file, `app/services/public_site_fundraising.py`
(reviewed below — it reads `FundraisingCampaign` and feeds the public
Support page, so it is this feature's own service even though the page
route it feeds, `/public-site/support`, lives in Feature 03's `site.py`).
**Frontend:** `frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `ca780060b` (pass 18's merge commit — confirmed via `git
merge-base --is-ancestor ca780060b HEAD`). `git diff ca780060b..HEAD --stat`
against each file in the declared scope individually found the backend
surface touched by exactly **two** real-work commits:

- `88ba4f44d` ("Public website: fundraising goals on the Support page",
  2026-12-05) — the new `public_site_fundraising.py` service, three new
  `FundraisingCampaign` columns (`public_show_goal`, `public_show_raised`,
  `public_show_progress`), a new `public_site_settings.show_fundraising`
  switch, two migrations, `fundraising_service.update_campaign`'s new
  public-website-choice audit event, and a one-line `grants.py` change
  (passing `user_id` through to that audit call). This is **app-review
  B14's own pass 8** fix (`docs/app-review/grants-fundraising.md` → GF2-31),
  already shipped with its own tests
  (`backend/tests/test_public_site_fundraising.py`, 28 tests;
  `CampaignPublicWebsiteControl.test.tsx`) and its own findings-file update
  before this pass began.
- `dfd7d4946` ("fix: six defects the November documentation pass recorded",
  2026-12-05) — its only grants-adjacent change is a cosmetic placeholder
  string on `GrantOpportunitiesPage.tsx`'s search box; no backend change, no
  security surface.

`grants.py` (aside from the one-line passthrough above), `zeffy.py`,
`zeffy_webhook.py`, `zeffy_service.py`, `grant_federal_programs.py`,
`grant_service.py`, `models/zeffy.py`, `schemas/zeffy.py` are all
byte-identical to pass 18 — confirmed by an empty `git diff
ca780060b..HEAD -- <path>` for each. `app/api/public/site.py` (the Support
page's router — Feature 03's file) grew by ~1000 lines in this window from
unrelated Feature-03 work landing between passes 18 and 19 (the website's
own Minutes/History pages, per `PROGRESS.md`'s row 03); only its `support()`
handler's four-line addition (`website_goals(...)` call) belongs to this
feature, reviewed below, and is not a new route — `/support` already
existed.

### New surface: fundraising goals on the public Support page

`app/services/public_site_fundraising.py` (new, 87 L) exports `goal_view()`
and `website_goals()`. `website_goals(db, organization_id, enabled_modules)`
is called from `app/api/public/site.py`'s existing, already-reviewed
`/support` handler, and only when the website's own `show_fundraising`
switch is on (`site.row.show_fundraising`); `organization_id` is
`str(site.org.id)`, resolved inside `_site()` from the single-organization
deployment lookup (`select(Organization).limit(2)`, the same mechanism
every other page on this router uses — never client input, so there is no
cross-tenant or IDOR surface here by construction, consistent with the
"one department per installation" owner policy).

Checked against all seven dimensions:

1. **Auth coverage.** Intentionally public — this is the existing,
   documented `/public-site/support` route, gated the same way as every
   other page on this router: `_page()` wires `Depends(_rate_limit_site)`
   (240 req/min per client IP, `app/core/security_middleware.py`'s
   `public_rate_limit`) before the handler body runs, responses carry
   `Cache-Control: no-store`, and the whole site answers a bare,
   nobody-naming 404 until the website itself is switched on
   (`PublicSiteSettings.enabled`). No new route was added; the compensating
   controls are unchanged from the router's own standing review.
2. **Authorization.** N/A — anonymous surface by design, no permission
   string. The campaign fields it reads (`public_show_goal`,
   `public_show_raised`, `public_show_progress`, `public_page_enabled`) are
   each a separate `fundraising.manage`-gated choice on the campaign
   (`update_campaign`, unchanged permission string), all off by migration
   default, so nothing is listed until an officer opts in.
3. **Tenant isolation.** `website_goals`'s org id comes from `_site()`'s
   internal single-org lookup, never a client-supplied value or path
   parameter — no by-id read exists on this path at all, so XC-3 does not
   apply and there is no FK to validate (no XC-1 surface either). The query
   itself (`select(FundraisingCampaign).where(organization_id == ...,
public_page_enabled.is_(True), active.is_(True), status ==
CampaignStatus.ACTIVE.value)`) carries the org filter directly.
4. **Injection & untrusted output.** No raw SQL, no `.ilike()`/`.like()` on
   this path. `goal_view()`'s `name`/`description` are rendered through
   `support.html`'s Jinja2 template, which inherits the router's
   environment-wide `autoescape=True` (confirmed at
   `app/api/public/site.py:102-108`) — no `|safe` filter anywhere in
   `support.html` (grepped), unlike the three allowlisted exceptions the
   module's own docstring names for other pages. The only text source is a
   campaign's own officer-entered name/description
   (`fundraising.manage`-gated to write), not donor- or visitor-supplied
   input.
5. **Data exposure.** `website_goals`/`goal_view` read only
   `FundraisingCampaign.name`, `.description`, `.goal_amount`,
   `.current_amount` — no `Donor`/`Donation` table is queried on this path
   at all (grepped `public_site_fundraising.py` for `Donor`/`Donation`:
   zero hits), so GF-8/GF-9's donor-privacy masking has nothing to protect
   against here; "nothing about a donor is read" is true by the code never
   reaching that table, not by a filter that could be bypassed. `_money()`
   and `_percent()` only ever format/round already-aggregate figures the
   campaign's own `fundraising.manage` audience already sees on the
   dashboard.
6. **Abuse resistance.** Rate-limited before the handler runs (see #1,
   unchanged, pre-existing mechanism). The query itself is bounded by
   `MAX_GOALS = 24` (`.limit(24)`) — not `all()` over the org's campaign
   table — so an organization with more than 24 Active, publicly-marked
   campaigns truncates rather than growing the response unboundedly; 24 is
   generous for a single department's own goals page and well short of
   anything a public GET could be used to pull a large payload through.
7. **Schema & migration.** Two migrations
   (`20261205_1000_a3d7e1c5f9b2_public_site_fundraising.py`,
   `20261205_1010_b6e2f8a4d1c7_campaign_public_figures.py`): each adds
   `nullable=False` boolean columns with `server_default="0"` (no backfill
   needed — every existing row/campaign is correctly "off", Pitfall #35),
   guards `upgrade()`/`downgrade()` on `inspector.has_table(...)` first
   (Pitfall #26 — both target tables are Alembic-managed, not
   `create_all`-only, but the guard is cheap and consistent with the
   module's existing migrations), and is idempotent (`if switch not in
present`). Chain re-validated: 866 revisions, single head
   `1a54c458c998`, no duplicate ids.

**The frontend side of this delta** (`CampaignPublicWebsiteControl.tsx`, new
component; `CampaignsPage.tsx`, +7 L wiring it in; `PublicWebsiteSettingsPage.tsx`,
+26 L for the new `show_fundraising` toggle — the latter two outside this
feature's own module but reviewed for completeness since they drive this
feature's new fields) sends every one of the four choices on every save
(`{ ...choices }`, not a partial patch), matching Pitfall #1's update-path
rule and avoiding the stale-field bug a partial save would risk. No new
route, no `window.confirm`/`alert`/`prompt`, no `dangerouslySetInnerHTML`
(grepped both new/changed files).

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-9, GF-14, GF-15, GF-24a, GF-27a, GF-33, GF-35, GF-36**
  — all unchanged since pass 18; `docs/module-audit/grants-fundraising.md`
  and `docs/app-review/grants-fundraising.md` re-read in full (Step 2),
  both current. `docs/app-review/grants-fundraising.md`'s Pass 8 items
  (GF2-31 through GF2-44, fixed; GF2-32 through GF2-35, flagged) are all
  correctness/UX or owner-decision items; GF2-31 (auditing the public
  website choices) is the one item with a security-adjacent shape
  (visibility of department data) and is reviewed above rather than merely
  cited — found sound. Already mirrored into `KNOWN_LIMITATIONS.md`'s
  "Grants & Fundraising — Decisions From App Review B14 Pass 8" section by
  that rotation itself, so nothing new to mirror here.
- **Donor privacy (GF-8/GF-9)** — `app/services/donor_privacy.py` is
  byte-identical to pass 18 (confirmed via `git diff ca780060b..HEAD`); the
  new public surface never queries `Donor`/`Donation` (see dimension 5
  above), so there is no second path for this masking to have missed.
- **LIKE escaping** — no new `.ilike()` call site this window; all five
  existing ones (`fundraising_service.py` ×3, `grant_service.py` ×2) still
  carry `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`.
- **CSV export** — still n/a; grepped the full declared scope (including
  the new service file) for `csv`, no hit anywhere in this module.
- **Cache exclusion** — `apiCache.ts`'s bare `/grants` entry
  (`UNCACHEABLE_PREFIXES`, no trailing slash) still covers every route in
  this module by prefix, including `/grants/donors`; this module's own
  axios instance never consults the cache either way (unchanged from pass
  16's finding).

### Route surface — re-enumerated from scratch, not carried forward

AST-walked (not grepped) with a script that parses each file and records
every `@router.<verb>` decorator plus every `require_permission(...)` /
`require_all_permissions(...)` call inside that handler's body: **46**
routes in `grants.py` (unchanged from pass 18), each with exactly one
`require_permission(...)` call (19 `fundraising.view`, 27
`fundraising.manage` — 19+27=46, matching pass 18's own count exactly).
**9** routes in `zeffy.py` (unchanged), permission strings: 3
`fundraising.view`, 4 `fundraising.manage`, 2 `finance.manage`. **1** route
in `zeffy_webhook.py` (the public, signature-verified webhook — unchanged,
no `require_permission` call, by design). No new route was added to
`public_site_fundraising.py` itself — it is a plain service module with no
`@router` decorator; the one route it feeds (`/public-site/support`)
already existed and is counted under Feature 03's own inventory, not here.
`scripts/check_route_permissions.py --strict` (run from the repo root):
**351** routes repo-wide (up from pass 18's 348 — the increase is outside
this feature, confirmed by the unchanged 46+9+1 count above), 0 errors, 0
warnings. `scripts/check_endpoint_permissions.py --strict`: 2414 documented
handlers repo-wide (up from pass 18's — not previously recorded at this
granularity in this file; 0 errors, 0 warnings either way), confirming no
grants/fundraising docstring drifted from its enforced permission string.

### Schema & migration notes

Two migrations this window, both reviewed under dimension 7 above:
`a3d7e1c5f9b2` (public_site_settings.show_fundraising) and `b6e2f8a4d1c7`
(three `fundraising_campaigns.public_show_*` switches). Both are
additive-only, `nullable=False` with a `server_default`, and need no
backfill. Chain re-validated: 866 revisions, single head `1a54c458c998`, no
duplicate ids.

### Completion gate (pass 19)

| Check                                                                                                                             | Result                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, matching CI's pin)                                                                | ✅ 0 violations                                                                                                                                                         |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                           | ✅ clean, 3725 files unchanged                                                                                                                                          |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                        | ✅ clean                                                                                                                                                                |
| `python3 scripts/validate_migrations.py --strict`                                                                                 | ✅ 866 revisions, single head `1a54c458c998`                                                                                                                            |
| `python3 scripts/generate_schema_docs.py --check`                                                                                 | ✅ `DATABASE_SCHEMA.md` up to date                                                                                                                                      |
| `python3 -m pytest tests/ -q -k "grant or fundraising or donor or pledge or zeffy or federal_program or public_site_fundraising"` | ✅ 1713 passed, 1 pre-existing environment skip (`py_vapid`), up from 1689 at pass 18                                                                                   |
| `python3 scripts/check_route_permissions.py --strict`                                                                             | ✅ 351 routes, 0 errors, 0 warnings                                                                                                                                     |
| `python3 scripts/check_endpoint_permissions.py --strict`                                                                          | ✅ 2414 handlers, 0 errors, 0 warnings                                                                                                                                  |
| `npm run typecheck`                                                                                                               | ✅ 0 errors                                                                                                                                                             |
| `npm run lint`                                                                                                                    | ✅ exit 0 — 5 pre-existing warnings in an unrelated file (`ShiftBoard.test.tsx`, scheduling module), under the `--max-warnings 10` budget; none in this feature's files |
| `npx vitest run src/modules/grants-fundraising`                                                                                   | ✅ 247 passed (48 files, up from 217/43 at pass 18)                                                                                                                     |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                                                      | ✅ 12 passed (unchanged — no new page route)                                                                                                                            |

No source file was changed by this pass — the window's real delta (the
public fundraising-goals surface) had already landed correctly, with its
own tests and gate run, under the app-review rotation, before this pass
began. This pass's own diff is documentation-only (this file +
`PROGRESS.md`).

---

## Pass 18 (2026-12-03) — watchdog pickup, 0 fixed, 0 new findings; real delta is an already-merged, already-tested app-review correctness commit (B14 pass 7), re-verified good from the security lens

**Watchdog pickup.** This iteration is running as a one-shot stand-in for
the normal `/loop 30m /security-review` session, which appeared stalled.
Step 0: a fresh `gh api repos/thegspiro/the-logbook/pulls?state=open`
showed zero PRs with a `claude/security-review-` head branch; PR #4899
(Feature 21, Admin hours, pass 18) was already merged. Step 1:
`docs/security-review/PROGRESS.md`'s rotation table showed row 22
(Grants & fundraising) as the next `⬜` — confirmed directly against the
table rather than trusted from the (stale) "Open PR" narrative at the top
of that file, which still described PR #4794/pass 17 as open.

**Backend (declared scope, re-enumerated, not assumed):**
`app/api/v1/endpoints/grants.py` (46 routes, AST-walked — unchanged from
pass 17), `app/api/v1/endpoints/zeffy.py` (9 routes, unchanged),
`app/api/public/zeffy_webhook.py` (1 route, unchanged),
`app/services/grant_service.py`, `app/services/fundraising_service.py`,
`app/services/grant_federal_programs.py`,
`app/services/integration_services/zeffy_service.py`,
`app/services/zeffy_sync_service.py`, `app/models/grant.py`,
`app/models/zeffy.py`, `app/schemas/grant.py`, `app/schemas/zeffy.py`.
**Frontend:** `frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `f8334fc3e` (PR #4794's merge commit, pass 17 — confirmed via
`git merge-base --is-ancestor f8334fc3e HEAD`, not trusted from the
findings-file header alone, since that header had been written while the
PR was still open and the file's own text said "this PR"). `git diff
f8334fc3e..HEAD --stat` against each file in the declared scope
individually (not a single combined pathspec — a combined one silently
picked up unrelated commits touching directories with the same prefix)
found exactly **two** changed files in the backend surface
(`zeffy_sync_service.py`, +76/−30) and **seven** frontend files (nine
counting the two touched test files), from **three** commits:
`da0c1a450` ("fix(app-review): B14 grants & fundraising pass 7 — 5 fixes,
4 flagged"), `82f59c2be` ("fix(grants): give the post-write refresh its
own counter"), `f2630e93f` ("test(grants): release the held completion
before the double-click test ends"), and `ba02cab35` ("chore(grants):
type the Zeffy donation helper; correct a comment on the campaign
list") — four commits once the chore is counted separately. `grants.py`,
`zeffy.py`, `zeffy_webhook.py`, `zeffy_service.py`,
`grant_federal_programs.py`, `models/grant.py`, `models/zeffy.py`,
`schemas/grant.py` and `schemas/zeffy.py` are all byte-identical to pass
17 — confirmed by an empty `git log --oneline f8334fc3e..HEAD -- <path>`
for each, individually, not by the absence of a line in a combined diff.

This is the **app-review** rotation's own fix (its Pass 7:
`docs/app-review/grants-fundraising.md` → GF2-22 through GF2-26, plus a
from-review typing/comment follow-up), not this rotation's — it already
landed with its own tests
(`grantsStore.writeRefresh.test.ts`,
`DonorsPage.contactHidden.test.tsx`,
`CampaignsPage.statusFilter.test.tsx`,
`GrantDetailPage.completeTask.test.tsx`) and its own findings-file update
before this pass began. Re-verified here from the security checklist's
seven dimensions, not re-derived:

### `zeffy_sync_service.py` — a donor-then-donation write now shares one savepoint (GF2-23)

Lines 416-483. Previously `_donor_for` (which can insert a new `Donor`
row) ran, then `create_donation` ran in its own `try`/`except ValueError`
— so a donation refused because its linked campaign had been retired left
the just-created donor behind with nothing given, and the hourly sync
retry made one more orphaned donor each pass. Both calls now run inside
`async with self.db.begin_nested(): donor_id = await self._donor_for(...);
donation = await self._create_zeffy_donation(...)`, so a `ValueError` from
`create_donation` rolls back the nested savepoint and the donor insert
with it. Confirmed this is safe to nest: neither `_donor_for` nor
`FundraisingService.create_donation` calls `db.commit()` internally (both
only `flush()`, grepped across both files) — a commit inside a
`begin_nested()` block would raise, and this pattern already exists
elsewhere in the same file (line 297) for the same reason. No tenancy or
auth change: `create_donation`'s own `campaign_id`/`donor_id` in-org
validation (GF-1/GF-6) runs unchanged inside the now-nested block.

### Frontend: a stale-write-then-refetch race fixed with its own request counter, not a new data path

`grantsStore.ts`'s eight detail-mutation actions (`addBudgetItem`,
`addExpenditure`, `updateBudgetItem`, `deleteBudgetItem`,
`updateExpenditure`, `deleteExpenditure`, `addComplianceTask`,
`updateComplianceTask`, `addGrantNote`) previously re-fetched the grant
inside the mutation's own `try`, so a save that succeeded but whose
re-fetch failed was reported as a failed save (risking a duplicate
submit), and a re-fetch that landed after the officer navigated to a
different grant overwrote that grant on screen. The new shared
`refreshAfterWrite` helper moves the re-fetch out of the write's result
path and gives it its own `latestRefreshRequestId` counter plus a check
against the existing `latestApplicationRequestId` (list-load) counter and
`get().currentApplication?.id`, so a late answer is dropped rather than
applied. The re-fetch still goes through `grantsService.getApplication`,
the same org-scoped, permission-gated endpoint every other read on this
page uses — no new network call, no new field read, no change to what
caller can reach what data. Same-org, same-caller correctness fix only.

### Frontend: two list pages gained a stale-response guard and a distinguishable failure state

`CampaignsPage.tsx` and `DonorsPage.tsx` each added a `loadRequest` ref
counter (only the newest request may call `setCampaigns`/`setDonors`) and
a `loadFailed` state that renders "could not be loaded / Try again"
instead of silently showing an empty list on a failed fetch. Both still
call the same `fundraisingService.listCampaigns` /
`listDonors` with the same params as before; no response field or
permission check changed. This also does not reopen GF-8 (anonymous-donor
masking): `DonorsPage`'s list still renders whatever `donor_privacy.py`
already redacted server-side — the frontend change is only about which
request's _list_ lands, not what each row contains.

### Frontend: a double-click guard on "Mark Complete"

`GrantDetailPage.tsx`'s `handleMarkTaskComplete` now tracks in-flight task
ids in a `Set` and disables the button while a completion for that task
is in flight, closing a duplicate-completion-note bug (GF2-25). The
underlying call is still `updateComplianceTask`, already org-scoped and
gated on `fundraising.manage`; this only removes a double-submit path, it
does not change who can call it or what it writes.

### Re-verified against all seven checklist dimensions, found no new issue

- **1–2 (auth/authz):** route and permission-string enumeration below is
  unchanged from pass 17; no auth/permission code in the diff.
- **3 (tenant isolation):** the one backend change (the Zeffy savepoint)
  touches no org filter — `create_donation`'s existing org-scoped FK
  checks (GF-1/GF-6) run unchanged inside it. No other by-id query in the
  diff.
- **4 (injection):** no new `.ilike()`/raw SQL in the diff; re-checked
  every existing `.ilike()` call site in `fundraising_service.py` and
  `grant_service.py` (5 total, same as pass 17) — still carries
  `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`. No `csv` reference
  anywhere in the module's declared scope (grepped).
- **5 (data exposure):** no new response field; the frontend diff only
  changes which already-authorized fetch a page retries or when it
  re-renders, and donor-privacy redaction (GF-8) is unaffected — it
  happens server-side before any of these responses are formed.
- **6 (abuse resistance):** n/a — no new list/export/public surface; the
  two list pages' stale-response guards reduce redundant state writes,
  they do not change request volume or add an unbounded structure.
- **7 (schema/migration):** no migration in this window; no model/column
  change. Chain re-validated below.

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-9, GF-14, GF-15, GF-24a, GF-27a, GF-33, GF-35, GF-36**
  — all unchanged since pass 17; `docs/module-audit/grants-fundraising.md`
  and `docs/app-review/grants-fundraising.md` re-read in full (Step 2),
  both current. `docs/app-review/grants-fundraising.md`'s Pass 7 items
  (GF2-22 through GF2-26, fixed; GF2-27 through GF2-30, flagged) are all
  correctness/UX or owner-decision items, none security-relevant per the
  dimension check above — already mirrored into `KNOWN_LIMITATIONS.md`'s
  "Grants & Fundraising — Decisions From App Review B14 Pass 7" section
  by that rotation itself, so nothing new to mirror here.
- **ADV2-11 (pass 16's Zeffy dues-match/confirm surface)** — unchanged;
  `zeffy.py`, `schemas/zeffy.py` are byte-identical to pass 17; the only
  `zeffy_sync_service.py` change this window is the savepoint above, which
  touches a different code path (`_apply_donation`, not the dues-match
  endpoints).
- **LIKE escaping** — no new `.ilike()` call site this window; all five
  existing ones still carry `escape=LIKE_ESCAPE_CHAR`.
- **CSV export** — still n/a; grepped the full declared scope for `csv`,
  no hit anywhere in this module.

### Route surface — re-enumerated from scratch, not carried forward

AST-walked (not grepped) with a script that parses each file and records
every `@router.<verb>` decorator plus every `require_permission(...)` /
`require_all_permissions(...)` call inside that handler's body: **46**
routes in `grants.py` (unchanged from pass 17), each with exactly one
`require_permission(...)` call (19 `fundraising.view`, 27
`fundraising.manage` — 19+27=46, a 1:1 match, matching pass 17's own
count). **9** routes in `zeffy.py` (unchanged), permission strings: 3
`fundraising.view`, 4 `fundraising.manage`, 2 `finance.manage`. **1**
route in `zeffy_webhook.py` (the public, signature-verified webhook —
unchanged, no `require_permission` call, by design). `scripts/
check_route_permissions.py --strict` (run from the repo root): 348 routes
repo-wide (up from pass 17's 345 — the increase is outside this feature,
confirmed by the unchanged 46+9+1 count above), 0 errors, 0 warnings.

### Schema & migration notes

No migration in scope this window — the real delta added no model field,
only a transaction-nesting fix and frontend request-lifecycle guards over
existing columns. Chain re-validated: 857 revisions, single head
`f4a8c2e6b9d1`, no duplicate ids.

### Completion gate (pass 18)

| Check                                                                                                                                                                                                                          | Result                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, matching CI's pin — the sandbox's default `pip`/`python3` resolve to a mismatched 3.11 install; reinstalled the CI-pinned versions and ran via `python3.13`'s console scripts) | ✅ 0 violations                                                                       |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                                                                        | ✅ clean, 3678 files unchanged                                                        |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                                                     | ✅ clean                                                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                              | ✅ 857 revisions, single head `f4a8c2e6b9d1`                                          |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                                           | ✅ `DATABASE_SCHEMA.md` up to date                                                    |
| `python3.13 -m pytest tests/ -q -k "grant or fundraising or donor or pledge or zeffy or federal_program or current_member_guards"`                                                                                             | ✅ 1689 passed, 1 pre-existing environment skip (`py_vapid`), up from 1682 at pass 17 |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                          | ✅ 348 routes, 0 errors, 0 warnings                                                   |
| `npm run typecheck`                                                                                                                                                                                                            | ✅ 0 errors                                                                           |
| `npm run lint`                                                                                                                                                                                                                 | ✅ 0 errors/warnings                                                                  |
| `npx vitest run src/modules/grants-fundraising`                                                                                                                                                                                | ✅ 217 passed (43 files, up from 211/42 at pass 17)                                   |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                                                                                                                                                   | ✅ 12 passed (unchanged — no new page route)                                          |
| `npx playwright test src/e2e/mobile-route-integrity.spec.ts --project=chromium`                                                                                                                                                | ✅ 1 passed                                                                           |

No source file was changed by this pass — the window's real delta had
already landed correctly (with its own tests and gate run, under the
app-review rotation) before this pass began. This pass's own diff is
documentation-only (this file + `PROGRESS.md`).

---

## Pass 17 (2026-11-30) — watchdog pickup, 0 fixed, 0 new findings; real delta is an app-review correctness commit, re-verified good from the security lens

**Watchdog pickup.** A fresh `list_pull_requests` (state=open) for head
branches starting with `claude/security-review-` returned none (several
unrelated feature/app-review PRs were open — #4785, #4786, #4788–#4792 — none
with that head prefix). PR #4787 (Feature 21, Admin hours, pass 17) had
already merged via the repo's auto-merge. `docs/security-review/PROGRESS.md`'s
rotation table, read on a freshly fetched `main`, showed row 22 (Grants &
fundraising) as the next `⬜`.

**Backend (declared scope):** `app/api/v1/endpoints/grants.py` (46 routes,
AST-walked — unchanged from pass 16), `app/api/v1/endpoints/zeffy.py` (9
routes, unchanged), `app/api/public/zeffy_webhook.py` (1 route, unchanged),
`app/services/grant_service.py`, `app/services/fundraising_service.py`,
`app/services/grant_federal_programs.py`,
`app/services/integration_services/zeffy_service.py`,
`app/services/zeffy_sync_service.py`, `app/models/grant.py`,
`app/models/zeffy.py`, `app/schemas/grant.py`, `app/schemas/zeffy.py`.
**Frontend:** `frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `e2e6467d85` (PR #4697's merge commit, pass 16; found directly via
`git log --grep="#4697"` rather than trusted from the findings file's own
claim, since this clone can be shallow — see the environment note about
fetch-depth artifacts). `git diff e2e6467d85..origin/main --stat` against
the full declared scope found exactly two changed backend files
(`fundraising_service.py` +53/−5, `grant_service.py` +21/−5) and 17 frontend
files (18 counting the test addition), all from **one** commit,
`ccb2a9144f` ("fix(grants-fundraising): app-review B14 pass 6 — totals,
pledges, compliance tasks and screens (13 fixed, 6 flagged)"). `grants.py`,
`zeffy.py`, `zeffy_webhook.py`, `zeffy_service.py`, `zeffy_sync_service.py`,
`grant_federal_programs.py`, `models/grant.py`, `models/zeffy.py`,
`schemas/grant.py` and `schemas/zeffy.py` are all byte-identical to pass 16
— confirmed by their absence from the diff, not assumed from the commit
message.

This is the **app-review** rotation's own fix, not this rotation's — it
already landed with its own tests
(`tests/test_grants_fundraising_pass6_integration.py`, 310 L; 5 new frontend
test files) and its own findings-file/`KNOWN_LIMITATIONS.md` update
(`docs/app-review/grants-fundraising.md` → Pass 6; `GF2-3` through `GF2-8`,
all product-decision/correctness items — generation timing, which status
value counts as "overdue", a fixed closeout deadline vs. the stored
report-due date, categorized-vs-total spend reconciliation, a pledge-donor
lock, and a budget-tab/overspend-banner disagreement — none of the six is an
auth, tenancy, injection or data-exposure issue). Re-verified here from the
security checklist's seven dimensions, not re-derived:

### `update_pledge` gained a row lock — Pitfall #27 applied correctly

`fundraising_service.py:800-835`. The pledge is now fetched with
`select(Pledge).where(Pledge.id == pledge_id, Pledge.organization_id ==
organization_id).with_for_update().execution_options(populate_existing=True)`
— still org-scoped on the same two columns as before (no tenancy
regression), now also locked for the length of the edit so a concurrent gift
applying its own `_move_pledge`/`_lock_pledges` delta (GF pass-14 surface)
cannot be overwritten by a stale `fulfilled_amount` read earlier in this
request. `_validate_pledge_fks` (the existing in-org FK check, GF-6) still
runs, unchanged, after the lock is acquired and before any field is applied.
The new status-resettlement logic (`pledge_status_after`) only fires when
the pledged/fulfilled amounts actually changed and the caller did not send
an explicit `status`, so an officer's own status choice still stands — read
the full diff, not inferred from the commit message.

### Dashboard totals now bound at the org's local midnight (`local_day_start_utc`) — consistent with the existing GF-24a rule

`fundraising_service.py:938-965`. Year-to-date and trailing-12-month totals
switched from a naive `Donation.donation_date >= year_start` (a UTC
comparison against a local calendar date) to
`Donation.donation_date >= local_day_start_utc(year_start, tz)`, with `tz`
read via the already-reviewed `resolve_reporting_timezone`. This is the same
correction the fundraising **report** already applied (GF-24a, cited by
name in the new code's own comment) extended to the **dashboard** tiles —
closes a drift between the two screens rather than opening a new one.
Org-scoping and the `PaymentStatus.COMPLETED` filter are unchanged.

### Frontend: a permission-gated action hidden client-side, not newly exposed server-side

`GrantApplicationsPage.tsx` now hides the "New Application" link/button
behind `useAuthStore((s) => s.checkPermission('fundraising.manage'))`. The
backend's `POST /applications` already required `fundraising.manage`
(unchanged, confirmed above) — this closes a UX dead end (a visible link
that 403'd on submit for a `fundraising.view`-only caller), not a new
authorization boundary. No security regression either way: the permission
was always server-enforced.

### Frontend: `GrantDetailPage`/`grantsStore.fetchApplication` race-condition fix — same-org, same-caller data only

`grantsStore.ts`'s `fetchApplication` now tracks its own
`latestApplicationRequestId` (mirroring the existing `GF-32`
`latestApplicationsRequestId` pattern for the list) so a superseded request
cannot overwrite state a newer navigation already settled, and
`GrantDetailPage.tsx` now also checks `application.id !== id` before
rendering. This prevents one grant's budget/expenditure/note writes from
landing against whichever grant the store last happened to hold while a
slower request was still in flight — a correctness/data-integrity fix
within a single caller's own already-authorized session, not a cross-tenant
or cross-user exposure (every `GrantApplication` the store can hold is one
this caller already fetched through an org-scoped, permission-gated `GET`).

### Re-verified against all seven checklist dimensions, found no new issue

- **1–2 (auth/authz):** route and permission-string enumeration below is
  unchanged from pass 16; the one frontend gating change above tightens the
  UI to match an unchanged backend gate, it does not loosen anything.
- **3 (tenant isolation):** `update_pledge`'s org filter is unchanged
  (confirmed above); no other by-id query in the diff.
- **4 (injection):** no new `.ilike()`/raw SQL in the diff; re-checked every
  existing `.ilike()` call site in `fundraising_service.py` and
  `grant_service.py` (5 total) still carries `escape=LIKE_ESCAPE_CHAR` via
  `like_pattern()`.
- **5 (data exposure):** no new response field; the frontend diff only
  changes which existing, already-authorized fields a page totals or hides a
  link for.
- **6 (abuse resistance):** n/a — no new list/export/public surface.
- **7 (schema/migration):** no migration in this window; no model/column
  change. Chain re-validated below.

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-9, GF-14, GF-15, GF-24a, GF-27a, GF-33, GF-35, GF-36** —
  all unchanged since pass 16; `docs/module-audit/grants-fundraising.md` and
  `docs/app-review/grants-fundraising.md` re-read in full (Step 2), both
  current, no open security items (`docs/app-review/grants-fundraising.md`'s
  Pass 6 items are all product-decision/correctness, mirrored into
  `KNOWN_LIMITATIONS.md`'s "Grants & Fundraising — Decisions From App Review
  B14 Pass 6" section, none security-relevant per the dimension check above).
- **ADV2-11 (pass 16's Zeffy dues-match/confirm surface)** — unchanged;
  `zeffy.py`, `zeffy_sync_service.py`, `schemas/zeffy.py` are all
  byte-identical to pass 16.
- **LIKE escaping** — no new `.ilike()` call site this window; all five
  existing ones still carry `escape=LIKE_ESCAPE_CHAR`.
- **CSV export** — still n/a; grepped the full declared scope for `csv`,
  no hit anywhere in this module.

### Route surface — re-enumerated from scratch, not carried forward

AST-walked (not grepped): **46** `@router.` decorators in `grants.py`
(unchanged from pass 16), each with exactly one `require_permission(...)`
call (19 `fundraising.view`, 27 `fundraising.manage` — 19+27=46, a 1:1
match). **9** `@router.` decorators in `zeffy.py` (unchanged), permission
strings: 3 `fundraising.view`, 4 `fundraising.manage`, 2 `finance.manage`.
**1** `@router.` decorator in `zeffy_webhook.py` (the public, signature-
verified webhook — unchanged). `scripts/check_route_permissions.py --strict`
(run from the repo root): 345 routes repo-wide, 0 errors, 0 warnings.

### Schema & migration notes

No migration in scope this window — the app-review commit added no model
field, only a row lock and a dashboard date-bound fix over existing columns.
Chain re-validated: 848 revisions, single head `7e4b1c9d2a63`, no duplicate
ids.

### Completion gate (pass 17)

| Check                                                                                                                              | Result                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                    | ✅ 0 violations                                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                            | ✅ clean, 3595 files unchanged                               |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                         | ✅ clean                                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                  | ✅ 848 revisions, single head `7e4b1c9d2a63`                 |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                               | ✅ `DATABASE_SCHEMA.md` up to date                           |
| `python3.13 -m pytest tests/ -q -k "grant or fundraising or donor or pledge or zeffy or federal_program or current_member_guards"` | ✅ 1682 passed, 1 pre-existing environment skip (`py_vapid`) |
| `python3 scripts/check_route_permissions.py --strict`                                                                              | ✅ 345 routes, 0 errors, 0 warnings                          |
| `npm run typecheck`                                                                                                                | ✅ 0 errors                                                  |
| `npm run lint`                                                                                                                     | ✅ 0 errors/warnings                                         |
| `npx vitest run src/modules/grants-fundraising`                                                                                    | ✅ 211 passed (42 files, up from 199/35 at pass 16)          |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                                                       | ✅ 12 passed (unchanged — no new page route)                 |
| `npx playwright test src/e2e/mobile-route-integrity.spec.ts --project=chromium`                                                    | ✅ 1 passed                                                  |

No source file was changed by this pass — the window's one real delta had
already landed correctly (with its own tests and gate run, under the
app-review rotation) before this pass began. This pass's own diff is
documentation-only (this file + `PROGRESS.md`).

---

## Pass 16 (2026-11-25) — watchdog pickup, 0 fixed, 0 new findings; real delta (ADV2-11 dues-match confirmation, already fixed by its own commit)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents` → "No
reachable agents"). PR #4696 (Feature 21, Admin hours, pass 16) had just
merged (`0dd346ebb` on `main`). A fresh `list_pull_requests` (state=open)
found no PR whose head branch starts with `claude/security-review-`;
`docs/security-review/PROGRESS.md`'s rotation table, read on a freshly
fetched `main`, showed row 22 (Grants & fundraising) as the next `⬜`.

**Backend (declared scope):** `app/api/v1/endpoints/grants.py` (46 routes,
AST-walked — unchanged from pass 15), `app/services/grant_service.py`,
`app/services/fundraising_service.py`, `app/services/grant_federal_programs.py`,
`app/models/grant.py`, `app/schemas/grant.py`, plus the Zeffy files
(`app/api/v1/endpoints/zeffy.py`, `app/api/public/zeffy_webhook.py`,
`app/services/integration_services/zeffy_service.py`,
`app/services/zeffy_sync_service.py`, `app/models/zeffy.py`,
`app/schemas/zeffy.py`). **Frontend:**
`frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `fd8cc24c4` (PR #4503's merge, pass 15; confirmed an ancestor of
`HEAD` via `git merge-base --is-ancestor`). `git diff fd8cc24c4..HEAD --stat`
against the full declared backend scope found exactly three changed files:
`app/api/v1/endpoints/zeffy.py` (+175/−9 net), `app/schemas/zeffy.py` (+38),
`app/services/zeffy_sync_service.py` (+279/−70) — all from one commit,
`34bf172e0` ("Zeffy: hold membership payments until a treasurer confirms
whose dues they pay", ADV2-11, owner decision 2026-11-21, same day as pass
15 but landed after it). `grants.py`, `grant_service.py`,
`fundraising_service.py`, `grant_federal_programs.py`, `models/grant.py`,
`schemas/grant.py`, `api/public/zeffy_webhook.py`,
`integration_services/zeffy_service.py`, and `models/zeffy.py` are all
byte-identical to pass 15. Frontend: one real commit, `270a989fd` ("Zeffy
page: a treasurer confirms whose dues a held membership payment pays"),
the UI companion to `34bf172e0`; the rest of this window's frontend diff
(`DonationsPage.tsx`, `DonorsPage.tsx`, `GrantApplicationFormPage.tsx`,
`GrantOpportunityFormPage.tsx`, several reflow/touch-target commits) is the
same repo-wide forms-rollout and card-reflow batches prior passes already
traced, confirmed unrelated by `git log --oneline` per file.

### ADV2-11 — Zeffy membership payments held for treasurer confirmation, reviewed end to end

This is the real delta for this pass, and it is a fix for a finding this
rotation had not yet reached: a Zeffy membership payment used to be
credited to whichever member's email the payer typed
(`_apply_dues`/`_member_by_email` in the pre-fix `zeffy_sync_service.py`),
so anyone filling out a public Zeffy membership form could name any
member's dues to settle, and an overpayment became a donation recorded in
that member's name with no one choosing it. Fixed by `34bf172e0` +
`270a989fd` together, verified by reading the current code directly (not
the commit message):

- **Two new routes, both gated `finance.manage`** (`zeffy.py`):
  `GET /grants/zeffy/payments/{id}/dues-match` and
  `POST /grants/zeffy/payments/{id}/confirm-dues` — the same permission
  that already gates recording a dues payment by hand and linking a Zeffy
  campaign to a dues schedule, so this does not open a new gate, only a new
  action behind the existing one.
- **`_hold_dues`** (replacing `_apply_dues`) never credits on sync; it only
  sets `state = UNMATCHED` and records the email match as a suggestion
  (`state_detail`), re-read on every pass so a member added later is
  suggested from then on. No money moves until a human confirms.
- **`dues_match`** org-scopes its payment lookup
  (`ZeffyPayment.organization_id == organization_id`), 404s via
  `ZeffyPaymentNotFound` otherwise, and lists candidates via `MemberDues`
  joined to `User` filtered on `organization_id`, `deleted_at.is_(None)`
  and `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` (Pitfall #32) — a former
  member cannot be offered as a destination for dues credit.
- **`confirm_dues`** resolves the row through `_locked_row`
  (`organization_id` + `zeffy_payment_id`, `.with_for_update()` — Pitfall
  #27, read-then-write on the payment's own applied state) before doing
  anything, then re-validates the chosen `member_id` is in-org, not
  deleted, and an active-status account (same `ACTIVE_ACCOUNT_STATUSES`
  filter) — an org-scoped, current-membership check on a client-supplied
  id, exactly Pitfall #14c/#32's shape, independent of whatever the
  `dues-match` response offered. The member's oldest open `MemberDues` row
  is then read with its own `.with_for_update()` (comment cites Pitfall
  #27 by number: two confirmations for the same member must settle two
  open dues in turn, not both read the first dues row and double-credit
  it while turning the second amount into a stray donation).
- **Self-pay refusal and idempotency are inherited, not reimplemented.**
  `confirm_dues` calls the pre-existing `FinanceService.record_dues_payment`
  with `recorded_by=confirmed_by` (the treasurer's own id); that method's
  `assert_different_person(recorded_by, dues.user_id, ...)` (FIN-4/OPS-8,
  already reviewed under Finance) refuses a treasurer crediting their own
  dues, and its `transaction_reference` dedup
  (`_reference(parsed.zeffy_payment_id)`) makes a retried confirmation a
  no-op (Pitfall #36) — belt-and-suspenders on top of the fact that a
  second `confirm_dues` call on an already-applied row fails `NOT_AWAITING`
  before it gets that far, since `_held_dues_payment` requires
  `applied_target_type is None`.
- **Audited.** `confirm_zeffy_dues_payment` calls `log_audit_event` after
  `db.commit()`, `event_category="finance"`, with the payment id, target
  member id, dues id, amount and the `excess_as_donation` flag — no free
  text, ids only (Pitfall #33).
- **Overpayment handling matches the existing W66-3 rule** (an overpayment
  is refused unless recorded as the member's donation) rather than
  reintroducing a separate check; `confirm_dues` passes the caller's
  `excess_as_donation` straight through instead of hardcoding `True` as
  the old `_apply_dues` did.
- **Response schemas** (`ZeffyDuesMatchResponse`, `ZeffyDuesCandidateResponse`,
  `ZeffyDuesConfirm`) all carry `alias_generator=to_camel`, matching this
  module's existing casing convention (Pitfall #5); the frontend's
  `ZeffyDuesMatch`/`ZeffyDuesCandidate`/`ZeffyDuesConfirmPayload` types in
  `modules/grants-fundraising/types/index.ts` are camelCase to match.
- **Frontend (`ZeffyConfirmDuesDialog.tsx`, new):** no
  `window.confirm`/`alert`/`prompt`; built on the shared `Modal` (height-capped,
  no outside-click close — Pitfalls #21/#31) and `useDiscardGuard`; the
  member `<select>` is required before submit and an overpayment cannot be
  confirmed until the treasurer explicitly ticks the donation checkbox,
  mirroring the backend's own refusal rather than trusting the UI alone to
  enforce it. No PII beyond what `finance.manage` already sees elsewhere in
  this module.

**No finding** — this is a real, security-relevant change in the window,
verified good rather than merely read, not a defect to report. Guard tests
(`test_zeffy_sync_service.py`, `test_zeffy_endpoints.py`, both rewritten
with the old, defective behavior's assertions removed — the pass-16 fork
re-ran them against current code rather than re-deriving whether they'd
have failed against the pre-fix service, since the fix already shipped on
its own commit with its own tests).

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-9, GF-14, GF-15, GF-24a, GF-27a, GF-33, GF-35, GF-36** —
  all unchanged since pass 15; `docs/module-audit/grants-fundraising.md`
  and `docs/app-review/grants-fundraising.md` re-read in full (Step 2),
  both current, no open items.
- Pass 15's reviewed surface (`GrantComplianceTask.assigned_to` current-
  membership check, GF15-1) — unchanged; `grant_service.py` is
  byte-identical to pass 15.
- **LIKE escaping** — no new `.ilike()` call site this window.
- **CSV export** — still n/a; no export exists anywhere in this module.

### Route surface — re-enumerated from scratch, not carried forward

46 `@router.` decorators in `grants.py` (AST walk), unchanged from pass 15.
9 `@router.` decorators in `zeffy.py` (AST walk; not previously recorded as
a standalone count in this file — up by 2 for `dues-match`/`confirm-dues`,
both `finance.manage`). `scripts/check_route_permissions.py --strict` (run
from the repo root): 344 routes repo-wide, 0 errors, 0 warnings.

### Schema & migration notes

No migration in scope this window — `34bf172e0` added no model field, only
new schemas and service/endpoint logic over the existing `ZeffyPayment`
columns. Chain re-validated: 844 revisions, single head `e9cf8ab7e4e4`, no
duplicate ids.

### Completion gate (pass 16)

| Check                                                                                                                              | Result                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                    | ✅ 0 violations                                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                            | ✅ clean, 3541 files unchanged                               |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                         | ✅ clean                                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                  | ✅ 844 revisions, single head `e9cf8ab7e4e4`                 |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                               | ✅ `DATABASE_SCHEMA.md` up to date                           |
| `python3.13 -m pytest tests/ -q -k "grant or fundraising or donor or pledge or zeffy or federal_program or current_member_guards"` | ✅ 1665 passed, 1 pre-existing environment skip (`py_vapid`) |
| `python3 scripts/check_route_permissions.py --strict`                                                                              | ✅ 344 routes, 0 errors, 0 warnings                          |
| `npm run typecheck`                                                                                                                | ✅ 0 errors                                                  |
| `npm run lint`                                                                                                                     | ✅ 0 errors/warnings                                         |
| `npx vitest run src/modules/grants-fundraising`                                                                                    | ✅ 199 passed (35 files, up from 192/35 at pass 15)          |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                                                       | ✅ 12 passed (unchanged — no new page route)                 |

No source file was changed by this pass — every fixable item in this
window's real delta had already landed correctly via its own commit
(`34bf172e0` + `270a989fd`) before this pass began. This pass's own diff is
documentation-only (this file + `PROGRESS.md`).

---

## Pass 15 (2026-11-21) — watchdog pickup, 1 fixed (GF15-1, LOW), 0 flagged

**Watchdog pickup.** PR #4500 (Feature 21, Admin hours, pass 15) had just
merged (`fd8ba8c5` on `main`). A fresh `list_pull_requests` (state=open)
found no PR whose head branch starts with `claude/security-review-`;
`docs/security-review/PROGRESS.md`'s rotation table, read on a freshly
fetched `main`, showed row 22 (Grants & fundraising) as the next `⬜`.

**Backend (declared scope):** `app/api/v1/endpoints/grants.py` (46 routes,
AST-walked — unchanged from pass 14), `app/services/grant_service.py`,
`app/services/fundraising_service.py`, `app/models/grant.py`,
`app/schemas/grant.py`, plus the Zeffy files (`endpoints/zeffy.py`,
`api/public/zeffy_webhook.py`, `services/integration_services/zeffy_service.py`,
`services/zeffy_sync_service.py`, `models/zeffy.py`, `schemas/zeffy.py`).
**Frontend:** `frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `c0baae03` (PR #4226's merge, pass 14; confirmed an ancestor of
`HEAD` via `git merge-base --is-ancestor`). `git diff c0baae03..HEAD --stat`
against the declared backend scope found exactly one changed file:
`app/services/grant_service.py` (+18/−3). No model, schema or migration in
scope changed; the Zeffy files are byte-identical. `git log` attributes the
one backend change to `d7637cde` ("Refuse former members on the
member-picker write paths"), a repo-wide, non-rotation sweep applying
CLAUDE.md Pitfall #32 (current-member gating) to several modules' assignee
fields at once — the same sweep Apparatus & NFC's pass 23 and this
rotation's own Admin hours pass 15 each touched a slice of.

23 frontend files also changed in this window (forms-rollout batch 18's
discard-guard/shared-field pattern on donors/campaigns/the Zeffy link,
mobile-card reflow and stat-tile width fixes, a heading-level pass, and the
same former-member refusal sweep reaching `GrantApplicationFormPage.tsx`'s
assignee picker, which already shipped its own `isActiveAccount` filter and
test, `GrantApplicationFormPage.assignedTo.test.tsx`). All traced; see
finding GF15-1 below for the one gap the sweep left.

### GF15-1 (LOW, FIXED) — compliance-task assignee was never checked for current membership, unlike the application's own `assigned_to`

`grant_service.py`'s `_validate_application_fks` (used by
`create_application`/`update_application`) was updated by the non-rotation
sweep (`d7637cde`) to call the shared `assert_current_members` helper after
`assert_in_org`, so a newly-chosen `GrantApplication.assigned_to` must be a
current member (CLAUDE.md Pitfall #32), with the existing stored assignee
kept through `keep=[stored_assignee]` so an unrelated edit does not break.

`GrantComplianceTask.assigned_to` — a second, independent client-settable
assignee FK on the same application, exercised by `create_compliance_task`
and `update_compliance_task` — was not touched by the same sweep and still
called only `assert_in_org` (org membership, not current membership). A
coordinator could assign a compliance task (a performance report, an
audit response) to a member who has retired, been dropped, or otherwise
left the department, via the API directly (the frontend form offers no
reassignment path today — `complianceAssignee` is reset to `''` on every
open and never pre-filled from an existing task, so this is a create-only
surface in the UI) or, on `create`, via the member picker in
`GrantDetailPage.tsx`, which (unlike `GrantApplicationFormPage.tsx`) listed
every directory entry — including a former member — with no filter at all.
Not a tenant-isolation or auth gap (`assert_in_org` already blocked a
cross-org id); the exposure is a department being able to hand an active
compliance obligation to someone no longer able to act on it, same class as
the already-fixed application-assignee case this sweep otherwise closed.

**Fix (this pass):**

- `backend/app/services/grant_service.py` — `create_compliance_task` now
  calls `assert_current_members(self.db, [data.get("assigned_to")],
organization_id, label="the assignee")` (no `keep`, matching
  `create_application`: there is no stored value yet).
  `update_compliance_task` calls the same helper with
  `keep=[task.assigned_to]`, so an edit that leaves the assignee alone still
  saves even if that member has since left, mirroring
  `update_application`'s shape exactly.
- `frontend/src/modules/grants-fundraising/pages/GrantDetailPage.tsx` — the
  compliance-task "Assigned To" `<select>` now renders from
  `assignableMembers` (`members` filtered by `isActiveAccount`), instead of
  the full, unfiltered directory `members` list. `nameOf()` — used
  elsewhere on the page to label an already-assigned task's owner,
  including a former one — still reads the full, unfiltered list, so a
  past assignment still displays a name. No `keep`/"stored assignee"
  handling was added here (unlike `GrantApplicationFormPage.tsx`'s picker):
  this form has no edit mode for an existing task's assignee, so there is
  no pre-existing value to preserve.

**Guard tests (seen red first, Pitfall #37):**
`backend/tests/test_current_member_guards.py::TestTheGrantComplianceTaskAssignee`
(3 cases: a new task refuses a former member, an edit that does not touch
the assignee keeps one who has since left, an edit refuses newly choosing a
former member) — 2 of the 3 failed against the unfixed code, confirmed by
temporarily reverting `grant_service.py` and re-running. New frontend file
`frontend/src/modules/grants-fundraising/pages/GrantDetailPage.complianceAssignee.test.tsx`
(2 cases: the picker excludes a former member, a current member's id is
sent) — the first failed against the unfixed `GrantDetailPage.tsx`,
confirmed the same way.

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-9, GF-14, GF-15, GF-24a, GF-27a, GF-33, GF-35, GF-36** —
  all unchanged since pass 14; `docs/module-audit/grants-fundraising.md`
  and `docs/app-review/grants-fundraising.md` re-read in full (Step 2), both
  current.
- Pass 14's reviewed surfaces (pledge-linked donations, budget-line/
  expenditure edit+delete, federal-program opportunity seeding) —
  unchanged; none of this window's commits touch `models/grant.py`,
  `schemas/grant.py`, `fundraising_service.py`, or any migration in scope.
- **LIKE escaping** — no new `.ilike()` call site this window.
- **CSV export** — still n/a; no export exists anywhere in this module.
- **Zeffy surface** — byte-identical since pass 13/14; not re-derived.

### Route surface — re-enumerated from scratch, not carried forward

46 `@router.` decorators in `grants.py` (AST walk), unchanged from pass 14.
`scripts/check_route_permissions.py --strict` (run from the repo root): 329
routes repo-wide, 0 errors, 0 warnings.

### Schema & migration notes

No migration in scope this window. (One migration landed in the window,
`3f8a1c6e2b94` — Apparatus Events' own tables plus a seeded-grant change for
its two new permissions — but it touches no `grant`/`donation`/`pledge`/
`zeffy` table; its name's "_and_grants" refers to permission grants, not
this feature's `GrantApplication`/`Donation` models. Out of scope here, and
already tracked under Feature 13's unclaimed-module note.) Chain
re-validated: 804 revisions, single head `3daf47506e9e`, no duplicate ids.

### Completion gate (pass 15)

| Check                                                                                                                | Result                                                       |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                      | ✅ 0 violations                                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                              | ✅ clean (1 file reformatted by this pass, then re-checked)  |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                           | ✅ clean                                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                    | ✅ 804 revisions, single head `3daf47506e9e`                 |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                 | ✅ `DATABASE_SCHEMA.md` up to date                           |
| `pytest tests/ -q -k "grant or fundraising or donor or pledge or zeffy or federal_program or current_member_guards"` | ✅ 1626 passed, 1 pre-existing environment skip (`py_vapid`) |
| `python3 scripts/check_route_permissions.py --strict`                                                                | ✅ 329 routes, 0 errors, 0 warnings                          |
| `npm run typecheck`                                                                                                  | ✅ 0 errors                                                  |
| `npm run lint`                                                                                                       | ✅ 0 errors/warnings                                         |
| `npx vitest run src/modules/grants-fundraising`                                                                      | ✅ 192 passed (35 files, up from 158/29 at pass 14)          |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                                         | ✅ 12 passed (unchanged — no new route this pass)            |
| `npx playwright test src/e2e/mobile-route-integrity.spec.ts --project=chromium`                                      | ✅ 1 passed                                                  |

---

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable. PR #4224 (Feature
21, Admin hours, pass 14) had just merged (`9eac8df98` on `main`). A fresh
`list_pull_requests` (state=open) found no PR whose head branch starts with
`claude/security-review-`; `docs/security-review/PROGRESS.md`'s rotation
table, read on a freshly fetched `main`, showed row 22 (Grants &
fundraising) as the next `⬜`.

**Backend (declared scope):** `app/api/v1/endpoints/grants.py` (46
endpoints, up from 45 — AST-walked, not grepped), `app/services/grant_service.py`,
`app/services/fundraising_service.py`, `app/models/grant.py`,
`app/schemas/grant.py`, plus the Zeffy files pass 13 added to scope
(`api/v1/endpoints/zeffy.py`, `api/public/zeffy_webhook.py`,
`services/integration_services/zeffy_service.py`,
`services/zeffy_sync_service.py`, `models/zeffy.py`, `schemas/zeffy.py` — all
byte-identical to pass 13; confirmed below). **Frontend:**
`frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `6b816dfb` (PR #3962's merge, pass 13; confirmed an ancestor of
`HEAD` via `git merge-base --is-ancestor`). `git diff 6b816dfb..HEAD --stat`
against the declared scope found a **real** delta (not a zero-delta
watchdog pass): 5 backend files (198 insertions, 4 deletions across
`grants.py`, `grant_service.py`, `fundraising_service.py`, `models/grant.py`,
`schemas/grant.py`) and 29 frontend files (2,138 insertions, 444 deletions,
including 6 new test files), plus one new backend service
(`grant_federal_programs.py`, 109 L) and 2 new migrations
(`6dadac1674c8`, `3c1f5e2a9d47`). None of the Zeffy files appear in the diff
— confirmed via `git diff 6b816dfb..HEAD -- app/models/zeffy.py
app/schemas/zeffy.py app/api/v1/endpoints/zeffy.py
app/api/public/zeffy_webhook.py app/services/integration_services/zeffy_service.py
app/services/zeffy_sync_service.py`, empty. `git log` attributes the real
delta to a workflow-review-driven burst, all dated 2026-11-05/06/08, none
from this rotation: `1c749eff2` (edit donors/campaigns), `d1e843654` (edit/
delete budget lines and expenditures; assign compliance tasks on create),
`e9080b601` (edit a donation, new `GET /grants/donations/{id}`), `ae11628e2`
("Finance: build the owner's remaining 2026-11-01 decisions" — this
feature's share: donations can pay toward a pledge, and the four Federal
Programs are seeded as real opportunities), plus three UI-only mobile-card
reflow commits (`bf9b9d9df`, `1cda53c16`, `65761fead`, `c41f25315`,
`aad90537c`) that touch no backend file. Each read in full against the
current code, not trusted from its own commit message.

### 1. New route — `GET /grants/donations/{donation_id}`

`grants.py:1424-1449`. Gated `fundraising.view` (`require_permission`).
Fetches via `FundraisingService.get_donation(donation_id, organization_id)`
— `fundraising_service.py:333-342` — which filters
`Donation.organization_id == organization_id` directly in the query, not
merely inherited from a caller. Response goes through `present_donation`
with `can_see_identity = user_has_permission(current_user,
"fundraising.manage")`, the same GF-8 masking `list_donations` already
applies — confirmed by reading the function body, not the docstring's claim
— so fetching the single row is no way around the list's anonymity gate.
404 (not a 403/leak) on a foreign or missing id, since the org filter is in
the query itself.

### 2. Donations may now link to a pledge (`Donation.pledge_id`) — new cross-tenant and cross-financial-state surface, reviewed end to end

`models/grant.py`: `pledge_id` is `String(36)`, `ForeignKey("pledges.id",
ondelete="SET NULL")`, `nullable=True` (Pitfall #2 satisfied), with its own
index. `schemas/grant.py`: accepted on `DonationCreate`/`DonationUpdate`,
exposed on `DonationResponse`. Migration `6dadac1674c8`: table-existence
guard (`{TABLE, "pledges"} <= _tables()`), idempotent (`_has_column()`
short-circuit), clean up/down (drops FK, index, column in that order).

`fundraising_service.py` (`create_donation`/`update_donation`,
`:454-461`, `:538-568`): the pledge is resolved through a new
`_lock_pledges` helper that selects `Pledge` **filtered on
`organization_id`** with `.with_for_update()` — so a foreign pledge id is
simply absent from the result dict, and `_check_pledge_link` raises
`ValueError("Pledge not found")` on the missing key. This is the XC-1/XC-3
shape done correctly: no existence oracle (a foreign id and a typo'd id get
the identical error), and the row lock satisfies Pitfall #27 (read-then-write
on a capacity-like figure — here, a pledge's `fulfilled_amount` — needs the
_read_ locked, not just the write; the helper's own docstring cites the
pitfall by number). `_check_pledge_link` also refuses linking a _different_
donor's pledge (`pledge.donor_id != donor_id` → `ValueError`) and refusing a
newly-linked gift against an already `FULFILLED`/`CANCELLED` pledge. On
update, reassigning away from a pledge (`pledgeId: null`) or to a different
one correctly un-applies the old share (`_move_pledge(old, -old_share)`)
before applying the new one; `pledge_share()` counts only a `COMPLETED`
gift, matching the existing campaign/donor recompute rule. `_move_pledge`
floors at `Decimal(0)` so a sequence of edits cannot drive `fulfilled_amount`
negative. GF-8 interaction: `donor_privacy.DONATION_IDENTITY_FIELDS` was
updated by the same commit to include `pledge_id` (`donor_privacy.py:32`,
comment: "The pledge names its donor, so the link is identity too") — an
anonymous gift's pledge link is masked for a view-only caller exactly as its
donor is, closing the indirect-identity leak this new field would otherwise
have opened. Verified by reading the function, not assumed.

Guard tests: `backend/tests/test_fundraising_donation_pledges.py` — 19
cases, explicitly covering `test_another_departments_pledge_is_not_found`
(XC-1/XC-3), `test_another_donors_pledge_is_refused`,
`test_the_pledges_are_read_under_a_row_lock` (asserts
`"organization_id" in str(statement)` on the compiled `SELECT … FOR UPDATE`),
`test_an_anonymous_gifts_pledge_is_hidden_from_a_viewer`, and the amount/
status arithmetic (partial, fulfilled, refund-gives-back, unlink-gives-back,
move-to-another-pledge).

### 3. `GrantComplianceTaskCreate.assigned_to` — new client-settable FK on create, validated in-org

`schemas/grant.py`: `assigned_to: Optional[UUID] = None` added to
`GrantComplianceTaskCreate` (previously response-only — a task could be
given an assignee only by a follow-up `PUT`). `grant_service.py`
`create_compliance_task` (`:1060-1072`) now calls `assert_in_org(self.db,
User, data.get("assigned_to"), organization_id, allow_none=True)` before
constructing the row — the identical helper and call shape
`update_compliance_task` already used (GF-12, pass 2), now exercised on
create too. A foreign `assignedTo` raises `ValueError` → 400, not a stored
dangling FK.

### 4. Budget-line / expenditure Edit and Delete controls — wired to pre-existing, already-reviewed endpoints; no new backend surface

`GrantDetailPage.tsx` and `grantsStore.ts` gained `updateBudgetItem`/
`deleteBudgetItem`/`updateExpenditure`/`deleteExpenditure` actions, but these
call the module's existing `PUT`/`DELETE /grants/applications/{id}/budget-items/{id}`
and `.../expenditures/{id}` routes — unchanged in `grants.py` (confirmed:
`grant_service.py`'s only change this window is the compliance-task
`assigned_to` validation above; the budget-item/expenditure update/delete
methods are byte-identical to pass 13) — already covered by GF-2 (cross-org
`budget_item_id` validated against the org-verified parent application) and
GF2-1 (the `updated_at` reload fix). Delete uses `useConfirm()` (Pitfall
#16), confirmed by reading `GrantDetailPage.tsx`'s new delete handlers, not
`window.confirm`. An edited expenditure sends an emptied vendor/invoice/line
as explicit `null` (`blankToNull`, Pitfall #1's update-path corollary) —
read the submit handler directly.

### 5. Donor/campaign Edit controls and donation-edit form — wired to existing endpoints; frontend Pitfall #1 discipline checked directly

`CampaignsPage.tsx`/`DonorsPage.tsx` Edit controls call the existing
`PUT /grants/campaigns/{id}` / `PUT /grants/donors/{id}` (unchanged,
previously reviewed GF-1/GF-9). `DonationFormPage.tsx`'s new edit mode
(`/grants/donations/:donationId/edit`, `fundraising.manage`) builds its
update payload with `blankToNull()` on every optional field and `null` (not
omission) to clear a linked donor/campaign/pledge/dedication — read the
`saveEdit` function body directly (`DonationFormPage.tsx`): `donorId:
blankToNull(donorId)`, `pledgeId: donorId ? blankToNull(pledgeId) : null`,
`donorName: donorId ? null : blankToNull(donorName)`, etc. The create path
(`handleSubmit`) uses `|| undefined` throughout, not `??` — both halves of
Pitfall #1 satisfied, not just the common create half. The pledge picker is
scoped client-side to the selected donor's own open pledges
(`listPledges({ donorId, ... })` then filtered to `p.donorId === donorId`),
which is a UX narrowing only — the backend's own `_check_pledge_link` is
the actual enforcement boundary, confirmed above, so a tampered request
bypassing this client filter still gets refused server-side.

### 6. New route surface registered in all three registries (Pitfall #30a)

`GET /grants/donations/{id}`'s frontend counterpart,
`/grants/donations/:donationId/edit`, confirmed present in
`APPLICATION_PAGES.md:1437`, `testingRegistry.ts:1261`, and
`mobile-route-inventory.ts:672` — by reading each file directly, and by the
three checks below (`check_route_permissions.py --strict`,
`testingRegistry.test.ts`, `mobile-route-integrity.spec.ts`) all passing.

### 7. Federal-program opportunity seeding — per-department rows, not a system/global record

`grant_federal_programs.py` (new service) and migration `3c1f5e2a9d47`
(backfill for existing orgs) insert the four Federal Programs
(AFG/SAFER/FP&S/Firehouse Subs) as `grant_opportunities` rows **per
organization** — `GrantOpportunity.organization_id` is `NOT NULL`, matching
CLAUDE.md's 2026-11-01 "one department per installation" policy (these are
not multi-tenant-shared system rows with a `NULL` org id, unlike some other
seed/lookup tables in this codebase — a deliberate, correct choice here
since each department edits and retires its own copy independently).
Idempotent by `(organization_id, federal_program_code)` on both the
migration (`held` set, queried before insert) and the service (`seed_federal_program_opportunities`,
called from `OnboardingService.create_organization` for new orgs) — a
department that already typed one in by hand, or ran the migration twice,
is not given a duplicate. Migration is table-existence-guarded
(`{TABLE, "organizations"} <= _tables()`) and its downgrade only removes
rows matching its own seeded shape (`created_by IS NULL`, un-applied to any
`grant_application`), leaving an edited or applied-to row alone. `GrantCategory`/`DeadlineType`
values used (`EQUIPMENT`, `STAFFING`, `PREVENTION`, `RECURRING`) all exist
on the enum — confirmed by reading `models/grant.py`'s `GrantCategory`/
`DeadlineType` definitions, not assumed.

### Route surface — re-enumerated from scratch, not carried forward

46 `@router.` decorators in `grants.py` (AST walk, not grepped — up from 45
at pass 13, the one new `get_donation` route). `scripts/check_route_permissions.py
--strict` (run from the repo root): 305 routes repo-wide, 0 errors, 0
warnings.

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-6** (cross-org FK validation on donation/expenditure/
  pledge/event/application writes) — all pre-existing helpers
  (`_entity_in_org`, `_opportunity_in_org`, `_budget_item_in_application`,
  `_validate_pledge_fks`, `_validate_fundraising_event_fks`,
  `_validate_application_fks`) unchanged in logic; none of this window's
  commits touch them.
- **GF-7/GF-8/GF-9/GF-14/GF-15/GF-24a/GF-27a/GF-33/GF-35/GF-36** — all
  unchanged since pass 13; `docs/module-audit/grants-fundraising.md` and
  `docs/app-review/grants-fundraising.md` re-read in full (Step 2) and both
  are current (no stale correction needed this pass, unlike pass 12).
- **LIKE escaping** — no new `.ilike()` call site introduced this window;
  every existing one still carries `escape=LIKE_ESCAPE_CHAR` via
  `like_pattern()`.
- **CSV export** — still n/a; no export exists anywhere in this module.
- **Zeffy surface (pass 13's addition)** — byte-identical since pass 13,
  confirmed above; not re-derived.

**No new findings.**

### Schema & migration notes

Two migrations in scope this window, both reviewed above: `6dadac1674c8`
(`donations.pledge_id`) and `3c1f5e2a9d47` (federal-program opportunity
backfill). Chain re-validated: 755 revisions, single head `67ad01c43434`,
no duplicate ids.

### Completion gate (pass 14)

| Check                                                                                       | Result                                                        |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                             | ✅ 0 violations                                               |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                     | ✅ 3092 files unchanged                                       |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                  | ✅ clean                                                      |
| `python3 scripts/validate_migrations.py --strict`                                           | ✅ 755 revisions, single head `67ad01c43434`                  |
| `python3.13 scripts/generate_schema_docs.py --check`                                        | ✅ `DATABASE_SCHEMA.md` up to date                            |
| `pytest tests/ -q -k "grant or fundraising or donor or pledge or zeffy or federal_program"` | ✅ 1479 passed, 1 pre-existing environment skip (`pywebpush`) |
| `python3 scripts/check_route_permissions.py --strict`                                       | ✅ 305 routes, 0 errors, 0 warnings                           |
| `npm run typecheck`                                                                         | ✅ 0 errors                                                   |
| `npm run lint`                                                                              | ✅ 0 errors/warnings                                          |
| `npx vitest run src/modules/grants-fundraising`                                             | ✅ 158 passed (29 files, up from 136/24)                      |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                | ✅ 12 passed (new `/grants/donations/:donationId/edit` entry) |
| `npx playwright test src/e2e/mobile-route-integrity.spec.ts --project=chromium`             | ✅ 1 passed                                                   |

No source file was changed by this pass — every fixable item in this
window's real delta had already landed correctly via non-rotation
(workflow-review-driven) commits before this pass began. This pass's own
diff is documentation-only (this file + `PROGRESS.md`).

---

## Pass 13 (2026-11-02) — watchdog pickup, substantial real delta (new Zeffy payments integration), 0 fixed by this pass itself, 0 new findings

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable per `ListAgents`
("No reachable agents"). `gh api search/issues` for `is:pr is:open
head:claude/security-review` returned 0 matches — PR #3955 (Feature 21,
Admin hours, pass 13) had just merged (`9264961d` → `d4a510b60`). Row 21
confirmed ✅ and row 22 (Grants & fundraising) confirmed the next `⬜` by
reading the rotation table on a freshly fetched `main`.

**Baseline `f16fd9cbe`** (PR #3847's merge, pass 12; confirmed an ancestor of
`HEAD` via `git merge-base --is-ancestor`). `git diff f16fd9cbe..HEAD --stat`
against the declared scope found a **real, substantial** delta this time, not
a zero-delta watchdog pass: a complete new third-party integration, **Zeffy**
(a zero-fee donation/ticketing/membership platform), landing across a non-
rotation commit window (`4cb2afc77` "Add Zeffy integration", plus
`75c13d795`, `93ed1ac31`, `ddb69b94f`, `9d1e5e1fa`). New files: `models/zeffy.py`
(271 L), `schemas/zeffy.py` (125 L), `api/v1/endpoints/zeffy.py` (426 L),
`api/public/zeffy_webhook.py` (180 L), `services/integration_services/zeffy_service.py`
(401 L), `services/zeffy_sync_service.py` (894 L), one migration
(`62144ac214`), and three backend test files (876 L combined). Frontend:
`pages/ZeffyPage.tsx` (507 L) + its test file (435 L),
`components/ZeffyLinkDialog.tsx` (222 L), route registration, API service,
types, labels — plus a repo-wide `KpiTile`/`StatGrid` design-system swap in
`GrantsDashboardPage.tsx` unrelated to Zeffy. `grants.py` and `schemas/grant.py`
are byte-identical — the new surface is fully additive, not a change to the
existing grant/donor/campaign endpoints this doc already covers.

Read every new file in full, against all seven checklist dimensions, not
sampled:

### 1–2. Authentication & authorization

The 7 new `/grants/zeffy/*` routes (`status`, `campaigns`, `links` GET/PUT/DELETE,
`payments`, `sync`) all require `fundraising.view` or `fundraising.manage` —
matching the module's existing gate. `upsert_zeffy_link`/`delete_zeffy_link`
additionally require `finance.manage` whenever `target_type` is
`DUES_SCHEDULE` (`_require_dues_permission`, `zeffy.py:96-103`), checked both
for the new value and, on an existing link, the value already stored — a
`fundraising.manage` holder without `finance.manage` cannot link or re-link a
campaign to dues, matching the sensitivity-escalation rule (checklist item
2.1) the same way an existing dues-payment endpoint does. The one public
route, `POST /public/v1/webhooks/zeffy/{integration_id}` (`zeffy_webhook.py`),
is intentionally unauthenticated — its compensating controls: a 60/minute
per-IP rate limit (`_rate_limit_webhook`) applied **before** the signature
check or any DB write; and `verify_signature` (`zeffy_service.py:70-104`),
which requires a configured `whsec_` secret (refuses — not trusts — when
none is set), parses every `v1=` value in a `Zeffy-Signature: t=…,v1=…`
header, computes `HMAC-SHA256("{t}.{body}", secret)` and compares with
`hmac.compare_digest` (timing-safe), and rejects a timestamp more than 5
minutes (either direction) from now — a captured, valid request cannot be
replayed later. Confirmed by direct read, not taken from the docstring's own
claim.

### 3. Tenant isolation

Every query in `zeffy.py` filters `organization_id == current_user.organization_id`
(never a client-supplied org id). `_target_name` (XC-1) re-validates a
client-supplied `target_id` against the target model's own `organization_id`
before a link is allowed to point at it — including the `FundraisingCampaign.active`
check `FundraisingService.get_campaign` also applies, so a link cannot be
made to a soft-deleted campaign either. The webhook resolves its organization
from the **path's `integration_id`** (`Integration.organization_id`,
`Integration.integration_type == "zeffy"`, `Integration.enabled.is_(True)` —
`zeffy_webhook.py:83-94`), never from the request body, so a forged body
cannot claim a different org's id; and the payment amount/state applied is
always the one re-fetched from Zeffy's API with that integration's own key
(see dimension 4), never the body's own figures. `ZeffySyncService._apply_dues`
matches a member by `email_hash` (HMAC fingerprint, existing
`User.email_hash` column/index from the repo's email-encryption sweep) scoped
to `organization_id`, excluding `deleted_at` rows — cannot cross into another
org's member or a removed one.

### 4. Injection & untrusted output

The webhook's body is read only to extract `type` and `data.id`; the amount,
payer, and every other applied field are re-fetched from Zeffy's API with the
integration's own key and re-parsed by `parse_payment` — **the inbound
webhook body itself is never trusted for anything that moves money**,
exactly as the module's own docstring states, confirmed by reading
`zeffy_inbound_webhook` line by line. No raw SQL; no `.ilike()` in any new
file (Zeffy has no search endpoint). `redact_payment` (`zeffy_service.py:265-281`)
strips the buyer's email, address, and checkout-question answers from the
JSON kept in `ZeffyPayment.raw_payload`, before it is ever written —
`payer_email` is stored separately through `EncryptedText`
(`models/zeffy.py:206`), and `ZeffyPaymentResponse` deliberately omits both
`payer_email` and `raw_payload` (`schemas/zeffy.py:81-108`, comment confirms
intent) — grepped the full response-model list, no other field carries the
buyer's address or checkout answers either.

### 5. Data exposure

Secrets (`api_key`, `webhook_secret`) are stored only via `Integration.set_secret`,
which AES-encrypts through `encrypt_data` before persisting
(`models/integration.py:106-141`, pre-existing, unmodified) — never written
in plaintext, never echoed back by any new route (`ZeffyStatusResponse`
reports only a boolean `webhook_configured`). `payer_email` is `EncryptedText`
at rest. No new endpoint is in `UNCACHEABLE_PREFIXES`'s gap: `/grants/zeffy/*`
carries no auth token and the global axios cache only caches `GET`s for 30s
client-side for the signed-in caller's own request — same exposure class as
every other grants-module `GET`, not a new category. Errors from Zeffy's API
go through `ZeffyError`'s own hand-written messages or `safe_error_detail()`
(`upsert_zeffy_link`'s `ValueError` path); `sanitize_connector_error` was
extended (pre-existing file, `integrations.py:1509`) to trust `ZeffyError`'s
message alongside `PayPalError`'s, the same pattern the module already used
for its other provider.

### 6. Abuse resistance

Webhook: rate-limited before any DB/API work (dimension 1-2). Sync: bounded
by `MAX_REQUESTS_PER_RUN = 60` per call and `MAX_RETRIES_PER_RUN = 500` rows,
stops cleanly on Zeffy's own 429 (`ZeffyRateLimited`, carrying `Retry-After`)
rather than retrying inline, and commits after each sync window so a run that
exhausts its budget keeps what it already read and resumes by cursor next
time — no unbounded loop, no N+1 (`list_payments_page` is the only Zeffy API
call per page, paginated at 100). The `/sync` "run now" button is
`fundraising.manage`-gated (authenticated, trusted role), not public.

### 7. Schema & migration integrity

Migration `62144ac214`: `down_revision` single-parent, confirmed via
`validate_migrations.py --strict` (700 revisions, single head, no duplicate
ids). All four `SET NULL` foreign keys (`fundraising_campaign_id`,
`fundraising_event_id`, `dues_schedule_id` on `ZeffyCampaignLink`;
`donation_id`, `fundraising_event_id`, `member_dues_id` on `ZeffyPayment`)
are `nullable=True` (Pitfall #2), each commented with _why_ it's SET NULL
rather than CASCADE (so a deleted target leaves the link/payment visibly
pointing at nothing instead of destroying payment history). Idempotency
(Pitfall #36): `uq_zeffy_payments_org_payment` — a unique constraint on
`(organization_id, zeffy_payment_id)` — is the durable idempotency key, not a
replay cache (the docstring explicitly explains why a cache would be worse
here: it would mark a failed 503 delivery as "seen" before Zeffy's retry
could complete it). `_insert_row` handles the webhook/sync insert race with a
nested transaction and an `IntegrityError` catch that re-reads the row the
other writer created, rather than assuming it won't happen. Every by-id
financial mutation (`_apply_donation`, `_apply_event`, `_apply_dues`) locks
its target row with `.with_for_update()` before reading and writing it —
`_apply_dues`'s comment explicitly cites Pitfall #27 by name for why the
_read_ of open dues must also be a locking read, not just the write. JSON
column (`raw_payload`): written once per row via plain assignment inside the
same transaction that holds the row lock, never a shallow-copy-then-mutate
(Pitfall #12 n/a — no nested mutation of an existing dict).

### No finding

Reviewed in full against all seven dimensions; found no defect to fix or
flag. This is not a "trust the implementation" conclusion — every claim
above was checked by reading the cited line ranges directly, not inferred
from a docstring or a commit message. The one deliberate business-rule
choice worth recording rather than flagging: a dues credit, once applied,
is never auto-reversed by a later Zeffy change (`_adjust_applied`) — the
payment is marked `NEEDS_REVIEW` with the old and new amounts in
`state_detail` instead, because unwinding a dues credit is a financial
decision for the treasurer, not a side effect of a webhook retry.

### Re-confirmed unchanged (not re-derived)

GF-1 through GF-9, GF-14, GF-15, GF-24a, GF-27a, GF-33, GF-35, GF-36 — all
unchanged since pass 12; this window's delta touches none of
`grants.py`/`schemas/grant.py`, and the one touched pre-existing file
(`integrations.py`) only adds `ZeffyError` to an existing trusted-exception
tuple, reviewed above under dimension 5.

### Completion gate (pass 13)

| Check                                                                                                                | Result                                   |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                        | ✅ 0 violations                          |
| `black --check app/ tests/ alembic/`                                                                                 | ✅ 2838 files unchanged                  |
| `isort --check-only app/ tests/ alembic/`                                                                            | ✅ clean                                 |
| `python3 scripts/validate_migrations.py --strict`                                                                    | ✅ 700 revisions, single head            |
| `python3.13 -m pytest tests/test_zeffy_endpoints.py tests/test_zeffy_service.py tests/test_zeffy_sync_service.py -q` | ✅ 88 passed                             |
| `python3.13 -m pytest tests/ -q -k "grant or fundraising or donor or zeffy"`                                         | ✅ 1401 passed, 1 pre-existing skip      |
| `python3 scripts/check_route_permissions.py --strict`                                                                | ✅ 289 routes, 0 errors, 0 warnings      |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                 | ✅ `DATABASE_SCHEMA.md` up to date       |
| `npm run typecheck`                                                                                                  | ✅ 0 errors                              |
| `npm run lint`                                                                                                       | ✅ 0 errors, 0 warnings                  |
| `npx vitest run src/modules/grants-fundraising`                                                                      | ✅ 136 passed (24 files)                 |
| `npx vitest run src/modules/testing/testingRegistry.test.ts`                                                         | ✅ 12 passed (new `/grants/zeffy` entry) |
| `npx playwright test src/e2e/mobile-route-integrity.spec.ts --project=chromium`                                      | ✅ 1 passed                              |

The new route (`/grants/zeffy`) is registered in all three places Pitfall
#30a requires — `APPLICATION_PAGES.md:1411`,
`testingRegistry.ts:1204`, `mobile-route-inventory.ts:665` — confirmed by
the three checks above, not by grep alone. No source file was changed this
pass; the entire real delta had already landed correctly before this pass
began.

---

## Pass 12 (2026-10-30) — watchdog pickup, real delta (email encryption), 0 fixed by this pass itself, 3 stale-doc corrections across two other review tracks, 0 new findings

**Watchdog pickup.** This scheduled check confirmed via `ListAgents` that the
dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) has no reachable agent. PR #3846
(Feature 21, Admin hours, pass 12) had already merged (`06da5fc4`) with no
open PR whose head branch starts with `claude/security-review-`
(`list_pull_requests`, state=open — 0 results; the one open PR, #3839, is
unrelated layout work on branch `ccr-ba1682dc-g25b70`). Row 21 confirmed ✅ and
row 22 (Grants & fundraising) confirmed the next `⬜` by reading the rotation
table on a freshly fast-forwarded `main`.

**Backend (declared scope):** `app/api/v1/endpoints/grants.py`,
`app/services/grant_service.py`, `app/services/fundraising_service.py`,
`app/models/grant.py`, `app/schemas/grant.py`. **Frontend:**
`frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `fdfa0d83` (PR #3765's merge, pass 11; confirmed an ancestor of
`HEAD` via `git merge-base --is-ancestor`). `git diff fdfa0d83..HEAD --stat`
against the declared scope found a real, narrow delta: 2 backend files (12
insertions, 6 deletions in `models/grant.py`; 6/2 in
`services/fundraising_service.py`), 0 frontend files. `git log` attributes it
to three non-rotation commits (`b48d63f2`, `43c11090`, `f19ff577`), all dated
2026-10-26/27, none from this rotation. Each read in full against the current
code, not trusted from its own commit message:

1. **`b48d63f2` + `43c11090` — a repo-wide email-encryption-at-rest sweep's
   share of this feature.** `Donor.email` and `Donation.donor_email` moved
   from plain `String` to `EncryptedText` (AES-256-GCM); `Donor` gained an
   `email_hash` column (a keyed HMAC-SHA256 fingerprint,
   `app.core.security.email_fingerprint`, normalized case/whitespace before
   hashing) kept in sync by a SQLAlchemy `"set"` event listener
   (`keep_email_fingerprint`, `app/core/encrypted_types.py:163`) so every ORM
   write — including the model constructor — recomputes it; confirmed no code
   path does a bulk `update().values(email=...)` on `Donor`/`Donation` that
   would bypass that listener (`grep` across `app/`, only hit is an unrelated
   column on a different model). The donor-search `search_contact` path
   (`FundraisingService.search_donors`, `fundraising_service.py:218-222`)
   switched from `Donor.email.ilike(pattern, escape=...)` to
   `Donor.email_hash.in_(email_fingerprints(search))` — `email_fingerprints`
   (plural) checks the current key plus any legacy key, so a value fingerprinted
   before a key rotation still matches. This is a deliberate, documented
   narrowing (a full-address match only, no substring) rather than a
   regression — encrypted text cannot support `LIKE`, and the comment at the
   call site says so. `Donation.donor_email` has no fingerprint column and
   none is needed: grepped every `.ilike(`/`.filter(` touching `donor_email`
   in this feature's backend files — none exists; it is read/write only on
   schemas, never searched. Neither `email` nor `email_hash` is present in
   `DonorResponse`/`DonorBase` beyond the existing `email` field (confirmed by
   reading `schemas/grant.py`), so the new hash column cannot leak through any
   response. `donor_privacy.py`'s masking (GF-9's contact-field gate) operates
   on the response object's `email` attribute by name, unaffected by the
   storage-layer change underneath it — confirmed via
   `git diff fdfa0d83..HEAD -- app/services/donor_privacy.py` (empty).
   Migration `b8236e29ec44` (repo-wide, not scoped to this feature alone) is
   `create_all`-tolerant (`_has_table`), idempotent (checks the ciphertext
   prefix before re-encrypting), pages the backfill (500 rows at a time
   rather than loading a table at once), and refuses outright when there are
   rows to encrypt and no `ENCRYPTION_KEY` — reviewed in full, matching
   CLAUDE.md Pitfall #35's "settle existing rows, require the key" shape.
2. **`f19ff577` — out-of-scope commit, one incidental line in this feature's
   service.** Mainly a new public-portal stats endpoint (Feature 03's
   surface, already ✅); its only touch here is
   `FundraisingService.create_donation`'s `user_id` parameter widening from
   `str` to `Optional[str]` — a pure type-signature correction matching the
   `recorded_by` column it fills (already nullable), for an existing
   dues-overpayment call site that records a donation with no attributable
   user. Read the method body in full: `donor_id`/`campaign_id` are still
   validated in-org before use (`_entity_in_org`, `_campaign_assignable`,
   unchanged), and the parent-locking order (GF-15) is unchanged. Not a
   security-relevant change to this feature.

### Route surface — re-enumerated from scratch, unchanged

45 `@router.` decorators, 45 `require_permission(...)` calls (27
`fundraising.manage`, 18 `fundraising.view`) — identical counts to pass 11;
neither `grants.py` nor `schemas/grant.py` appears in this window's diff at
all. `scripts/check_route_permissions.py --strict`: 280 routes repo-wide
(up from 279 at pass 11 — Feature 20's new
`GET /compliance/config/positions`, not this feature's route), 0 errors, 0
warnings.

### Three stale findings, found reading prior art (Step 2), not this feature's own diff

Re-reading `docs/app-review/grants-fundraising.md` and
`docs/module-audit/grants-fundraising.md` (per Step 2) against
`docs/KNOWN_LIMITATIONS.md`'s own GF-7/GF-8/GF-9 rows — which already
correctly state all three resolved, with full citations — found both other
docs still marked GF-7 and GF-8 "🚩 FLAGGED"/"Still open" (resolved
2026-10-11, and re-confirmed FIXED by this rotation's own pass 8 on
2026-10-16) and GF-9's remaining two-thirds as "stand as before" (resolved
2026-10-21, re-confirmed fully resolved by this rotation's own pass 10 on
2026-10-24). The same staleness pattern as PR #3845's CS-8 correction and PR
#3846's AH2-2 correction — a fix landing in one review track without its
sibling tracks' open-item docs being updated to match. Corrected both files
in place, each citing the fix's location and the `KNOWN_LIMITATIONS.md` row;
no behavior changed, no new test needed (the existing guard tests —
`test_grant_lifecycle.py`, `test_anonymous_donations.py`,
`test_grant_money_bounds.py`, `test_donor_contact_privacy.py` — already cover
each fix and were re-run as part of this pass's gate).

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-6** (cross-org FK validation) — all six helpers unchanged
  in logic; this window's two in-scope commits touch neither.
- **GF-7/GF-8/GF-9/GF-14/GF-15/GF-24a/GF-27a/GF-33/GF-35/GF-36** — all
  unchanged since pass 11 (see the stale-doc correction above for why this
  pass's own finding is about two _other_ docs, not a code regression).
- **LIKE escaping** — every remaining `.ilike()` call site (opportunity
  search, donor name/company search) still carries `escape=LIKE_ESCAPE_CHAR`
  via `like_pattern()`; the one call site that stopped using `ilike` (donor
  email) did so because the column can no longer support it, not because the
  escaping was removed.
- **CSV export** — still n/a; no export exists anywhere in this module.
- **JSON-column mutation (Pitfall #12)** — no new `dict(obj.json_column)`
  shallow-copy-then-mutate shape introduced this window.

**No new findings.**

### Schema & migration notes

One migration in scope this window, `b8236e29ec44` (reviewed above), shared
with 19 other tables repo-wide. Chain re-validated: 678 revisions, single
head `f90b1124e6f4`, no duplicate ids.

### Completion gate (pass 12)

| Check                                                      | Result                              |
| ---------------------------------------------------------- | ----------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)            | ✅ 0 violations                     |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)    | ✅ 2743 files unchanged             |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`) | ✅ clean                            |
| `python3 scripts/validate_migrations.py --strict`          | ✅ 678 revisions, single head       |
| `pytest tests/ -q -k "grant or fundraising or donor"`      | ✅ 1284 passed, 1 pre-existing skip |
| `python3 scripts/check_route_permissions.py --strict`      | ✅ 280 routes, 0 errors, 0 warnings |

No frontend file is in this pass's diff (confirmed by the `--stat` above), so
`npm run typecheck`/`npm run lint`/`npx vitest run src/modules/grants-fundraising`
are unchanged from pass 11's green result and were not independently
re-run. This pass's own diff modifies three documentation files (this file,
`docs/app-review/grants-fundraising.md`, `docs/module-audit/grants-fundraising.md`)
plus `PROGRESS.md` — no source file. Every fixable item in this window's real
delta (the email-encryption sweep) had already landed correctly via a
non-rotation commit before this pass began.

---

## Pass 11 (2026-10-27) — watchdog pickup, real delta, 0 fixed by this pass itself, 1 stale-comment correction, 0 new findings, GF-9 stays fully resolved

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (confirmed via
`ListAgents`, no reachable agents). No open PR whose head branch starts with
`claude/security-review-` existed (`search_pull_requests`, 0 results) after
PR #3764 (Feature 21, Admin hours, pass 11) merged. Row 22 (Grants &
fundraising) was confirmed the next `⬜` by reading the rotation table on a
freshly fetched `main`.

**Backend (unchanged file set):** `app/api/v1/endpoints/grants.py`,
`app/services/grant_service.py`, `app/services/fundraising_service.py`,
`app/models/grant.py`, `app/schemas/grant.py`. **Frontend:**
`frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `dbf2d64b` (PR #3633's merge, pass 10). `git diff dbf2d64b..HEAD --stat`
against this feature's declared scope found a real delta: 3 backend files
(68 lines) and 11 frontend files (764 insertions, 314 deletions, including
two new test files). `git log dbf2d64b..HEAD -- <scope files>` attributes it
to four non-rotation commits, all dated 2026-10-25/26, none from this
rotation. Each read in full against the current code, not trusted from its
own commit message:

1. **`fde3d647` — "Encrypt personal phone numbers and addresses at rest."**
   This feature's share: `Donor.phone`, `address_line1`, `address_line2`,
   `city`, `state`, `postal_code` moved from plain `String`/`Optional[str]`
   columns to `EncryptedText` (AES-256-GCM), via migration `5510d5ff49eb`
   (repo-wide, not scoped to this feature alone). Verified this does not
   silently break donor search: `fundraising_service.py`'s only `.ilike()`
   call site for donors (`first_name`/`last_name`/`company_name`/`email`,
   `:215-220`) matches none of the newly-encrypted columns — grepped every
   `.ilike(`/`.like(` call in both service files directly, not assumed.
   `donor_privacy.py`'s masking (GF-9) clears these fields by _name_ at the
   Pydantic-response layer regardless of how they are stored, so the
   encryption change doesn't interact with the privacy gate either way.
2. **`b8c501b9` — "Fundraising: record a business, foundation or agency
   donor by name alone" (W69-6, fixed).** `Donor.first_name`/`last_name`
   are now `Optional` (migration `e03f96c98452`, guarded on the table's
   existence since `donors` is a `create_all` table per repo convention);
   `FundraisingService.check_donor_name` (new, `fundraising_service.py:248-266`)
   enforces that an `individual`-type donor still needs both names, while
   every other type may give only `company_name` or a contact's full name,
   called on **both** `create_donor` and `update_donor` — correctly placed
   before the flush, so a rejected name raises before any write (verified by
   reading both call sites, `:272` and `:291`, not from the commit message).
   The donor list's `ORDER BY` now sorts `coalesce(Donor.last_name,
Donor.company_name)` so an organization-only donor sorts by its company
   name rather than floating to one end — read the actual SQL-building
   `order_by()` call to confirm the `coalesce()`, not assumed from the
   commit subject.
3. **`3c925632` — "Grants: edit and retire opportunities from the library"
   (W68-10, fixed).** No new backend endpoint: the new `/grants/opportunities/:id/edit`
   route and the Retire/Reinstate controls both call the _existing_
   `PUT /grants/{id}` (`update_opportunity`, `fundraising.manage`),
   confirmed by reading `routes.tsx`'s new `<Route>` (gated
   `requiredPermission="fundraising.manage"`, matching the UI's own
   `canManage` check on the Edit/Retire buttons — defense in depth, not a
   single point of trust) and the frontend service call
   (`updateOpportunity(id, { isActive: !retire })`). Retiring sets
   `is_active = false` and keeps the row (an application already linked to
   it keeps its program name); the list's `is_active` query param was
   renamed to `active_only` to match what `GET /grants` actually reads
   (confirmed in `grant_service.py` — it was `is_active` on the client,
   `active_only` on the server, a pre-existing mismatch this commit fixes
   rather than introduces). Retire goes through `useConfirm()` (Pitfall
   #16), not `window.confirm`. The edit form's update payload sends every
   field and nulls a cleared one (`blankToNull`), matching Pitfall #1's
   update-path rule — read the file's own docstring and the `matchPercentage`/
   `matchDescription` construction to confirm, not assumed from the
   commit message's claim.
4. **`dd4ba98a` — repo-wide numeric-bounds sweep, this feature's share.**
   `CampaignCreate.suggested_amounts` and `CampaignUpdate.suggested_amounts`
   (`schemas/grant.py:750-793`) both moved from an unbounded
   `Optional[List[Decimal]]` to `Optional[List[Annotated[Decimal, Field(gt=0,
le=MAX_GIFT_AMOUNT)]]]` — each suggested donation amount in the list must
   now be positive and at most the existing per-gift ceiling, closing a gap
   GF-9's own money-bounds pass (pass 10) didn't reach because this field is
   a `List[Decimal]`, not a bare `Decimal` field. Covered by the sweep's own
   `test_request_numeric_bounds.py`, re-run as part of this pass's gate.

### Route surface — re-enumerated from scratch, unchanged

45 `@router.` decorators (AST walk, not grepped), 45 `require_permission(...)`
calls (27 `fundraising.manage`, 18 `fundraising.view`) — identical counts to
pass 10. `scripts/check_route_permissions.py --strict`: 279 routes
repo-wide, 0 errors, 0 warnings. No route added, removed, or regated — the
new opportunity-edit screen reaches an endpoint that already existed.

### GF-9 — re-confirmed still fully resolved

Pass 10 closed GF-9's last two-thirds (unbounded amounts, donor-PII gate
breadth) by owner decision. Re-checked directly against the current code,
not carried forward from pass 10's wording: `donor_privacy.py`'s
`DONOR_CONTACT_FIELDS`/`DONOR_IDENTITY_FIELDS` masking is untouched by this
window's four commits (confirmed via `git diff dbf2d64b..HEAD --
app/services/donor_privacy.py` — empty before this pass's own one-line
comment fix below), and every money field this window touched
(`suggested_amounts`) landed with a ceiling from the start rather than
needing a follow-up. GF-9 has no open remainder.

### One stale comment found and corrected (not a security finding)

`donor_privacy.py`'s `DONOR_IDENTITY_FIELDS` comment asserted "the name
fields are required strings on the response" to explain why masking
overwrites them with a placeholder rather than leaving them blank. That
became inaccurate the moment `b8c501b9` made `first_name`/`last_name`
`Optional` on `DonorResponse` (inherited from `DonorBase`) — the code's
_behavior_ is unaffected (the masking still unconditionally overwrites both
fields with `ANONYMOUS_FIRST_NAME`/`ANONYMOUS_LAST_NAME`), but the comment's
stated reason no longer held. Corrected in this pass to describe the actual
invariant (the fields are `Optional`, so masking supplies a placeholder
rather than leaving them `None`). Not a `GF-` finding — no behavior changed,
no test needed beyond the existing anonymous-donor suite, which this pass's
gate re-ran.

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-6** (cross-org FK validation) — `_entity_in_org`,
  `_opportunity_in_org`, `_budget_item_in_application`,
  `_validate_pledge_fks`, `_validate_fundraising_event_fks`,
  `_validate_application_fks` all unchanged in logic; none of this window's
  four commits touch any of them.
- **GF-7/GF-8/GF-14/GF-15/GF-24a/GF-27a/GF-33/GF-35/GF-36** — unchanged
  since pass 10; none of this pass's four commits touch
  `APPLICATION_STATUS_TRANSITIONS`, `_generate_compliance_tasks`,
  `resolve_local_range_utc`, `APPLICATION_STATUS_GROUPS`, the
  `.with_for_update()` locking sites, or either service's pagination
  helpers.
- **LIKE escaping** — every `.ilike()` call site (opportunity search, donor
  search) still carries `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`; none
  targets a newly-encrypted column (confirmed above).
- **CSV export** — still n/a; no export exists anywhere in this module.
- **JSON-column mutation (Pitfall #12)** — no new `dict(obj.json_column)`
  shallow-copy-then-mutate shape introduced this window.

**No new findings.**

### Schema & migration notes

Two migrations in scope this window, both reviewed: `e03f96c98452` (donor
name columns nullable — a `create_all` table, guarded on existence,
up/down/up verified on MariaDB per its own commit) and `5510d5ff49eb`
(repo-wide encryption-at-rest widen-and-encrypt, which this feature's five
Donor columns share with many other tables' columns; refuses to run without
`ENCRYPTION_KEY` when there is data to encrypt). Neither was written by this
rotation; both already carried their own tests before this pass began.
Chain re-validated: 663 revisions, single head `c616fa1bd492`, no duplicate
ids.

### Completion gate (pass 11)

| Check                                                 | Result                                                                                                                                                                  |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                                                                                                                                         |
| `black --check app/ tests/ alembic/`                  | ✅ 2695 files unchanged                                                                                                                                                 |
| `isort --check-only app/ tests/ alembic/`             | ✅ clean                                                                                                                                                                |
| `python3 scripts/validate_migrations.py --strict`     | ✅ 663 revisions, single head                                                                                                                                           |
| `pytest tests/ -q -k "grant or fundraising or donor"` | ✅ 1270 passed, 1 pre-existing skip                                                                                                                                     |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 279 routes, 0 errors, 0 warnings                                                                                                                                     |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors (after `npm ci` from the repo root — sandbox `node_modules` predated the `@simplewebauthn/browser` passkeys dependency; environment gap, not a code defect) |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings                                                                                                                                                 |
| `npx vitest run src/modules/grants-fundraising`       | ✅ 119/119 passed (23 files, up from 112/23)                                                                                                                            |

This pass's own diff modifies one source file: a one-line comment
correction in `backend/app/services/donor_privacy.py` (no behavior change),
plus this file and `PROGRESS.md`. Every fixable item in this window's real
delta had already landed via non-rotation commits before this pass began.

---

## Pass 10 (2026-10-24) — watchdog pickup, GF-9 fully resolved (owner decision), 0 fixed by this pass itself, 0 new findings

**Watchdog pickup.** PR #3632 (Feature 21, Admin hours, pass 10) had just
merged (docs-only — not independently recordable) with no open PR whose head
branch starts with `claude/security-review-` (`search_pull_requests`, 0
results) and the dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) not reachable (`ListAgents`). Row 22
(Grants & fundraising) was confirmed the next `⬜` by reading the rotation
table directly on a freshly fetched `main`.

**Backend (unchanged file set):** `app/api/v1/endpoints/grants.py`,
`app/services/grant_service.py`, `app/services/fundraising_service.py`,
`app/models/grant.py`, `app/schemas/grant.py`. **Frontend:**
`frontend/src/modules/grants-fundraising/`.

### Diff-scoping methodology

Baseline `115afe67` (PR #3454's merge, pass 9). `git log 115afe67..HEAD --
<scope files>` found seven non-rotation commits touching this feature's
files, all dated 2026-10-20/21, none from this rotation. Each read against
the current code, not trusted from its own commit message:

1. **`e8f506ac` + `74638250`** — PR #3533's money-bounds half of **GF-9**.
   Every amount field on a grants/fundraising request schema moved from
   `Field(..., ge=0)` (no ceiling) to a bounded `Field(..., gt=0 or ge=0,
le=MAX_GIFT_AMOUNT or MAX_AMOUNT)`: a donation or pledge must be above $0
   and at most $1,000,000; awards, budgets, campaign/event goals,
   expenditures and the `GrantBudgetSummary` categories are capped at
   $100,000,000; `$0` stays valid where it means something (a denied award, a
   free ticket). Confirmed by reading `app/schemas/grant.py` directly — every
   `Field(...)` carrying an amount now carries `le=`, including the
   `GrantBudgetSummary` fields pass 9 flagged as freshly minted in the old
   unbounded shape. Bounds are request-schema-only (a response still
   serializes a pre-cap row); `74638250`'s repo-wide numeric-bounds sweep
   re-ordered the same file's `Field()` declarations without changing any of
   them beyond the `le=` additions.
2. **`22d5b777`** — PR #3533's donor-PII half of **GF-9**. A caller with only
   `fundraising.view` previously read a non-anonymous donor's full contact
   detail (email, phone, address, notes, communication preferences, linked
   member account). `app/services/donor_privacy.py`'s `present_donor` now
   clears a new `DONOR_CONTACT_FIELDS` tuple for such a caller regardless of
   `is_anonymous`, setting `contact_hidden=True` so the UI can explain the
   blank fields; `present_donation` clears `donor_email` the same way. Name,
   donor type, company, lifetime totals and dates stay visible — enough to
   see who supports the department without exposing how to contact them
   outside department channels. `list_donors`'s new `search_contact` flag
   (threaded from the endpoint's `can_see_identity`) drops `Donor.email` from
   the search `ilike` when the caller cannot see it, closing the same
   "confirm by searching" gap GF-8 already closed for anonymity — verified by
   reading the compiled SQL in `test_donor_contact_privacy.py`'s
   `TestSearchDoesNotConfirmAnEmail`, not by reading the source alone. A
   `fundraising.manage` holder is unaffected on every path. Guard tests:
   `backend/tests/test_donor_contact_privacy.py` (new, 7 cases, all read and
   confirmed to assert the masked fields by name rather than merely that a
   response was returned).
3. **`f5ddf81b`** (a governance/finance-deletes commit, out of this feature's
   declared scope but touching `fundraising_service.py` incidentally) —
   `FundraisingCampaign.active` (a pre-existing column from the 2026-02-01
   table-creation migration, previously read only by `list_campaigns`) is now
   also enforced by `get_campaign`, so a soft-deleted campaign is invisible
   to a direct by-id fetch, update, or new donation/pledge/event assignment,
   not just to the list. A new `_campaign_assignable` helper lets an
   existing donation/pledge/event **keep** a campaign_id that was valid when
   it was recorded, even after that campaign is later deleted — reassigning
   to a _different_, inactive campaign still 400s. Verified this does not
   regress GF-15's locking: `_lock_campaign`/`_update_campaign_total` use
   their own direct `FundraisingCampaign` queries (no `active` filter), so a
   donation already linked to a since-deleted campaign still recomputes that
   campaign's running total correctly — only the public by-id read path
   gained the filter, not the internal aggregate-recompute path. No
   migration needed (the column already existed); confirmed by grepping
   every migration touching `fundraising_campaigns` for `active` — none add
   it.
4. **`29064e36` + `45f8d92b`** — a repo-wide UTC-normalization sweep's share
   of this feature: `donation_date`/`event_date` request fields moved to the
   shared `UTCDateTime` type (so a naive value is rejected rather than
   silently stored as if it were UTC), and the fundraising report's monthly
   grouping now buckets by the department's local month
   (`to_local(d.donation_date, tz)`) instead of the stored UTC instant, so a
   late-evening gift on the last day of the month is no longer filed under
   the next month while the (already-local) range filter counts it in the
   earlier one. Pure correctness fixes, not a new surface or a weakened
   validation — `gt=0`/`le=` bounds from item 1 are unaffected by the type
   change.

### Route surface — re-enumerated from scratch, unchanged

45 `@router.` decorators, 45 `require_permission(...)` calls (27
`fundraising.manage`, 18 `fundraising.view`) — identical counts to pass 9.
`scripts/check_route_permissions.py --strict`: 273 routes repo-wide, 0
errors, 0 warnings. No route added, removed, or regated.

### GF-9 — now fully resolved; nothing left open under this id

Pass 9 left two of GF-9's three original gaps open (zero/unbounded amounts;
donor-PII gate breadth). Both are now closed by the two owner-decision
commits above (items 1–2), and `docs/KNOWN_LIMITATIONS.md`'s GF-9 row
already reflects the resolution — confirmed by reading the current row, not
assumed from the commit messages. GF-9 has no open remainder.

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-6** (cross-org FK validation) — `_entity_in_org`,
  `_opportunity_in_org`, `_budget_item_in_application`,
  `_validate_pledge_fks`, `_validate_fundraising_event_fks`,
  `_validate_application_fks` all unchanged in logic; the two FK validators
  that gained a `current_campaign_id` parameter (item 3 above) still reject
  an out-of-org id with the same `ValueError` — the parameter only widens
  which _in-org_ campaign is accepted when it matches the record's existing
  one.
- **GF-7/GF-8/GF-14/GF-24a/GF-27a/GF-33/GF-35/GF-36** — unchanged since pass
  9; none of this pass's six commits touch `APPLICATION_STATUS_TRANSITIONS`,
  `_generate_compliance_tasks`, `resolve_local_range_utc`/
  `APPLICATION_STATUS_GROUPS`, or either service's pagination helpers.
- **Locking (Pitfall #27)** — all `.with_for_update()` sites unchanged in
  count and placement; item 3's soft-delete filter confirmed not to weaken
  any of them (above).
- **LIKE escaping** — every `.ilike()` call site (opportunity search, donor
  search) still carries `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`;
  item 2's `search_contact` flag only gates _which_ columns are OR'd into the
  pattern match, not how the pattern itself is escaped.
- **CSV export** — still n/a; no export exists anywhere in this module.
- **JSON-column mutation (Pitfall #12)** — no new `dict(obj.json_column)`
  shallow-copy-then-mutate shape introduced this window.

**No new findings.**

### Schema & migration notes

No migration written or needed this pass; none of the six commits in scope
added, renamed, or retyped a column (the `active` column item 3 newly reads
already existed). Chain re-validated: 649 revisions, single head
`a0195b397bf3`, no duplicate ids.

### Completion gate (pass 10)

| Check                                                 | Result                              |
| ----------------------------------------------------- | ----------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                     |
| `black --check app/ tests/ alembic/`                  | ✅ 2606 files unchanged             |
| `isort --check-only app/ tests/ alembic/`             | ✅ clean                            |
| `python3 scripts/validate_migrations.py --strict`     | ✅ 649 revisions, single head       |
| `pytest tests/ -q -k "grant or fundraising"`          | ✅ 1239 passed, 1 pre-existing skip |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 273 routes, 0 errors, 0 warnings |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors                         |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings             |
| `npx vitest run src/modules/grants-fundraising`       | ✅ 112/112 passed (23 files)        |

No source file is modified by this pass — every fixable item (GF-9's two
remaining thirds) had already landed via non-rotation commits (PR #3533)
before this pass began; this pass's own diff is documentation-only (this
file + `PROGRESS.md`).

---

## Pass 9 (2026-10-20) — watchdog pickup, real delta (not zero-delta), 0 fixed by this pass itself, 0 new findings, GF-9's open two-thirds re-confirmed and extended to a new field group

**Watchdog pickup.** PR #3451 (Feature 21, Admin hours, pass 9) merged to
`main` with no open PR whose head branch starts with `claude/security-review-`
(`list_pull_requests`/`search_pull_requests`, both 0 results) and nothing
started for Feature 22 since. Per `PROGRESS.md`'s rotation table, row 22 is
the next `⬜` after row 21.

**Backend (unchanged file set):** `app/api/v1/endpoints/grants.py` (45
endpoints), `app/services/grant_service.py`, `app/services/fundraising_service.py`,
`app/models/grant.py`, `app/schemas/grant.py`, `app/utils/model_updates.py`
(the `reload_updated_at` helper, shared with 6 other modules but exercised
here). **Frontend:** `frontend/src/modules/grants-fundraising/` (pages,
services, store, types, the new `utils/applicationStructuredFields.ts`).

### Diff-scoping methodology

Baseline: `5b2270fa` (PR #3339's merge, pass 8). `git log 5b2270fa..HEAD`
is 412 commits total (mostly unrelated merges and other features), but
path-filtering on this feature's scope files finds a **real, non-trivial
delta** — unlike passes 6-8, which were each near-zero-delta. Four
substantive commits touch grants/fundraising code, all from feature-dev
sessions (not this rotation), all dated 2026-10-16/17:

1. `5ead6074` — app-review B14 (`docs/app-review/grants-fundraising.md`
   pass 5, GF2-1): 8 of 10 `PUT` endpoints (opportunity, budget item,
   compliance task, campaign, donor, donation, pledge, fundraising event)
   answered 500 and rolled back the write, because `updated_at` is
   `onupdate=func.now()` (MySQL/MariaDB can't return it from an `UPDATE`,
   so SQLAlchemy expires it and the response model's lazy read raises
   `MissingGreenlet` outside a greenlet). Fixed with a shared
   `reload_updated_at(db, instance)` helper (`app/utils/model_updates.py:100`),
   one `refresh(instance, ["updated_at"])` per call, after the flush in all
   8 methods.
2. `ad2c7ff5` — a pure typing fix (mypy override compatibility): the two
   JSON-column fields (`budget_summary`, `key_contacts`) moved off
   `GrantApplicationBase` onto `GrantApplicationCreate`/`Update` so the
   response can declare a looser read-back shape without an incompatible
   override. No behavior change, no wire-format change.
3. `7468e9f9` / `0913cf9b` (docs) — W69 fundraising workflow review: a
   missing `status` field on `CampaignCreate` (silently dropped a chosen
   starting status), and — the grants half — `budget_summary`/`key_contacts`
   went from permissive `Dict[str, Any]` / `List[Dict[str, Any]]` to two
   new strict schemas, `GrantBudgetSummary` and `GrantKeyContact`
   (`app/schemas/grant.py:290-323`).
4. `7d5be0bb` / `3b12bd71` (docs) — W68 grants workflow review: the four
   child-create schemas (`GrantBudgetItemCreate`, `GrantExpenditureCreate`,
   `GrantComplianceTaskCreate`, `GrantNoteCreate`) had each required an
   `application_id` the endpoint discarded in favor of the URL path — the
   body/schema mismatch 422'd every create. `application_id` is now absent
   from all four create schemas (URL is the only source, as it already was
   in practice). `assigned_to` — previously response-only, so a client
   could never set it — is now accepted on `GrantApplicationCreate` and
   validated in-org by the existing `_validate_application_fks` (unchanged
   helper, now exercised on create as well as update).

Each read against the current code, not taken from its own commit message.
Two workflow-review docs (`docs/workflow-review/W68-grants.md`,
`W69-fundraising.md`) record the same fixes from the UI-driven angle; their
OPEN items (W68-9 key-contacts-as-free-text vs. structured, W68-10
opportunities not editable from the UI, W69-6 donor requires a person's
name) are **product/UX gaps, not security findings** — already mirrored to
`KNOWN_LIMITATIONS.md` by those passes, not re-flagged here under a `GF-`
id.

### Re-verified by direct code read (not re-cited from the fix commits)

1. **`reload_updated_at` call sites are all correctly placed.** Checked
   all 8: `update_opportunity` (`grant_service.py:182-194`),
   `update_budget_item` (`:741-748`), `update_compliance_task`
   (`:1083-1149`), `update_campaign`, `update_donor`, `update_donation`,
   `update_pledge`, `update_fundraising_event`
   (`fundraising_service.py`) — every one calls it **after** the
   row-not-found `None` guard and after `apply_updates`/the recompute
   work, never on a row that might not exist. `update_donation`'s
   campaign/donor reassignment FK validation and the `_lock_campaign`/
   `_lock_donor` calls (GF-1, GF-15) still run before the reload, in the
   same order as before the helper was added.
2. **`assigned_to` on create is in-org validated, not a new unchecked FK.**
   `create_application` (`grant_service.py:436-443`) calls
   `_validate_application_fks(data, organization_id)` — the same helper
   that already validated `linked_campaign_id`/`assigned_to` on update
   (GF-6) — before constructing the row. A foreign `assignedTo` raises
   `ValueError` -> 400, matching GF-6's existing contract.
3. **The four child-create schemas dropping `application_id` is a no-op
   for security**, not a new surface: the endpoints already discarded the
   body value in favor of the URL-derived, org-scoped application id
   (`item_data.pop("application_id", None)` before this pass's baseline);
   removing the dead field from the schema and the now-redundant `.pop()`
   calls changes nothing about which id is actually used. `create_budget_item`,
   `create_expenditure`, `create_compliance_task`, `create_note`
   (`grant_service.py:711-725, 820-860, 1061-1082, 1195-1220`) each still
   resolve the parent via `get_application(application_id, organization_id)`
   before writing — the parent-resolution shape, unchanged.
4. **`GrantBudgetSummary`/`GrantKeyContact` tighten validation; they do not
   loosen it.** Both carry `model_config = ConfigDict(extra="forbid")`;
   `GrantKeyContact.email` is `Optional[EmailStr]` (already an established
   dependency — `app/schemas/auth.py` uses it); `GrantBudgetSummary.notes`
   is length-capped (`max_length=5000`); `key_contacts` is list-capped
   (`max_length=50`). The response schema (`GrantApplicationResponse`,
   `:398-406`) deliberately keeps the old permissive `Dict[str, Any]` /
   `List[Dict[str, Any]]` shape for **reads only** — a documented,
   intentional choice (comment at the same lines) so a row written before
   this schema tightened does not 500 the whole application on read. The
   write path (`apply_updates`, called with a plain new dict from
   `model_dump()`) replaces the JSON column's value wholesale rather than
   mutating a shared in-place reference, so Pitfall #12 (shallow-copy
   JSON-column mutation) does not apply here.
5. **Frontend `||`/`??` discipline holds in the new code.**
   `applicationStructuredFields.ts`'s `buildBudgetSummary`/`buildKeyContacts`
   return an explicit `null` (not an omitted key) when every box is empty,
   so clearing the last budget line or contact on an edit actually clears
   the stored value rather than being silently dropped — the Pitfall #1
   update-path corollary. `GrantApplicationFormPage.tsx`'s submit payload
   uses the shared `formCoercions(isEditing)` helper (`@/utils/formValues`,
   not feature-local) for `assignedTo`/`amountAwarded`, which already
   implements the omit-on-create / explicit-null-on-edit distinction
   correctly; no new hand-rolled `??` coercion was introduced.
6. **Route surface — re-enumerated from scratch, unchanged.** 45
   `@router.` decorators, 45 `require_permission(...)` calls (27
   `fundraising.manage`, 18 `fundraising.view`), both counts identical to
   pass 8. `scripts/check_route_permissions.py --strict`: 273 routes
   repo-wide, 0 errors, 0 warnings. No route added, removed, or regated.

### GF-9 stays split; its open two-thirds now also covers the new budget-summary fields

Re-verified directly against current code, not carried forward from pass
8's wording:

- **Zero/unbounded amounts — still open, and the new `GrantBudgetSummary`
  fields are minted in the same shape.** `app/schemas/grant.py:301-309`
  (`equipment`, `personnel`, `training`, `contractual`, `supplies`,
  `travel`, `construction`, `indirect`, `other`) are each
  `Optional[float] = Field(None, ge=0)` — zero accepted, no upper bound —
  exactly the pattern every other money field in this schema module
  already carries. This is not a new, separate finding: it is this pass's
  own diff landing squarely inside GF-9's existing scope, which is why it
  is recorded here rather than under a new id.
- **Donor-PII gate breadth — still open, unchanged.** `DonorResponse`
  still carries full contact fields to any `fundraising.view` holder; no
  code in this pass's diff touches `donor_privacy.py` or `DonorResponse`
  (confirmed via `git diff 5b2270fa..HEAD -- app/services/donor_privacy.py`
  — empty).

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-6** (cross-org FK validation on donation/expenditure/
  pledge/event/application writes) — all helpers (`_entity_in_org`,
  `_opportunity_in_org`, `_budget_item_in_application`,
  `_validate_pledge_fks`, `_validate_fundraising_event_fks`,
  `_validate_application_fks`) unchanged in logic; `assigned_to` is now
  additionally exercised on create (see above), using the same helper.
- **GF-7/GF-8/GF-24a/GF-27a/GF-33** — unchanged since pass 8; none of this
  pass's four commits touch `APPLICATION_STATUS_TRANSITIONS`,
  `donor_privacy.py`, `resolve_local_range_utc` call sites, or
  `APPLICATION_STATUS_GROUPS`/pagination.
- **GF-35** (SQL-side pagination) and the capacity-locking sites (GF-15:
  `_lock_campaign`/`_lock_donor`, the budget-item `FOR UPDATE` before an
  expenditure insert) — unchanged; no new limited-capacity concept was
  introduced this pass.
- **LIKE escaping** — no new `.ilike()` call site added this pass; every
  existing one still carries `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`.
- **CSV export** — n/a, unchanged: this module has no CSV/export endpoint.

**No new findings.** 0 fixed by this pass itself: all four fixable items
above had already landed via non-rotation commits before this pass began
(the same shape as passes 6-8), so there was nothing left for this pass to
apply.

### Out of scope, noted but not reviewed

`7468e9f9` is a shared commit that also touched `elections.py`,
`inventory_service.py`, `inventory.py` schemas, and
`equipment_check_service.py` for unrelated fixes (candidate null-position
handling, reorder-request category edits, equipment-compartment null
guards) — those belong to other rotation features (Elections, Inventory,
Equipment check) and were not reviewed here beyond confirming the
repo-wide `flake8`/`black`/`isort` gate (below) is clean, which covers
them incidentally.

### Schema & migration notes

No migration written or needed this pass. `GrantBudgetSummary`/
`GrantKeyContact` are request-schema-only shapes over the same two
pre-existing `JSON` columns (`budget_summary`, `key_contacts` —
`app/models/grant.py:545-549`, plain `JSON`, no `MutableDict` wrapper,
unchanged); no column was added, renamed, or retyped. Chain re-validated:
631 revisions, single head `ca0c2111466f`, no duplicate ids.

### Guard tests (already in place, re-run this pass)

All added by their respective fix commits before this pass began; this
pass added none of its own, since it fixed nothing itself.
`tests/test_grants_update_endpoints_integration.py` (GF2-1, 159 cases),
`tests/test_fundraising_updates.py` (the fundraising half of GF2-1),
`tests/test_grant_create_payloads.py` (the four child-create schemas'
`application_id` removal + `assigned_to` on create),
`tests/test_grant_application_structured_fields.py` (`GrantBudgetSummary`/
`GrantKeyContact` validation), plus the standing `test_grant_lifecycle.py`
(GF-7), `test_anonymous_donations.py` (GF-8), `test_report_range_timezone.py`
(GF-24a), `test_grant_applications_paging.py` (GF-27a/33).

### Completion gate (pass 9)

| Check                                                 | Result                                               |
| ----------------------------------------------------- | ---------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                      |
| `black --check app/ tests/ alembic/`                  | ✅ 2476 files unchanged                              |
| `isort --check-only app/ tests/ alembic/` (CI-pinned) | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict`     | ✅ 631 revisions, single head                        |
| `pytest tests/ -q -k "grant or fundraising"`          | ✅ 1033 passed, 1 pre-existing skip (up from 827)    |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 273 routes, 0 errors, 0 warnings                  |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors                                          |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings (`eslint --max-warnings 10`) |
| `npx vitest run src/modules/grants-fundraising`       | ✅ 109/109 passed (22 files, up from 61/14)          |

No source file is modified by this pass — every fixable item found had
already landed via non-rotation commits (app-review B14, W68, W69) before
this pass began; this pass's own diff is documentation-only (this file +
`PROGRESS.md`).

---

## Pass 8 (2026-10-16) — watchdog pickup, 0 fixed, 5 standing findings closed since pass 7 by non-rotation commits (verified), 0 new findings

**Watchdog pickup.** PR #3336 (Feature 21, Admin hours, pass 8) merged
(`6e90eec5`, 2026-10-16T20:43:56Z) with no branch or PR started for
Feature 22 in the following hour — a watchdog check at 2026-10-16T21:46Z
confirmed `search_pull_requests`/`list_pull_requests`
(`is:open head:claude/security-review-`) returned 0 results, so this
iteration took the next `⬜` row from outside the dedicated
`/loop 30m /security-review` session.

**Backend:** `app/api/v1/endpoints/grants.py` (1,994 L, 45 endpoints, up
from 1,916 L at pass 7), `app/services/grant_service.py` (1,446 L, up from
1,319 L), `app/services/fundraising_service.py` (838 L, up from 818 L),
`app/models/grant.py` (1,446 L, up from 1,191 L), `app/schemas/grant.py`
(1,081 L, up from 1,032 L), `app/services/dashboard_widget_service.py`
(its `fundraising()` method only). **Frontend:**
`frontend/src/modules/grants-fundraising/` (all pages, services, store,
routes, types — now 14 test files, up from the prior pass's count).

### Diff-scoping methodology

GitHub's `list_commits` (path-filtered on this file, then widened by
commit-message search for `GF-7`/`GF-8`) found four non-rotation commits
since pass 7's `9da13118` (2026-10-07), all dated 2026-10-11/12, all from
feature-development session `012hTGV736KSEFSuh8pgFn72` (not this
rotation): `5006f2a7b` (GF-7), `06e97bb3e` (GF-8), `a4a79323f` (GF-24a),
`77799048` (GF-27a/GF-33, one commit for both since they rebuild the same
list endpoint). Each read in full against the current code, not trusted
from its own commit message or from `KNOWN_LIMITATIONS.md`'s "Resolved"
banner.

1. **GF-7 — ✅ FIXED.** `APPLICATION_STATUS_TRANSITIONS`
   (`app/models/grant.py:83-130`) is the grant lifecycle: drafting stages
   move among themselves and to Submitted; Submitted/Under Review advance
   to a decision; Denied may reopen to Researching; Awarded → Active ↔
   Reporting → Closed, Awarded may close directly; Closed may reopen to
   Reporting only. `update_application` (`grant_service.py:475-532`) calls
   `assert_status_transition(old_status, data["application_status"])` at
   line 497, **before** `apply_updates` runs — a disallowed transition
   raises `ValueError` (→ 400 at the endpoint) with nothing written.
   Overspend is a warning, never a block: `app/utils/grant_spending.py`
   computes `overspent_by`/`total_expended` once; the expenditure
   create/update responses carry `warnings` when a write leaves the grant
   or its budget line over, and the write still succeeds, audited as
   `grant_overspend_recorded` (severity `warning`). `_generate_compliance_tasks`
   is still guarded by the `compliance_tasks_generated` flag (not
   `task_type`), so the lifecycle change doesn't reopen the duplicate-task
   gap GF-14 already closed.
2. **GF-8 — ✅ FIXED.** `app/services/donor_privacy.py`'s `present_donation`/
   `present_donor` clear `donor_name`/`donor_email`/`donor_id` on an
   anonymous donation, and clear email/phone/address/company/notes/
   `user_id` (replacing first/last name with the "Anonymous"/"donor"
   placeholder) on an anonymous donor, for any caller who does not hold
   `fundraising.manage`. `is_anonymous` itself stays `true` beside the
   placeholder, so a client can tell it from a real anonymous-looking
   name. `fundraising.manage` sees everything unmasked. Applied at
   `GET /grants/donations` (list) and the dashboard's `recent_donations`,
   and at `GET /grants/donors`/`GET /grants/donors/{id}`; a view-only
   donor search also excludes anonymous donors
   (`list_donors(search_anonymous=False)`) so the hidden name can't be
   confirmed by searching for it.
3. **GF-24a — ✅ FIXED.** `grant_service.py:1341` and
   `fundraising_service.py:272,786` (the grant report, the fundraising
   report, and `list_donations`) all resolve their date range via
   `app/utils/org_timezone.resolve_local_range_utc` — local midnight
   inclusive to the next local midnight exclusive, UTC when the org has no
   timezone — instead of the prior bare-UTC `datetime.combine(...,
tzinfo=timezone.utc)` bound. Matches the same fix applied across every
   other report in the codebase (admin hours, the prospect pipeline,
   event attendance).
4. **GF-27a — ✅ FIXED.** `APPLICATION_STATUS_GROUPS`
   (`app/models/grant.py:164-175`) — `active` (active, reporting),
   `pending` (researching…under_review), `funded` (awarded, active,
   reporting, closed) — is now the one definition `get_dashboard_data()`
   counts from (`grant_service.py:1229,1241,1257`) and that a new
   `status_group` query parameter on `GET /grants/applications` filters
   by (`_application_filters`, `grant_service.py:218-227`; an unrecognized
   group raises `ValueError` → 400). The dashboard's Active Grants,
   Pending Applications and Total Grant Funding cards link to
   `?group=active|pending|funded`; the applications page's Status filter
   offers the three groups beside single statuses. Plain `?status=<value>`
   links still work unchanged.
5. **GF-33 — ✅ FIXED (same commit as GF-27a).** `GET /grants/applications`
   reports `X-Total-Count` and takes `search` (program name or agency,
   `like_pattern`-escaped with `escape=LIKE_ESCAPE_CHAR`, confirmed at
   `grant_service.py:236-245`), `sort` (a whitelisted camelCase field) and
   `order`; `count_applications` (`grant_service.py:310-328`) shares the
   same `_application_filters` builder so the total always matches what
   the page is showing. The table view pages through the server
   (`skip`/`limit` now threaded all the way to a SQL `LIMIT`, per GF-35's
   existing pattern) and each pipeline column loads 25 at a time with Show
   more. Search no longer matches `assigned_to` (a user id) — a
   deliberate, documented behavior change, not a regression.

**GF-9 stays split, exactly as pass 7 recorded it.** The float-money third
is unchanged-fixed. The other two thirds, re-verified directly against
current code rather than carried forward from pass 7's wording:

- **Zero/unbounded amounts — still open.** Every money field in
  `app/schemas/grant.py` — `amount`, `amount_requested`, `amount_awarded`,
  `amount_budgeted`, `goal_amount`, `pledged_amount`, `match_amount`, … —
  is still `Field(..., ge=0)` or `Field(None, ge=0)`: rejects negative,
  accepts `0`, no upper bound anywhere. Confirmed via a full grep of every
  `Field(...)` declaration carrying an amount in this schema module.
- **Donor-PII gate breadth — still open.** `DonorResponse`
  (`schemas/grant.py:787-801`) still carries full contact fields,
  `total_donated`, and donation dates, and GF-8's masking (above) only
  fires when `is_anonymous=True`. A non-anonymous donor's full PII is
  still visible to any `fundraising.view` holder, with no narrower
  read-only projection. Unchanged by GF-8's own fix, which this pass
  confirmed addresses a different, narrower gap (the anonymity flag, not
  view-vs-manage breadth).

### Re-confirmed unchanged (not re-derived)

- **GF-1 through GF-6** (cross-org FK validation on donation/expenditure/
  pledge/event/application writes) — `_validate_application_fks`,
  `_opportunity_in_org`, and the module's `_entity_in_org` helper all
  still called on every write path that stores a client-supplied FK;
  spot-checked `update_application` (`grant_service.py:486-489`) and
  `create_pledge`/`create_fundraising_event` (unchanged since pass 4).
- **GF-35** (SQL-side pagination for all 11 `list_*` methods) — unchanged;
  GF-33's new pagination for applications follows the identical
  `skip`/`limit`-as-SQL-`LIMIT` pattern rather than introducing a second
  one.
- **GF-36** (`get_application`'s `populate_existing=True` reload fix) —
  still present, still required for `update_application`'s "reload with
  fresh relationships" call to see the note/tasks the same request just
  created.
- **GF-5/GF-25 class** (LIKE-pattern escaping) — every `ilike` call across
  `grant_service.py`/`fundraising_service.py` (opportunity search, donor
  search, and the new application search) carries
  `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`.
- **Route surface** — re-enumerated from scratch: 45/45 `@router.`
  decorators and 45/45 `require_permission("fundraising.view"|"fundraising.manage")`
  dependencies, byte-for-byte the same count as pass 7. GF-27a/33 added
  query parameters to three existing routes; no route was added, removed,
  or regated.

**No new findings.**

### Schema & migration notes

No migration written or needed this pass — none of the four non-rotation
commits altered a `grants`/`fundraising`-prefixed table. Chain
re-validated: 609 revisions, single head `12e20092c1a8`, no duplicate ids.

### Guard tests (already in place, re-run this pass)

`tests/test_grant_lifecycle.py` (GF-7, 27 unit + 1 integration),
`tests/test_anonymous_donations.py` (GF-8, 12 unit),
`tests/test_report_range_timezone.py` (GF-24a, 8 unit + 4 integration),
`tests/test_grant_applications_paging.py` (GF-27a/33, 12 unit + 1
integration) — all added by their respective fix commits before this pass
began; this pass added no new guard tests, since it fixed nothing itself.

### Completion gate (pass 8)

| Check                                                 | Result                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                                                                                                            |
| `black --check app/ tests/ alembic/`                  | ✅ 2376 files unchanged                                                                                                                    |
| `isort --check-only app/ tests/ alembic/` (CI-pinned) | ✅ clean                                                                                                                                   |
| `python3 scripts/validate_migrations.py --strict`     | ✅ 609 revisions, single head                                                                                                              |
| `pytest tests/ -q -k "grant or fundraising"`          | ✅ 827 passed, 1 pre-existing skip (up from 718)                                                                                           |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 270 routes, 0 errors, 0 warnings                                                                                                        |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors (`npm ci` from repo root first — sandbox `node_modules` predated a `@tiptap/*` dependency; environment gap, not a code defect) |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings                                                                                                                    |
| `npx vitest run src/modules/grants-fundraising`       | ✅ 61/61 passed (14 files)                                                                                                                 |

No source file is modified by this pass — the five fixable items (GF-7,
GF-8, GF-24a, GF-27a, GF-33) had all already landed via non-rotation
commits before this pass began, and this pass's own diff is
documentation-only (this file + `PROGRESS.md`).

---

## Pass 7 (2026-10-07) — watchdog pickup, 0 fixed, 0 new findings, 1 incidental fix re-verified (GF-9's float half)

**Watchdog pickup.** PR #2978/#2979 (Feature 21, Admin hours, pass 7, plus its
own test-flake follow-up) had just merged with no branch or PR started for
Feature 22 since, so this iteration took the next `⬜` row from outside the
dedicated `/loop 30m /security-review` session. No open
`claude/security-review-*` PR existed as of the check already recorded in
`PROGRESS.md`'s Open PR section, confirming the rotation's Step 0.

**Backend:** `app/api/v1/endpoints/grants.py` (1,916 L, 45 endpoints),
`app/services/grant_service.py` (1,319 L), `app/services/fundraising_service.py`
(818 L), `app/models/grant.py` (1,191 L), `app/schemas/grant.py` (1,032 L),
`app/services/dashboard_widget_service.py` (its `fundraising()` method only).
**Frontend:** `frontend/src/modules/grants-fundraising/` (all 8 pages,
services, store, routes, types).
**Migrations:** none touching a grants/fundraising table since pass 6.

### Diff-scoping methodology

Verified pass 6's merge commit (`e070ce9c`, PR #2875) is reachable from `HEAD`
via `git merge-base --is-ancestor e070ce9c HEAD` (yes — 539 commits between
them). `git diff e070ce9c..HEAD --stat` against all six declared backend files
plus the frontend module came back with **two** changed files, both landing
in a single non-rotation commit, `93ffd7b6` ("fix(event-requests): show the
server's reason on a refused schedule or postpone" — the commit's own subject
has nothing to do with this feature; it bundled an unrelated owner-approved
fix that happened to touch these files). Confirmed `93ffd7b6..HEAD` is empty
for all declared files — nothing further changed after it landed. Read every
changed line in full (shown below), not sampled.

1. **`app/services/fundraising_service.py` (`get_fundraising_report`) and
   `app/services/grant_service.py` (`get_grant_report`) — GF-9's float-money
   half, now fixed.** Both methods now accumulate every running total as
   `Decimal` (`sum((Decimal(x.amount or 0) for x in rows), Decimal(0))`) and
   convert to `float` exactly once, at the response boundary; the average
   gift rounds half-up to the cent via `Decimal.quantize(Decimal("0.01"),
rounding=ROUND_HALF_UP)` rather than Python's `round()`. This matches
   `docs/module-audit/grants-fundraising.md`'s GF-9 entry, already annotated
   "Float part resolved 2026-10-05 (owner decision)" and
   `docs/app-review/grants-fundraising.md`'s identical note — both written
   before this pass, independent of this rotation. Re-verified by reading the
   current code against that prose rather than trusting it, and by running
   the two guard-test classes it names: `TestGrantReportIsExact`
   (`backend/tests/test_grant_service.py:690`) and
   `TestFundraisingReportIsExact`
   (`backend/tests/test_fundraising_service.py:516`), both green (see
   completion gate). No further action needed — this closes the one
   concretely-fixable third of GF-9; see "GF-9 split" below for why the
   other two thirds stay open.
2. **`app/api/v1/endpoints/grants.py:269`** — `_notes_with_authors`'
   `str(user.id): user.full_name or user.username` became
   `user.display_name or user.username`. Cosmetic: both are real properties
   on `User` (`app/models/user.py:560,570`), part of a repo-wide
   preferred-name display convention unrelated to this feature's security
   posture. Not a finding.
3. **`frontend/.../GrantsDashboardPage.tsx`** — two Tailwind class changes:
   the KPI label switched `truncate` for `leading-snug` (wrapping instead of
   ellipsis-truncating a long label), and the error banner switched a
   hardcoded `border-red-200 bg-red-50 text-red-700` for the shared
   `alert-danger`/`text-theme-alert-danger-text` utilities (dark-mode/theme
   consistency, not a new string). Not a finding.

**Conclusion: a real but narrow delta** — one money-math correctness fix
(already recorded elsewhere as an owner decision, now independently
confirmed still in place and tested) and two cosmetic changes. No new
surface, no new endpoint, no schema or migration change.

### Route inventory — 45/45, individually enumerated

Every route in `grants.py`, extracted programmatically (not spot-checked) by
walking each `@router.*` block to its `require_permission(...)` call:

| Method | Path                                      | Function                   | Permission           |
| ------ | ----------------------------------------- | -------------------------- | -------------------- |
| GET    | `""`                                      | `list_opportunities`       | `fundraising.view`   |
| POST   | `""`                                      | `create_opportunity`       | `fundraising.manage` |
| GET    | `/applications`                           | `list_applications`        | `fundraising.view`   |
| POST   | `/applications`                           | `create_application`       | `fundraising.manage` |
| GET    | `/applications/{application_id}`          | `get_application`          | `fundraising.view`   |
| PUT    | `/applications/{application_id}`          | `update_application`       | `fundraising.manage` |
| DELETE | `/applications/{application_id}`          | `delete_application`       | `fundraising.manage` |
| GET    | `/applications/{app_id}/budget-items`     | `list_budget_items`        | `fundraising.view`   |
| POST   | `/applications/{app_id}/budget-items`     | `create_budget_item`       | `fundraising.manage` |
| PUT    | `/budget-items/{item_id}`                 | `update_budget_item`       | `fundraising.manage` |
| DELETE | `/budget-items/{item_id}`                 | `delete_budget_item`       | `fundraising.manage` |
| GET    | `/applications/{app_id}/expenditures`     | `list_expenditures`        | `fundraising.view`   |
| POST   | `/applications/{app_id}/expenditures`     | `create_expenditure`       | `fundraising.manage` |
| PUT    | `/expenditures/{expenditure_id}`          | `update_expenditure`       | `fundraising.manage` |
| DELETE | `/expenditures/{expenditure_id}`          | `delete_expenditure`       | `fundraising.manage` |
| GET    | `/compliance-tasks`                       | `list_compliance_tasks`    | `fundraising.view`   |
| POST   | `/applications/{app_id}/compliance-tasks` | `create_compliance_task`   | `fundraising.manage` |
| PUT    | `/compliance-tasks/{task_id}`             | `update_compliance_task`   | `fundraising.manage` |
| DELETE | `/compliance-tasks/{task_id}`             | `delete_compliance_task`   | `fundraising.manage` |
| GET    | `/applications/{app_id}/notes`            | `list_notes`               | `fundraising.view`   |
| POST   | `/applications/{app_id}/notes`            | `create_note`              | `fundraising.manage` |
| GET    | `/campaigns`                              | `list_campaigns`           | `fundraising.view`   |
| POST   | `/campaigns`                              | `create_campaign`          | `fundraising.manage` |
| GET    | `/campaigns/{campaign_id}`                | `get_campaign`             | `fundraising.view`   |
| PUT    | `/campaigns/{campaign_id}`                | `update_campaign`          | `fundraising.manage` |
| DELETE | `/campaigns/{campaign_id}`                | `delete_campaign`          | `fundraising.manage` |
| GET    | `/donors`                                 | `list_donors`              | `fundraising.view`   |
| POST   | `/donors`                                 | `create_donor`             | `fundraising.manage` |
| GET    | `/donors/{donor_id}`                      | `get_donor`                | `fundraising.view`   |
| PUT    | `/donors/{donor_id}`                      | `update_donor`             | `fundraising.manage` |
| GET    | `/donations`                              | `list_donations`           | `fundraising.view`   |
| POST   | `/donations`                              | `create_donation`          | `fundraising.manage` |
| PUT    | `/donations/{donation_id}`                | `update_donation`          | `fundraising.manage` |
| GET    | `/pledges`                                | `list_pledges`             | `fundraising.view`   |
| POST   | `/pledges`                                | `create_pledge`            | `fundraising.manage` |
| PUT    | `/pledges/{pledge_id}`                    | `update_pledge`            | `fundraising.manage` |
| GET    | `/fundraising-events`                     | `list_fundraising_events`  | `fundraising.view`   |
| POST   | `/fundraising-events`                     | `create_fundraising_event` | `fundraising.manage` |
| PUT    | `/fundraising-events/{event_id}`          | `update_fundraising_event` | `fundraising.manage` |
| GET    | `/dashboard`                              | `get_dashboard`            | `fundraising.view`   |
| GET    | `/reports/grants`                         | `get_grant_report`         | `fundraising.view`   |
| GET    | `/reports/fundraising`                    | `get_fundraising_report`   | `fundraising.view`   |
| GET    | `/{opportunity_id}`                       | `get_opportunity`          | `fundraising.view`   |
| PUT    | `/{opportunity_id}`                       | `update_opportunity`       | `fundraising.manage` |
| DELETE | `/{opportunity_id}`                       | `delete_opportunity`       | `fundraising.manage` |

All 45 carry `current_user: User = Depends(require_permission(...))` — no
route with no auth dependency, no OR-gate (every permission string is a
single literal, so there is no second alternative to check per checklist
item 2). Router itself is mounted with `module_gate("grants", "Grants &
Fundraising")` in `api.py:488`, so a disabled module additionally blocks the
whole prefix. Every GET is gated `.view`, every mutating verb `.manage` —
matches the data's sensitivity (money), no `.view` gate on a write.

### Re-verified by direct code read (not re-cited from pass 6's prose)

- **Locking (Pitfall #27):** `grant_service.py` — 3 `.with_for_update()`
  sites (`:837`, `:869`, `:877`); `fundraising_service.py` — 6 (`:410`,
  `:424`, `:447`, `:459`, `:476`, `:493`). `create_expenditure` locks the
  budget item _before_ inserting the child row (`grant_service.py:720-728`,
  with the deadlock-avoidance comment explaining why), matching GF-15's fix.
- **Org-scoping (#14a/b/c):** `update_application`,
  `create_expenditure`/`update_expenditure`, and every other write path
  checked resolve their target through `get_application(id, organization_id)`
  first and validate every client-supplied FK
  (`_opportunity_in_org`/`_validate_application_fks`/
  `_budget_item_in_application`/`_entity_in_org`) before storing or
  recomputing from it. No gap introduced by the GF-9 fix (it only changed
  which numeric type a total is accumulated in, never which org's rows a
  query reaches).
- **LIKE escaping (Pitfall #25):** `grant_service.py:105-109` (opportunity
  search) and `fundraising_service.py:177-182` (donor search) both build the
  pattern via `like_pattern(search)` and pass `escape=LIKE_ESCAPE_CHAR` on
  every `.ilike()` call. Unchanged.
- **CSV export (Pitfall #15):** still n/a — a repo-wide grep for
  `csv\.(writer|DictWriter)\(` and `SafeCsvWriter` under this feature's three
  backend files returns nothing. No export exists anywhere in this module.
- **JSON-column mutation (Pitfall #12):** no `dict(obj.json_column)`
  shallow-copy-then-mutate shape anywhere in the three files; every
  `note_metadata={...}` site constructs a **new** `GrantNote` row rather than
  mutating a persisted JSON column in place.
- **Update paths (Pitfall #1):** all ten `update_*` methods route through
  `apply_updates(instance, data, skip={"organization_id", "id"})`, confirmed
  unchanged from GF-16's fix.

### GF-9 resolved (2026-10-21) — the other two thirds, by owner decision

Not a rotation pass: the owner chose the answers `KNOWN_LIMITATIONS.md` was
waiting on. **Money:** every money field on a request schema is bounded — a
donation or pledge above $0 and at most $1,000,000; awards, budgets,
expenditures, goals and the `GrantBudgetSummary` categories at most
$100,000,000; $0 still valid where it means something. The bounds are on the
request schemas only, so a response still serializes a row written before them
(`tests/test_grant_money_bounds.py` asserts a $0 donation and an over-ceiling
pledge read back). **Donor PII:** a view-only caller reads names, type, company,
totals and dates; email, phone, address, notes, communication preferences and
the linked user need `fundraising.manage`, a donation's `donor_email` follows,
and view-only donor search no longer matches on email, so a typed address cannot
be confirmed (`tests/test_donor_contact_privacy.py`). The split below is kept as
the record of how the item stood.

### GF-9 split — the float-money third is fixed; the other two thirds are unchanged

GF-9 was always one id covering three independent gaps (per
`docs/module-audit/grants-fundraising.md`'s own text): float money math in
reports, zero/unbounded donation and grant amounts, and donor-PII exposure to
`fundraising.view`. This pass's delta closes only the first. Re-verified the
other two directly against current code, not assumed from the module-audit
doc's own "stand as before":

- **Zero/unbounded amounts — still open.** Every money field in
  `app/schemas/grant.py` (`amount`, `goal_amount`, `pledged_amount`,
  `match_amount`, …) is `Field(..., ge=0)` or `Field(None, ge=0)` — rejects
  negative, accepts `0`, no upper bound anywhere. Same as every prior pass.
- **Donor-PII gate breadth — still open.** `list_donors`/`get_donor` return
  full `DonorResponse` (name, email, lifetime total, dates) to any
  `fundraising.view` holder, with no narrower read-only projection. Same as
  every prior pass.

**Doc-accuracy note, not a code finding:** several of this file's own earlier
"Re-confirmed still open" lines (pass 3 at line 493, pass 4 at line 1573,
pass 5 at line 1686, pass 6 at line 59-60/2034) describe GF-9 undifferentiated
as "float money math in both report methods." Since the float third is now
fixed, a future pass citing "GF-9 open" without qualification would be
over-broad. Recorded here so the next pass cites the correct two-thirds
rather than re-discovering which part of GF-9 is still live — the same shape
as GF-25's own doc-accuracy correction two passes ago.

### Re-confirmed still open (unchanged, per every prior pass)

- **GF-7** (state-machine/overspend guards) — `update_application`
  (`grant_service.py`) still applies any status transition via `apply_updates`
  with no transition guard (confirmed by reading the full method, reproduced
  above); `create_expenditure`/`update_expenditure` still have no check of
  cumulative spend against `amount_awarded`/`amount_budgeted`
  (`grant_service.py:881` still only recomputes `amount_remaining` as a
  plain subtraction, never blocking or warning on a negative result).
  Product decision, already in `KNOWN_LIMITATIONS.md`.
- **GF-8** (`is_anonymous` not enforced) — `DonationBase`
  (`app/schemas/grant.py:760-776`) still always declares `donor_name`/
  `donor_email`, and neither `DonationResponse` nor the dashboard's
  recent-donations list suppresses them when `is_anonymous=True`. No public
  surface exists anywhere in this app that would read it (checked
  `api/public/` directly), so this remains staff-only exposure. Product
  decision, already in `KNOWN_LIMITATIONS.md`.
- **GF-27a** (dashboard KPI multi-status aggregate vs. single-status link) —
  `GrantsDashboardPage.tsx`'s KPI cards still link to
  `/grants/applications?status=<one value>` while `get_dashboard_data()`
  counts "Active Grants" as `active` **and** `reporting`. Unchanged,
  product/filter-UI decision, already in `KNOWN_LIMITATIONS.md`.
- **GF-33** (applications page still caps at 1,000, no real pagination UI) —
  `GrantApplicationsPage.tsx:251` still requests `limit: 1000` with no
  pagination control in either view. Unchanged, feature-gap decision, already
  in `KNOWN_LIMITATIONS.md`.

**No new findings.**

### Schema & migration notes

No migration written or needed this pass. Chain re-validated: 538 revisions,
single head `8c4f2a6e1d93`, no duplicate ids — `grants`/`fundraising`-prefixed
tables unchanged since pass 1.

### Guard tests added

None new. `TestGrantReportIsExact`/`TestFundraisingReportIsExact` (added by
the GF-9 float fix itself, before this pass started) already cover the one
closed class; every other invariant this pass re-verified already has a
standing guard test or citation from a prior pass.

### Completion gate (pass 7)

| Check                                                        | Result                                           |
| ------------------------------------------------------------ | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                         | ✅ 2027 files unchanged                          |
| `isort --check-only app/ tests/ alembic/` (9.0.1, CI-pinned) | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`            | ✅ 538 revisions, single head                    |
| `pytest tests/ -q -k "grant or fundraising"`                 | ✅ 718 passed, 1 pre-existing skip (up from 684) |
| `python3 scripts/check_route_permissions.py --strict`        | ✅ 251 routes, 0 errors, 0 warnings              |
| `cd frontend && npm run typecheck`                           | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                | ✅ 0 errors, 0 warnings                          |

No source file was modified by this pass itself — the one fixable item
(GF-9's float half) had already landed via an unrelated commit before this
pass began, and this pass's own diff is documentation-only
(this file + `PROGRESS.md`).

---

## Pass 6 (2026-10-03) — 0 fixed, 0 new findings, near-zero-delta

**Scope check.** Per-file `git log` on all six declared backend files and
the frontend module (the shallow clone here does not resolve pass 5's merge
commit directly — the same artifact pass 5 itself worked around) found two
real commits since pass 5 (2026-09-15):

- **`6850d691f`** (2026-09-26) and **`cfc54148b`** (2026-09-27) — the
  repo-wide "department's calendar date, not the UTC one" sweep. This
  feature's share of it: `grant_service.py` (task `completed_date`, two
  `resolve_org_today` call sites) and `dashboard_widget_service.py`'s
  `fundraising()` method now resolve "today" via `resolve_org_today`/
  `resolve_scheduling_timezone`, org-scoped on the caller's own
  `organization_id` in every call site (confirmed by reading each site, not
  grepped for the function name alone); `fundraising_service.py`'s
  `_update_donor_stats` now writes `donor.first_donation_date`/
  `last_donation_date` via `local_date(row, tz)` instead of a bare
  `.date()` cut of a UTC timestamp. This exact change — "donor first/last
  donation dates" — is named in `docs/KNOWN_LIMITATIONS.md`'s "A stored UTC
  timestamp cut to a date" entry, and the accepted gap (pre-change rows keep
  their old UTC-cut date, not rewritten by a migration) is recorded there
  too. No new finding — already documented, read directly to confirm the
  current code matches what that entry describes rather than trusting the
  entry's prose.
- **Two frontend copy-only commits** (`a2efe1839`, `332c069ba`,
  2026-09-29) touching 11 of the module's files. Read every diff in full:
  every change is a string literal (toast/error/placeholder/button text,
  one `aria-label` addition on the `Modal`'s close button). Specifically
  checked `GrantDetailPage.tsx`'s backdrop, since pass 5's own one-line
  diff was the Pitfall #31 dialog-dismiss fix on this exact file: still
  `<div className="modal-overlay" aria-hidden="true" />`, no `onClick`,
  unchanged by either copy commit. `GrantApplicationFormPage.tsx`'s
  opportunity merge-fetch `catch` branch (GF-38) is untouched — only its
  toast strings changed.

**Conclusion: near-zero code drift**, matching pass 5's own finding. The one
substantive change (donor-date timezone fix) is a correctness improvement
already reviewed and recorded by this repo's cross-cutting date sweep, not
new surface this feature introduced.

**Re-verified by direct code read, not re-cited from pass 5's prose:**

- Route count: **45/45** (`grep -c "^@router\."`), unchanged.
- Locking sites present and unchanged in shape: `grant_service.py` (3
  `with_for_update()` sites), `fundraising_service.py` (6) — still locking
  the parent row before the child flush (Pitfall #27).
- GF-8 — `DonationResponse`/`DonorResponse` still type `is_anonymous` as a
  plain `bool`/`Optional[bool]`; still not enforced server-side.
- GF-9 — `grant_service.py`'s report methods still build totals via bare
  `float(...)` over `Decimal` columns.
- Org-scoping (#14a/b/c) — every by-id query and FK validation in both
  service files still filters `organization_id` directly or resolves
  through an already-org-scoped parent; no gap introduced by the date-fix
  commits (they only changed _which_ date a value is stamped with, never
  which org's rows a query reaches).

**Re-confirmed still open (unchanged, per every prior pass):** GF-7
(state-machine/overspend guards), GF-27a (dashboard KPI aggregate vs.
single-status link), GF-33 (applications page capped at 1,000, no real
pagination UI). All product/design decisions, already in
`KNOWN_LIMITATIONS.md`, re-checked against the current file — citations
still match.

**No new findings.**

### Completion gate (pass 6)

| Check                                                 | Result                             |
| ----------------------------------------------------- | ---------------------------------- |
| `flake8` (all six declared backend files)             | ✅ 0 violations                    |
| `black --check` (all six declared backend files)      | ✅ clean, unchanged                |
| `isort --check-only` (all six declared backend files) | ✅ clean                           |
| `python3 scripts/validate_migrations.py --strict`     | ✅ single head                     |
| `pytest tests/ -q -k "grant or fundraising"`          | ✅ 684 passed, 1 pre-existing skip |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors                        |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings            |

No source file was modified by this pass itself — documentation-only
re-verification.

---

## Pass 1 (2026-08-26)

**Backend:** `app/api/v1/endpoints/grants.py` (1,883 L, 45 endpoints),
`app/services/grant_service.py` (1,135 L), `app/services/fundraising_service.py`
(651 L), model `app/models/grant.py`.
**Frontend:** not reviewed this pass — backend only, per rotation scope.
**Migrations:** `472a1e34aa84` adds `grant_applications.compliance_tasks_generated`
(added during Codex review, see below). GF-13's fix itself is an
ORM-relationship-only change and needed none.

---

## Scope

Read in full via three parallel background agents, one per primary file.
Prior context read first: `docs/module-audit/grants-fundraising.md`
(module-audit iteration 14, findings GF-1 through GF-9) and
`docs/app-review/grants-fundraising.md` (4 app-review passes through
2026-08-09, findings GF-10 through GF-12). This pass does not re-derive
GF-1 through GF-12 — it re-confirms them with fresh file:line citations and
starts from what is new since the last pass.

## Verified good ✅ (re-confirmed, not re-derived)

- **GF-1** — donation `campaign_id`/`donor_id` validated in-org before
  storage (`_entity_in_org`).
- **GF-2** — expenditure `budget_item_id` validated against the
  already-org-scoped application (`_budget_item_in_application`).
- **GF-3** — an omitted `payment_status` is normalized to `COMPLETED` on the
  in-memory row before the running-total guard checks it.
- **GF-4** — application `opportunity_id` validated in-org
  (`_opportunity_in_org`) before it can be eager-loaded into a response.
- **GF-5** — donor/opportunity search goes through `like_pattern` +
  `LIKE_ESCAPE_CHAR`, not a hand-rolled escape.
- **GF-6** — every stored-only FK (`linked_campaign_id`, `assigned_to`,
  `approved_by` on applications; `campaign_id`/`donor_id` on pledges;
  `campaign_id`/`event_id` on fundraising events; `assigned_to` on compliance
  tasks) is validated in-org via `assert_in_org`/`_entity_in_org` before
  persisting.
- **GF-10 / GF-11** — `_status_value` duck-types on `.value` so a client-set
  `reporting_frequency` / `task_type` (a plain `str` until the row round-trips
  through the DB) can't 500 the awarded-grant or completed-task paths.
- **GF-12** — `update_compliance_task`'s `assigned_to` is validated in-org.
- No SQL injection. No CSV/spreadsheet export exists anywhere in this module
  (endpoint file, both services, and a repo-wide grep for `SafeCsvWriter`/
  `csv.writer` under a grants/fundraising path all confirm this) — Pitfall
  #15 is **n/a**, not satisfied by an export that uses the safe writer.
  **Correction (pass 2):** this line originally read "`SafeCsvWriter` used
  for exports, not raw `csv.writer`," which implied an export exists; it
  does not.
- No impersonation — `created_by`/`recorded_by` set from `current_user`,
  never from the request body.

## Findings

### GF-13 — HIGH — `GrantOpportunity.applications` cascade fought its own FK's `ondelete` — ✅ FIXED

**What:** the relationship carried `cascade="all, delete-orphan"` while
`GrantApplication.opportunity_id` is declared
`ForeignKey("grant_opportunities.id", ondelete="SET NULL")` — the ORM cascade
and the DB-level FK action said opposite things. Deleting an opportunity with
linked applications either crashed (SQLAlchemy's unit-of-work implicitly
lazy-loading `applications` in an async session, `MissingGreenlet`) or
silently deleted every linked application — along with its budget items,
expenditures, compliance tasks, and notes — the opposite of what "may be a
custom/manual entry, allowed to outlive the opportunity it was linked from"
was supposed to mean.
**Where:** `app/models/grant.py`, `GrantOpportunity.applications`.
**Failure scenario:** an officer deletes a grant opportunity that already has
one or more applications attached. Best case, the request 500s. Worst case
(the more common ORM behavior under `delete-orphan`), every application ever
linked to that opportunity — and its complete financial history — is
silently erased along with it. This is the most severe finding of this
review pass: a real data-loss path on the module that tracks the
department's money.
**Fix:** removed the cascade, added `passive_deletes=True` so the ORM leaves
the delete entirely to the DB's own `ON DELETE SET NULL`:

```python
applications = relationship(
    "GrantApplication", back_populates="opportunity", passive_deletes=True
)
```

No migration needed — this is an ORM-relationship attribute, not a schema
element; the FK itself was already correct.

### GF-14 — MED — awarded→active→awarded round-trip duplicated auto-generated compliance tasks — ✅ FIXED

**What:** `_generate_compliance_tasks` runs on every transition _into_
`AWARDED` (`update_application` has no transition guard — see GF-7 below),
with no check for tasks it already created. An application moved from
`AWARDED` to `ACTIVE` and back appends a second full set of periodic
performance-report tasks, closeout report, and equipment-inventory task, with
the same titles and due dates as the first set.
**Where:** `app/services/grant_service.py`, `_generate_compliance_tasks`.
**Fix:** a dedicated `compliance_tasks_generated` boolean on
`GrantApplication`, set the first time this method runs and checked at the
top on every call — see "Revised after Codex review" below for why this
replaced the first version's task-type-based check. This is a narrow,
self-contained slice of GF-7's broader question — it does not decide whether
`AWARDED` applications should stay editable at all, only that re-entering
this specific method must not duplicate its own output.

### GF-15 — MED — three aggregate recompute helpers had no lock (Pitfall #27) — ✅ FIXED

**What:** `_update_campaign_total` / `_update_donor_stats`
(`fundraising_service.py`) and `_update_budget_item_spent`
(`grant_service.py`) are read-then-write recomputes: SUM the child rows, then
overwrite the parent's running total — with no row lock anywhere. Two
donations to the same campaign, or two expenditures against the same budget
item, recorded/updated/deleted concurrently, could each read a stale SUM and
one silently overwrite the other's contribution. Self-healing on the next
write, but transiently wrong — and "transiently wrong" on the amount a report
or a dashboard reads is exactly the kind of gap this rotation exists to
close.
**Where:** `app/services/fundraising_service.py` (`_update_campaign_total`,
`_update_donor_stats`), `app/services/grant_service.py`
(`_update_budget_item_spent`).
**Fix:** all three now lock the parent row first (`.with_for_update()` on the
campaign/donor/budget-item fetch), and make the aggregate SUM itself a
locking read too — under InnoDB's default REPEATABLE READ, a plain SELECT
answers from the transaction's first-read snapshot even after a lock is
acquired elsewhere, so the row lock alone would not make the SUM current.
**Revised after Codex review:** the first version left `create_donation`/
`create_expenditure` (and the reassignment paths in `update_donation`/
`update_expenditure`) inserting or updating the child row _before_ this
locking fetch ran. See "Revised after Codex review" below — that ordering
is itself a deadlock.

### GF-16 — MED — ten update methods used blind `setattr` loops instead of `apply_updates` — ✅ FIXED

**What:** `update_opportunity`, `update_application`, `update_budget_item`,
`update_expenditure`, `update_compliance_task` (`grant_service.py`) and
`update_campaign`, `update_donor`, `update_donation`, `update_pledge`,
`update_fundraising_event` (`fundraising_service.py`) all did
`for key, value in data.items(): setattr(instance, key, value)`. Not
currently exploitable — no `*Update` schema exposes `organization_id` or
`id` — but an explicit `null` against a NOT NULL column (e.g.
`DonationUpdate.payment_status` against `Donation.payment_status`
`nullable=False`) reaches `flush()` and raises an unhandled `IntegrityError`
(500) instead of a clean 400, per Pitfall #1.
**Where:** both service files, the ten methods named above.
**Fix:** all ten routed through `apply_updates(instance, data, skip={...})`,
skipping the tenancy/identity columns (`organization_id`/`id`, or
`application_id`/`id` for the two application-scoped models). Endpoint-layer
payloads were already `model_dump(exclude_unset=True)` everywhere in
`grants.py`, so no endpoint change was needed — only the service-layer write.

### GF-17 — LOW — `_notes_with_authors`' `User` lookup carried no org filter — ✅ FIXED

**What:** the note-serialization helper (new since the 2026-08-09 app-review
pass, alongside `GrantNoteResponse.created_by_name`) resolves author display
names with `select(User).where(User.id.in_(author_ids))` — no
`organization_id` predicate. Not currently exploitable: `author_ids` only
ever come from notes already resolved through an org-scoped
application/list query. Inconsistent with the codebase's own convention of
org-scoping every by-id query.
**Where:** `app/api/v1/endpoints/grants.py`, `_notes_with_authors`.
**Fix:** threaded `organization_id` through the helper and its two call
sites (`get_application`, `list_notes`), added to the `User` filter.

### GF-18 — LOW — `_update_budget_item_spent`'s budget-item fetch carried no org filter — ✅ FIXED (folded into GF-15)

**What:** separate from its locking gap, the budget-item fetch inside
`_update_budget_item_spent` queried by bare `id` with no `organization_id`
predicate. Every current caller passes an id already resolved through
`_budget_item_in_application`, so not currently exploitable, but a
defense-in-depth gap against the rest of the module's convention.
**Where:** `app/services/grant_service.py`, `_update_budget_item_spent`.
**Fix:** folded into the GF-15 rewrite — the locked fetch now joins to
`GrantApplication` and filters `organization_id`, matching
`update_budget_item`/`delete_budget_item`'s existing join pattern. The method
gained an `organization_id` parameter, threaded through its three callers
(`create_expenditure`, `update_expenditure`, `delete_expenditure`), all of
which already had it in scope.

## Confirmed still open — flagged, not fixed (product/design decisions)

- **GF-7 (broader)** — the idempotency slice (GF-14) is fixed, but the wider
  question stands unchanged from every prior pass: `update_application` has
  no state-machine transition guard at all (any status can move to any
  other), and there is no overspend guard preventing expenditures from
  exceeding a budget item's `amount_budgeted`. Both need a product decision
  (which transitions are legal? hard-block vs. warn on overspend?), not a
  unilateral code fix.
- **GF-8** — `is_anonymous` is still never enforced in `DonationResponse` /
  `DonorResponse`. No conditional-suppression mechanism exists in either
  schema; closing this needs a `model_validator` plus permission-context
  threading — a real design decision about who is allowed to see an
  anonymous donor's identity, not a bug fix.
- **GF-9** — confirmed still real: `get_fundraising_report` and
  `get_grant_report` accumulate float money in a loop (not just a display
  rounding issue). Stays flagged per every prior pass's product-decision
  framing (Decimal migration across the reporting path is a larger,
  deliberate change).

## Revised after Codex review

Codex's automated review on PR #1904 caught two real issues in the first
version of GF-14 and GF-15's fixes, both fixed in the same PR before merge.

**GF-15 — lock the parent before flushing the child, not after (P1).** The
first version's `create_donation`/`create_expenditure` (and the reassignment
branches of `update_donation`/`update_expenditure`) inserted or updated the
child row (`Donation`/`GrantExpenditure`) _before_ calling
`_update_campaign_total`/`_update_donor_stats`/`_update_budget_item_spent`,
which only then acquired the `FOR UPDATE` lock on the parent. But
`campaign_id`/`donor_id`/`budget_item_id` are FK columns — InnoDB's own FK
check on an INSERT (or an UPDATE that changes the FK column) takes a
**shared** lock on the referenced parent row, held for the rest of the
transaction. Two concurrent completed donations to the same campaign would
each hold a shared lock from their own FK check, then both try to upgrade to
the exclusive `FOR UPDATE` lock the recompute takes — a lock-upgrade
deadlock InnoDB resolves by killing one transaction, surfaced as an
unhandled 500 (deadlocks are not retried). Fixed by acquiring the parent
lock(s) _first_, before the child row is added/flushed — new
`_lock_campaign`/`_lock_donor` (`fundraising_service.py`) and
`_lock_budget_item` (`grant_service.py`) helpers, called on the full set of
parents an insert or update could touch (both the old and, if reassigned,
the new parent) ahead of the child flush. `delete_expenditure` was not affected — a DELETE on the child never takes a
lock on the FK's parent. (**Correction, pass 2:** this originally also named
a `delete_donation` — no such method or endpoint exists; `Donation` has no
delete path at all, only create/update.)

**GF-14 — the idempotency check itself could misfire on a manually created
task (P2).** The first version guarded `_generate_compliance_tasks` by
counting existing `GrantComplianceTask` rows whose `task_type` matched the
three auto-generated types. But `task_type` is a fully client-settable field
on manual task creation (`create_compliance_task` has no application-status
restriction), and its allowed values include the same three strings
(`performance_report`, `closeout_report`, `equipment_inventory`). An officer
who created, say, a pre-award "performance_report" task for their own
tracking would make the guard believe generation had already run — and the
application's actual first award would generate nothing at all, silently.
Fixed by replacing the query-based check with a dedicated
`compliance_tasks_generated` boolean on `GrantApplication` itself
(migration `472a1e34aa84`), set only by `_generate_compliance_tasks` and
meaning exactly "has this method run for this application" — not inferable
from, or confusable with, anything in the tasks table.

Both fixes verified: `black`/`isort`/`flake8` clean, migration applies
cleanly against the live test database (`alembic upgrade head`), full
backend suite re-run green (see Completion gate).

## Schema & migration notes

- `472a1e34aa84` adds `grant_applications.compliance_tasks_generated`
  (`BOOLEAN NOT NULL DEFAULT false`) — see "Revised after Codex review"
  above. No backfill: every existing application defaults to `false`, which
  is correct (none has run through the new guarded path yet), so the next
  award any of them sees regenerates the compliance task set exactly as it
  would have before this change.
- GF-13's fix is a relationship-attribute change only — the FK/column were
  already correct in the schema, no migration needed for that finding.

## Guard tests added

- `tests/test_grant_opportunity_delete_db.py` (new, `pytest.mark.integration`)
  — GF-13. Real-DB test: deletes an opportunity with a linked application,
  asserts the application survives with `opportunity_id` set to `None`.
  Modeled on `test_inventory_vendors_db.py`'s pattern — this bug lives
  entirely in how SQLAlchemy's unit-of-work interprets the relationship
  cascade, invisible to a mocked session.
- `tests/test_grant_service.py`:
  - `TestComplianceTaskGeneration::test_skips_regeneration_on_a_second_award`,
    `::test_manually_created_task_of_the_same_type_does_not_suppress_generation`,
    `::test_sets_the_flag_after_generating` — GF-14, the last two added for
    the Codex-caught P2 (the flag-based guard doesn't misfire on a manually
    created same-typed task the way the query-based one did).
  - `TestUpdateBudgetItemSpent` — GF-15/GF-18: asserts the item lock happens
    before the SUM read, and that a missing/out-of-org item is a no-op that
    never attempts the SUM query.
  - `TestExpenditureBudgetItemLockOrdering` (new) — the Codex-caught P1:
    asserts the budget item lock happens before the expenditure is added
    (create) or before the update flush (update, old+new budget item).
- `tests/test_fundraising_service.py`:
  - `TestUpdateCampaignTotal` / `TestUpdateDonorStats` — GF-15: asserts the
    parent-row lock happens before the aggregate read, and that a missing
    campaign/donor is a no-op that never attempts the aggregate query.
  - `TestDonationParentLockOrdering` (new) — the same P1, for donations:
    asserts the campaign/donor locks happen before the donation is added
    (create) or before the update flush (update, old+new campaign).

## Completion gate

| Check                                                              | Result                  |
| ------------------------------------------------------------------ | ----------------------- |
| `flake8` (changed files)                                           | clean                   |
| `black --check` (changed files)                                    | clean                   |
| `isort --check-only` (changed files)                               | clean                   |
| `python3 scripts/validate_migrations.py --strict`                  | PASSED                  |
| `alembic upgrade head` (live test database)                        | applied cleanly         |
| backend tests, scope (`grant_service` + `fundraising_service`)     | 52 passed               |
| backend tests, integration (`test_grant_opportunity_delete_db.py`) | 1 passed                |
| backend tests, full suite                                          | 8855 passed, 22 skipped |

---

## Pass 2 (2026-08-30)

**Backend:** `app/api/v1/endpoints/grants.py`, `app/services/grant_service.py`,
`app/services/fundraising_service.py`, `app/models/grant.py`,
`app/schemas/grant.py`. **Correction (tend pass, below):** the declared scope
above omitted `app/services/dashboard_widget_service.py`, which queries
`GrantOpportunity`/`GrantApplication`/`FundraisingCampaign`/`Donation`
directly (not through `grant_service.py`) for the main dashboard's
fundraising widget — see GF-21.
**Frontend:** established for the first time this pass (pass 1 was
backend-only) — the real module lives at `frontend/src/modules/grants-fundraising/`
(services, store, routes, types, and 8 pages — `GrantsDashboardPage`,
`GrantOpportunitiesPage`, `GrantApplicationsPage`, `GrantApplicationFormPage`,
`GrantDetailPage`, `CampaignsPage`, `DonorsPage`, `DonationsPage`,
`GrantsReportsPage`), ~6,900 lines across 14 files. A repo-wide grep for
`grant`/`Grant`/`fundraising`/`Fundraising` also confirmed no grants/donor
data is read or written from outside this module and one other call site:
`DashboardWidgetService.fundraising` (`dashboard_widget_service.py`),
which does **not** aggregate already-gated `/grants` figures — it queries
`GrantOpportunity`/`GrantApplication`/`FundraisingCampaign`/`Donation`
directly, independently of `grant_service.py`/`fundraising_service.py`. Read
in full and confirmed correct: every query filters `organization_id`
(the `Donation` sum filters it on both sides of its join to
`FundraisingCampaign`), `organization_id` comes from `current_user`, never
a client value, and the block is gated behind both `"grants" in
enabled_modules` and `fundraising.view` — the same permission string used
everywhere else in this module. See GF-21. **Correction (tend pass,
below):** `GrantsDashboardPage.tsx` was omitted from both the "read in
full" and "swept" page lists below — see GF-22.
**Migrations:** none since pass 1.

### Scope since pass 1's merge (`520978c4`, PR #1904)

`git diff 520978c4 HEAD --stat` against all five declared backend files came
back **empty — byte-identical** to what merged in PR #1904; confirmed by the
diff itself, not assumed from `git log`. `git diff --name-only 520978c4 HEAD
-- backend/alembic/versions/` lists 19 new migration files; each was checked
by content (not filename) for any grant/fundraising-table touch — none
found. No backend or schema drift of any kind to scope against; this pass is
a full independent re-read of unchanged code plus the module's first
frontend review.

### Re-verification of pass-1 fixes (GF-13 through GF-18)

Read the current `grants.py`, `grant_service.py`, `fundraising_service.py`,
and `grant.py` in full (not re-cited from the pass-1 doc) and confirmed
every fix is intact at its current line:

- **GF-13** — `GrantOpportunity.applications` still carries no cascade and
  `passive_deletes=True`; the FK (`GrantApplication.opportunity_id`,
  `ondelete="SET NULL"`) is unchanged. Also checked every other relationship
  in the model file for the same ORM-cascade-vs-FK-`ondelete` mismatch: all
  four `cascade="all, delete-orphan"` relationships on `GrantApplication`
  (`budget_items`, `expenditures`, `compliance_tasks`, `grant_notes`) pair
  with a child FK that is `ondelete="CASCADE"` — consistent, no GF-13-shaped
  gap elsewhere. `FundraisingCampaign.donations`/`.pledges`/
  `.fundraising_events` carry no cascade and no `passive_deletes`, which
  would reproduce GF-13's exact failure mode on a hard delete of a
  campaign — but `delete_campaign` is (and was, per its own docstring) a
  **soft** delete (`campaign.active = False`, no `db.delete()`), and a
  repo-wide grep for `db.delete(` against `Campaign`/`Donor`/`Pledge`/
  `FundraisingEvent` found no call site — the mismatch exists on paper but
  has no reachable trigger.
- **GF-14** — `_generate_compliance_tasks` still checks
  `application.compliance_tasks_generated` first and sets it before doing
  any work; the dedicated boolean column (not a `task_type` query) is
  unchanged.
- **GF-15** — `_update_budget_item_spent`, `_update_campaign_total`, and
  `_update_donor_stats` all still lock the parent row first
  (`.with_for_update()`) and make the aggregate `SUM` itself a locking read.
- **GF-16** — all ten update methods still route through `apply_updates`.
- **GF-17** — `_notes_with_authors`' `User` lookup still filters
  `organization_id`.
- **GF-18** — `_update_budget_item_spent`'s budget-item fetch still joins
  through `GrantApplication` and filters `organization_id`.
- **Codex P1 (parent-lock-before-child-flush)** — `_lock_budget_item`/
  `_lock_campaign`/`_lock_donor` are still called before the child row is
  added/flushed in `create_expenditure`/`update_expenditure` and
  `create_donation`/`update_donation`, for both the old and (if reassigned)
  new parent.
- **Codex P2 (idempotency-guard reliability)** — `compliance_tasks_generated`
  is still a dedicated column on `GrantApplication`, not inferred from
  `task_type`; migration `472a1e34aa84` unchanged.

Re-ran an AST-equivalent enumeration by grep from scratch (not a diff
against pass 1's count): **45/45** routes in `grants.py` carry
`Depends(require_permission("fundraising.view"))` or
`Depends(require_permission("fundraising.manage"))` — matching count and
pattern exactly. Neither permission string appears in `DEFAULT_POSITIONS`'
`member`/`firefighter` baseline entries in `core/permissions.py` (grepped
the whole backend for the literal strings — only the two `Permission(...)`
declarations and this feature's own call sites), so this is not a
Pitfall #23-shaped baseline-grant gap. Every by-id query in both services
was re-swept mechanically for a missing `organization_id` filter (direct,
or via an already-org-scoped join to `GrantApplication`/`FundraisingCampaign`
etc.) — no gap. All `.ilike()` calls (`list_opportunities`, `list_donors`)
still pass `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`.

**Re-confirmed still open (unchanged, per every prior pass):** GF-7
(state-machine/overspend), GF-8 (`is_anonymous` not enforced in responses —
no public surface exists anywhere in this app that would read it, checked
`api/public/` directly, so this remains staff-only exposure), GF-9 (float
money math in both `get_grant_report` and `get_fundraising_report`).

### New this pass

No new backend findings from the pass-2 re-read itself — zero code drift and
a full independent re-read surfaced nothing pass 1 missed. **Codex review on
PR #2069 subsequently caught a real backend scope gap (GF-21 — the code
itself is clean) and a real backend bug (GF-24) that this re-read's own
checklist did not surface — see "Tend pass — Codex review response" below.**

**GF-19 (NIT, doc-accuracy, fixed)** — pass 1's "Verified good" section
claimed `SafeCsvWriter` is "used for exports, not raw `csv.writer`," which
reads as an export existing and using the safe writer. Neither service file,
the endpoint file, nor any other file under a grants/fundraising path
imports `SafeCsvWriter` or `csv.writer` — **no CSV/spreadsheet export exists
anywhere in this module**, so Pitfall #15 is not "satisfied," it's not
applicable. Corrected in the Pass 1 section above rather than left standing;
not a vulnerability (nothing to inject into), just a doc claim that
overstated what was checked.

**GF-20 (NIT, doc-accuracy, fixed)** — the same section's "Revised after
Codex review" writeup states "`delete_donation`/`delete_expenditure` were
not affected" by the parent-lock-ordering fix. `delete_donation` does not
exist — `Donation` has no delete endpoint or service method at all, only
`create`/`update` (confirmed: `grep -rn "delete_donation" backend/app`
returns nothing). Corrected in place.

### Tend pass — Codex review response (2026-08-30)

Codex posted 6 review comments on PR #2069 disputing this pass's "0 fixed, 0
new findings" conclusion. Verified each against the current code rather than
taken on faith — Codex's track record on this rotation had been accurate on
every prior PR checked. Four were real, three fixed here; one was a genuine
doc-scope gap with the underlying code confirmed clean; one was an
already-fixed bug where only `KNOWN_LIMITATIONS.md` had gone stale.

#### GF-21 — NIT (doc-scope gap, no code bug) — `dashboard_widget_service.py`'s fundraising widget was never named in scope

**What:** the "Backend:" scope line at the top of this pass names
`grants.py`, `grant_service.py`, `fundraising_service.py`, `grant.py`, and
`schemas/grant.py` — it omits `app/services/dashboard_widget_service.py`,
whose `fundraising()` method queries `GrantOpportunity`, `GrantApplication`,
`FundraisingCampaign`, and `Donation` directly (not through
`grant_service.py`/`fundraising_service.py`) to build the main dashboard's
fundraising KPI widget. This pass's own "Scope" section describes
`dashboard.py`'s call site as aggregating "already-gated `/grants` figures"
onto the dashboard — which undersells what is actually happening: it isn't
calling the `/grants` API or `GrantService` at all, it's a fourth,
independent query path against the same four models that this pass's
declared scope never named.

**Verified (no code fix needed):** read `DashboardWidgetService.fundraising`
(`app/services/dashboard_widget_service.py:146-203`) and its caller
(`GET /dashboard/widgets`, `app/api/v1/endpoints/dashboard.py:816-864`) in
full. Every query filters `organization_id` — `GrantOpportunity` and
`GrantApplication` directly; the `Donation` sum joins `FundraisingCampaign`
and filters `organization_id` on **both** sides of the join, not just one.
`org_id` itself comes from `str(current_user.organization_id)`, never a
client-supplied value. The endpoint gates the entire fundraising block
behind **both** `"grants" in enabled_modules` (the org has the module
switched on) **and** `user_has_permission(current_user, "fundraising.view")`
— the identical permission string this module enforces everywhere else, not
a separate weaker check. Clean by the same mechanism (org-id-from-token +
permission dependency) as every other query in this module.

**Fix:** doc-accuracy only. Added `dashboard_widget_service.py` to the
"Backend:" scope line and corrected the "Scope" section's description of
`dashboard.py`'s call site to name the actual mechanism rather than imply it
goes through `/grants`.

#### GF-22 — NIT (doc-accuracy) — `GrantsDashboardPage.tsx` omitted from the frontend page inventory

**What:** the "Frontend review" section below lists 3 pages read in full and
5 pages swept by grep — 8 total, matching the module's page count — but the
file actually named across both lists was `GrantApplicationsPage.tsx`
appearing in the "swept" list under a paragraph that said "remaining **four**
pages" while naming **five** (a second, independent accuracy slip in the
same sentence). `GrantsDashboardPage.tsx` — a real page in the module,
rendered at the module's own root route `/grants` — appeared in neither list
and had not been opened at all.

**Fix:** read `GrantsDashboardPage.tsx` (626 L) in full. It is read-only (a
single `fetchDashboard()` call on mount; no create/update/delete service
call anywhere in the file) and clean against the same checklist the other
pages got: no `window.confirm`/`alert`/`prompt`, no
`dangerouslySetInnerHTML`, no banned `.toLocale*`/`date-fns` (uses
`formatDate`/`daysUntil` from `dateFormatting.ts` throughout, with
`useTimezone()`), no direct `fetch(`. One gap: its "New Application" link
was unconditionally rendered regardless of the viewer's permission — folded
into GF-23 below rather than treated separately, since it's the same bug in
the same class of control. Corrected the page inventory and count in the
"Frontend review" section.

#### GF-23 — LOW (broken-UX bug, not a security hole) — manage-only controls rendered unconditionally on view-gated pages

**What:** `routes.tsx` gates navigation correctly (`fundraising.view` for
read routes, `fundraising.manage` only for `/grants/applications/new` and
`/grants/applications/:id/edit`) — the finding above ("Permission gating")
described only this and stopped, which is accurate as far as it goes but
incomplete: a `fundraising.view`-only user reaching any of the
`.view`-gated pages could still see, and attempt to submit, controls that
require `.manage` on the backend. The backend enforcement itself is
correct throughout (`require_permission("fundraising.manage")` on every
create/update route it applies to, confirmed by reading each endpoint) —
this is not a cross-tenant or authorization hole, it's a UX bug: the
control is shown, the click 403s, and the viewer gets no explanation of
why a button they can see doesn't work.

**Verified, file by file** (grepped the whole module for
`checkPermission`/`canManage`/`useAuthStore` first — zero hits anywhere,
confirming no page in this module gated any control on the viewer's
permission before this fix):

- `CampaignsPage.tsx` (read in full) — "New Campaign" button and its inline
  create form were unconditional; `POST /grants/campaigns`
  (`create_campaign`) requires `fundraising.manage`.
- `DonorsPage.tsx` (read in full) — "Add Donor" button and its inline create
  form were unconditional; `POST /grants/donors` (`create_donor`) requires
  `fundraising.manage`.
- `GrantDetailPage.tsx` (already read in full for this pass) — the Edit
  button, "Add Item" (budget), "Record Expenditure", "Add Task"
  (compliance), the per-task status dropdown + "Mark Complete", and "Add
  Note" were all unconditional. Backend: `update_application` (Edit's
  target route is itself `.manage`-gated, so this one degrades gracefully
  rather than 403ing — fixed anyway for consistency), `create_budget_item`,
  `create_expenditure`, `create_compliance_task`, `update_compliance_task`,
  and `create_note` all require `fundraising.manage` — confirmed by reading
  each endpoint in `grants.py` directly, not inferred from naming.
- `GrantsDashboardPage.tsx` (GF-22, read in full this pass) — the "New
  Application" link was unconditional; same as GrantDetailPage's Edit
  button, its target route is already `.manage`-gated so this degrades to
  a graceful "Access Denied" screen rather than a raw 403 — fixed anyway
  for consistency with every other control in the module.

**Fix:** added `const canManage = useAuthStore((s) => s.checkPermission)('fundraising.manage')`
to each of the four files above (the established convention this app
already uses — see `inventory`/`apparatus` modules' `canManage` pattern) and
wrapped each manage-only control in `{canManage && (...)}`; the compliance
task status dropdown and "Mark Complete" button render as a plain read-only
status badge for a view-only viewer instead of disappearing outright, since
the status itself is information the viewer is entitled to see.

**Verified but left unfixed, with reasoning — not silently left off the
list:** `GrantApplicationsPage.tsx` has two "New Application" links and
`GrantOpportunitiesPage.tsx` has one "Add Opportunity" button, both also
unconditional. Both are lower severity than the four fixed above for the
same reason GrantsDashboardPage's link was: `GrantApplicationsPage`'s links
navigate to `/grants/applications/new`, a route `routes.tsx` already gates
at `fundraising.manage`, so a view-only click lands on `ProtectedRoute`'s
graceful "Access Denied" screen rather than a raw API 403 — a real
UX rough edge, not the "will 403 when clicked" failure mode Codex flagged.
Left as-is rather than expanding this fix into a fifth and sixth file for a
strictly lower-severity variant of the same issue; a future pass can pick
these up.

**Aside, out of scope for this finding, not fixed:**
`GrantOpportunitiesPage.tsx`'s "Add Opportunity" button navigates to
`/grants/opportunities/new` — a route that does not exist anywhere in
`routes.tsx`. The router's catch-all sends it to `/`, so the button silently
returns any user (regardless of permission) to the home dashboard — the
same shape of bug `DonationsPage.tsx`'s already-documented "Record Donation"
removal fixed on a different page. This is unrelated to permission gating
(it fails identically for a `.manage` holder) and outside the six findings
this tend pass addresses; flagged here rather than fixed so it isn't lost,
and left for a future pass to build the missing page/route or remove the
dead button the same way `DonationsPage.tsx` did.

#### GF-24 — MED — `get_grant_report`/`get_fundraising_report` end-date filters excluded the entire end date

**What:** `GrantApplication.created_at` and `Donation.donation_date` are
both `DateTime(timezone=True)` columns; `get_grant_report`
(`grant_service.py`) and `get_fundraising_report`
(`fundraising_service.py`) — plus `FundraisingService.list_donations`, the
same bug in a sibling method in the same file — filtered
`<= end_date` against a plain `date` from the report UI. MySQL coerces a
bare `DATE` to midnight (00:00:00) of that day when compared against a
`DATETIME`, so the filter silently excluded every record created later that
same day. Since the report UI's default range always includes "today," this
understated every report's totals whenever any record from later in the
current day existed — the default/common case, not an edge case.

**Where:** `app/services/grant_service.py` (`get_grant_report`),
`app/services/fundraising_service.py` (`get_fundraising_report` and
`list_donations`).

**Fix:** matched the established end-of-day boundary pattern already used
elsewhere in this codebase (`reports_service.py`'s
`_generate_event_attendance` and others): replaced the bare-`date`
comparison with `datetime.combine(end_date, datetime.max.time(),
tzinfo=timezone.utc)` for the upper bound (and, for consistency,
`datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)`
for the lower bound, which was not itself buggy — MySQL's midnight
coercion is already the correct inclusive start-of-day boundary — but now
makes both ends of the comparison explicit `DateTime` values rather than
mixing a bare `date` with a timezone-aware column).

**Guard tests added (new file, real DB):**
`tests/test_grant_report_date_range_db.py` (`pytest.mark.integration`,
`db_session` fixture — a mocked-session test cannot catch this at all, since
the mock returns canned rows regardless of the constructed `WHERE` clause).
Three tests, each creating one record at 08:00 UTC and one at 23:30 UTC on
the same day and asserting a same-day `start_date`/`end_date` report
includes both: `test_grant_report_end_date_includes_records_created_later_that_day`,
`test_fundraising_report_end_date_includes_donations_later_that_day`,
`test_list_donations_end_date_includes_donations_later_that_day`. Verified
each fails before the fix (temporarily reverted the `Number`/`datetime.combine`
change, confirmed the 23:30 record was silently dropped) and passes after.

**Follow-up (Codex review, round 2) — GF-24a — LOW-MED, FIXED 2026-10-11 —
the boundary is hard-coded UTC, not the organization's local timezone.**

**Resolution (owner decision 2026-10-08: org timezone via the org_timezone
helpers, UTC fallback):** a reporting-specific `reporting_timezone` (UTC
fallback, not scheduling's America/New_York) and `local_range_utc` /
`resolve_local_range_utc` now bound every timestamp range in
`reports_service.py`, `grant_service.get_grant_report` and
`fundraising_service.get_fundraising_report` / `list_donations` at the
department's midnights, end-exclusive. The original finding follows.
Correct: for an org whose `organization.timezone` is not UTC (e.g.
`Asia/Tokyo`, `America/Los_Angeles`), a report end date of June 15 should
mean "through June 15 in the department's own timezone," not through
June 15 in UTC — the current fix's boundary is off by the org's UTC offset,
which for a report spanning "today" can still include tomorrow's early-UTC
records or exclude this evening's local records depending on the offset's
sign. **Not a regression from this fix, and not unique to this PR:** the
identical hard-coded-UTC boundary is the pre-existing, established pattern
at every other date-range report filter in the codebase —
`reports_service.py` alone has the same `datetime.combine(..., tzinfo=timezone.utc)`
shape at 5 separate call sites, none org-timezone-aware. This fix brings
`grant_service.py`/`fundraising_service.py` from "silently drops same-day
records" (strictly wrong for every organization) to "matches every other
report in the app" (imperfect for non-UTC organizations, consistent with
existing behavior) — a net improvement, never a regression, for any org in
any timezone.

Fixing the org-timezone gap correctly is a larger, deliberately out-of-scope
change for this PR: `app/utils/org_timezone.py`'s `resolve_scheduling_timezone`
looks like the obvious reusable primitive, but its own docstring says its
`America/New_York` fallback is specifically scheduling's historical default
("changing it would move existing departments' shift times") — reusing it
for reports would need its own decision about what a reporting-context
default should be, not an assumption borrowed from an unrelated module.
Doing this correctly means a coordinated fix across every `reports_service.py`
call site plus these two grants/fundraising ones, not a 3-line patch to the
files this PR happens to touch. Flagged rather than guessed at; mirrored
into `docs/KNOWN_LIMITATIONS.md` as a new cross-cutting item (not filed
under the `GF` prefix, since it spans well beyond this module).

#### GF-25 — NIT (doc-accuracy) — `KNOWN_LIMITATIONS.md`'s GF-7 row still described the already-fixed GF-14 bug

**What:** GF-14 (pass 1, re-confirmed intact above) fixed the
`awarded → active → awarded` duplicate-compliance-task bug via the dedicated
`compliance_tasks_generated` boolean. `docs/KNOWN_LIMITATIONS.md`'s GF-7 row
still listed "an `awarded → active → awarded` round-trip regenerates a
duplicate full set of compliance tasks" and "idempotent compliance-task
generation" as open work, alongside GF-7's genuinely-still-open
state-machine/overspend-guard gap.

**Fix:** docs-only. Rewrote the GF-7 row to keep only the state-machine and
overspend-guard items (still open, still needs a product decision) and
note the duplicate-task half as resolved, citing GF-14 and this pass's
re-confirmation that the fix is intact.

#### GF-26 — MED — fundraising report payment-method percentages broken by string concatenation

**What:** `FundraisingReportResponse.donations_by_method` is
`Dict[str, Decimal]` — verified empirically
(`M(donations_by_method={'cash': Decimal('10.10')}).model_dump(mode='json')`
→ `{'cash': '10.10'}`) that Pydantic 2's default JSON serialization sends
`Decimal` values as **strings**, with no override anywhere in this schema or
a shared base model. `GrantsReportsPage.tsx`'s `FundraisingReport` type
nonetheless declares `donationsByMethod: Record<string, number>` — the same
declared-vs-wire mismatch `currencyFormatting.ts`'s own `Money` doc comment
says is deliberate and app-wide, on the understanding that every consumer
coerces before doing arithmetic. This one didn't:
`donationsByMethod.reduce((sum, [, v]) => sum + v, 0)` used `+`, which is
string concatenation on two strings, not addition — `0 + "10.10" + "20.20"`
becomes the string `"010.1020.20"`, not `30.30`. That corrupted total then
fed `donationsByMethodTotal > 0` (a string compared to a number coerces the
string with `Number()`, and `Number("010.1020.20")` is `NaN`, so the
guard was always false) — every payment method's displayed percentage
silently read **0.0%** the moment 2 or more methods had donations, with no
error, on the page an officer would use to see the donation mix.

**Where:** `frontend/src/modules/grants-fundraising/pages/GrantsReportsPage.tsx`
(`donationsByMethodTotal`, and the per-row `pct` calculation immediately
below it).

**Fix:** frontend-boundary fix, matching this exact module's own established
convention — `DonationsPage.tsx` already guards its own donation-amount
total the same way
(`filtered.reduce((sum, d) => sum + Number(d.amount), 0)`). Changed the
reduce to `sum + Number(v)` and the per-row percentage calculation to
`Number(amount) / donationsByMethodTotal`. Did not change the backend
schema — `Decimal`-as-string is this app's established, intentional
Pydantic serialization behavior for money fields (every other financial
response in the app relies on the same frontend-coerces-at-use-site
convention via the `Money` type in `currencyFormatting.ts`), so a
schema-level change here would be inconsistent with every other financial
response rather than more correct.

**Guard test added:** `GrantsReportsPage.test.tsx` (new file — no test
file existed anywhere in this module before this pass). Mocks
`grantsService.getFundraisingReport` to return `donationsByMethod: { cash:
'10.10', check: '20.20' }` — **strings**, simulating the real wire shape
rather than the clean `number` the declared type claims, which is exactly
what let this bug through untested — and asserts the rendered percentages
are `33.3%`/`66.7%`. Verified it fails before the fix (both percentages
render `0.0%`, reproducing the bug exactly) and passes after.

#### GF-27 — LOW (broken UX, not a security hole) — dashboard KPI/pipeline status links silently landed on the unfiltered list

**What:** Caught by Codex review, round 4, on the round-3 commit — after
`GrantsDashboardPage.tsx` was added to reviewed scope (GF-22) and its
controls audited for permission-gating (GF-23), a further read found its
KPI/pipeline cards link to `/grants/applications?status=active`,
`/grants/applications?status=submitted`, and `/grants/campaigns?status=active`
— but `GrantApplicationsPage.tsx` and `CampaignsPage.tsx` each initialize
their own `statusFilter` to `''` from a plain `useState`, never reading the
URL's `status` query parameter. Clicking any of those cards therefore always
returned to the full unfiltered list, silently discarding the filter the
card promised.

**Where:** `frontend/src/modules/grants-fundraising/pages/GrantApplicationsPage.tsx`,
`frontend/src/modules/grants-fundraising/pages/CampaignsPage.tsx`.

**Fix:** both pages now seed `statusFilter` from `useSearchParams()` at
initial state (`useState(() => searchParams.get('status') ?? '')`), matching
the existing `?tab=`-reading convention already used elsewhere in the app
(`ComplianceRequirementsConfigPage.tsx`, `Dashboard.tsx`). Confirmed the
dashboard's literal query values (`active`, `submitted`) match the pages'
own `ApplicationStatus`/`CampaignStatus` enum values exactly, so no mapping
layer was needed.

**Guard test added (`CampaignsPage.statusFilter.test.tsx`, new file):**
renders the page with `initialEntries={['/grants/campaigns?status=active']}`
and asserts `fundraisingService.listCampaigns` is called with
`{ status: 'active' }` (and with `{}` when the URL carries no `status`).
Verified it fails before the fix (called with `{}` regardless of the URL)
and passes after. `GrantApplicationsPage.tsx`'s identical one-line fix was
not given its own dedicated render test — the change is the same pattern
verified by the `CampaignsPage` test, `tsc --noEmit` confirms the types
line up, and the module's applications-list rendering already has no test
harness to extend without building one from scratch, which is out of
proportion for a one-line fix. Flagged here rather than silently assumed.

#### GF-28 — LOW (broken UX, not a security hole) — dashboard's "View Campaign" link pointed at a route that does not exist

**What:** Also caught by Codex review, round 4. The dashboard's
recent-donations table links each row to
`` `/grants/campaigns/${donation.campaignId}` ``, but `routes.tsx` registers
only `/grants/campaigns` (the list) — no `/grants/campaigns/:id` detail
route exists anywhere in this module. Clicking "View Campaign" matched
`App.tsx`'s catch-all route and silently redirected to `/`, with no error
and no explanation.

**Where:** `frontend/src/modules/grants-fundraising/pages/GrantsDashboardPage.tsx`.

**Fix:** pointed the link at `/grants/campaigns` (the list, an existing
valid route) instead of the non-existent per-id route. This is the minimal
correct fix, not a full solution — `CampaignsPage.tsx` has no per-campaign
detail view or ID-based deep link at all (confirmed: no `campaignId` route
param, no expand/detail UI reading one), and the `Donation` type carries
only `campaignId`, no `campaignName`, so there is no reasonable way to
land the user on the specific campaign without first building a campaign
detail page — a real feature gap, not a one-line fix, and out of this PR's
scope. Flagged rather than building new UI to close it.

#### GF-29 — MED — the reports page's default year could be built from the wrong year across a UTC/local mismatch

**What:** Also caught by Codex review, round 4 — distinct from GF-24a (the
backend's report-query boundary): this is a frontend bug in
`getDefaultDateRange`, which built the start-of-year bound from
`new Date().getFullYear()` (the **test/browser runtime's own local year**)
and then converted that `Date` instant into the organization's `tz` via
`toLocalDateString`. Near midnight UTC on January 1st, an organization in a
timezone behind UTC (e.g. `America/Los_Angeles`) is still in the previous
year locally while the runtime's own year has already rolled over — the
old code then produced a `start` date _after_ the correct start of the
organization's actual current year, collapsing the default report range to
a single day instead of the full year. Verified with a reproduction: system
time `2027-01-01T00:30:00Z`, org tz `America/Los_Angeles` (still
`2026-12-31` there) — old code produced `start: '2026-12-31'`,
`end: '2026-12-31'`; the organization's actual current year starts
`2026-01-01`.

**Where:** `frontend/src/modules/grants-fundraising/pages/GrantsReportsPage.tsx`
(`getDefaultDateRange`).

**Fix:** derive the year from the organization's own local "today" directly
(`getTodayLocalDate(tz).slice(0, 4)`) rather than round-tripping through a
`Date` object built in the runtime's own timezone. `toLocalDateString` is no
longer used in this file and its import was removed.

**Guard test added:** `GrantsReportsPage.defaultRange.test.tsx` (new file).
Fakes only `Date` (`vi.useFakeTimers({ toFake: ['Date'] })` — faking
`setTimeout` too starves Testing Library's own `waitFor` polling and the
page's data-fetch effect), sets system time to `2027-01-01T00:30:00Z`, mocks
`useTimezone` to `'America/Los_Angeles'`, and asserts the rendered date
inputs read `2026-01-01`/`2026-12-31`. Verified it fails before the fix
(`2026-12-31`/`2026-12-31`, reproducing the bug exactly) and passes after.
The two date inputs also gained `aria-label="Start date"`/`"End date"` — a
real, if minor, accessibility gap the test's own need to query them exposed
— which let this test use `getByLabelText` instead of a direct
`container.querySelectorAll` (the latter tripped `--max-warnings 10` in CI:
see "CI fix" below).

**CI fix (same day):** the direct-DOM-query version of this test's own
first push tripped `Frontend Lint, Typecheck & Build`'s
`eslint --max-warnings 10` — 3 new `testing-library/no-node-access`/
`no-container` warnings pushed the repo-wide total from 8 to 11. Fixed by
adding the `aria-label`s above and switching the test to `getByLabelText`
(commit `e6cf9b5b`); back to 8 warnings.

#### GF-27a — LOW-MED, FLAGGED, not fixed — the dashboard's KPI-card status links don't match the multi-status aggregate the KPI itself counts

> **✅ Resolved 2026-10-11 (owner decision: grouped filter option).** One
> definition, `APPLICATION_STATUS_GROUPS`, now feeds both the dashboard counts
> and a `status_group` list filter; the cards link to `?group=…`. See the
> KNOWN_LIMITATIONS row. The finding below is kept as written.

**What:** Caught by Codex review, round 5, on GF-27's own fix. The
dashboard's "Active Grants" and "Pending Applications" KPI numbers come
from `GrantService.get_dashboard_data()`, which counts **multiple**
statuses per KPI — `active` **and** `reporting` for "Active Grants";
`researching`, `preparing`, `internal_review`, `submitted`, and
`under_review` for "Pending Applications" (verified directly against
`backend/app/services/grant_service.py`'s `get_dashboard_data`). But the
KPI cards link with only **one** status
(`/grants/applications?status=active`, `?status=submitted`), and GF-27's
fix made `GrantApplicationsPage.tsx` apply that single value as an exact
match. The result: clicking "Active Grants" now shows only `active`
applications, silently excluding `reporting` ones the card's own number
counted — the opposite failure direction from before GF-27 (which showed
everything, a superset; this shows too little, a subset).

**Why flagged instead of fixed:** the correct fix is not mechanical.
`GrantApplicationsPage.tsx`'s status filter is a single-value `<select>`
with no representation for "two statuses at once," so supporting a
multi-status initial filter from the URL means either inventing a new
UI state invisible to the visible dropdown (which then disagrees with
what's actually applied) or adding a synthetic grouped option to the
dropdown itself (a real UI/product decision about how "Active" should be
presented as a filterable concept, not just a KPI label). Guessing at
either changes user-facing behavior beyond what this fix is meant to do.
Flagged rather than built; mirrored into `KNOWN_LIMITATIONS.md`.

**Stopping point for this rotation of Codex review:** this is the third
consecutive round where fixing the previous round's finding surfaced a
new one in the same code (GF-27 → GF-27a in this same round; GF-28/GF-29
were independent). Per this rotation's own convergence rule, this is
where pushing for further reshapes of the same finding stops — GF-27a is
recorded as the stopping point, not chased into a fourth variant.

#### GF-30 — LOW — an unrecognized `?status=` value was silently applied instead of falling back to unfiltered

**What:** Also caught by Codex review, round 5, on both `CampaignsPage.tsx`
and `GrantApplicationsPage.tsx`'s GF-27 fix. A bookmarked or shared URL
carrying a stale or mistyped `status` value (an enum value a later release
removed, a typo) was accepted as-is and sent to the list query, which then
returns zero rows — an unexplained empty list, since the value isn't one
of `STATUS_OPTIONS`/`PIPELINE_COLUMNS` the visible filter UI can display or
explain.

**Where:** `frontend/src/modules/grants-fundraising/pages/CampaignsPage.tsx`,
`frontend/src/modules/grants-fundraising/pages/GrantApplicationsPage.tsx`.

**Fix:** both pages now validate the URL's `status` value against their
own existing whitelist (`STATUS_OPTIONS` / `PIPELINE_COLUMNS` — both
already existed for the dropdown's own options, so this reused rather than
duplicated them) before using it as the initial filter, falling back to
unfiltered (`''`) on no match — the same behavior as no `status` param at
all, rather than a confusing empty result.

**Guard test added:** a third case in `CampaignsPage.statusFilter.test.tsx`
— `?status=archived` (not a real `CampaignStatus`) asserts
`fundraisingService.listCampaigns` is called with `{}`, not
`{ status: 'archived' }`. Verified it fails before the fix and passes
after. `GrantApplicationsPage.tsx`'s identical change was not given its
own dedicated test, for the same proportionality reason GF-27 itself
noted — the module has no render-test harness for that page to extend
without building one from scratch for a few-line change; `tsc --noEmit`
confirms the types, and the logic is identical to the tested
`CampaignsPage` case.

#### GF-31 — MED — a deep-linked status filter only ever searched the first 100 applications, silently missing older matches

**What:** Codex's third comment on the same round-5 review, distinct from
GF-27a/GF-30. `GrantApplicationsPage.tsx`'s mount effect called
`fetchApplications()` with no arguments, and `listApplications` defaults
to `limit: 100`, so every load fetched an **unfiltered** page of at most
100 applications; `statusFilter` was then applied only to that already-
capped, already-fetched set (`filteredApplications`'s `matchesStatus`).
For an organization with more than 100 grant applications, a deep-linked
`?status=active` or pipeline-column link therefore only ever searched the
newest 100 records — any older application matching that status was
invisible, even though the dashboard's own KPI count (and the `active`
pipeline column, which reads the same `applications` array) includes it.

**Where:** `frontend/src/modules/grants-fundraising/pages/GrantApplicationsPage.tsx`
(the mount effect and `filteredApplications`).

**Fix:** `statusFilter` is now passed to `fetchApplications({ status:
statusFilter })`, and the effect re-fetches whenever `statusFilter`
changes, so the backend applies the status match before the 100-row cap
rather than after it. `filteredApplications`'s client-side filtering now
covers only `searchText`/`priorityFilter`. `priorityFilter` has the same
latent shape (also applied client-side, after an unfiltered fetch) but
was not raised by Codex and is left alone here — re-plumbing every filter
through the server in one pass would widen this fix well past what was
reported. `CampaignsPage.tsx` never had this bug: `loadCampaigns` has sent
`statusFilter` to `fundraisingService.listCampaigns` server-side since
GF-27 first seeded it.

**Guard test:** none added. Reproducing the >100-application edge needs
either seeding 100+ applications through the mocked store or a real-DB
integration test, out of proportion for this fix; verified instead by
reading `grantsStore.fetchApplications` → `grantsService.listApplications`,
both of which already accept and forward a `status` param today (used
elsewhere), so this is a call-site change, not new plumbing. Noted as a
coverage gap rather than silently assumed adequate.

**Correction (Codex review of the GF-31 commit itself, 2 more comments) —
see GF-32 and GF-33 below.** Fixing GF-31 introduced one real regression
(a race between two in-flight requests) and left one part of the original
finding only partially closed (the filtered fetch is still capped, just at
a higher ceiling). Both addressed in the same PR.

#### GF-32 — MED, FIXED — GF-31's own refetch-on-change introduced a stale-response race

**What:** Caught by Codex reviewing the GF-31 commit. `fetchApplications`
unconditionally overwrites `useGrantsStore`'s `applications` with whatever
response arrives, and GF-31 made `GrantApplicationsPage.tsx` call it again
every time `statusFilter` changes. If a user changes the status filter a
second time before the first request resolves, and the first (now
superseded) request happens to resolve _after_ the second, its response
overwrites the newer one — the status dropdown reads "Active" but the list
shows "Reporting" applications, with no error. This request race did not
exist before GF-31: the old code fetched exactly once, on mount.

**Where:** `frontend/src/modules/grants-fundraising/store/grantsStore.ts`
(`fetchApplications`).

**Fix:** a module-level, monotonically-increasing request id
(`latestApplicationsRequestId`) is captured at the start of each call; the
response (success or error) is only committed to state if no later call
has started since. `grantsService.listApplications` is the module's only
caller of `fetchApplications`, so this closes the race at its source
rather than adding a guard in the one page that currently triggers it.

**Guard test added:** `grantsStore.fetchApplications.test.ts` (new file).
Starts a request for `status: 'reporting'` whose promise is held open,
starts a second request for `status: 'active'` that resolves immediately,
awaits the second (asserting its result lands), then resolves the first
and awaits it too — asserting the state still reflects the second,
newer request's result. Verified to fail before the fix (the store held
the stale `'reporting'` result) and pass after.

#### GF-33 — LOW-MED, partially fixed / FLAGGED — a status-filtered fetch was still capped, just at a higher ceiling

> **✅ Resolved 2026-10-11 (owner decision: build pagination).** The list
> endpoint reports `X-Total-Count` and filters, searches and sorts in SQL; the
> table pages and each pipeline column loads in batches with **Show more**. See
> the KNOWN_LIMITATIONS row. The finding below is kept as written.

**What:** Also caught by Codex reviewing the GF-31 commit: fixing "the
filter runs after an unfiltered, 100-capped fetch" (GF-31) did not fix
"the filtered fetch is itself still capped at 100" — `fetchApplications`
called with no explicit `limit` still defaults to 100
(`grantsService.listApplications`), so a single status with more than 100
matching applications is still truncated, just by the filtered query
instead of the unfiltered one.

**Where:** `frontend/src/modules/grants-fundraising/pages/GrantApplicationsPage.tsx`
(the same effect GF-31 added).

**Why only partially fixed:** this page has no pagination control in
either view (pipeline or table) — its whole design assumes the org's
complete application set is loaded at once, for both the filtered and
unfiltered case. That assumption pre-dates GF-31 (the unfiltered mount
fetch was _always_ capped at 100, for any organization with more than 100
applications total, regardless of status) and is out of proportion for
this fix to redesign. **Partial mitigation applied:** the fetch now
requests `limit: 1000` — the backend's own declared ceiling
(`PaginationParams`'s `le=1000` in `app/api/dependencies.py`, ten times
the previous 100) — for both the filtered and unfiltered load, meaningfully
raising the practical threshold without inventing a new limit or changing
the page's data model. **Still open:** an organization with more than 1000
applications sharing one status (or more than 1000 applications overall,
for the unfiltered pipeline/table view) will still truncate silently.
Closing that fully needs either paging through the complete result set or
a page-size control this page was never built with — a larger change,
flagged rather than guessed at here, and mirrored into
`KNOWN_LIMITATIONS.md`.

#### GF-34 — MED, FIXED — a failed status-filtered fetch left the previous filter's rows on screen

**What:** Caught by Codex reviewing the GF-32/GF-33 commit. GF-31 removed
`filteredApplications`'s client-side `matchesStatus` check (the status
match now happens server-side), but `fetchApplications`'s `catch` branch
left `applications` untouched on a failed request — so if a status-filtered
fetch fails (network error, 500), the page keeps showing whatever rows the
_previous_ filter had loaded, now silently mismatched with the dropdown's
new selection, alongside the error banner. Before GF-31 this was
impossible: the client-side status check would have hidden any row not
matching the current filter regardless of what `applications` held.

**Where:** `frontend/src/modules/grants-fundraising/store/grantsStore.ts`
(`fetchApplications`'s `catch` branch).

**Fix:** the `catch` branch now clears `applications` to `[]` alongside
setting `error`, rather than leaving the prior fetch's rows in place — a
failed request shows an empty list plus the error banner, never rows that
belong to a filter the user has since changed away from.

**Guard test added:** a second case in
`grantsStore.fetchApplications.test.ts` — seeds the store with rows from
one status, fails a fetch for a different status, and asserts the store
ends up with an empty list and the error set. Verified to fail before the
fix (the seeded rows survived the failed fetch) and pass after.

### Frontend review (new this pass)

Read `services/api.ts` (410 L), `routes.tsx`, `store/grantsStore.ts` (342 L),
`pages/GrantApplicationFormPage.tsx` (624 L), and `pages/DonationsPage.tsx`
(232 L) in full; `pages/GrantDetailPage.tsx` (1,428 L, the module's largest
and most complex file — budget/expenditure/compliance-task/note modals) in
full through its data-loading, derived-state, and form-submission logic plus
every external-link render site. **Correction (tend pass, 2026-08-30):** this
list omitted `pages/GrantsDashboardPage.tsx` (626 L) entirely — neither read
in full nor swept, caught by Codex review on PR #2069. Now read in full: it
is read-only (a single `fetchDashboard()` call, no create/update/delete
service call anywhere in the file), clean against the same checklist as the
other pages (no `window.confirm`/`alert`/`prompt`, no
`dangerouslySetInnerHTML`, no banned `.toLocale*`/`date-fns` — uses
`formatDate`/`daysUntil` from `dateFormatting.ts` throughout, no direct
`fetch(`), with one permission-gating gap fixed — see GF-23. The remaining
five pages (`GrantOpportunitiesPage.tsx`, `CampaignsPage.tsx`,
`DonorsPage.tsx`, `GrantsReportsPage.tsx`, `GrantApplicationsPage.tsx`) were
swept with the same targeted greps used below rather than read line-by-line;
`CampaignsPage.tsx` (476 L) and `DonorsPage.tsx` (555 L) were additionally
read in full for GF-23 below — noted as partial-scope for the other three,
not assumed clean.

- **Auth wiring (Pitfall #7):** `services/api.ts` builds its axios instance
  via the shared `createApiClient()` factory (`withCredentials: true`, CSRF
  double-submit header, shared-refresh-promise 401 handling) — not a
  hand-rolled instance. No gap.
- **Permission gating:** all 9 routes in `routes.tsx` carry
  `requiredPermission="fundraising.view"` or `"fundraising.manage"`, matching
  the backend string-for-string, plus `requiredModule="grants"`. **This
  correctly describes route-level gating and stopped there — it did not
  check whether the page bodies gate their own manage-only controls, which
  they did not.** See GF-23 (tend pass, below): a `fundraising.view`-only
  user reaching a route that only requires `.view` could still see and
  submit create/edit controls that require `.manage`, hitting a raw 403
  on the ones with no route boundary to catch it first.
- **Cache exclusion:** `apiCache.ts`'s `UNCACHEABLE_PREFIXES` carries a bare
  `/grants` entry (no trailing slash, so it covers every route in the
  module by prefix) — correct, though moot in practice: `createApiClient()`
  wires no cache at all (`getCached`/`setCache` are called only from
  `services/apiClient.ts`, the separate global instance, and one bespoke
  scheduling file), so this module's own axios instance never consults the
  cache either way. Recorded as "verified good" on the list's own terms,
  not as a live risk either way.
- **Banned patterns:** repo-wide grep across the whole module for
  `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`,
  `.toLocaleString`/`.toLocaleDateString`/`.toLocaleTimeString`,
  `date-fns` imports, `localStorage`/`sessionStorage`, `innerHTML`, `eval(`,
  and direct `fetch(` — **zero hits**, all clean.
- **Form payload discipline (Pitfall #1):** every form
  (`GrantApplicationFormPage`, `DonorsPage`, `CampaignsPage`,
  `GrantDetailPage`'s three modals) builds its payload with `.trim() ||
null` / `value || null`, uniformly, for **both** create and update calls.
  This is correct on both paths here specifically: the backend schemas type
  every optional field `Optional[T] = None`, so an explicit `null` is valid
  on create (equivalent to omitting the key) and is what actually clears the
  field on update (`exclude_unset=True` + `apply_updates`, per Pitfall #1's
  own update-path rule) — no `||`-vs-`??` bug, and no create/update
  asymmetry to fix.
- **Outbound URL re-validation:** every external link render
  (`exp.receiptUrl` in `GrantDetailPage`, `opp.applicationUrl` in
  `GrantOpportunitiesPage`) is gated behind `isSafeExternalUrl(...)` before
  being used as an `href`, in addition to the backend's own
  `validate_external_http_url` field validator on write — both ends
  checked, matching the pattern `assert_outbound_url_safe` documents
  elsewhere in the codebase. `target="_blank"` links carry
  `rel="noopener noreferrer"`.
- **No delete UI:** no page calls any of the five `delete*` service methods
  (`deleteOpportunity`, `deleteApplication`, `deleteBudgetItem`,
  `deleteExpenditure`, `deleteComplianceTask`) — confirmed by grep, not
  assumed from the missing `useConfirm()` calls. Not a finding (fewer
  exposed capabilities is not a risk), just why no confirm-dialog
  discipline needed checking on this surface.
- **Pitfall #11 (fetch full record after create):** `grantsStore.ts`'s
  `addBudgetItem`/`addExpenditure`/`addComplianceTask`/`addGrantNote` all
  re-fetch the full application via `getApplication` after the create call
  and before updating state — followed correctly.
- **Known, already-documented gap (not new):** `DonationsPage.tsx` carries
  an in-code comment (and `KNOWN_LIMITATIONS.md` already carries the row)
  noting the "Record Donation" action was removed because it pointed at a
  route that was never built; `fundraisingService.createDonation` and
  `useGrantsStore.createDonation` exist and are correct but have zero UI
  callers. Re-confirmed still true, not re-added as a new finding.
- **Test coverage:** zero `*.test.ts(x)` files existed anywhere under
  `frontend/src/modules/grants-fundraising/` as of this pass's original
  writeup. **Corrected (tend pass, below):** `GrantsReportsPage.test.tsx`
  now exists, added for GF-26.

No new frontend findings from the pass-2 re-read itself. **Codex review on
PR #2069 subsequently caught GF-22, GF-23, and GF-26 — see "Tend pass —
Codex review response" above.**

### KNOWN_LIMITATIONS.md

GF-7 and GF-8 were already recorded (rows added by pass 1). **GF-9 (float
money math) was not** — added this pass, mirroring the existing two rows'
format. **Tend pass correction:** GF-7's row still described the
already-fixed GF-14 duplicate-compliance-task bug as open — see GF-25 above.

### Guard tests added

Pass 2's original re-read added none (zero backend drift, no new findings
needing a code change) — the existing GF-13/14/15 guard tests
(`test_grant_opportunity_delete_db.py`, `TestComplianceTaskGeneration`,
`TestUpdateBudgetItemSpent`/`TestUpdateCampaignTotal`/`TestUpdateDonorStats`,
the two lock-ordering test classes) were re-run and confirmed still passing
and still enforcing what they were written to enforce. **The tend pass
above added two:** `tests/test_grant_report_date_range_db.py` (3 real-DB
tests, GF-24) and `GrantsReportsPage.test.tsx` (1 test, GF-26) — both
verified to fail before their respective fix and pass after.

## Completion gate (pass 2)

| Check                                                   | Result                                                   |
| ------------------------------------------------------- | -------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                           | 0 violations                                             |
| `black --check app/ tests/ alembic/`                    | 1335 files unchanged                                     |
| `isort --check-only app/ tests/ alembic/`               | clean (isort 8.0.1, already installed)                   |
| `python3 scripts/validate_migrations.py --strict`       | PASSED — 394 revisions, single head                      |
| `python3 -m pytest tests/ -q -k "grant or fundraising"` | 310 passed, 1 pre-existing skip                          |
| `python3 -m pytest tests/ -q` (full suite)              | 9271 passed, 22 pre-existing skips, 0 failed             |
| `npx tsc --noEmit` / `npm run typecheck` (aliased TS 7) | 0 errors                                                 |
| `npx eslint .`                                          | 0 errors, 8 pre-existing warnings, none in touched files |
| `npx vitest run src/modules/grants-fundraising`         | 1 passed (`GrantsReportsPage.test.tsx`, new — GF-26)     |
| `npx vitest run` (full frontend suite)                  | 5498 passed across 418 files, 0 failed                   |

**Tend pass (2026-08-30), in response to Codex's 6 review comments on
PR #2069:** fixed GF-23 (frontend, 4 files), GF-24 (backend, 2 service files

- new integration test file), and GF-26 (frontend, 1 file + new test file);
  corrected the doc for GF-21 and GF-22 (no code change needed — GF-21's code
  was already clean) and `KNOWN_LIMITATIONS.md` for GF-25 (docs only). No
  backend schema or migration change. Numbers above are from a re-run after
  the tend pass, superseding the original pass-2 numbers.

**Tend pass, round 5 (2026-08-30, PR #2070), in response to Codex's 3
review comments on the round-4 commit (`e6cf9b5b`):** fixed GF-30 (status
whitelist validation, `CampaignsPage.tsx` + `GrantApplicationsPage.tsx`,
new guard-test case) and GF-31 (server-side status filtering to avoid the
100-record fetch cap, `GrantApplicationsPage.tsx`); flagged GF-27a
(KPI-card aggregate-vs-single-status mismatch) as a product decision and
mirrored it into `KNOWN_LIMITATIONS.md`. No backend files touched. Gate
re-run, scoped to what changed (frontend-only, matching this round's own
diff):

| Check                                           | Result                                                            |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| `npx tsc --noEmit`                              | 0 errors                                                          |
| `npx eslint src/modules/grants-fundraising`     | 0 errors, 0 warnings                                              |
| `npx vitest run src/modules/grants-fundraising` | 3 files, 5 passed (`CampaignsPage.statusFilter.test.tsx` +1 case) |

**Tend pass, round 6 (2026-08-30, PR #2073), in response to Codex's 2
review comments on the GF-31 commit:** fixed GF-32 (a stale-response race
GF-31's own refetch-on-change introduced, `grantsStore.ts`, new guard test
`grantsStore.fetchApplications.test.ts`) and partially fixed/flagged GF-33
(the filtered fetch was still capped at 100 — raised to the backend's own
declared max of 1000 in `GrantApplicationsPage.tsx`; true unbounded
pagination remains open, mirrored into `KNOWN_LIMITATIONS.md`). No backend
files touched. Gate re-run:

| Check                                           | Result               |
| ----------------------------------------------- | -------------------- |
| `npx tsc --noEmit`                              | 0 errors             |
| `npx eslint src/modules/grants-fundraising`     | 0 errors, 0 warnings |
| `npx vitest run src/modules/grants-fundraising` | 4 files, 6 passed    |

**Tend pass, round 7 (2026-08-30, PR #2073), in response to Codex's 1
review comment on the GF-32/GF-33 commit:** fixed GF-34 (a failed
status-filtered fetch left the previous filter's rows on screen,
`grantsStore.ts`, new guard-test case in
`grantsStore.fetchApplications.test.ts`). No backend files touched. Gate
re-run:

| Check                                           | Result               |
| ----------------------------------------------- | -------------------- |
| `npx tsc --noEmit`                              | 0 errors             |
| `npx eslint src/modules/grants-fundraising`     | 0 errors, 0 warnings |
| `npx vitest run src/modules/grants-fundraising` | 4 files, 7 passed    |

**Tend pass, round 8 (2026-08-30, PR #2073), in response to Codex's 2
comments on the GF-34 commit:** one re-raise, one new, non-security
finding on this rotation's own test code.

- **GF-33, re-raised (no code change beyond round 6's):** Codex flagged
  the round-6 `limit: 1000` bump itself as evidence the pagination gap is
  "unresolved rather than fixed." Correct, and already the documented
  disposition — GF-33's own write-up (round 6, above) states plainly that
  1000 is a partial mitigation, not a fix, and that full pagination is
  flagged in `KNOWN_LIMITATIONS.md`, not built. No further code pushed for
  this thread; replied on the PR pointing to the existing GF-33 entry.
  This is this thread's convergence-stop point, the same shape as GF-27a
  earlier in this same PR chain: the fix already ships the best available
  mitigation and states its own remaining limit, so re-litigating it
  without a page-size UI or real pagination (a design decision, not a
  drive-by patch) would not change the outcome.
- **Fixture cast (P1, code-quality, fixed, no GF id — not a security or
  correctness finding):** the new `application()` test helper in
  `grantsStore.fetchApplications.test.ts` (added round 6) used
  `({...}) as unknown as GrantApplication`, the exact pattern AGENTS.md
  prohibits ("add broad `any`, `unknown`, ... merely to silence errors") —
  it would have suppressed a real type error from any future required
  field added to `GrantApplication` that this fixture doesn't set.
  Rewritten as a fully, honestly-typed `GrantApplication` fixture with
  every field given a concrete default; only `id` and `applicationStatus`
  vary per call. No behavior change — both existing tests (GF-32, GF-34)
  still pass unmodified.

No backend files touched. Gate re-run:

| Check                                           | Result               |
| ----------------------------------------------- | -------------------- |
| `npx tsc --noEmit`                              | 0 errors             |
| `npx eslint src/modules/grants-fundraising`     | 0 errors, 0 warnings |
| `npx vitest run src/modules/grants-fundraising` | 4 files, 7 passed    |

---

## Pass 3 (2026-09-05)

**Backend:** `app/api/v1/endpoints/grants.py` (1,897 L, 45 endpoints),
`app/services/grant_service.py` (1,235 L), `app/services/fundraising_service.py`
(765 L), `app/models/grant.py`, `app/schemas/grant.py`,
`app/services/dashboard_widget_service.py` (its `fundraising()` method only,
per pass 2's GF-21 scope correction).
**Frontend:** `frontend/src/modules/grants-fundraising/` (all 8 pages,
services, store, routes, types) — diff-scoped, not re-read line-by-line; see
"Diff-scoping methodology" below for why a full re-read was not repeated.
**Migrations:** none touching a grants/fundraising table since pass 2's merge.

### Diff-scoping methodology

Per this pass's instructions, the pass-2 merge commit was verified reachable
from `HEAD` **before** trusting it as a diff base — this rotation was
explicitly burned once already (Feature 21) for asserting a diff was
"unreachable" without checking. The repository arrived shallow-cloned;
`git merge-base --is-ancestor <sha> HEAD` on the shallow history could not
even resolve the pass-2 merge sha (`fatal: Not a valid object name`), which
is a different failure mode than "not an ancestor" and must not be treated as
one. `git fetch --unshallow origin` was run first; afterward
`git rev-parse --is-shallow-repository` returned `false` and
`git merge-base --is-ancestor d7a0c456 HEAD` exited `0` (`d7a0c456` — PR
#2073's merge, closing pass 2 per `PROGRESS.md`'s 2026-08-30 log entry).

With reachability confirmed, `git diff d7a0c456 HEAD --stat` against every
declared backend file (`grants.py`, `grant_service.py`,
`fundraising_service.py`, `grant.py`, `schemas/grant.py`,
`dashboard_widget_service.py`) and against
`frontend/src/modules/grants-fundraising/` came back **empty — byte-identical**
to pass 2's merged state. `git diff d7a0c456 HEAD --name-only` (1,348 changed
files across the whole repo, all other features' 876 commits) was then
grepped for `grant|fundrais|donor|donation|campaign|pledge` to catch drift
outside the declared file list: the only hits were unrelated —
seeded-_permission_-grant migrations and their tests
(`restore_seeded_position_grants`, `repair_wizard_overwritten_baseline_grants`,
`emt_seeded_grant_restoration`, etc. — CLAUDE.md Pitfall #23's "grant" meaning
a permission grant on a position, not this module) and training
documentation/screenshots. Confirmed by reading the migrations' actual
content (not filename): none add `fundraising.view`/`fundraising.manage` to
`DEFAULT_POSITIONS["member"]` or `"firefighter"` — every role touched is an
officer/leadership position (`fire_chief`, `treasurer`, `president`,
`fundraising_chair`, etc.), consistent with this module's existing baseline.
Independently re-confirmed directly against the current
`app/core/permissions.py`: `"fundraising"` does not appear anywhere in the
`member` or `firefighter` `DEFAULT_POSITIONS` entries.

**Conclusion: zero code drift in this module since pass 2's merge.** This
pass is a full independent re-verification of unchanged code (not a diff
review) plus a fresh, from-scratch endpoint enumeration and checklist sweep,
per this pass's own instructions to enumerate rather than spot-check.

### Re-verification of pass-1/pass-2 fixes

Read the current `grants.py`, `grant_service.py`, `fundraising_service.py`,
`grant.py`, and `schemas/grant.py` in full (not re-cited from either prior
doc) and confirmed every fix is intact at its current line:

- **GF-13** (opportunity→application cascade/`ondelete` mismatch) —
  `GrantOpportunity.applications` still carries no cascade and
  `passive_deletes=True` (`app/models/grant.py:332`).
- **GF-14 / Codex P2** (idempotent compliance-task generation) —
  `_generate_compliance_tasks` still checks the dedicated
  `compliance_tasks_generated` boolean first (`grant_service.py:384-386`), not
  a `task_type` query.
- **GF-15 / Codex P1** (locked aggregate recomputes, parent-lock-before-child-
  flush ordering) — `_update_budget_item_spent`, `_update_campaign_total`, and
  `_update_donor_stats` all still lock the parent row first and make the SUM
  itself a locking read; `_lock_budget_item`/`_lock_campaign`/`_lock_donor` are
  still called before the child row is added/flushed in both create and
  update paths, for old and (if reassigned) new parents.
- **GF-16** (`apply_updates` instead of blind `setattr`) — all ten update
  methods (`update_opportunity`, `update_application`, `update_budget_item`,
  `update_expenditure`, `update_compliance_task`, `update_campaign`,
  `update_donor`, `update_donation`, `update_pledge`,
  `update_fundraising_event`) still route through `apply_updates`.
- **GF-17** (`_notes_with_authors`' `User` lookup org filter) — still filters
  `organization_id` (`grants.py:254`).
- **GF-18** (`_update_budget_item_spent`'s org-scoped budget-item fetch) —
  still joins through `GrantApplication` and filters `organization_id`.
- **GF-24 / GF-24a** (end-of-day report boundary) — `get_grant_report`,
  `get_fundraising_report`, and `list_donations` all still build the upper
  bound with `datetime.combine(end_date, datetime.max.time(),
tzinfo=timezone.utc)`; the hard-coded-UTC limitation (GF-24a) is unchanged
  and still correctly flagged, not fixed, per pass 2's reasoning.
- **GF-26** (fundraising report `donations_by_method` string-concatenation
  bug) — `GrantsReportsPage.tsx` frontend fix unchanged (diff-confirmed).
- **GF-27 through GF-34** (dashboard KPI links, status-filter whitelisting,
  server-side status filtering, the resulting stale-response race, and the
  failed-fetch-leaves-stale-rows bug) — all unchanged (diff-confirmed); no
  re-read needed beyond the byte-identical diff check, since none of these
  touch backend code this pass re-read line-by-line anyway.
- **GF-19/GF-20/GF-21/GF-22/GF-23/GF-25** (doc-accuracy corrections and the
  `dashboard_widget_service.py` scope gap) — the corrected doc text itself
  re-read and still accurate; `DashboardWidgetService.fundraising()` re-read
  in full again this pass (see below).

### Fresh endpoint enumeration (not a re-count)

Ran `grep -c "^@router\."` and `grep -c 'require_permission("fundraising'`
independently against the current file rather than trusting the prior
passes' "45/45" figure: both commands return **45**, and a third check
(`awk` pairing each `@router.` decorator with its following `async def`)
also returns 45 — no route lacks a decorator-adjacent handler. Every one of
the 45 carries `Depends(require_permission("fundraising.view"))` or
`Depends(require_permission("fundraising.manage"))` — no route with a bare
`Depends(get_current_user)` or no auth dependency at all. Spot-checked the
HTTP-verb-to-permission mapping across all 45 (not sampled): every `GET` is
`.view`, every `POST`/`PUT`/`DELETE` is `.manage`, with no exceptions —
matching Checklist §2's "permission string matches the sensitivity of the
data" with no XC-2-shaped gap. Re-confirmed via `core/permissions.py` that
neither string appears in the `member`/`firefighter` baseline (Pitfall #23 —
see "Diff-scoping methodology" above).

`DashboardWidgetService.fundraising()` (`dashboard_widget_service.py:146-203`)
re-read in full again (GF-21's own scope gap, corrected in pass 2): still
gates behind both `"grants" in enabled_modules` and
`user_has_permission(current_user, "fundraising.view")`, still filters
`organization_id` from `current_user` on every one of its four direct model
queries including both sides of the `Donation`⋈`FundraisingCampaign` join.

### New this pass

#### GF-35 — LOW-MED — every list endpoint fetched the entire org-wide table into memory before slicing in Python — ✅ FIXED

**What:** all 11 `list_*` service methods (`list_opportunities`,
`list_applications`, `list_budget_items`, `list_expenditures`,
`list_compliance_tasks`, `list_notes` in `grant_service.py`; `list_campaigns`,
`list_donors`, `list_donations`, `list_pledges`, `list_fundraising_events` in
`fundraising_service.py`) built their `SELECT` with every declared filter and
an `ORDER BY`, but **no `LIMIT`/`OFFSET`** — the endpoint layer then took a
`pagination.skip`/`pagination.limit` from the client and applied it as a
**Python list slice** (`results[pagination.skip : pagination.skip +
pagination.limit]`) _after_ the full result set had already been fetched
from MySQL and materialized into application memory. `PaginationParams`
itself (`app/api/dependencies.py:28-53`) exists precisely to be threaded into
the query as `.offset(skip).limit(limit)` — its own docstring shows that
usage — but none of the 11 call sites did.

This is Checklist §6 ("List endpoints and exports are bounded — no `all()`
over an org-wide table") for seven of the eleven (`opportunities`,
`applications`, `campaigns`, `donors`, `donations`, `pledges`,
`fundraising-events` are org-wide, unbounded by any parent); the remaining
four (`budget-items`, `expenditures`, `compliance-tasks` when filtered by
`application_id`, `notes`) are naturally bounded by their parent application
in ordinary use, but `list_compliance_tasks` can also be called **unfiltered**
across the whole org (`GET /compliance-tasks` with no `application_id`), so
it carries the same org-wide exposure as the first seven.

**Where:** `app/services/grant_service.py` (6 methods),
`app/services/fundraising_service.py` (5 methods),
`app/api/v1/endpoints/grants.py` (all 11 corresponding endpoints).

**Failure scenario:** a fire department that has used this module for years —
thousands of donations, a large historical donor roster, or a long-running
grant-application pipeline — pays the full table-scan-and-materialize cost
on **every single page view** of any list screen, including the very common
case of viewing just the first page. This is a resource-exhaustion /
availability concern rather than a data-exposure one (`organization_id` is
still filtered correctly on every query, so this is not a cross-tenant leak):
memory pressure and query latency scale with the org's total historical row
count, not with the page size actually being displayed, and a large org's
list pages get slower over time even though nothing about the request
changed. It was not previously flagged: GF-31/32/33 (pass 2, round 5-6)
addressed a related but distinct problem — the frontend's own effective
fetch ceiling and a stale-response race — without examining how the backend
serviced that fetch once it arrived.

**Fix:** every one of the 11 `list_*` service methods now accepts
`skip: int = 0, limit: int = 100` (matching `PaginationParams`' own
defaults) and applies `.offset(skip).limit(limit)` in SQL, after the
existing `ORDER BY`. The 11 corresponding endpoints in `grants.py` now pass
`skip=pagination.skip, limit=pagination.limit` straight through and return
the service result directly, with the Python slice removed. Verified no
other backend caller of any of the 11 methods exists (only `grants.py`'s
own endpoints call them; two test files call `list_notes`/`list_donations`
with fewer than the default `limit=100` rows, so the new default does not
change their outcome).

Codex review on this PR raised three follow-up findings against the first
cut of this fix, all confirmed and fixed in the same PR before merge:

1. **Non-deterministic pagination.** None of the 11 `ORDER BY` clauses had a
   unique tie-breaker, so tied rows (null deadlines, identical donor names,
   same-day expenditures) could be ordered differently between two
   `LIMIT`/`OFFSET` executions of the same query, duplicating or dropping
   rows across pages. Every one of the 11 `ORDER BY` clauses now ends with
   the model's own `id.asc()` as the final term, added after the existing
   sort key(s) — the existing ordering is otherwise unchanged.
2. **`list_budget_items`/`list_expenditures`/`list_notes` still eager-loaded
   their parent's full child history.** These three resolved their parent
   application by calling `get_application()` purely as an existence/org-scope
   check, but `get_application()`'s loader options (`selectinload` on
   budget_items, expenditures, compliance_tasks, grant_notes, opportunity)
   materialize every child row on the application regardless of the page
   size requested — defeating the pagination fix for exactly these three
   routes. Replaced with a new `_application_in_org()` helper that runs a
   bare `select(GrantApplication.id).where(id ==, organization_id ==)` with
   no loader options, raising the same `ValueError("Application not
found")` as before when it finds nothing. `get_application()` itself is
   unchanged and still used by callers that need the full eager-loaded
   object (`update_application`, `delete_application`, `create_budget_item`,
   etc.).
3. **`list_applications` itself still carried `selectinload` for
   `budget_items`/`compliance_tasks`.** Distinct from #2 above — this is the
   list query's own eager loaders, not a parent-existence check. Those
   loaders issue their own follow-up query fetching every child row for
   every application on the page, unbounded by the page's `LIMIT`, and
   `GrantApplicationListResponse` (this route's response model) serializes
   neither collection. Both `selectinload` options were removed from
   `list_applications()`'s query; `get_application()`'s eager loads (used by
   the single-record fetch, whose response model does serialize both
   collections) are untouched.

**Guard tests added:** `TestListPagination` in both `test_grant_service.py`
(11 cases: skip/limit application for `list_opportunities`,
`list_applications`, `list_compliance_tasks`, `list_budget_items`; the
bounded-default case for `list_opportunities`; and an id-tie-breaker
ordering assertion for all 6 of that file's `list_*` methods) and
`test_fundraising_service.py` (11 cases: skip/limit application and the
id-tie-breaker assertion for all 5 of that file's `list_*` methods, plus
the bounded-default case for `list_campaigns`). Each captures the compiled
statement (mocked session, `mysql.dialect()`, `literal_binds=True`) and
asserts the exact `LIMIT <offset>, <count>` clause MySQL's dialect renders
(there is no separate `OFFSET` keyword in MySQL's syntax — verified
empirically before writing the assertions, since an `OFFSET n LIMIT m`-shaped
assertion would have silently never matched). Verified fail-before/pass-after
by temporarily reverting the `.offset(skip).limit(limit)` line in
`list_opportunities` alone: both of that method's new tests failed with the
un-limited compiled SQL shown in the assertion diff, confirming the guard
actually exercises the fix rather than passing vacuously; re-applied
immediately after confirming.

Follow-up findings #2 and #3 above have their own guard tests:
`TestListDoesNotEagerLoadParent` (4 cases — `list_budget_items`,
`list_expenditures` and `list_notes` each asserting `get_application` is
never called, plus one compiling `_application_in_org()`'s query and
asserting none of the four child table names appear in it) and
`TestListApplicationsDoesNotEagerLoadChildren` (1 case, asserting neither
`budget_items` nor `compliance_tasks` appears in `list_applications()`'s
compiled loader options) in `test_grant_service.py`. Two more
foreign-application-rejection cases (`list_budget_items`,
`list_expenditures`) were added alongside the existing `list_notes` one to
confirm the org-scoping guarantee (Pitfall #14) survived the swap from
`get_application()` to `_application_in_org()`.

### Re-confirmed still open (unchanged, per every prior pass)

- **GF-7** (state-machine/overspend guards) — `update_application` still has
  no transition guard; no overspend check exists anywhere in
  `create_expenditure`/`update_expenditure`. Unchanged, still a product
  decision.
- **GF-8** (`is_anonymous` not enforced) — `DonationResponse`/`DonorResponse`
  (`schemas/grant.py`) still serialize donor identity unconditionally; no
  `model_validator` or permission-context suppression exists. Unchanged,
  staff-only exposure (re-confirmed: no `api/public/` surface reads either
  model), still a product decision.
- **GF-9** (float money math in both report methods) — `get_grant_report`
  and `get_fundraising_report` still accumulate `sum(float(...) for ...)`
  rather than `Decimal`. Unchanged, still a deliberate-refactor decision.
- **GF-27a** (dashboard KPI multi-status aggregate vs. single-status link) —
  unchanged; still needs a filter-UI product decision, already in
  `KNOWN_LIMITATIONS.md`.
- **GF-33** (applications page still caps at 1,000 total, no real
  pagination UI) — unchanged by GF-35 above: GF-35 fixes _how efficiently_
  the backend computes a capped page (SQL `LIMIT` instead of fetching
  everything and slicing), not _whether_ the frontend's own 1,000-row
  request ceiling still truncates a larger org's result set. The frontend
  still requests `limit: 1000` and still has no pagination control; that
  remains open exactly as GF-33 describes it, already in
  `KNOWN_LIMITATIONS.md`.

### Guard tests added

29 new/changed cases total, GF-35 (described above): `TestListPagination`
(11 in `test_grant_service.py`, 11 in `test_fundraising_service.py`),
`TestListDoesNotEagerLoadParent` (4) and
`TestListApplicationsDoesNotEagerLoadChildren` (1) in
`test_grant_service.py`, plus 2 new foreign-application-rejection cases in
`test_grant_service.py`.

### Completion gate (pass 3)

| Check                                                   | Result                                         |
| ------------------------------------------------------- | ---------------------------------------------- |
| `flake8 app/ tests/ alembic/`                           | 0 violations                                   |
| `black --check app/ tests/ alembic/`                    | 1,477 files unchanged                          |
| `isort --check-only app/ tests/ alembic/`               | clean                                          |
| `python3 scripts/validate_migrations.py --strict`       | PASSED — 422 revisions, single head            |
| `python3 -m pytest tests/ -q -k "grant or fundraising"` | 495 passed, 1 pre-existing skip                |
| `python3 -m pytest tests/ -q` (full suite)              | 10,903 passed, 21 pre-existing skips, 0 failed |
| `npx tsc --noEmit`                                      | 0 errors                                       |
| `npx eslint .`                                          | 0 errors, 0 warnings                           |

No frontend files were touched this pass (diff-confirmed zero drift, and no
new frontend finding), so no `vitest` run is reported separately from the
full-suite gate above.

---

## Pass 4 (2026-09-11)

**Watchdog iteration.** PR #2482 closed out Feature 21 (Admin hours) at
2026-09-11T08:40 UTC. By 10:46 UTC — over two hours later, well past the
~90-minute stall threshold documented on Feature 19 (PR #2473) — no branch
or PR existed for Feature 22 despite `PROGRESS.md` already naming it
"Next." This watchdog session started the pass directly on its own
designated branch, rather than leave the rotation stalled.

**Backend:** `app/api/v1/endpoints/grants.py` (1,897 L, 45 endpoints),
`app/services/grant_service.py` (1,235 L), `app/services/fundraising_service.py`
(765 L), `app/models/grant.py`, `app/schemas/grant.py`,
`app/services/dashboard_widget_service.py` (its `fundraising()` method only).
**Frontend:** `frontend/src/modules/grants-fundraising/` (all 8 pages,
services, store, routes, types) — full re-read, not diff-scoped, matching
pass 3's own methodology.
**Migrations:** none touching a grants/fundraising table since pass 3.

### Diff-scoping methodology

Verified pass 3's merge commit (`849afee`) is reachable from `HEAD` via
`git merge-base --is-ancestor 849afee HEAD` (no shallow-clone issue this
time — the repository was already a full clone). `git diff 849afee HEAD
--stat` against all six declared backend files came back **empty —
byte-identical** to pass 3's merged state. Two frontend files changed:
`GrantDetailPage.tsx` (a `<main>` → `<div data-page-main>` swap, unrelated
to this module's own logic) and `GrantsDashboardPage.tsx` (mobile
touch-target sizing and a red-600→theme-accent-red contrast class swap on
three `Link` elements) — both read directly and confirmed cosmetic, no
behavior change.

**Conclusion: effectively zero code drift since pass 3.** This pass is a
full independent re-verification of unchanged code plus a fresh checklist
sweep, run via two parallel background agents (one per surface) per this
pass's own instructions to enumerate rather than spot-check, mirroring how
Feature 21 (Admin hours)'s own pass 4 found a real bug by re-reading code
directly rather than trusting a clean diff.

### Re-verification of GF-13 through GF-35

All prior fixes re-confirmed intact via full independent re-read (not
cited from this doc): GF-13 (opportunity→application cascade), GF-14
(idempotent compliance-task generation), GF-15 (locked aggregate
recomputes, lock-before-flush ordering), GF-16 (`apply_updates` on all ten
update methods), GF-17 (`_notes_with_authors` org filter), GF-18
(`_update_budget_item_spent`'s org-scoped fetch), GF-24/24a (end-of-day UTC
report boundary, hard-coded-UTC limitation unchanged), GF-35 (all 11
`list_*` methods still carry `.offset(skip).limit(limit)` plus an
`id.asc()` tie-breaker, and `list_budget_items`/`list_expenditures`/
`list_notes`/`list_applications` still avoid eager-loading full child
collections ahead of the page limit). Endpoint count re-confirmed at
**45/45** by three independent methods (decorator count, permission-string
grep, decorator-to-handler pairing), every one still `.view` on `GET` /
`.manage` on `POST`/`PUT`/`DELETE` with no exception, and neither
permission string appears in `DEFAULT_POSITIONS["member"]` or
`"firefighter"` (Pitfall #23 — clean). `DashboardWidgetService.fundraising()`
re-read in full again: still org-filters all four queries (both sides of
the `Donation`⋈`FundraisingCampaign` join included) and still gates behind
both `"grants" in enabled_modules` and `fundraising.view`.

On the frontend: permission gating (routes + `canManage` control-wrapping),
the banned-patterns sweep, form payload discipline, outbound-URL safety,
and the GF-31/32/33/34 status-filter/pagination/race-condition chain all
re-verified intact with fresh file:line citations. The module's four test
files were also checked against two CLAUDE.md pitfalls that postdate pass
3 (#28 mock-config leakage, #28a un-pinned viewport assertions): all four
use `mockReset()` before setting a mock implementation in `beforeEach`
(not a bare `vi.clearAllMocks()`), and none assert viewport-dependent
output — clean on both.

**Re-confirmed still open (unchanged, per every prior pass):** GF-7
(state-machine/overspend guards), GF-8 (`is_anonymous` not enforced), GF-9
(float money math in both report methods), GF-27a (dashboard KPI
multi-status aggregate vs. single-status link), GF-33 (applications page
still capped at 1,000, no real pagination UI). All product/design
decisions, unchanged, already in `KNOWN_LIMITATIONS.md`.

### New this pass

#### GF-36 — LOW — create/update application responses left their own new note unattributed — ✅ FIXED

**What:** `create_application` and `update_application` (`grants.py`) each
generate a `GrantNote` in the same request — an "Application created…" note
on create, a status-change note whenever `application_status` changes on
update — then reload the application via `service.get_application(...)`
and returned the raw ORM object directly. Only the dedicated
`GET /applications/{id}` handler called `_notes_with_authors()` to resolve
`GrantNoteResponse.created_by_name`; the other two did not. GF-17 (pass 1)
fixed the helper's own missing org filter but never checked that all three
call sites actually used it — it turned out only one of three did.

**Failure scenario:** an officer submits a grant-application status change
via the edit form. The UI's activity-log panel, fed directly by the PUT
response, shows the new "Status changed from Submitted to Awarded" entry
with a blank/unattributed author; a page refresh (which hits the GET
handler) shows the identical entry correctly attributed. Not a security
leak — it under-populates a display field, never over-exposes one — but a
real, reproducible inconsistency between what two different calls to "the
same application" render.

**Where:** `app/api/v1/endpoints/grants.py`, `create_application` and
`update_application`.

**Fix:** both now build their response the same way `get_application`
already does — `GrantApplicationResponse.model_validate(application)`
followed by `payload.grant_notes = await _notes_with_authors(db,
application.grant_notes, str(current_user.organization_id))` — instead of
returning the raw ORM object.

**Guard tests added:** `tests/test_grants_application_note_authors.py`
(new file, 2 cases) calls `create_application`/`update_application`
directly with a mocked `GrantService` and a mocked `_notes_with_authors`,
and asserts the endpoint's returned payload carries `_notes_with_authors`'
result rather than the unresolved raw notes. Verified both fail before the
fix (0 awaits recorded against the mock — the helper was never called) and
pass after.

#### GF-37 — NIT (dead-code / doc accuracy) — `_validate_application_fks` checked a phantom `approved_by` field that has never existed on `GrantApplication` — ✅ FIXED

**What:** `grant_service.py`'s `_validate_application_fks` (added by GF-6,
pass 1) validated `data.get("approved_by")` as a `User` FK "on
applications." `GrantApplication` has no `approved_by` column at all —
`approved_by` exists only on `GrantExpenditure`, and is response-only there
(`GrantExpenditureResponse`, not `GrantExpenditureCreate`/`Update`).
Neither `GrantApplicationCreate` nor `GrantApplicationUpdate` declares an
`approved_by` field, so `data.get("approved_by")` was always `None` and the
check was permanently a no-op — not a missing validation (nothing can ever
reach it), but dead code asserting a guarantee about a field that isn't
real. The module-audit and app-review docs' GF-6 write-ups have described
this same phantom field since pass 1; not corrected here (those are a
separate, frozen audit lineage), but flagged so a future reader of this
doc isn't misled by the original description either.

**Where:** `app/services/grant_service.py`, `_validate_application_fks`.

**Fix:** removed the dead `approved_by` validation block and its docstring
reference; the two real stored-only FKs (`linked_campaign_id`,
`assigned_to`) are unchanged. No test previously exercised `approved_by` on
an application (confirmed by grep), so no test needed updating beyond a
docstring correction in `tests/test_grant_service.py`'s
`TestApplicationFkValidation`.

#### GF-38 — LOW (functional bug, not security) — the opportunities page's "Apply" link silently dropped the opportunity — ✅ FIXED

**What:** `GrantOpportunitiesPage.tsx` links "Apply" to
`` `/grants/applications/new?opportunity_id=${opp.id}` ``, but
`GrantApplicationFormPage.tsx` never called `useSearchParams()` or read
that query param anywhere — confirmed by grep before concluding this was a
real gap, not a naming mismatch. An officer clicking "Apply" on a specific
funding opportunity landed on a completely blank new-application form; if
they forgot to re-select the opportunity from the dropdown by hand, the
application was created with `opportunityId: null`, silently losing the
link the "Apply" flow implied.

**Where:** `frontend/src/modules/grants-fundraising/pages/GrantApplicationFormPage.tsx`.

**Fix:** the form's initial state now reads `opportunity_id` from
`useSearchParams()` when creating (not editing) an application, seeding
`formData.opportunityId` from it. Editing an existing application is
unaffected — its `opportunityId` still comes from the loaded record, as
before.

**Guard test added:**
`GrantApplicationFormPage.opportunityId.test.tsx` (new file, 2 cases) —
renders the page with `initialEntries={['/grants/applications/new?opportunity_id=opp-123']}`
and asserts the Opportunity ID `<select>` resolves to that value once the
matching opportunity loads, and that it stays blank with no query param.
Verified to fail before the fix (`select.value` read `''`) and pass after.

### Revised after Codex review

Codex's automated review on PR #2483 caught two real gaps in the pass's own
work — the same pattern as pass 1's own "Revised after Codex review"
section. PR #2483 merged before the fix commit landed, so both fixes
shipped instead in a follow-up PR (#2485), cherry-picked onto a fresh
branch off `main` per this repo's "never stack commits on an
already-merged branch" rule; see the `PROGRESS.md` "Open PR" entry for
that detail.

**GF-38, extended — P2 — the linked opportunity can be outside the
dropdown's own unfiltered fetch.** `GrantApplicationFormPage.tsx`'s
opportunities dropdown calls `listOpportunities()` with no filter, which
defaults to the first 100. An organization with more than 100 active
opportunities that finds one through the opportunities page's own
server-side search or category filter can link an "Apply" URL to an
opportunity outside that unfiltered first page: the form's state correctly
retained the URL's id (GF-38's original fix), but with no matching
`<option>` the `<select>` displayed `-- None --` while submission still
silently sent the hidden id — visually indistinguishable from "no
opportunity selected" while actually submitting one. **Fix:** when the
linked id isn't in the fetched list, fetch it directly via the existing
`getOpportunity` API and prepend it to the options, so the Apply flow
stays visible and selected regardless of the org's opportunity count.
Guard test: a third case in `GrantApplicationFormPage.opportunityId.test.tsx`
mocks an empty `listOpportunities()` result and asserts `getOpportunity` is
called with the linked id and the select still resolves to it; verified to
fail before the fix (`getOpportunity` never called) and pass after.

**GF-36, extended — P2 — `update_application`'s own "reload with fresh
relationships" didn't, on a status change.** `update_application`
(`grant_service.py`) loads the application once at the top (populating its
`grant_notes`/`compliance_tasks` collections in the session's identity
map), then — on a status change — adds a new `GrantNote` and, on award,
generates compliance tasks, both via a bare `application_id=` assignment
rather than a relationship append. The endpoint's second `get_application()`
call (added by GF-36's own fix, to build the response) returns the _same_
identity-mapped Python object: SQLAlchemy's `selectinload` does not re-run
for a collection already marked loaded, so without intervention the
"reload" silently kept the pre-mutation collections — the very note or
tasks the request just created were **absent** from the PUT response
entirely, a step further than GF-36's original "present but unattributed"
finding. **Fix:** `get_application()` now runs with
`.execution_options(populate_existing=True)`, forcing every call to
overwrite the identity-mapped object's collections from the query results
rather than trusting whatever was loaded earlier in the same session —
matching the established pattern in `quorum_service.py`/`auth_service.py`/
`shift_eligibility_service.py`. Applies to every caller of
`get_application()`, not just `update_application`'s own reload, which is
strictly more correct: a method named "get" returning a possibly-stale
object was the actual defect. **Guard tests added (new file, real DB —
a mocked session cannot observe identity-map/collection-loading state at
all):** `tests/test_grants_update_application_reload_db.py`, 2 cases —
a status change's note, and an award's generated compliance tasks, both
asserted present on the very next `get_application()` call in the same
session. Verified both fail before the fix (`len(...) == 0`) and pass
after.

**GF-38, extended again — P1 — a failed opportunity lookup silently
submitted the id the dropdown could no longer show.** Caught by Codex
review on PR #2485 (the follow-up carrying the two fixes above): the merge-
fetch's `catch` block treated every `getOpportunity` failure identically —
a genuine 404 (the linked opportunity doesn't exist, or isn't in this org)
and an operational failure (a network blip, a 500) both fell through to
the unfiltered list with `formData.opportunityId` left unchanged. The
dropdown then displayed "-- None --" (no matching `<option>`), but
submitting the form still sent the invisible, retained id — reintroducing
GF-38's original failure mode (displayed vs. submitted disagreeing) on this
one failure path, and doing so silently for a transient error a retry
might have fixed. **Fix:** `toAppError(err).status` distinguishes a 404
(fall through silently — an expected "this id no longer means anything")
from any other failure (toast an explanation) — and **both** branches now
clear `formData.opportunityId` to `''`, so what's displayed always matches
what would be submitted. Guard tests: the existing merge-fetch test file
gained two cases, rewritten to submit the form and assert on the actual
`createApplication` payload (`opportunityId: null`) rather than the
`<select>`'s own DOM value — a `<select>` whose value doesn't match any
`<option>` reads back as `''` regardless of whether the underlying state
was actually cleared, which is exactly the gap that let the original bug
through untested. Verified both fail before this fix (payload carried the
stale id) and pass after.

### Guard tests added

5 new files total this pass: `tests/test_grants_application_note_authors.py`
(2 cases, GF-36), `GrantApplicationFormPage.opportunityId.test.tsx` (5
cases after two rounds of Codex-review extension, GF-38),
`tests/test_grants_update_application_reload_db.py` (2 cases, real DB,
GF-36's Codex-review extension); plus a docstring-only correction in
`tests/test_grant_service.py` (GF-37, no behavior change).

### Completion gate (pass 4)

| Check                                                   | Result                               |
| ------------------------------------------------------- | ------------------------------------ |
| `flake8 app/ tests/ alembic/`                           | 0 violations                         |
| `black --check app/ tests/ alembic/`                    | 1,581 files unchanged                |
| `isort --check-only app/ tests/ alembic/`               | clean                                |
| `python3 scripts/validate_migrations.py --strict`       | PASSED — 443 revisions, single head  |
| `python3 -m pytest tests/ -q -k "grant or fundraising"` | 611 passed, 1 pre-existing skip      |
| `python3 -m pytest tests/ -q` (full backend suite)      | 12,369 passed, 21 pre-existing skips |
| `npx tsc --noEmit` / `npm run typecheck`                | 0 errors                             |
| `npx eslint src/modules/grants-fundraising`             | 0 errors, 0 warnings                 |
| `npx vitest run src/modules/grants-fundraising`         | 5 files, 12 passed                   |

Rotation row 22 (Grants & fundraising) → ✅ (pending merge). Next: Feature
23 (Medical supplies).

---

## Pass 5 (2026-09-15)

**Re-verification pass.** Confirmed no concurrent Feature 22 session (`git
fetch origin` clean at both checks; `search_pull_requests` returned no open
PR touching `grants.py`/`grant_service.py`/`fundraising_service.py` or a
Feature 22-specific note — only the expected Feature 21 docs-closure PR
#2586, in flight per the established pattern, which is not a collision).

**Backend:** `app/api/v1/endpoints/grants.py` (1,916 L, 45 endpoints),
`app/services/grant_service.py` (1,309 L), `app/services/fundraising_service.py`
(798 L), `app/models/grant.py`, `app/schemas/grant.py`,
`app/services/dashboard_widget_service.py` (its `fundraising()` method only).
**Frontend:** `frontend/src/modules/grants-fundraising/` (all 8 pages,
services, store, routes, types).
**Migrations:** none touching a grants/fundraising table since pass 4.

### Diff-scoping methodology

Verified pass 4's merge commit (`ee5188ff5`, PR #2485 — the Codex-review
follow-up that actually closed pass 4, not the earlier #2483 a concurrent
watchdog session briefly and incorrectly marked as the close) is reachable
from `HEAD` via `git merge-base --is-ancestor ee5188ff5 HEAD`. `git diff
ee5188ff5 HEAD --stat` against all six declared backend files plus
`frontend/src/modules/grants-fundraising/` came back with exactly **one**
changed file: `GrantDetailPage.tsx`, a one-line change
(`onClick={onClose}` removed from the modal's backdrop `<div>`, replaced
with `aria-hidden="true"`). Read directly and confirmed this is CLAUDE.md
Pitfall #31's dialog-dismiss sweep (2026-09-13) landing on this module's
hand-rolled `Modal` shell — the backdrop no longer closes the dialog on an
outside click, matching every other dialog in the app; `DialogPanel` (used
in the same shell, per GF-21-era code) already supplies Escape handling
and a focus trap. Correctly applied, not a regression. No other backend or
frontend file in scope changed. The one migration that landed since pass 4
(`20260912_2140_6ab7d903fae5_enforce_onboarding_status_singleton.py`) was
read directly and touches only onboarding-status tables — no
grant/donation/pledge/campaign/donor table. A repo-wide grep for
`GrantService`/`FundraisingService` usage outside the declared files
returned nothing, confirming `dashboard_widget_service.py` (which queries
the four grant/fundraising models directly, not through either service
class) remains the module's only external caller.

**Conclusion: effectively zero code drift since pass 4**, one line of
which was itself a correct, unrelated cross-cutting fix. This pass is a
full independent re-verification of unchanged code, not a diff review.

### Re-verification of GF-13 through GF-38

Read the current `grants.py`, `grant_service.py`, `fundraising_service.py`,
`grant.py`, `schemas/grant.py` in full (not cited from this doc), plus
`dashboard_widget_service.py`'s `fundraising()` method and its caller in
`dashboard.py`. Every fix re-confirmed intact at its current line:

- **GF-13** — `GrantOpportunity.applications` still carries no cascade and
  `passive_deletes=True`; `GrantApplication.opportunity_id` is still
  `ondelete="SET NULL"` with `nullable=True` (Pitfall #2).
- **GF-14 / Codex P2** — `_generate_compliance_tasks` still checks
  `application.compliance_tasks_generated` first, not a `task_type` query.
- **GF-15 / Codex P1** — `_update_budget_item_spent`, `_update_campaign_total`,
  `_update_donor_stats` all still lock the parent row first and make the
  SUM itself a locking read; `_lock_budget_item`/`_lock_campaign`/
  `_lock_donor` are still called before the child row flush in both
  create and update paths, for old and (if reassigned) new parents
  (Pitfall #27).
- **GF-16** — all ten update methods still route through `apply_updates`.
- **GF-17** — `_notes_with_authors`' `User` lookup still filters
  `organization_id`.
- **GF-18** — `_update_budget_item_spent`'s budget-item fetch still joins
  through `GrantApplication` and filters `organization_id`.
- **GF-24 / GF-24a** — `get_grant_report`, `get_fundraising_report`, and
  `list_donations` all still build the upper bound with
  `datetime.combine(end_date, datetime.max.time(), tzinfo=timezone.utc)`;
  the hard-coded-UTC limitation is unchanged and still correctly flagged
  in `KNOWN_LIMITATIONS.md`, not fixed.
- **GF-35** — all 11 `list_*` methods still carry `.offset(skip).limit(limit)`
  plus an `id.asc()` tie-breaker; `list_budget_items`/`list_expenditures`/
  `list_notes` still use the lightweight `_application_in_org()` check
  rather than `get_application()`'s full eager-load, and `list_applications`
  still carries no `selectinload` for `budget_items`/`compliance_tasks`.
- **GF-36 (+ Codex extension)** — `create_application`/`update_application`
  still build their response via `_notes_with_authors`, and
  `get_application()` still runs with `.execution_options(populate_existing=True)`.
- **GF-37** — the dead `approved_by` validation block is still absent from
  `_validate_application_fks` (only `linked_campaign_id`/`assigned_to`
  checked).
- **GF-38 (+ two Codex extensions)** — `GrantApplicationFormPage.tsx` still
  seeds `opportunityId` from `useSearchParams()`, still fetches a linked
  opportunity outside the dropdown's unfiltered first page via
  `getOpportunity`, and the merge-fetch's `catch` block still distinguishes
  a 404 (fall through silently) from any other failure (toast) while
  clearing `formData.opportunityId` on both branches.

Endpoint count re-confirmed at **45/45** by two independent checks
(`grep -c "^@router\."` and `grep -c 'require_permission("fundraising'`),
every one still `.view` on `GET` / `.manage` on `POST`/`PUT`/`DELETE` with
no exception, and neither permission string appears in
`DEFAULT_POSITIONS["member"]`/`"firefighter"` (Pitfall #23). Every by-id
query and client-supplied FK across both services re-swept directly for a
missing `organization_id` filter or in-org validation (Pitfall #14a/b/c) —
no gap: `_entity_in_org`/`_opportunity_in_org`/`_application_in_org`/
`_budget_item_in_application`/`assert_in_org` are unchanged and still
called ahead of every stored-only FK and every by-id mutation.
`.ilike()` calls (`list_opportunities`, `list_donors`) still pass
`escape=LIKE_ESCAPE_CHAR` via `like_pattern()` (Pitfall #25). No JSON
column in this module (`budget_summary`, `key_contacts`,
`suggested_amounts`, `note_metadata`) is ever read, nested-mutated and
reassigned in place — every write goes through `apply_updates`,
`_json_safe_amounts`'s dict-spread, or a full model constructor, so
Pitfall #12's shallow-copy trap does not apply anywhere in this module.
No CSV/spreadsheet export exists anywhere in the module (confirmed again
by grep for `SafeCsvWriter`/`csv.writer` under a grants/fundraising path)
— Pitfall #15 remains not applicable. No route was added since pass 4, so
no new registry entry was owed (Pitfall #30a).

On the frontend: permission gating (routes + `canManage` control-wrapping),
the banned-patterns sweep (`window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML`, banned `.toLocale*`/`date-fns`, direct
`fetch(`), form payload discipline (`|| undefined` on create,
`blankToNull`/`numberOrNull` on update), outbound-URL safety
(`isSafeExternalUrl` + `rel="noopener noreferrer"`), and the GF-27
through GF-34 status-filter/pagination/race-condition chain all
re-verified intact with fresh file:line citations. Re-checked the
module's dialogs specifically against Pitfall #31 (2026-09-13, postdating
pass 4): grepped for `closeOnClickOutside`, a scrim `onClick`, and a
`target === currentTarget` container-click check across the whole module
— the only `onClick` on a backdrop-adjacent element is the header close
button in `GrantDetailPage.tsx`'s `Modal`, not the scrim itself (see
"Diff-scoping methodology" above); `src/dialogDismissIntegrity.test.ts`
and `src/dialogScrollIntegrity.test.ts` scan for this shape repo-wide and
were not run locally this pass (frontend `node_modules` were not
installed in this worktree and no frontend file needed a change — see
"Completion gate" below), but the module's dialogs were confirmed clean by
direct read, matching the diff-scoping conclusion that this file's only
change already applied the correct fix. The module's four test files
were also re-checked against Pitfalls #28/#28a (mock-config leakage,
un-pinned viewport assertions): all four use `mockReset()` before setting
a mock implementation in `beforeEach`, and none assert viewport-dependent
output — clean on both, unchanged from pass 4.

**Re-confirmed still open (unchanged, per every prior pass):** GF-7
(state-machine/overspend guards), GF-8 (`is_anonymous` not enforced in
`DonationResponse`/`DonorResponse`), GF-9 (float money math in both report
methods), GF-27a (dashboard KPI multi-status aggregate vs. single-status
link), GF-33 (applications page still capped at 1,000, no real pagination
UI). All product/design decisions, unchanged, already in
`KNOWN_LIMITATIONS.md` — re-checked against the current file and every
row's citation still matches the finding it describes.

### New this pass

None. Zero backend drift, one frontend line that was itself a correct,
unrelated fix, and a full independent re-read surfaced nothing pass
1 through 4 missed.

### Completion gate (pass 5)

| Check                                                   | Result                               |
| ------------------------------------------------------- | ------------------------------------ |
| `flake8` (all six declared backend files)               | 0 violations                         |
| `black --check` (all six declared backend files)        | clean, unchanged                     |
| `isort --check-only` (all six declared backend files)   | clean                                |
| `python3 scripts/validate_migrations.py --strict`       | PASSED — 444 revisions, single head  |
| `python3 -m pytest tests/ -q -k "grant or fundraising"` | 620 passed, 1 pre-existing skip      |
| `python3 -m pytest tests/ -q` (full backend suite)      | 12,585 passed, 21 pre-existing skips |

No frontend files were changed this pass (the one in-scope diff since pass
4 was itself a correct prior fix, not something this pass needed to touch)
and frontend `node_modules` were not installed in this worktree, so no
`tsc`/`eslint`/`vitest` run is reported separately — matching pass 3's own
precedent for a pass with zero frontend drift and no frontend finding.

Rotation row 22 (Grants & fundraising) → ✅ (pending merge). Next: Feature
23 (Medical supplies), once this PR merges.
