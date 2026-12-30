# Security Review — Admin Hours

**Prefix:** `AH` · **Iteration:** 21 · **Reviewed:** 2026-08-26/27 (pass 1), 2026-08-30 (pass 2), 2026-09-05 (pass 3), 2026-09-11 (pass 4), 2026-09-15 (pass 5), 2026-10-03 (pass 6), 2026-10-07 (pass 7), 2026-10-16 (pass 8), 2026-10-20 (pass 9), 2026-10-24 (pass 10), 2026-10-27 (pass 11), 2026-10-30 (pass 12), 2026-11-02 (pass 13), 2026-11-10 (pass 14), 2026-11-21 (pass 15), 2026-11-25 (pass 16), 2026-11-30 (pass 17), 2026-12-03 (pass 18), 2026-12-06 (pass 19), 2026-12-14 (pass 20), 2026-12-30 (pass 21) · **PR:** [#1903](https://github.com/thegspiro/the-logbook/pull/1903) (pass 1, merged), [#2065](https://github.com/thegspiro/the-logbook/pull/2065) (pass 2, merged), [#2247](https://github.com/thegspiro/the-logbook/pull/2247) (pass 3, merged), [#2481](https://github.com/thegspiro/the-logbook/pull/2481) (pass 4, merged), [#2585](https://github.com/thegspiro/the-logbook/pull/2585) (pass 5, merged), [#2874](https://github.com/thegspiro/the-logbook/pull/2874) (pass 6, merged), [#2978](https://github.com/thegspiro/the-logbook/pull/2978) (pass 7, merged), [#3336](https://github.com/thegspiro/the-logbook/pull/3336) (pass 8, merged), [#3451](https://github.com/thegspiro/the-logbook/pull/3451) (pass 9, merged), [#3632](https://github.com/thegspiro/the-logbook/pull/3632) (pass 10, merged), [#3764](https://github.com/thegspiro/the-logbook/pull/3764) (pass 11, merged), [#3846](https://github.com/thegspiro/the-logbook/pull/3846) (pass 12, merged), [#3955](https://github.com/thegspiro/the-logbook/pull/3955) (pass 13, merged), [#4224](https://github.com/thegspiro/the-logbook/pull/4224) (pass 14, merged), [#4500](https://github.com/thegspiro/the-logbook/pull/4500) (pass 15, merged), [#4696](https://github.com/thegspiro/the-logbook/pull/4696) (pass 16, merged), [#4787](https://github.com/thegspiro/the-logbook/pull/4787) (pass 17, merged), [#4899](https://github.com/thegspiro/the-logbook/pull/4899) (pass 18, merged), [#4998](https://github.com/thegspiro/the-logbook/pull/4998) (pass 19, merged), [#5236](https://github.com/thegspiro/the-logbook/pull/5236) (pass 20, merged), pass 21 (this PR)

## Pass 21 (2026-12-30) — watchdog pickup; 0 fixed by this rotation's own scope, AH2-4 (UI half) and AH2-29 now closed by a non-rotation commit traced safe; AH2-28 also closed; AH2-2/AH2-3/AH2-27 re-verified still open by direct re-read, not citation

**Step 0.** This iteration ran from the "Security Session Running" 30-minute
watchdog routine rather than the dedicated `/loop 30m /security-review`
session (`session_011T1ZyyLrD5HagusgK9uDw2`); `ListAgents` reported no
reachable agents at check-in. A fresh `gh api
repos/thegspiro/the-logbook/pulls -X GET -f state=open -f per_page=100`
returned zero `claude/security-review-*` head branches. PR #5837 (Feature 20,
Compliance, pass 21) had merged one minute before this check-in
(`07d2500`, `merged_at: 2026-12-30T00:41:10Z`, confirmed via `gh api
.../pulls/5837`) after a ~73-hour wait — most of it a repo-wide GitHub
Actions capacity backlog, the rest a wait for a maintainer's direct merge,
since this environment's own auto-mode permission classifier denies arming
auto-merge every time it was attempted (`PROGRESS.md`'s now-archived Open PR
note for that PR records each tend). That PR was findings-only; row 20 was
already ✅ by its own commit. Row 21 (Admin hours) was confirmed the next
`⬜` row by reading the rotation table on a freshly-fetched `origin/main`.
`validate_migrations.py --strict` confirmed a single head (`c5e1a7d3b9f4`,
986 revisions) before any review work started.

**Baseline `edd4bfec7`** (PR #5236's merge, pass 20). 50 commits between
baseline and `origin/main` (`74858040b`). `git diff --stat
edd4bfec7..origin/main` across this feature's declared scope files finds a
real delta: `endpoints/admin_hours.py` (+41/-6), `admin_hours_service.py`
(+581/-204 net across many hunks), `models/admin_hours.py` (+14),
`schemas/admin_hours.py` (+31/-6), and 26 frontend files under
`modules/admin-hours` (966 insertions/204 deletions). `utils/
admin_hours_settings.py` and `core/seed_admin_hours.py` are byte-identical
to pass 20.

**The entire delta lands in one commit, `c5f37f978` (PR #5855), whose own
message does not mention admin hours at all** — its squashed sub-commit
list names membership-tier "No dues" work, service-history/hire-date
correctness, and shift-officer locking, none of it this feature's files.
`git log --oneline edd4bfec7..origin/main -- <this feature's declared
scope>` returns only this one hash, and `git merge-base --is-ancestor
edd4bfec7 origin/main` confirms the baseline is correct, so the attribution
is not a mistake on this pass's part — the admin-hours content is real and
present on `main`, just not narrated by the commit that carried it (most
likely a long-lived branch's squash diff picking up content merged into it
from other PRs along the way). Noted here, not treated as a finding: every
line below was read directly at its current location, not cited from this
commit's message.

- **AH2-4 (UI half) — now CLOSED.** `PendingReviewTab.tsx` now reads
  `adminHoursEntryService.getReviewSettings().allowSelfApproval` and
  computes `needsAnotherApprover(entry)` (own entry + self-approval
  disallowed): the per-row checkbox (`:456`) and Approve button (`:536`)
  are both `disabled` for such an entry, with a visible "This is your own
  entry. Another approver must approve it." note wired by
  `aria-describedby`, and `selectableIds`/`selectedIds` (`:114-115`) and
  `toggleSelectAll` (`:268`) exclude it from Select All so a bulk approve
  can no longer include the reviewer's own row. This is UI-only —
  `approve_or_reject` (`admin_hours_service.py:1386-1392`) and
  `bulk_approve`'s `allow_self` check (`:1636-1641`, re-read, unchanged)
  already enforced `assert_different_person` server-side before this pass,
  via the same `load_admin_hours_review_settings(...).allow_self_approval`
  flag the new UI code reads, so the fix closes a UI/server mismatch
  (AH2-4's actual finding), not a bypassable control.
- **AH2-28 and AH2-29 — now CLOSED.** `EventHourMappingCreate.event_type`
  (`schemas/admin_hours.py:341`) is now `Optional[EventType]` instead of
  `Optional[str]` — a typo or free-text value is rejected with a 422 rather
  than stored, listed and audited as a mapping that would never match a
  real event (closing AH2-28). A new `MAX_NOTE_LENGTH = 5000`
  (`schemas/admin_hours.py:19`, matching the historical-import truncation
  point, since the backing columns are `TEXT` and MySQL refuses a write
  past 64 KB as a 500) is now applied to every free-text **input** field
  this feature accepts: category `description` (Create/Update, `:36/:48`),
  entry `description` (Create/Edit, `:115/:174`), `rejection_reason`
  (`:182`), and `EventHourMappingCreate.custom_category`
  (`:342`, `max_length=100`). Re-checked by listing every remaining
  unbounded `Optional[str]` in the file (`grep -n "Optional\[str\]"
schemas/admin_hours.py`): all of them are **Response**-class fields
  (server-generated output, not attacker-controlled input) — closing
  AH2-29 in full, not partially.
- **AH2-3 — still OPEN, narrowed.** `_determine_post_clockout_status`
  (`admin_hours_service.py:1995-2010`) is unchanged and still returns
  `APPROVED` unconditionally whenever `not category.require_approval`, with
  no floor on duration. A new guard in `clock_out` (`:514-515`) now forces
  `PENDING` when the category carries **no** `max_hours_per_session` _and_
  the session ran past `MAX_MANUAL_ENTRY_MINUTES` (24h, `:69`) — closing the
  specific "forgotten clock-in, no-approval category, auto-approved in
  full" case AH2-3 first described — but a `require_approval=False`
  category with a session under 24h, however long, is still approved with
  no floor at all. Narrowed, not closed; left OPEN.
- **AH2-2 and AH2-27 — still OPEN, re-verified by direct re-read.**
  `MEMBER_EDITABLE_STATUSES` (`:51-54`) is still `(PENDING, REJECTED)`
  with no check of _why_ an entry is PENDING, and `_apply_entry_edits`
  (`admin_hours_service.py` — re-read at its current location) still never
  re-applies `max_hours_per_session` on a member edit. The new
  `system_note`/`times_changed_by_member` columns (below) are a
  **transparency** fix for this finding's reviewer-facing half (the
  reviewer can now see that a session was auto-closed or that its times
  were edited), not an enforcement fix — a member can still stretch such an
  entry up to 24 hours via their own `PATCH /entries/my/{entry_id}`, now
  flagged rather than silent. `historical_import_engine.py`'s row router
  (re-checked, unchanged, no commit in range touches this file) still
  accepts any finite, non-negative hours cell with no upper bound
  (AH2-27).

### The real delta, traced against all seven checklist dimensions

- **Transparency columns (AH2-2's reviewer-facing half).**
  `AdminHoursEntry.system_note` (Text, nullable) and
  `.times_changed_by_member` (`Boolean, nullable=False,
server_default="0"`) — `models/admin_hours.py:166-174` — replace the old
  pattern of appending a note like "Auto-closed: exceeded Nh session limit"
  directly into the member-editable `description` field
  (`_cap_over_limit`, `admin_force_clock_out`): a member could previously
  clear that note by editing the description. It now lives in a column the
  entry schemas mark read-only (`AdminHoursEntryResponse.system_note`,
  `schemas/admin_hours.py:132`, no corresponding field on
  `AdminHoursEntryEdit`), and `edit_pending_entry`
  (`admin_hours_service.py`, re-read) sets `times_changed_by_member = True`
  whenever a non-manual entry's clock times change, never clearing it once
  set. Both columns have a migration
  (`20261223_0100_c4e8b1f7a620_columns_for_truck_stock_hours_and_
reminders.py`) that adds them nullable/with a server default (Pitfall
  #2/#35-safe for existing rows) and a matching `downgrade()`.
- **Private-meeting masking, reusing already-reviewed cross-cutting
  infrastructure.** `core/event_audience.py` and
  `services/event_audience_service.py` (`hidden_from_viewer`,
  `limited_viewer_id`, `PRIVATE_MEETING_TITLE`, `hidden_event_ids`) are
  **not new to this pass** — both were added and fully reviewed at Feature
  16 (Events & requests), pass 21, already merged (PR #5796, row 16 ✅ in
  `PROGRESS.md`). This pass checked only admin-hours' own _use_ of them, not
  the mechanism itself: `masks_description`
  (`admin_hours_service.py:2012-2020`) returns `False` for an entry with no
  `source_event_id`, `False` for the entry's own owner
  (`limited_viewer_id()` match — a member always sees their own history),
  and otherwise defers to `hidden_event_ids`. The three listing paths that
  copy an event's title into an entry (`list_entries`, `list_all_entries`,
  the CSV export query) all now execute with
  `execution_options(**{INCLUDE_RESTRICTED: True})` so the raw title can be
  read application-side and masked to `PRIVATE_MEETING_TITLE` per-row
  (never ORM-filtered out, which would mask it for the entry's own owner
  too) — each of the three hidden-flag columns checked directly against its
  query's `SELECT` list and the row-index used to read it back. The viewer
  context the masking depends on (`set_event_viewer`) is set in
  `app/api/dependencies.py` inside the global `get_current_user`
  dependency (confirmed by grep, not assumed), so every admin-hours route
  gets a viewer with no per-endpoint opt-in gap.
- **Leave-of-absence proration on compliance — reuses, does not re-derive
  (Pitfall #29).** `get_user_hours_compliance`
  (`admin_hours_service.py`, re-read at its current location) now calls
  `fetch_user_waivers`/`adjust_required`/`fully_excused` from
  `training_waiver_service.py`, filtering to `period.source == SOURCE_LEAVE
and not period.requirement_ids` — the same shared helper Training's own
  leave-of-absence proration uses, not a local reimplementation. The query
  is unchanged in its user/org scoping (`user_id` and `organization_id`
  bound exactly as pass 20 left them); only the target (`required_hours`)
  and the pass/fail decision below it change. `base_required_hours`,
  `waived_months` and `excused` are added to
  `AdminHoursComplianceItem` purely as already-computed values to display
  (`schemas/admin_hours.py:322-329`); the frontend's
  `leaveReductionNote` (`utils/leaveReduction.ts`, new) only formats them,
  reading no date or threshold of its own — the Pitfall #29 shape, not the
  violation.
- **New locking and idempotency work, each matched to an existing
  invariant.** `approve_or_reject` and `bulk_approve` now call
  `lock_organization_scope(db, organization_id, SIGNUP_MATCHING)` and lock
  the entry's owning `User` row via the new `_lock_owner_row`
  (`:1189-1214`, org-scoped on both the entry lookup and the `User` lock) —
  ahead of the entry row, in the same "member rows before entry rows"
  order pass 19's bulk-approve review already established (Pitfall #27) —
  before calling `ImportedSignupService.recheck_records` so a newly
  approved entry can answer an imported sign-up without a second request
  racing the same match. `crew_hour_category_overrides` gained a `lock:
bool` parameter used only by the credit path (whose caller already holds
  the event's row lock): a `with_for_update(read=True)` shared locking read
  on both the apparatus seat and the category, reasoned through in the
  method's own docstring as to why shared rather than exclusive (avoiding a
  deadlock against the shared lock an admin-hours insert already takes
  through its category foreign key) — read directly, not taken on the
  docstring's word.
- **`_withdraw_unearned`/`withdraw_unearned_event_entries` (EV2-7).** An
  admin-hours entry an event's attendance no longer earns is deleted if
  nobody had approved it, or sent back to `PENDING` with a note if an
  officer had — never silently discarded once approved, and a `_sent_back`
  entry already awaiting that review is left alone rather than re-flagged
  on every re-finalize. `withdraw_own_entry` now refuses to let a member
  withdraw a sent-back entry themselves (`:1319-1331`) — consistent with
  "an officer is reviewing these hours again" being the officer's call, not
  the member's, to close out.
- **A duplicate event-hour-mapping guard** (`create_event_hour_mapping`,
  `admin_hours_service.py:2162-2603`) blocks a second mapping from the same
  source onto the same category (checked org-scoped, inactive rows
  included, since reactivating one would revive the duplicate) — the
  existing unique constraint can't catch it because one of its two source
  columns is always NULL and MySQL treats NULLs as distinct; this is a
  correctness fix (double-counted credit), not a tenancy one.
- **CSV export now wraps in `stream_for_excel`** (`utils/csv_export.py:130`
  — prepends a UTF-8 BOM for Excel compatibility, re-read to confirm it
  only wraps the already-`SafeCsvChunks`-escaped stream and touches no
  escaping logic; Pitfall #15 unaffected).
- **Route count, re-enumerated by AST, not trusted from pass 20's count:**
  still **30** routes (0 added, 0 removed); **17**
  `Depends(require_permission("admin_hours.manage"))` + **13**
  `Depends(get_current_user)` = 30, matching
  `tests/permissionless_route_baseline.txt`'s 13 entries for this file
  exactly, same as pass 20.

### Standing findings, re-verified against the current code rather than re-reported

- **AH2-2 (MEDIUM, owner decision) — still OPEN** (transparency half fixed
  by this pass's delta, as above; enforcement half unchanged).
- **AH2-3 (MEDIUM, owner decision) — still OPEN, narrowed** (as above).
- **AH2-27 (LOW-MED, owner decision) — still OPEN**, unchanged.
- **AH2-4 (LOW, owner decision) — CLOSED.** Both halves (the "silently"
  half at pass 19, the UI half this pass) are now fixed.
- **AH2-28 (LOW, owner decision) — CLOSED**, as above.
- **AH2-29 (LOW, owner decision) — CLOSED**, as above.
- All findings from passes 1-19 remain closed; nothing in this pass's delta
  touches AH-1 through AH-14, AH-19, or AH21-1 through AH21-5.

`docs/KNOWN_LIMITATIONS.md`'s "Admin Hours — Decisions From App Review B15
Pass 6" and "… Pass 7" sections were re-read against the current code; both
still describe it accurately and need no edit (they describe product
decisions this pass's delta did not revisit).

### Completion gate (pass 21)

| Check                                                             | Result                                                                                   |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned)                         | ✅ 0 violations                                                                          |
| `black --check app/ tests/ alembic/` (CI-pinned)                  | ✅ 4535 files unchanged                                                                  |
| `isort --check-only app/ tests/ alembic/` (CI-pinned)             | ✅ clean                                                                                 |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ single head `c5e1a7d3b9f4`, 986 revisions                                             |
| `python3 scripts/generate_schema_docs.py --check`                 | ✅ up to date                                                                            |
| `python3 scripts/check_route_permissions.py --strict` (repo root) | ✅ 373 routes, 0 errors/warnings                                                         |
| `DB_NAME=intranet_test pytest tests/ -q -k "admin_hours"`         | ✅ 251 passed (up from pass 20's 216), 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors                                                                              |
| `cd frontend && npm run lint`                                     | ✅ 0 errors/warnings (`--max-warnings 10`)                                               |
| `npx vitest run src/modules/admin-hours`                          | ✅ 203 passed (26 files, up from pass 20's 191/25)                                       |

No code change was made by this pass itself — the real work (private-meeting
masking, leave proration, the self-approval UI fix, enum/length validation,
new locking) arrived already-merged via the commit traced above, and was
re-verified here against all seven checklist dimensions rather than accepted
on the strength of that commit's own (unrelated) narrative. This pass's own
contribution is that trace, the route re-enumeration, the standing-findings
re-verification, and the completion gate.

Next: Feature 22 (Grants & fundraising).

---

## Pass 20 (2026-12-14) — 0 fixed, 0 new findings; real delta (two app-review passes' worth of backend fixes — date-offset filters, PATCH retirement, force-clock-out capping, rejection-reason trimming, zero-credit correction, bulk-approve dedup — plus a new cross-feature writer, physicals self-service) traced safe; AH2-2/AH2-3/AH2-4/AH2-27/AH2-28/AH2-29 re-verified still open by direct re-read, not citation

**Step 0.** A fresh `gh api repos/thegspiro/the-logbook/pulls -X GET -f
state=open -f per_page=100` found zero `claude/security-review-*` head
branches. PR #5233 (Feature 20, Compliance, pass 20) had already merged
(`2cae9ed98`, confirmed via `git log --oneline origin/main`), and row 21
(Admin hours) was confirmed the next `⬜` row by reading `PROGRESS.md`
directly on `origin/main`. `validate_migrations.py --strict` confirmed a
single head (`af7ce2cdcae0`, 904 revisions) before any review work started.

**Baseline `98b6dca5c`** (PR #4998's merge, pass 19 — found by searching
merged PRs for `"admin-hours" in:title`, confirmed an ancestor of
`origin/main` via `git merge-base --is-ancestor`). 1,841 commits between
baseline and head. `git diff --stat 98b6dca5c..origin/main` across this
feature's declared scope files finds a real delta this time — unlike pass
19's zero: `endpoints/admin_hours.py` (+12/-6 net), `admin_hours_service.py`
(+67 L), `core/seed_admin_hours.py` (+22 L), and 27 frontend files under
`modules/admin-hours` (1,582 insertions). `models/admin_hours.py`,
`schemas/admin_hours.py` and `utils/admin_hours_settings.py` are
byte-identical to pass 19. No new migration touches this feature's own
tables.

The backend delta is two already-merged PRs from the **App Review** rotation
(a different rotation working the same module): #4970 (pass 8, 15 fixes,
merged 2026-12-06 20:24, nine hours after this feature's own pass 19) and
#5132 (pass 9, 5 fixes, merged 2026-12-11). Both were re-traced here against
all seven `CHECKLIST.md` dimensions directly, not accepted on the strength of
app-review's own sign-off — the two rotations work independently and a
security pass does not inherit app-review's verdict without checking it:

- **AH2-30/31/32/33/34 (app-review pass 8, commit `59dbdb6c4`)** — read in
  full. `_parse_optional_date` (`endpoints/admin_hours.py:61-77`) now
  converts an offset-bearing ISO date to UTC before using it as a filter
  bound (the MySQL driver drops the offset when binding a naive wall-clock
  value); a naive value is still read as UTC, matching how the column is
  stored. `update_category`/`delete_category` both route through the new
  `_assert_no_active_sessions` (`admin_hours_service.py:284-301`), so `PATCH
is_active: false` is held to the same no-active-session rule `DELETE`
  always was (AH2-31) — org-scoped, same as before. `admin_force_clock_out`
  (`:618-688`) now applies the shared `_cap_over_limit` (`:101-130`) before
  writing an uncapped duration, auditing the result with
  `trigger="force_clock_out"` — the same cap the stale-session sweep and a
  member's own clock-out already applied (Pitfall #29), closing the one path
  that previously credited every hour since clock-in with no ceiling.
  `approve_or_reject`'s reject branch (`:1259-1268`) now rejects a
  whitespace-only reason and stores it trimmed. None of the five changes
  widens who can act on whose data or removes an existing org/ownership
  filter — each tightens an existing guard or fixes a correctness bug in a
  reviewer's favor.
- **AH2-47/AH2-36 (app-review pass 9, commit `411244d3f` et al.)** —
  `bulk_approve` (`admin_hours_service.py:1388-1486`) now iterates
  `sorted(set(entry_ids))` instead of `sorted(entry_ids)`, so a repeated id
  in the request body is no longer counted twice toward `skipped_self` — read
  directly against the still-present locking protocol (member rows locked
  first, in sorted order, ahead of any entry row, per the existing
  Pitfall #27 commentary) and confirmed the dedup introduces no new lock-order
  risk, since the member-id lock step already deduplicates via `.distinct()`.
  The clock-in log line (`:389`, not independently re-numbered here since
  unchanged beyond the id swap) now logs the category id instead of its
  officer-typed name (Pitfall #33).
- **A new cross-feature writer into this feature's tables, traced safe:**
  `services/screening_self_service.py` (Feature 09's own file,
  `ScreeningSelfService.mark_done`, commit `5512024fc`) lets a member claim
  the time spent on their own physical as a pending admin-hours entry. Read
  in full: the category is resolved through `hours_category()`
  (`screening_self_service.py:125-137`), which org-scopes via
  `AdminHoursService(self.db).get_category(page.admin_hours_category_id,
organization_id)` and additionally requires `category.is_active`; the
  entry itself is created through the unmodified `create_manual_entry` with
  `user_id=user_id` (the caller's own id, never client-suppliable — the
  endpoint at `api/v1/endpoints/medical_screening.py:704-711` passes only
  `str(current_user.id)`), so it inherits every existing manual-entry guard
  (org-scoped category check, `clock_out_at <= now`, the 24-hour cap, the
  locked-row overlap check) with no new code path around them. The
  `screening_info_pages.admin_hours_category_id` FK itself (set by an
  officer on the physicals settings page) is validated in-org via
  `assert_in_org` before being stored
  (`screening_info_page_service.py:96-104`, Pitfall #14c) and is `ON DELETE
SET NULL` + `nullable=True` (migration `3aa46a733fcb`, Pitfall #2). This is
  the same pattern Historical Data Import set at pass 14: a new writer into
  `AdminHoursEntry` living in another feature's own file, reviewed here for
  the admin-hours-specific guards it must inherit, and found to inherit them
  all with no bypass.
- **Two more commits touch `seed_admin_hours.py` and one
  `admin_hours_service.py` function, both pure owner-decision product
  changes with no tenancy or authorization content:** `a75e738d9` seeds a
  `recruitment` → `Community Outreach` default event-hour mapping (owner
  decision 2026-12-12, widening what counts as a staffable/creditable event
  type — reviewed for whether it changes any auth/org-scoping path; it does
  not, the mapping is seeded the same way every other default is and is
  still per-organization), and its own follow-up `b08fcb0c6` fixes a
  double-credit bug the first commit introduced (reseeding a department that
  had already remapped `recruitment` elsewhere added a second,
  100%-weighted default beside it); `seed_event_hour_mappings`
  (`core/seed_admin_hours.py:175-210`) now checks for **any** mapping on the
  event type before seeding a default, not only the default's own
  (event_type, category) pair — read directly, confirmed idempotent and
  org-scoped (`EventHourMapping.organization_id == organization_id`
  unchanged). `4f5c17383` rounds the hours total to the quarter before
  `meets_required_hours` grades it (owner decision 2026-12-12, a pass/fail
  threshold change with no tenancy content) — `admin_hours_service.py:2587-
2601` now calls the shared `meets_required_hours` helper instead of a
  hand-rolled raw-figure comparison; re-read to confirm it introduces no new
  unbounded or unscoped query, which it does not.
- **The frontend delta (27 files, AH2-37 through AH2-50 from app-review
  passes 7-9)** is load-failure handling, request-token races, pager
  behavior, and UI polish — `PendingReviewTab.tsx`, `AdminHoursPage.tsx`,
  `adminHoursStore.ts` and the rest read in full for anything that could
  relax a guard the backend expects the UI to carry (e.g. a self-ownership
  check moved client-side only). None does: the self-approval refusal, the
  24-hour cap, and every org-scoping check remain enforced server-side
  regardless of what the UI sends, confirmed by the same backend-side tests
  passing unchanged.

### Standing findings, re-verified against the current code rather than re-reported

Re-read directly at their current locations (all shifted by small amounts as
the file grew; none closed):

- **AH2-2 (MEDIUM, owner decision) — still OPEN.** `_cap_over_limit`
  (`admin_hours_service.py:101-130`) and `admin_force_clock_out` (`:618-688`)
  still write `entry.status = PENDING` with a note appended to
  `description`. `MEMBER_EDITABLE_STATUSES` (`:51-54`) is still `(PENDING,
REJECTED)`, and `_get_own_open_entry`/`edit_own_entry` (`:1104-1148`+) still
  accept any entry in that tuple with no check of _why_ it is PENDING.
  `_apply_entry_edits` (`:1007-1075`, shared by the officer and member edit
  paths — now also the path `edit_pending_entry` at `:950-1005` calls) still
  re-validates the 24-hour cap, future-dating and overlap, but never
  re-applies the category's own `max_hours_per_session` cap, and a member can
  still stretch an auto-closed or force-closed entry up to 24 hours via their
  own `PATCH /entries/my/{entry_id}` and clear the note that flagged it as
  machine-/admin-timed. Unaffected by this pass's traced delta (AH2-32's
  force-clock-out cap fix changes what happens at clock-out time, not what a
  member can later do to the resulting PENDING row).
- **AH2-3 (MEDIUM, owner decision) — still OPEN.**
  `_determine_post_clockout_status` (`admin_hours_service.py:1816-1830`) still
  returns `APPROVED` unconditionally whenever `not category.require_approval`,
  with no floor on duration.
- **AH2-4 (LOW, owner decision) — the UI half still OPEN; the "silently"
  half stays closed (AH21-5, pass 19).** `PendingReviewTab.tsx` still renders
  an enabled, unguarded Approve button (`:494-504`) and an unfiltered Select
  All (now backed by the `selectedIds` derived list, `:259-266`) over every
  pending entry including the officer's own — re-read directly against the
  current (post app-review-pass-9) component, no self-ownership check
  present on either control.
- **AH2-27 (LOW-MED, owner decision) — still OPEN.**
  `historical_import_engine.py`'s row router (`:383-409`, current lines)
  still accepts any finite, non-negative hours cell with no upper bound.
  Unchanged by this pass's delta (no commit in range touches this file).
- **AH2-28 (LOW, owner decision) — still OPEN.** `EventHourMappingCreate`/
  `Update` (`schemas/admin_hours.py:321-358`, file byte-identical to pass 19)
  still declare `event_type: Optional[str] = None` and
  `custom_category: Optional[str] = None` with no `max_length` and no
  restriction to `EventType`'s own values.
- **AH2-29 (LOW, owner decision) — still OPEN.** Every free-text field across
  the category, entry and mapping schemas (`description`, `rejection_reason`,
  `category_description`, `custom_category`) is still declared with no
  `max_length`; only `AdminHoursCategoryCreate.name` carries one
  (`max_length=200`). `schemas/admin_hours.py` is unchanged since pass 19.
- All findings from passes 1-19 remain closed; nothing in this pass's delta
  touches AH-1 through AH-14, AH-19, AH21-1 through AH21-5, or AH2-5 through
  AH2-26.

Both `docs/KNOWN_LIMITATIONS.md` sections ("Admin Hours — Decisions From App
Review B15 Pass 6" and "… Pass 7") were re-read in full against the current
code and both still describe it accurately, AH2-4's "half fixed" note
included — no edit needed.

### Route inventory, re-enumerated by AST (not trusted from pass 19's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
finds **30 routes**, matching pass 19 exactly — 0 added, 0 removed. Depends
extracted the same way, per route: **17** carry
`Depends(require_permission("admin_hours.manage"))`; **13** carry
`Depends(get_current_user)` alone; 17 + 13 = 30. The 13 self-scoped routes
match `tests/permissionless_route_baseline.txt`'s own 13 entries for this
file exactly (`clock_in`, `clock_out`, `clock_out_by_category`,
`create_manual_entry`, `edit_my_entry`, `get_active_session`, `get_qr_data`,
`get_summary`, `get_user_hours_compliance`, `list_categories`,
`list_event_hour_mappings`, `list_my_entries`, `withdraw_my_entry`). Both
self-scoped routes that narrow a non-privileged caller to their own id
(`get_summary` at `:1016-1049`, `get_user_hours_compliance`) still route
that narrowing through `user_has_permission()` rather than a hand-rolled
scan, unchanged since pass 19.

### Two previously-unclaimed cross-feature modules (passes 15/16) — re-confirmed resolved, not this feature's own findings

**Apparatus Events** (flagged unclaimed at pass 15) and **Community Risk
Reduction** (flagged unclaimed at pass 16) were both checked against the
current `PROGRESS.md`: Apparatus Events was absorbed into row 13's declared
scope at pass 24 ("now resolved. No further action needed."), and CRR was
folded into row 29's declared scope at pass 17, with its remaining backing
service files absorbed by SEC-00. Neither is carried forward as an admin-hours
finding in this pass — they were never this feature's own code, only a
slice of another feature's writes into `AdminHoursEntry`/`AdminHoursCategory`
that this feature's own passes traced for org-scoping and FK validation at
the time.

### No new unclaimed cross-feature module found this pass

The one new writer into this feature's tables (`ScreeningSelfService`,
above) lives inside Feature 09's already-declared file
(`screening_self_service.py` is new, but Feature 09's "Medical screening"
row already covers `services/screening_*` by its existing pattern of
absorbing new files in that directory) — not an orphaned module needing a
`KNOWN_LIMITATIONS.md` entry the way Apparatus Events and CRR were.

### Completion gate (pass 20)

| Check                                                             | Result                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, via `python3 -m`) | ✅ 0 violations                                                                                                                                                                                                                                                                                                                                                                                                      |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)          | ✅ 3929 files unchanged                                                                                                                                                                                                                                                                                                                                                                                              |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)       | ✅ clean                                                                                                                                                                                                                                                                                                                                                                                                             |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ single head `af7ce2cdcae0`, 904 revisions (no migration needed — no schema change owned by this feature)                                                                                                                                                                                                                                                                                                          |
| `python3 scripts/generate_schema_docs.py --check`                 | ✅ up to date                                                                                                                                                                                                                                                                                                                                                                                                        |
| `python3 scripts/check_route_permissions.py --strict` (repo root) | ✅ 355 routes, 0 errors/warnings                                                                                                                                                                                                                                                                                                                                                                                     |
| `DB_NAME=intranet_test pytest tests/ -q -k "admin_hours"`         | ✅ 216 passed, 1 pre-existing environment-only skip (`py_vapid`) — first run hit a stale local test DB missing several recent migrations' columns (`event_requests.status_link_sent_at`, `.submission_key`, both unrelated to this feature); resolved per `conftest.py`'s own documented fix (`DROP DATABASE intranet_test`, letting the fixture's `create_all` rebuild it), not by hand-patching individual columns |
| `cd frontend && npm ci`                                           | ✅ clean install, lockfile untouched (worktree had no `frontend/node_modules/`)                                                                                                                                                                                                                                                                                                                                      |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors                                                                                                                                                                                                                                                                                                                                                                                                          |
| `cd frontend && npm run lint`                                     | ✅ 0 errors/warnings (`--max-warnings 10`)                                                                                                                                                                                                                                                                                                                                                                           |
| `npx vitest run src/modules/admin-hours`                          | ✅ 191 passed (25 files) — up from pass 19's 145 (19 files), matching app-review passes 7-9's added test files                                                                                                                                                                                                                                                                                                       |

No admin-hours backend route, schema, or permission changed this pass — real
work happened in passes 8/9 of the app-review rotation and was independently
re-traced here against all seven checklist dimensions rather than accepted on
citation. This pass's own contribution is that trace, the route
re-enumeration, the standing-findings re-verification, and the completion
gate.

Next: Feature 22 (Grants & fundraising).

---

## Pass 19 (2026-12-06) — watchdog pickup; 1 fixed (AH21-5, LOW, bulk-approve's self-skip count silently discarded at the wire); AH2-2/AH2-3/AH2-4/AH2-27/AH2-28/AH2-29 re-verified still open by direct re-read, not citation

**Watchdog pickup.** A fresh `gh api repos/thegspiro/the-logbook/pulls?state=open`
found zero `claude/security-review-*` head branches — Step 0 found no
in-flight review PR. PR #4989 (Feature 20, Compliance, pass 19) had already
merged (`c26c4a6d9`, confirmed via `git log --oneline origin/main`), and row
21 (Admin hours) was confirmed the next `⬜` row by reading `PROGRESS.md`
directly on a freshly-reset `main` (the local checkout had been left on the
stale `claude/security-review-compliance-p19` branch from the session that
opened #4989; `git checkout main && git reset --hard origin/main` was run
first to get off it before any review work).

**Baseline `ca780060b`** (PR #4899's merge, pass 18). `git diff --stat
ca780060b..origin/main` across every file this feature declares in scope
(`endpoints/admin_hours.py`, `admin_hours_service.py`, `models/admin_hours.py`,
`schemas/admin_hours.py`, `utils/admin_hours_settings.py`,
`core/seed_admin_hours.py`, `frontend/src/modules/admin-hours`) returns
**nothing**, and a repo-wide `git diff --stat` for `*admin_hours*`/
`*admin-hours*` (backend, frontend, `alembic/versions/`) also returns
nothing — zero delta since pass 18, the first pass since pass 15/16 with
no upstream movement to trace. The full seven-dimension re-verification
was still done directly against current code, not skipped for lack of a
diff.

### Route inventory, re-enumerated by AST (not trusted from pass 18's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
finds **30 routes**, matching pass 18 exactly — 0 added, 0 removed. Depends
re-counted by grep, excluding the one comment line that contains the string
`require_permission("admin_hours.manage")` without being a dependency
(`:1028`, inside `get_summary`'s own explanatory comment): **17** routes
carry `Depends(require_permission("admin_hours.manage"))`; **13** carry
`Depends(get_current_user)` alone — 17 + 13 = 30, unchanged from pass 18.
Both self-scoped `get_current_user` routes that narrow a non-privileged
caller to their own id (`get_summary`, `get_user_hours_compliance`) route
that narrowing through `user_has_permission()` rather than a hand-rolled
scan, so a module-wildcard grant (`admin_hours.*`) or a rank-default
permission is not silently downgraded to a self-only view — re-read
directly at `:1030-1032` and `:1233-1239`, unchanged since the fix that
introduced it.

### Fixed

#### AH21-5 — LOW — `bulk_approve`'s self-skip count was computed and logged, never returned — ✅ FIXED

`admin_hours_service.py`'s `bulk_approve` (the AH-4/AH-6 separation-of-duties
guard: an `admin_hours.manage` holder's own pending entries are skipped, not
approved, unless the department has turned self-approval on) has computed a
`skipped_self` count since pass 2 (2026-08-08) and logged it
(`logger.info("Bulk approved {} entries by {} ({} self-owned entries
skipped)", ...)`), but `return approved_count` (a bare `int`) discarded it at
the function boundary. The endpoint (`:864`) then returned only
`{"approved_count": count}`, and the frontend (`PendingReviewTab.tsx`'s
`handleBulkApprove`) toasted `"Approved {count} entries"` with no mention of
the rest of the selection. This is the "silently" half of AH2-4, open since
app-review B15 pass 6 (2026-11-26) and re-verified-open by this rotation's
passes 6 through 18: an officer who selects 5 pending entries, 2 of them
their own, sees "Approved 3 entries" with nothing distinguishing that from
"all 5 approved, the other 2 just hadn't loaded yet."

Not a security gap on its own — the backend already refuses self-approval on
both paths (AH-4 single-entry, AH-6 bulk) — but a UI that cannot tell an
officer their own entries were skipped, rather than approved or lost, invites
exactly the kind of "did it work?" uncertainty CLAUDE.md Pitfall #19 warns
against for a switch with no visible effect. Fixed by threading the number
already being computed through the one place it was being dropped, with no
change to who can approve what:

- `admin_hours_service.py`: `bulk_approve` now returns `Tuple[int, int]`
  (`approved_count, skipped_self`) instead of a bare `int`.
- `admin_hours.py`: `bulk_approve_entries` unpacks both, includes
  `skipped_self` in the `admin_hours.entries_bulk_approved` audit event
  (an id-adjacent count, not free text — Pitfall #33), and returns
  `{"approved_count": count, "skipped_self": skipped_self}`.
- `schemas/admin_hours.py`: `AdminHoursBulkApproveResponse` gains
  `skipped_self: int = 0` (camelCase on the wire via this module's
  `alias_generator=to_camel`, matching its existing convention).
- Frontend: `services/api.ts`'s `bulkApprove` and the store's `bulkApprove`
  now return `{ approvedCount, skippedSelf }` instead of a bare number;
  `PendingReviewTab.tsx`'s `handleBulkApprove` appends
  `" (N of your own left for another approver)"` to the toast when
  `skippedSelf > 0`.

**Scope note — deliberately not addressed by this fix, left open as AH2-4:**
whether to hide or disable the Approve control on one's own entries in the
first place (today it is shown, and a single-entry Approve on a self-owned
entry still fails with a clear 400 from `assert_different_person`; only the
_bulk_ path silently skipped). That is the UI/product half of AH2-4 and
needs a design decision this pass does not make.

**Tests** (all seen to fail against the pre-fix code before the fix landed,
per Pitfall #37): `test_admin_hours_service.py`'s
`TestBulkApproveSeparationOfDuties` (both self-skip tests now assert the
tuple, including the skipped count); `test_admin_hours_review_settings.py`'s
`test_bulk_approve_follows_the_toggle` (now asserts `(0, 1)` /
`(1, 0)`); `test_admin_hours_pass6_integration.py`'s
`test_a_bulk_approval_is_audited` (now asserts `skipped_self` in both the
audit payload and the endpoint's returned response body — new, this pass);
`adminHoursStore.test.ts`'s `bulkApprove` describe (now asserts the full
`{ approvedCount, skippedSelf }` object); a new file,
`PendingReviewTab.bulkApprove.test.tsx` (2 cases: the toast names the
skipped count when `skippedSelf > 0`, and omits it when `0`).

### Standing findings, re-verified against the current code rather than re-reported

- **AH2-2 (MEDIUM, app-review, owner decision pending) — still OPEN,
  re-confirmed by direct read, not citation.** Read `_cap_over_limit`
  (`admin_hours_service.py:101-130`) and `admin_force_clock_out` (`:607-653`)
  at their current lines: both still write `entry.status =
AdminHoursEntryStatus.PENDING` with a note appended to `description`
  ("Auto-closed: exceeded {X}h session limit" / "Session ended by admin").
  `MEMBER_EDITABLE_STATUSES` (`:52-55`) is still `(PENDING, REJECTED)`, and
  `edit_own_entry`/`_get_own_open_entry` (`:1069-1148`) still accept any
  entry in that tuple with no check of _why_ it is PENDING. `_apply_entry_edits`
  (`:972-1040`, shared by the officer and member edit paths) re-validates
  the 24-hour cap, future-dating and overlap, but never re-applies the
  category's own `max_hours_per_session` cap, and `description.strip() or
None` clears the note on an empty string the same as any other edit. So a
  member can still, via their own `PATCH /entries/my/{entry_id}`, stretch an
  auto-closed or force-closed entry up to 24 hours and erase the note that
  flagged it as machine-/admin-timed, before an officer ever sees it.
  Unaffected by this pass's fix, which touches only `bulk_approve` and
  `AH21-5`/AH2-4, a different code path. Not re-fixed: per app-review's own
  framing, the fix needs a way to tell "a member's own pending claim" apart
  from "a system/admin decision that happened to land as PENDING" — today
  nothing on the row records that distinction, so closing this needs either
  a schema change (a migration) or a product call on which of app-review's
  three listed options to take. That is more than a verified, low-risk,
  non-behavior-changing fix, so it stays flagged for the owner.
- **AH2-3 (MEDIUM, app-review, owner decision pending) — still OPEN,
  re-confirmed.** `_determine_post_clockout_status` (`:1770-1785`) still
  returns `APPROVED` unconditionally whenever `not category.require_approval`,
  with no floor on duration — a category with neither a session limit nor
  `require_approval` still auto-approves a session of any length at
  clock-out. Whether such a session should be floored at some duration (and
  what that duration is) is the open product decision; not re-fixed.
- **AH2-4 (LOW, app-review, owner decision pending) — the UI half still
  OPEN; the "silently" half closed by AH21-5 above.** `PendingReviewTab.tsx`
  still renders an enabled, unguarded Approve button
  (`:414-422`) and an unfiltered Select All (`:193-198`) over every pending
  entry, including the officer's own — re-read directly, no self-ownership
  check present. Whether to hide or disable those controls on one's own
  entries, rather than let the action fail or be silently skipped, is still
  the owner's call.
- **AH2-27 (LOW-MED, app-review, owner decision pending) — still OPEN,
  re-confirmed.** `historical_import_engine.py`'s row router (`:385-411`,
  current lines) still accepts any finite, non-negative hours cell with no
  upper bound — the AH2-24 fix (pass 17) only routes `inf`/`nan` to a row
  error, it never added a ceiling. `commit_admin`'s write path still carries
  no cap on a historical row's `duration_minutes`, deliberately — a
  historical row can summarise a long period, unlike `MAX_MANUAL_ENTRY_MINUTES`
  on a live manual entry. The decision (a ceiling, and what it is, vs. a
  preview-time warning) is unchanged.
- **AH2-28 (LOW, app-review, owner decision pending) — still OPEN,
  re-confirmed.** `EventHourMappingCreate`/`Update` (`schemas/admin_hours.py:
315-341`) still declare `event_type: Optional[str] = None` and
  `custom_category: Optional[str] = None` with no `max_length` and no
  restriction to `EventType`'s own values. Unchanged.
- **AH2-29 (LOW, app-review, owner decision pending) — still OPEN,
  re-confirmed.** Every free-text field across
  `AdminHoursCategoryCreate`/`Update`, the entry create/edit/review schemas,
  and the category-breakdown response (`description`, `rejection_reason`,
  `category_description`) is still declared with no `max_length`. The
  specific limit is the open decision, not whether one should exist —
  correctly left to the owner per `KNOWN_LIMITATIONS.md`'s own framing
  ("A limit refuses input that is accepted today").
- All findings from passes 1–18 remain closed (AH-1 through AH-14, AH-19,
  AH21-1 through AH21-4); nothing in this pass touches any of them.
- **AH2-5, AH2-6 through AH2-26** (app-review, all previously fixed or
  superseded) — unaffected; not re-derived here since none of this pass's
  reading found any regression in them.

Both `docs/KNOWN_LIMITATIONS.md` sections ("Admin Hours — Decisions From
App Review B15 Pass 6" and "… Pass 7") were read in full against the current
code (not assumed current from their own text) and both still describe the
code accurately — no edit needed.

### No new unclaimed cross-feature module found this pass

### Completion gate (pass 19)

| Check                                                             | Result                                                                                |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, via `python3 -m`) | ✅ 0 violations                                                                       |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)          | ✅ 3720 files unchanged                                                               |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)       | ✅ clean                                                                              |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ 865 revisions, single head `c9558088051d` (no migration needed — no schema change) |
| `python3 scripts/generate_schema_docs.py --check`                 | ✅ up to date                                                                         |
| `python3 scripts/check_route_permissions.py --strict`             | ✅ 351 routes, 0 errors/warnings                                                      |
| `python3 scripts/check_endpoint_permissions.py --strict`          | ✅ 2412 documented handlers, 0 errors/warnings                                        |
| `pytest tests/ -q -k "admin_hours"`                               | ✅ 196 passed, 1 pre-existing environment-only skip (`py_vapid`)                      |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors                                                                           |
| `cd frontend && npm run lint`                                     | ✅ 0 errors/warnings (`--max-warnings 10`)                                            |
| `npx vitest run src/modules/admin-hours`                          | ✅ 145 passed (19 files) — up from pass 18's 143, matching the 2 new test cases       |

Next: Feature 22 (Grants & fundraising).

---

## Pass 18 (2026-12-03) — watchdog pickup; 0 fixed, 0 new findings; real delta (App Review B15 pass 7, 7 fixes: two audit-logging gaps, a department-calendar compliance-boundary fix, two historical-import row errors, five frontend account/UX fixes) re-verified sound; AH2-2/AH2-3/AH2-4 reconfirmed still open

**Watchdog pickup.** A fresh `gh api repos/thegspiro/the-logbook/pulls?state=open`
found one open PR, a Dependabot npm bump, with no `claude/security-review-`
head branch — Step 0 found no in-flight review PR. PR #4897 (Feature 20,
Compliance, pass 18) had already merged (`2fa953527`, confirmed via `gh api
.../pulls/4897` reporting `merged_at`), and row 21 (Admin hours) was
confirmed the next `⬜` by reading `PROGRESS.md`'s top-of-file "Open PR"
status and rotation table directly on a freshly fetched `main`. No other
Claude session reachable on this machine (`ListAgents` → no reachable
agents), consistent with every prior pass's note that the dedicated
`/loop 30m /security-review` session remains unreachable from here.

**Baseline `af539a17e`** (PR #4787's merge, pass 17). `git diff --stat
af539a17e..origin/main` across every file this feature declares in scope
finds real movement: `endpoints/admin_hours.py` (+31/-0 net) and seven
frontend files (`CategoriesTab.tsx`/`.test.tsx`,
`PendingReviewTab.edit.test.tsx`/`PendingReviewTab.tsx`,
`AdminHoursClockInPage.tsx`/`.test.tsx`, `adminHoursStore.ts`). `models/
admin_hours.py`, `schemas/admin_hours.py`, `utils/admin_hours_settings.py`
and `core/seed_admin_hours.py` are byte-identical to pass 17. `git log`
shows six commits, all "App review B15 pass 7" (a different rotation,
`docs/app-review/admin-hours.md`) plus its own follow-ups — not this
rotation's own prior pass.

### The delta, read against all seven checklist dimensions, not re-derived from the app-review writeup

1. **Two audit-logging gaps closed** (`admin_hours.py:178-187` for
   `delete_category` → `admin_hours.category_deactivated`; `:1143-1157` for
   `update_event_hour_mapping` → `admin_hours.event_mapping_updated`).
   Before this commit, retiring a category or changing an event-hour
   mapping's credit percentage/active flag — both of which change every
   later event's credit or a category's availability — left no record of
   who did it, though create/update/delete of their siblings already were
   (Pitfall #33: ids and field names only, `category_id`/`mapping_id` plus
   `fields_changed`, no description text). The event name was corrected
   from `category_deleted` to `category_deactivated` in a follow-up commit
   to match what `delete_category`'s service call actually does
   (deactivate, not delete) — read directly: `service.delete_category`
   still deactivates, confirmed at its current line, not assumed from the
   commit message. A later refactor (`admin_hours.py:142`, `:1137`) dumps
   the update payload once into a local `updates` dict, used for both the
   service call and the audited `fields_changed` list, closing the
   possibility of the two drifting — correctness/efficiency, not a security
   change, verified it still passes the same dict shape as before.
2. **Admin-hours → Compliance boundary (dimension (c)) — tightened, not
   loosened.** `compliance_officer_service.py`'s `ContributedHoursService`
   (`:711-`) and `AnnualComplianceReportService` (`:873-`) bounded admin
   hours by UTC calendar days with an inclusive end; a new
   `_admin_hours_bounds` helper now resolves the department's own
   configured timezone (`resolve_scheduling_timezone`) and uses an
   exclusive end, matching `AdminHoursService.get_user_hours_compliance`'s
   own bounds (unchanged, re-confirmed at its pass-17 line, still filtering
   `status == APPROVED` only) — a session clocked in the evening of
   31 December in a UTC-negative timezone no longer falls into the wrong
   year's total. Separately, the category breakdown query in
   `ContributedHoursService` was missing the `AdminHoursEntry.user_id.in_
(member_ids)` filter its sibling total query already had (`:790`,
   `:818`, `:1349` after the fix) — before, the breakdown could count hours
   from archived/deleted members the total excluded, so the two numbers on
   the same report disagreed (CLAUDE.md Pitfall #29's "two screens
   describing the same thing must not drift" shape, here within one
   report). Both queries remain `organization_id`-scoped through
   `member_ids`, which is itself resolved from an already org-scoped
   membership query (unchanged by this diff) — no new by-id input, no
   loosened tenant boundary. **This same commit is also in Feature 20
   (Compliance)'s own declared scope**
   (`compliance_officer_service.py`), and was reviewed from that feature's
   side in its pass 18 (`docs/security-review/CMP-20-compliance.md`); noted
   here, not re-derived, per this rotation's "a screen reports what the
   backend decided" cross-reference practice.
3. **Historical import row errors, not an upload-ending crash or a silent
   drop** (`historical_import_engine.py:390-397`). `float()` also parses
   the strings `"inf"`/`"nan"`; an infinite hours cell previously overflowed
   the minutes conversion that follows and failed the entire upload with an
   unhandled exception, and a NaN cell compared false in both the `< 0` and
   `> 24` checks below and was silently accepted with no `duration_minutes`
   set. Both are now routed through the same per-row `routing.errors`
   path as a genuinely non-numeric cell, so one bad row in a historical
   import no longer takes down the whole file, and no longer slips through
   unflagged. No client-trusted id or scoping surface — this function reads
   only the cell value already extracted from a row the caller uploaded.
4. **Five frontend fixes, all account-boundary or UX correctness, swept for
   the usual banned patterns (`window.confirm`/`alert`/`prompt`,
   `dangerouslySetInnerHTML`, `innerHTML`, a bare `fetch(`/direct `axios`
   import, banned `.toLocale*`/`date-fns`) — zero hits on all five:**
   - **`adminHoursStore.ts`'s `reset()`** (AH2-18) is now wired through a new
     shared `utils/sessionReset.ts` registry rather than a direct import
     from `authStore.ts` — the direct import pulled the admin-hours store
     and its API client into the first-load bundle and tripped the
     406.0 KB CI budget; the registry pattern (`registerSessionReset`/
     `runSessionResets`, a de-duplicating `Set`) keeps a store that never
     loaded from being imported at all, with `authStore.ts` calling
     `runSessionResets()` at both sign-in and sign-out. This closes a
     real cross-account data-leak-on-shared-terminal gap: before, the next
     member on a shared computer saw the previous member's summary,
     entries and pending-approval rejection reasons until their own loads
     overwrote them. `reset()` itself was also hardened to a typed
     `AdminHoursData` factory (every non-action field, not a hand-picked
     subset) so a field added to the store later cannot be left out of
     the reset and survive into the next session by omission.
   - **`PendingReviewTab.tsx`** (AH2-19): a second Reject click no longer
     carries over the first entry's typed reason (`setRejectionReason('')`
     added before opening the dialog for a new entry) — UI-state only, the
     reject request itself is unchanged.
   - **`AdminHoursClockInPage.tsx`** (AH2-22): a refused Clock Out (session
     already ended elsewhere — another device, an officer's force-close, or
     the stale-session sweep) now re-reads `GET /active-session` (already
     `get_current_user`-gated, self-scoped server-side, unchanged) instead
     of leaving the page offering a Clock Out button that would keep
     failing identically. AH2-23 (QR notice-clearing follow-up,
     `ef8a3b4f`): each clock action now clears both the previous error and
     the previous notice before starting, so a stale "already ended"
     banner cannot sit beside a new action's own error.
   - **`CategoriesTab.tsx`** (AH2-23/AH2-25): a failed category load now
     shows "could not be loaded" with Try again, rather than reusing the
     empty-list state's "No categories yet" + Load Default Categories —
     the default-loader matches by name, so offering it on a load failure
     risked re-creating every default category the department had
     since renamed. Editing a second category also now clears the first
     category's field-validation errors before opening (`startEdit`).
   - **`adminHoursStore.ts`** test coverage and the new `sessionReset.test.ts`
     (2 cases) both exercise the real registry/reset functions, not a
     mock of them.

### Standing findings, re-verified against the current code rather than re-reported

- **AH2-2, AH2-3, AH2-4 (app-review, owner decisions pending) — all three
  still OPEN, unaffected by this pass's delta.** None of the six commits
  above touch `edit_own_entry`/`_apply_entry_edits`, `_cap_over_limit`'s
  `max_hours` falsy branch, or the Pending Review Approve-on-own-entry
  affordance — confirmed by file/line (`admin_hours_service.py` is
  byte-identical to pass 17; `PendingReviewTab.tsx`'s own approve button
  markup, as opposed to its reject-dialog state touched above, is
  unchanged). Recorded in `docs/KNOWN_LIMITATIONS.md` → "Admin Hours —
  Decisions From App Review B15 Pass 6"; not re-fixed here, re-verified
  only.
- All findings from passes 1–17 remain closed; nothing in this pass's
  delta touches any of them.
- **AH2-27/AH2-28/AH2-29 (app-review, newly flagged by the same B15 pass 7,
  not fixed) — not duplicated here, owner decision pending.** The
  historical import's no-ceiling-on-row-hours gap, an event-hour mapping's
  unchecked `event_type`/`custom_category`, and the admin-hours free-text
  fields' missing length limits are all recorded in
  `docs/KNOWN_LIMITATIONS.md` → "Admin Hours — Decisions From App Review
  B15 Pass 7" (2026-12-01), with the owner's decision still open. None of
  the six commits reviewed above fixes any of the three — confirmed by
  re-reading `EventHourMappingCreate`/`AdminHoursCategoryCreate`/the entry
  schemas, which carry no new length validators — so they are not
  re-reported as new findings of this pass, only cross-referenced.

### Route inventory, re-enumerated by AST (not trusted from pass 17's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
finds **30 routes**, matching pass 17 exactly — 0 added, 0 removed, despite
the +31 line delta (the new lines are two `log_audit_event` calls plus the
payload-dict refactor inside existing handlers, not new routes). Depends
re-counted by grep, not assumed: **17** carry
`Depends(require_permission("admin_hours.manage"))`; **13** carry
`Depends(get_current_user)` alone — 17 + 13 = 30, unchanged from pass 17.

### No new unclaimed cross-feature module found this pass

### Completion gate (pass 18)

| Check                                                                | Result                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, via `python3.13 -m`) | ✅ 0 violations                                                                      |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)             | ✅ 3678 files unchanged                                                              |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)          | ✅ clean                                                                             |
| `python3.13 scripts/validate_migrations.py --strict`                 | ✅ 857 revisions, single head `f4a8c2e6b9d1` (no migration needed — no model change) |
| `python3.13 scripts/generate_schema_docs.py --check`                 | ✅ up to date                                                                        |
| `python3.13 scripts/check_route_permissions.py --strict`             | ✅ 348 routes, 0 errors/warnings                                                     |
| `python3.13 scripts/check_endpoint_permissions.py --strict`          | ✅ 2397 documented handlers, 0 errors/warnings                                       |
| `pytest tests/ -q -k "admin_hours or compliance_officer"`            | ✅ 327 passed, 1 pre-existing environment-only skip (`py_vapid`)                     |
| `cd frontend && npm run typecheck`                                   | ✅ 0 errors                                                                          |
| `cd frontend && npm run lint`                                        | ✅ 0 errors/warnings (`--max-warnings 10`)                                           |
| `npx vitest run src/modules/admin-hours`                             | ✅ 143 passed (18 files) — up from pass 17's 136, matching the new test cases        |

This pass's only files are doc updates — no source-level change was made;
the real delta (App Review B15 pass 7, already landed and tested by that
rotation) was reviewed against this rotation's own seven-dimension lens,
not re-trusted from its writeup, and found sound.

Next: Feature 22 (Grants & fundraising).

---

## Pass 17 (2026-11-30) — 1 fixed (AH-19, LOW, unbounded bulk-approve request body); real backend delta from App Review B15's pass 6 (12 fixes, row locking, new audit events) traced safe; AH2-2/AH2-3/AH2-4 reconfirmed still open (cross-referenced, not re-derived)

**Watchdog pickup.** A fresh `gh api repos/thegspiro/the-logbook/pulls?state=open`
found two open PRs, #4785 (`claude/outreach-feedback-follow-up`) and #4783
(`ccr-e60b64b2-youth-firesetter-backend`) — neither with a
`claude/security-review-` head, so Step 0 found no in-flight review PR. PR
#4784 (Feature 20, Compliance, pass 17) had already merged
(`60820f32e1`, confirmed via `gh pr list`/the merge commit in `git log`), and
row 21 (Admin hours) was confirmed the next `⬜` by reading `PROGRESS.md`'s
rotation table directly on a freshly fetched `main`.

**Baseline `0dd346ebb1`** (PR #4696's merge, pass 16). `git diff --stat
0dd346ebb1..origin/main` across every file this feature declares in scope
(`endpoints/admin_hours.py`, `admin_hours_service.py`, `models/admin_hours.py`,
`schemas/admin_hours.py`, `utils/admin_hours_settings.py`,
`core/seed_admin_hours.py`, the `admin-hours` frontend module — this row's
`PROGRESS.md` scope cell was stale, listing only `admin_hours.py`; corrected
below) finds real movement for the first time since pass 15:
`endpoints/admin_hours.py` (+32/-0), `admin_hours_service.py` (+113/-38) and
seven frontend files (two of them new test files). `models/admin_hours.py`
and `schemas/admin_hours.py` are byte-identical to pass 16. `git log` shows
this is a single commit, `733590f1f7` ("app-review B15 pass 6 — clock-out,
overlaps, event credit and screens (12 fixed, 4 flagged)") — a different
rotation (Tier B app review, `docs/app-review/admin-hours.md`), not this
one's own prior pass.

### The backend delta, read against all seven checklist dimensions, not re-derived from the app-review writeup

`docs/app-review/admin-hours.md`'s own Pass 6 (2026-11-26, four days before
this pass) already names each fix, the reproduction that motivated it, and
its test. Re-read directly against the current code rather than trusted from
that doc, with this rotation's own seven-dimension lens:

1. **`_cap_over_limit`, shared by the stale-session sweep and a member's own
   clock-out** (`admin_hours_service.py:101-130`). Before this commit the
   cap applied only on the 30-minute sweep; a member who clocked out first
   kept the full uncapped duration and, on a no-approval category (most
   seeded ones), was auto-approved for it — a straightforward way to inflate
   credited administrative hours (which this feature's own docstring and
   `training_compliance.py`'s `admin_hours_profile()` feed directly into
   compliance standing, per (c) below). Now both call sites cap at the
   category's `max_hours_per_session`, mark the entry `PENDING`, and note it
   — the same outcome whichever reaches it first. No new client-trusted
   input: `max_hours` comes from the entry's own already-org-scoped
   `category_id` via `get_category(entry.category_id, entry.organization_id)`
   (`:429`), never from the request.
2. **Locking reads added to `clock_out` (`:405`), `force_clock_out` (`:625`),
   and reused by `close_stale_sessions` (`:1657`)** — Pitfall #27. Each now
   takes `.with_for_update()` **and** `.execution_options(populate_existing=True)`
   before reading an `ACTIVE` entry, closing the race the single-approval
   path (`approve_or_reject`, `:1191`) and `bulk_approve` (`:1411`) already
   locked against. Read directly, not assumed from the diff: all five
   methods that can transition an entry out of `ACTIVE`/`PENDING` now lock it
   first, and `populate_existing=True` on the two new sites means a lock
   acquired after another transaction committed re-reads the committed row
   rather than serving a stale ORM-identity-mapped copy — necessary for
   `_cap_over_limit`'s own correctness (it reads `entry.clock_in_at`/
   `entry.description` off the locked row before deciding).
3. **`_check_overlap` now treats an open session (`clock_out_at IS NULL`) as
   claiming everything from its `clock_in_at`** (`:1746-1759`, confirmed by
   direct read, not the diff's comment alone). Before, a member clocked in
   at 09:00 could manually log 10:00–11:00 and be credited that hour twice
   at clock-out. The query is still both `user_id`- and
   `organization_id`-scoped (verified at `:1745-1748`) — this is a
   correctness fix to which rows count as "existing", not a scoping change.
4. **`review_entry` and `bulk_approve_entries` now call `log_audit_event`**
   (`admin_hours.py:792-806`, `:859-871`) — AH2-11. Payload for both is ids
   and booleans/counts only (`entry_id`, `member_user_id`, `action`,
   `self_review`; `requested_entry_ids`, `approved_count`) — no description
   text, no rejection reason, no category name. Consistent with Pitfall #33
   ("an id rather than user-supplied text where the id is enough") and with
   this feature's own existing audit events (`entry_withdrawn`,
   `entries_bulk_closed`). **No finding** — this closes a real gap
   (resubmission clears `approved_by`/`rejection_reason`, so nothing
   previously recorded who decided a reviewed entry) without adding any new
   PII surface.
5. **`credit_event_attendance`'s stale-mapping cleanup now runs before the
   `if not mappings: return 0` early-out**, not after (`:2227-2253`). Before,
   an event re-typed to a type that maps to no admin-hours category at all
   returned early and left the stale entries under the old mapping standing
   — a correction from category A to "nothing" kept crediting A. Both the
   cleanup delete and the (now-later) early return still operate within the
   same already-org-scoped `organization_id`/`event_id` the caller passes;
   no new by-id query, no new client input.
6. **Export duration formatting**: `if entry.duration_minutes` → `if
entry.duration_minutes is not None`, so a genuine 0-minute entry (the same
   QR tag scanned twice) exports as `0`, not a blank cell a reader could take
   for missing data (`:1583`). Pure display/export formatting — still
   through `SafeCsvChunks`/`SafeCsvWriter` (Pitfall #15), unchanged.
7. **Log message**: `"Entry {} {}d by {}"` (grammatically broken for
   "reject" → "rejectd") → `"Entry {} reviewed ({}) by {}"` (`:1236`). Still
   one formatting pass, ids only — Pitfall #33 unaffected.

**(a) Self-review / separation of duties — re-verified, unchanged by this
delta.** `approve_or_reject` (`:1197-1216`) still refuses `action == "approve"`
where `entry.user_id == approver_id` unless the organization's own
`admin_hours.allow_self_approval` setting is on, via `assert_different_person`
— confirmed present at its current line, not assumed from app-review's
"Verified good" note. `bulk_approve` (`:1416-1428`) independently re-checks
the same setting per batch and **skips** (not approves) a self-owned entry
when it's off, leaving it `PENDING` for another approver — the comment at
`:1416-1421` names this explicitly as mirroring the single-entry control so
bulk approval cannot be used to self-credit at scale. Both paths are
unchanged by this pass's diff (neither function appears in the `git diff`
above); re-confirmed directly because (a) is this pass's own required
checklist item, not re-derived from the app-review doc's claim.

**(b) Org-scoping of client-supplied ids — re-verified on every touched
query.** `_cap_over_limit` takes no id of its own (operates on an
already-fetched, already-locked `AdminHoursEntry`); the four touched reads
(`clock_out`, `force_clock_out`, `close_stale_sessions`'s sweep query,
`_check_overlap`) all still filter `organization_id` at the same lines the
`.with_for_update()` was added to (checked above, not merely trusted). No new
by-id or by-FK parameter was introduced by this commit.

**(c) Admin-hours → Compliance boundary — re-verified, unchanged.**
`training_compliance.py`'s `admin_hours_profile()`/`get_requirement_progress`
call path (reviewed in full at pass 16) reads `AdminHoursEntry` rows this
service already wrote with `status == AdminHoursEntryStatus.APPROVED`
(confirmed: `get_user_hours_compliance`, unchanged by this diff, filters on
`APPROVED` only — `:2460` area, byte-identical to pass 16). The `_cap_over_limit`
fix changes **when** an over-limit session reaches `APPROVED` (it now goes
through `PENDING` review first, where before it could auto-approve
uncapped) — this _tightens_ what reaches Compliance, it does not loosen it;
the boundary itself (compliance reads only entries an officer approved) is
unchanged.

### New finding this pass

**AH-19 — LOW — `AdminHoursBulkApproveRequest.entry_ids` had no upper bound — ✅ FIXED**

`schemas/admin_hours.py:229` (before this pass)
`entry_ids: List[str] = Field(..., min_length=1)` — every sibling bulk-id
request schema in this codebase pairs `min_length=1` with a `max_length`
(`shift_completion.crew_member_ids` → 200, `nfc_tag.tag_ids` → 200,
`inventory_nfc.tag_ids`/`item_ids` → 200, `equipment_check.item_ids` → 250,
`minute.item_ids` → 100 — checked by grep across `backend/app/schemas/*.py`,
this was the only `min_length=1` list field with no matching `max_length`).
`AdminHoursService.bulk_approve` (`admin_hours_service.py:1350-`) processes
`entry_ids` in a sequential per-id loop, each iteration issuing a locking
`SELECT ... FOR UPDATE` (`:1404-1412`), and first locks every distinct
owning member's `User` row up front (`:1380-1392`) — so an
`admin_hours.manage` holder could submit an arbitrarily large id array in
one request/transaction and hold that many row locks (entry rows plus every
distinct member's `User` row) for the life of one transaction, a resource-
exhaustion/lock-contention vector against the checklist's §6 ("list endpoints
and exports are bounded"). This requires the `admin_hours.manage` permission
already, so it is an insider/misuse vector rather than an anonymous one — LOW,
not MEDIUM.

**Fix:** added `max_length=200` to the field, matching
`shift_completion.crew_member_ids`/`nfc_tag.tag_ids` exactly, and well above
anything the Pending Review screen's own selection UI can produce (it selects
within one `DEFAULT_PAGE_SIZE=25`-row page at a time; checked
`PendingReviewTab.tsx` — no call site sends more than a page's worth). No
behavior change for any real caller.

**Test:** `tests/test_admin_hours_endpoint_permission_scope.py::TestBulkApproveRequestIsBounded`
(3 cases — exactly 200 accepted, 201 rejected, empty list still rejected).
Confirmed the unfixed schema (`Field(..., min_length=1)` with no
`max_length`) accepts 201 ids by direct reproduction before writing the test
(Pitfall #37) — see the pass's own verification in the session transcript;
the test asserts against the _fixed_ schema and would have failed against
the prior one.

### Standing findings, re-verified against the current code rather than re-reported

- **AH2-2 (MEDIUM, app-review) — a member can stretch an auto-/force-closed
  entry and strip its note — still OPEN, confirmed still reproducible.**
  `edit_own_entry` (`admin_hours_service.py:1096-1124`) blocks only
  `entry_method == EVENT_ATTENDANCE` from being member-edited; a `QR_SCAN`/
  `NFC_TAP` entry that `_cap_over_limit` just sent to `PENDING` with an
  auto-closed note carries none of the special status or method the edit
  path checks for, so `_apply_entry_edits` (`:972-1026`) lets the member move
  `clock_out_at` up to the 24-hour manual-entry cap and blank the
  description, same as before this pass's fixes. This is an owner decision
  already recorded (`docs/KNOWN_LIMITATIONS.md` → "Admin Hours — Decisions
  From App Review B15 Pass 6" → AH2-2) and this pass's own fixes (above) do
  not touch it — not re-fixed here, re-verified only.
- **AH2-3 (MEDIUM, app-review) — a no-limit, no-approval category still
  approves a session of any length — still OPEN, unaffected by this pass.**
  `_cap_over_limit` returns `False` when `max_hours` is falsy (`:107-108`);
  a category with `max_hours_per_session = None` is unchanged. Recorded,
  owner decision pending.
- **AH2-4 (LOW, app-review) — Pending Review still offers Approve on one's
  own entries; bulk approval still skips them silently — still OPEN.**
  Confirmed in (a) above: the backend control (skip, not reject-the-batch)
  is unchanged; the UI affordance and the missing "N left for another
  approver" count in the bulk response are both still absent from this
  pass's diff. Not a bypass — re-verified the backend still enforces the
  control regardless of what the button offers.
- All findings from passes 1–16 remain closed; nothing in this pass's delta
  touches any of them.

### Route inventory, re-enumerated by AST (not trusted from pass 16's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
finds **30 routes**, matching pass 16 exactly — 0 added, 0 removed, despite
the +32 line delta (the new lines are two `log_audit_event` calls inside
existing handlers, not new routes). Depends extracted the same way, per
route: **17** carry `Depends(require_permission("admin_hours.manage"))`;
**13** carry `Depends(get_current_user)` alone; 17 + 13 = 30, no route with
zero auth dependency. Self-scoped routes among the 13
(`list_my_entries`/`edit_my_entry`/`withdraw_my_entry`/`get_active_session`/
`clock_in`/`clock_out`/`clock_out_by_category`/`create_manual_entry`) filter
on the caller's own `user_id` server-side, not merely the org; `get_summary`
and `get_user_hours_compliance` (both `get_current_user`-only, taking an
optional/path `user_id`) re-confirmed at their current lines
(`:1020-1022`, `:1208-1214`) to downgrade to the caller's own id unless the
caller holds `admin_hours.manage` or (for compliance) `compliance.view`,
checked through `user_has_permission()` rather than a literal-string scan —
unchanged since pass 12, re-read rather than assumed.

### The frontend delta, read in full

Five non-test files (plus two new test files, read only to confirm they
assert the stated behavior and nothing broader):

- **`PendingReviewTab.tsx`** — AH2-15: an officer's entry edit now sends
  `category_id` only when it differs from the category the entry had when
  Edit opened, matching the member's own edit form. No new request shape, no
  new client-trusted field — same `PATCH /entries/{entry_id}`,
  `admin_hours.manage`-gated route, unchanged server-side.
- **`AdminHoursPage.tsx`** — AH2-13 (compliance "met" now reads the server's
  own `status === 'compliant'` instead of re-deriving it from rounded
  display hours — a correctness fix in the direction CLAUDE.md Pitfall #29
  prescribes, not a new computation to audit), AH2-14 (a compliance period's
  display end is now `periodEnd - 1ms`, matching the server's own exclusive-
  bound semantics — display only, no new request), and AH2-17 (the elapsed-
  session timer now anchors to `Date.now()` minus a fetch-time offset rather
  than counting setInterval ticks, so a suspended phone catches up instead of
  under-counting — client-side display only; the server's own
  `elapsedMinutes` is still the base, so a skewed device clock cannot
  understate or overstate what the member sees relative to the server. Also
  listens for `visibilitychange` to recompute — no new permission, no new
  stored value, no new endpoint).
- **`adminHoursStore.ts`** — AH2-16: a failed clock-out now re-fetches
  `fetchActiveSession()` so a session already ended elsewhere (a force
  clock-out, the sweep, another device) clears the stuck clocked-in card
  instead of leaving every subsequent tap failing identically. Re-reads the
  caller's own already-gated `GET /active` route; no new network surface.

Swept all five for `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`,
`innerHTML`, a new bare `fetch(`/`axios` import, `localStorage`/
`sessionStorage`, and the banned `.toLocale*`/`date-fns` imports: zero hits.
The two new test files (`PendingReviewTab.edit.test.tsx`,
`AdminHoursPage.compliance.test.tsx`, `AdminHoursPage.elapsed.test.tsx` —
three, not two; corrected while reading) each assert the specific fixed
behavior and were not read as broader coverage of the module.

### A new unclaimed cross-feature module — unchanged position

Community Risk Reduction (flagged unclaimed by pass 16) was folded into row
29 (Reports & analytics)'s declared scope during Feature 29's own pass 17
(see `PROGRESS.md`'s rotation table and its "New modules" paragraph) —
resolved, not this pass's doing, noted only so this file doesn't re-flag it.

### Completion gate (pass 17)

| Check                                                                | Result                                                                                      |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pin)               | ✅ 0 violations (1 `PT011` introduced by this pass's own new test, fixed before this run)   |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pin)       | ✅ 3588 files unchanged                                                                     |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pin)    | ✅ clean                                                                                    |
| `python3 scripts/validate_migrations.py --strict`                    | ✅ 847 revisions, single head `7c3e9a51b2d4` (no migration needed — no model/column change) |
| `python3 scripts/generate_schema_docs.py --check`                    | ✅ up to date                                                                               |
| `python3 scripts/check_route_permissions.py --strict` (repo root)    | ✅ 345 routes, 0 errors/warnings                                                            |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root) | ✅ 2374 documented handlers, 0 errors/warnings                                              |
| `pytest tests/ -q -k "admin_hours"`                                  | ✅ 190 passed, 1 pre-existing environment-only skip (`py_vapid`)                            |
| `cd frontend && npm run typecheck`                                   | ✅ 0 errors                                                                                 |
| `cd frontend && npm run lint`                                        | ✅ 0 errors/warnings (`--max-warnings 10`)                                                  |
| `npx vitest run src/modules/admin-hours`                             | ✅ 136 passed (18 files) — matches app-review pass 6's own count                            |

This pass's only source-level change is AH-19 (the `max_length=200` schema
bound and its 3-case test). The real backend/frontend delta (app-review B15
pass 6, 12 fixes already landed and tested by that rotation) was reviewed —
against this rotation's own seven-dimension lens, not re-trusted from its
writeup — not written, here.

Next: Feature 22 (Grants & fundraising).

---

## Pass 16 (2026-11-25) — 0 fixed, 0 new findings; real delta (a CRR-activity credit path, a training-compliance profile-resolver swap, two UI-only frontend fixes) traced safe; a new unclaimed cross-feature module (Community Risk Reduction) found and recorded

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents` →
"No reachable agents"). PR [#4695](https://github.com/thegspiro/the-logbook/pull/4695)
(Feature 20, Compliance, pass 16) was fully green on every CI check (`CI
Success` passing on its current head, `mergeable_state` `clean`) with only
the same bot-quota-failure comments seen on every recent pass (Codex
"unable to review", Copilot "usage limits" — no actual findings), so this
watchdog merged it (squash commit `74f6fd0d7`) before starting this
feature. A fresh `list_pull_requests` (state `open`) found no
`claude/security-review-*` head, and row 21 was confirmed the next `⬜` row
directly against `PROGRESS.md`'s rotation table on a freshly pulled `main`.

**Baseline `fd8ba8c53`** (PR #4500's merge, pass 15). `git diff --stat
fd8ba8c53..origin/main` across every file this feature declares in scope
(`endpoints/admin_hours.py`, `admin_hours_service.py`, `models/admin_hours.py`,
`schemas/admin_hours.py`, `utils/admin_hours_settings.py`,
`core/seed_admin_hours.py`, the `admin-hours` frontend module) finds real
movement in two backend files and two frontend files. The endpoint and
schema files are byte-identical to pass 15 — no new route, no new
permission string, no column change to anything this feature owns.

### The service/model delta, read in full

1. **A new credited-hours source: Community Risk Reduction (CRR) activity
   logging.** `models/admin_hours.py` gains
   `AdminHoursEntryMethod.CRR_ACTIVITY` (`:44`) and a nullable
   `source_crr_activity_id` FK to `crr_activities.id`
   (`ondelete="SET NULL"`, `nullable=True` — CLAUDE.md Pitfall #2 satisfied;
   `:186-192`), plus a matching index. Migration
   `20261122_1613_5c2e8a417d90_crr_activities_and_grants.py` adds the column
   nullable with no backfill needed (purely additive) and documents the
   decision in its own docstring.

   The writer is `CrrActivityService._credit_hours`
   (`app/services/crr_activity_service.py:453-485`), called from `create`
   (`:420-431`) only when the activity has members and no linked event
   (an activity tied to an outreach event credits nothing — its attendance
   already does, per the module's own docstring). Traced end-to-end:
   - **Every client-supplied member id is validated in-org and active**
     before any `AdminHoursEntry` is created: `_members`
     (`crr_activity_service.py:315-334`) runs
     `select(User.id).where(User.organization_id == org_id, User.id.in_(...),
User.status.in_(ACTIVE_ACCOUNT_STATUSES))` and raises `ValueError` if
     any requested id doesn't come back — CLAUDE.md Pitfall #14c (validate a
     client-supplied FK in-org before persisting it) and Pitfall #32 (gate on
     "current member", not a bare `== ACTIVE` literal) both satisfied.
   - **The credited category is resolved org-scoped.** `_categories`
     (`:434-451`) either looks up the activity type's own
     `AdminHoursCategory` filtered `AdminHoursCategory.organization_id ==
org_id` and `is_active`, or falls back to
     `AdminHoursService.get_mappings_for_event(org_id, "public_education",
None)` — the same org-scoped mapping apparatus nights already use
     (verified good at pass 15). No client-supplied category id reaches a
     write.
   - **`AdminHoursEntry.organization_id`, `user_id` and `category_id` are
     all set from already-validated, org-scoped values** — `org_id` is the
     caller's own organization, never client-supplied; `user_id` comes from
     the validated `members` dict; `category_id` comes from the org-scoped
     `_categories` result.
   - **Deletion is symmetric and narrowly scoped.** `delete`
     (`:568-584`) removes only `AdminHoursEntry` rows filtered
     `organization_id == org_id`, `source_crr_activity_id == activity.id`
     **and** `entry_method == CRR_ACTIVITY` — an entry an officer has since
     re-entered by hand (a different `entry_method`) survives, matching the
     rule event-attendance crediting already follows. `update`
     (`:487-566`) does not allow changing the type, event, timing or who
     carried it out once recorded — the docstring states this is because
     Admin Hours were already credited from those fields; changing them
     requires deleting and re-recording, which re-runs the same validated
     credit path rather than mutating an already-credited entry in place.

   **No finding** — verified good, not merely read. This is a second writer
   into this feature's own table in as many passes (apparatus-night credits
   at pass 15, CRR activities here); both follow the same org-scoping and
   FK-validation discipline.

2. **`get_requirement_progress`'s profile resolution now calls the shared
   `admin_hours_profile()`** (`app/services/training_compliance.py:2290-2306`,
   new this pass, exported from Feature 20's own pass-16 work — see
   `CMP-20-compliance.md`) instead of this file's own local
   filter/priority-sort of `config.profiles`. `admin_hours_profile` and the
   `matching_profiles`/`ordered_profiles` it calls are pure functions over
   already-loaded arguments — no query of their own — so org-scoping is
   entirely a property of the caller, confirmed unchanged at the call site
   (`admin_hours_service.py:2360-2383`): `user` is loaded
   `.where(UserModel.id == user_id, UserModel.organization_id ==
organization_id)` and `config` is loaded
   `.where(ComplianceConfig.organization_id == organization_id)` — both
   already present and already reviewed at prior passes (the surrounding
   comment at `:2350-2358` already documents exactly this org-scoping
   concern for a non-admin caller passing another org's `user_id`, and
   predates this pass). Behaviorally this prefers the profile that grades
   the member's training when it sets admin-hours requirements, falling
   back to the old priority-order rule only when it doesn't (owner decision
   2026-11-23, Feature 20's own) — a correctness/consistency fix already
   proven correct in the feature that owns the shared rule (Pitfall #29),
   recorded here because it is this feature's own call site. **No finding.**

### The frontend delta, read in full

Two files, both pure UI: `CategoriesTab.tsx` (a header row that wraps
instead of overflowing on narrow widths, and an inactive-category badge's
text colour moved from `red-800`/`red-400` to `red-900`/`red-300` — an
AA/AAA contrast correction in the same family as CLAUDE.md's 2026-09-07
sweep) and `AdminHoursManagePage.tsx` (an `aria-label`/`role="group"` and a
comment on the existing `hscroll` tab strip, no new element, no new
behavior). Neither touches a network call, a stored value, or an existing
banned pattern. Zero new API calls; swept for every standing banned pattern
(`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, `innerHTML`,
a bare `fetch(`, `.toLocale*`/`date-fns`) with zero hits. Neither file nor
any other file under `modules/admin-hours/` references CRR — the new
credit path is entirely backend-side; a CRR-credited entry displays through
this module's existing entry list/CSV export unchanged, which the pass-15
Source-column mapping (`admin_hours_imported`/`label_for`, confirmed
present and unchanged this pass) already labels by `entry_method`.

### A new unclaimed cross-feature module, read only at its admin-hours-touching slice

Community Risk Reduction (`app/api/v1/endpoints/crr.py`, 622 L, gated
`events.manage`/`crr.record`; `app/services/crr_activity_service.py`,
649 L; `app/services/crr_catalogue_service.py`; `models/crr.py`,
`schemas/crr.py`; migration `20261122_1613_5c2e8a417d90`, "Add the CRR
catalogue, the bundled ZIP lookup and the GeoNames credit") landed
(commit `43c12880d`, 2026-11-22) with no feature row covering it — logging
outreach activities (resident contacts, public-education events, home
inspections) with their own catalogue of activity types, measures and
tags, resident-detail fields encrypted at rest and gated behind
`crr.view_contact`, ZIP-code-to-place lookup, and a sizeable frontend
footprint (`pages/crr/`, `pages/community-engagement/`, an
`events-settings` catalogue editor). This is the same situation Apparatus
Events was in at pass 15 (now resolved — folded into Feature 13 at pass 24) and Historical Data Import was in at pass 14 (resolved into Feature
27 at pass 13): a substantial new surface with no rotation row, found
because it happens to write into this feature's own table.

Only the slice touching `AdminHoursEntry`/`AdminHoursCategory` was traced
(above, no finding). The module as a whole — resident-detail access
control, the retention/clearing job, the ZIP lookup's input handling, the
catalogue CRUD, org-scoping of every by-id route — has **not** had a
seven-dimension pass and should not be read as cleared. Its permission
prefix (`events.manage`/`crr.record`) and its dependency on `Event`
(activities may be recorded against an outreach event) both point to
Feature 16 (Events & requests) as the natural home, the same way Apparatus
Events' and Historical Data Import's own permission prefixes pointed them
to their homes. A note was added to `PROGRESS.md`'s "New modules with no
rotation row yet" paragraph; a future pass should fold it into row 16's
declared scope rather than leaving it to be rediscovered. The stale
Apparatus-Events note in that same paragraph (superseded by row 13 already
showing `apparatus_events.py` ✅ at pass 24) was removed in the same edit.

### Route inventory, re-enumerated by AST (not trusted from pass 15's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
(not a text grep) finds **30 routes**, byte-identical to pass 15 — matching
the zero-diff confirmed above, but re-run rather than assumed. Depends
extracted the same way, per route: **17** carry
`Depends(require_permission("admin_hours.manage"))`; **13** carry
`Depends(get_current_user)` alone; 17 + 13 = 30, no route with zero auth
dependency.

### Standing findings

No open or flagged finding carries forward from passes 1–15 — all were
already closed (by fix or owner decision) as of pass 15, and nothing in
this pass's delta (the CRR credit path, the profile-resolver swap, the two
frontend fixes) touches any of them. `KNOWN_LIMITATIONS.md`'s two
admin-hours rows were re-read and still match the current code exactly —
no edit needed.

### Completion gate (pass 16)

| Check                                                             | Result                                                    |
| ----------------------------------------------------------------- | --------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pin)            | ✅ 0 violations                                           |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pin)    | ✅ 3541 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pin) | ✅ clean                                                  |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ 844 revisions, single head `e9cf8ab7e4e4`              |
| `python3 scripts/generate_schema_docs.py --check`                 | ✅ up to date (no model/schema change owned by this pass) |
| `pytest tests/ -q -k "admin_hours or crr"`                        | ✅ 258 passed, 1 pre-existing environment-only skip       |
| `python3 scripts/check_route_permissions.py --strict` (repo root) | ✅ 344 routes, 0 errors/warnings                          |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors                                               |
| `cd frontend && npm run lint`                                     | ✅ 0 errors/warnings (`--max-warnings 10`)                |
| `npx vitest run src/modules/admin-hours`                          | ✅ 131 passed (15 files, up from pass 15)                 |

No admin-hours backend route, schema, or permission changed this pass — the
real delta (the CRR credit path and the profile-resolver swap) was reviewed,
not written, here. This pass's own contribution is the trace above, the
route re-enumeration, and recording the new unclaimed CRR module.

Next: Feature 22 (Grants & fundraising).

---

## Pass 15 (2026-11-21) — 0 fixed, 0 new findings; real backend delta (an apparatus-night category override, a CSV Source column, a shared profile tie-break) traced safe; a new unclaimed cross-feature module (Apparatus Events) found and recorded

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
remained unreachable. PR [#4497](https://github.com/thegspiro/the-logbook/pull/4497)
(Feature 20, Compliance, pass 15) had already merged
(`38b98147014b7a06b85ec456e47c55db90bf080c`); a fresh `list_pull_requests`
(state `open`) found no `claude/security-review-*` head. Row 21 (Admin
hours) was confirmed the next `⬜` by reading `PROGRESS.md`'s rotation
table directly on a freshly fetched `main`. The stale **Open PR** row
(still naming #4497) was cleared in the same working tree, per Step 0.

**Baseline `9eac8df98`** (PR #4224's merge, pass 14). `git diff --stat
9eac8df98..origin/main` across every file this feature declares in scope
(`endpoints/admin_hours.py`, `admin_hours_service.py`, `models/admin_hours.py`,
`schemas/admin_hours.py`, `utils/admin_hours_settings.py`,
`core/seed_admin_hours.py`, the `admin-hours` frontend module) finds real
movement for the first time since pass 11: `admin_hours_service.py`
(+99/-8) and eleven frontend files (601 insertions, 224 deletions). The
endpoint, schema and model files are byte-identical to pass 14 — no new
route, no new permission string, no column change.

### The service delta, read in full

Three independent additions, each read against all seven dimensions:

1. **An apparatus night can credit its own category instead of its event
   type's mapping.** New `AdminHoursService._active_mappings` (a shared
   `Select` builder, extracted so `get_mappings_for_event` and the new
   `mapped_event_types` cannot drift apart from each other — the comment
   names this explicitly) and `crew_hour_category_overrides(organization_id,
event_ids)` (`:2087-2111`), which joins `EventApparatusPlan` to
   `AdminHoursCategory` filtering **both** `EventApparatusPlan.organization_id
== str(organization_id)` **and** `AdminHoursCategory.organization_id ==
str(organization_id)` — so even an `event_id` from another org (none is
   ever passed one; every call site threads `current_user.organization_id`
   or an already-org-scoped `organization_id` parameter) would simply match
   no row rather than leak one, the filter being on the query itself and not
   merely on trusting the caller. `credit_event_attendance` (`:2154-2163`)
   now looks this up before falling back to `get_mappings_for_event`, and
   uses it exclusively when present (an `if/else`, never both) — matching the
   new model docstring's own invariant in `apparatus_event.py`
   (`EventApparatusPlan.admin_hours_category_id`: "replaces the event-type
   mapping... never credited _as well_, which would pay a crew twice"). The
   category id itself is set only through `apparatus_event_service.py`'s
   `_assert_category`, which calls the shared `assert_in_org` helper
   (CLAUDE.md Pitfall #14c) before every template/plan write — read directly
   at `apparatus_event_service.py:158-168`, `:269`, `:1319` — so a
   client-supplied category id cannot be stored in another org's name
   (XC-1). The two outside callers of the new method
   (`event_service.py:1150-1225`, the events list annotation and the
   single-event detail estimate) both pass `organization_id` from the
   authenticated caller and a list of event ids already drawn from an
   org-scoped query; and the query's own double org filter makes that a
   defense-in-depth property rather than the only one. **No finding** —
   verified good, not merely read.
2. **CSV exports gain a "Source" column** (`"Imported"` vs. `"The Logbook"`),
   appended last so a sheet reading columns by position keeps working.
   `label_for(admin_hours_imported(entry.entry_method))`
   (`app/services/import_provenance.py`) is a pure lookup against the
   entry's own already-loaded `entry_method` enum value — no query, no user
   text, nothing that touches `SafeCsvWriter`'s formula-injection escaping
   (Pitfall #15; the two static labels can never start with `=`/`+`/`-`/`@`).
   This is a cross-cutting owner decision (2026-11-16, per the module's own
   docstring) applied here, not an admin-hours-specific design; both
   `stream_entries_csv` (the streaming export, Pitfall #16/AH-16's fix) and
   `export_entries_csv` (the string-returning wrapper, confirmed still a thin
   `collect_csv(stream_entries_csv(...))` join) pick it up from one
   definition. **No finding.**
3. **The admin-hours profile grading's priority tie-break now calls the
   shared `ordered_profiles()`** (`app/utils/compliance_profiles.py`) instead
   of a local `applicable_profiles.sort(key=lambda p: p.priority or 0,
reverse=True)`. This is Pitfall #29's "one definition" rule applied
   retroactively: the old local sort broke priority ties by whatever order
   the query returned them in, which could silently disagree with
   Compliance's own profile-selection rule (`CMP-20`'s pass 15,
   already-reviewed "equal priorities go to the older profile"). Not a
   security finding — a correctness/consistency fix already proven correct
   in the feature that owns the shared rule — recorded because it is this
   feature's own file.

### A new unclaimed cross-feature module, read only at its admin-hours-touching slice

`apparatus_event_service.py` (1,578 L) and `apparatus_events.py` (876 L,
**20 routes**, all gated `require_permission("apparatus_events.manage")` or
the OR-gate `("apparatus_events.signup", "apparatus_events.manage")`; none
of the two permission strings appears in any `DEFAULT_POSITIONS` seed —
checked by grep, zero hits), plus `models/apparatus_event.py` and
`schemas/apparatus_event.py`, are new since this feature's pass-14 baseline
(`git log --diff-filter=A` dates the model to commit `a80760942`, "Add
apparatus events backend", not a rotation commit) and have **no rotation
row** — the same situation Historical Data Import was in at pass 14. A full
seven-dimension pass over the whole module is out of scope here and not
attempted; what was traced, because it is a second writer/reader of this
feature's `AdminHoursCategory` table (beyond the `EventApparatusPlan`
join covered above):

- `GET /apparatus-events/options` (`apparatus_events.py:327-338`,
  `apparatus_events.manage`) returns the org's active `AdminHoursCategory`
  rows for the template editor's picker, filtered
  `AdminHoursCategory.organization_id == str(organization_id)` with
  `organization_id` taken from `current_user.organization_id` — never
  client-supplied (`apparatus_event_service.py:1136-1164`). The same method
  also calls `AdminHoursService(self.db).mapped_event_types(organization_id)`
  (the new `_active_mappings`-backed query above), with the identical
  org-scoped argument.
- Template/plan creation and update (`_assert_category`, above) validate
  the client-supplied `admin_hours_category_id` in-org before every write.

No finding in this slice. The module as a whole (seat assignment, EVOC
checks, signup, finalization, its own abuse-resistance and data-exposure
posture) has not been given a seven-dimension pass and should not be read
as cleared. A note recording it as unclaimed was added to `PROGRESS.md`'s
"New modules with no rotation row yet" paragraph, suggesting Feature 13
(Apparatus & NFC) as the natural home — its permission prefix
(`apparatus_events`) and its dependency on the `Apparatus`/EVOC model are
both that feature's own domain, the same way Historical Data Import's
`integrations` permission prefix pointed it to Feature 27.

### The frontend delta, read in full

Eleven files, all adopting the shared `FormField` / `mapServerFieldErrors`
pattern (CLAUDE.md's "Forms — Save With an Error" owner rule, already
reviewed where the shared utility itself was introduced) on three forms —
`CategoryForm.tsx`/`CategoriesTab.tsx` (new category, edit category),
`MyEntryEditForm.tsx` (a member's own pending-entry edit) and
`AdminHoursPage.tsx` (the manual-entry form) — plus two files
(`AdminHoursPage.tsx`, `SummaryTab.tsx`) swapping `green-700`/`amber-700`
text for `green-900`/`amber-900` (an AA/AAA contrast correction in the same
family as CLAUDE.md's 2026-09-07 sweep, not introduced by this pass's own
diff but confirmed present).

- **No new request path, no new client-trusted field.** Each 422-mapping
  addition reads `err.response.data.detail` (already the shape
  `safe_error_detail`/FastAPI's validation handler produces) and places the
  message next to its field; nothing constructs a request from
  error-response content, and nothing bypasses the existing
  `createApiClient()`/CSRF-interceptor axios instance.
- **The category tab's "save the rest, flag the refused field" path**
  (`CategoriesTab.tsx`'s `handleUpdate`) removes only the server-refused
  keys from the update payload and resubmits the remainder through the same
  `updateCategory` store action — still `PATCH
/admin-hours/categories/{id}`, still `admin_hours.manage`-gated, still
  `apply_updates`-backed server-side (confirmed above: the endpoint/schema
  files are byte-identical to pass 14). No new endpoint, no new permission,
  no path to write a field the server has already refused.
- Swept all eleven files for `window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, `innerHTML`, a new bare `fetch(`/`axios`
  import, `localStorage`/`sessionStorage`, and the banned
  `.toLocale*`/`date-fns` imports: zero hits.
- The one shared-utility file touched outside this feature's own module,
  `frontend/src/utils/serverFieldErrors.ts` (+8/-0, a Pydantic
  `ge`/`gt`/`le`/`lt` message-wording improvement), belongs to Feature 34
  (Frontend shared, still ⬜) and was read only to confirm it is a pure
  string-formatting addition with no new network call or stored value.

### Route inventory, re-enumerated by AST (not trusted from pass 14's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
(not a text grep) finds **30 routes**, byte-identical to pass 14 — matching
the zero-diff confirmed above, but re-run rather than assumed. Depends
extracted the same way, per route: **17** carry
`Depends(require_permission("admin_hours.manage"))`; **13** carry
`Depends(get_current_user)` alone; 17 + 13 = 30, no route with zero auth
dependency. Full per-route table matches pass 14's and is not repeated
here.

### Standing findings

No open or flagged finding carries forward from passes 1–14 — all were
already closed (by fix or owner decision) as of pass 14, and nothing in
this pass's delta (the crew-category override, the CSV Source column, the
shared tie-break, and the eleven frontend form-error files) touches any of
them. `KNOWN_LIMITATIONS.md`'s two admin-hours rows were re-read and still
match the current code exactly — no edit needed.

### Completion gate (pass 15)

| Check                                                             | Result                                              |
| ----------------------------------------------------------------- | --------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pin)            | ✅ 0 violations                                     |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pin)    | ✅ 3374 files unchanged                             |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pin) | ✅ clean                                            |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ 804 revisions, single head `3daf47506e9e`        |
| `python3 scripts/generate_schema_docs.py --check`                 | ✅ up to date (no model/schema change this pass)    |
| `pytest tests/ -q -k "admin_hours"`                               | ✅ 176 passed, 1 pre-existing environment-only skip |
| `python3 scripts/check_route_permissions.py --strict` (repo root) | ✅ 329 routes, 0 errors/warnings                    |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors                                         |
| `cd frontend && npm run lint`                                     | ✅ 0 errors/warnings (`--max-warnings 10`)          |
| `npx vitest run src/modules/admin-hours`                          | ✅ all passing                                      |

No admin-hours backend route, schema, model, or permission changed this
pass — the real delta (three service-level additions and eleven frontend
form-error files) all pre-date this pass and were reviewed, not written,
here. This pass's own contribution is the trace above, the route
re-enumeration, and recording the new unclaimed Apparatus Events module.

Next: Feature 22 (Grants & fundraising).

---

## Pass 14 (2026-11-10) — 0 fixed, 0 new findings; one new external writer of this feature's table (Historical Data Import) traced safe

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remained unreachable (`ListAgents` →
"No reachable agents"). PR #4218 (Feature 20, Compliance, pass 14) had
already merged (`20e0a953d` → `2775b491a`). A fresh `list_pull_requests`
(state `open`) found 0 PRs with a `claude/security-review-*` head. Row 21
(Admin hours) was confirmed the next `⬜` by reading `PROGRESS.md`'s
rotation table directly on a freshly pulled `main`.

**Baseline `d4a510b60`** (PR #3955's merge, pass 13). `git diff --stat
d4a510b60..origin/main` across every file this feature declares in scope
(`endpoints/admin_hours.py`, `admin_hours_service.py`, `models/admin_hours.py`,
`schemas/admin_hours.py`, `utils/admin_hours_settings.py`,
`core/seed_admin_hours.py`, the `admin-hours` frontend module) finds real
movement for the first time since pass 10: `models/admin_hours.py` (+4/-0)
and six frontend files (`AllEntriesTab.tsx`, `AdminHoursClockInPage.tsx` +
its new test file, `AdminHoursManagePage.tsx`, `AdminHoursQRCodePage.tsx`).
`endpoints/admin_hours.py` and `admin_hours_service.py` themselves are
byte-identical to pass 13.

### The model delta, read in full

`models/admin_hours.py:35-39` adds one new member to the
`AdminHoursEntryMethod` str-Enum, `IMPORT = "import"`, with a comment
explaining the reason (telling an entry a historical-data import wrote
apart from one a member typed or scanned). The column is a native MySQL
`Enum` (`sqlalchemy.Enum`, not a plain string), so adding a Python-side
value with no corresponding `ALTER` would be a real production hazard
(CLAUDE.md Pitfall #35's exact failure shape: fine against CI's empty
database, a `1265`-class rejection against the first row a department's
install tries to write). It isn't one here: migration
`20261104_0521_34f113ec86e3_historical_import_admin_hours.py` widens the
native enum (`op.alter_column(..., type_=sa.Enum(*_NEW, ...))`) guarded by
`_has_table(ENTRIES)` (Pitfall #26 — `admin_hours_entries` is one of the
tables `create_all` can build, so CI's empty-database run must not be the
only environment this is proven against), with a downgrade that first
rewrites any `'import'` row to `'manual'` before narrowing the enum back,
so the narrowing `ALTER` cannot fail on a row the upgrade itself created.
Read directly, not taken from the docstring. Confirmed single Alembic head
below.

### The new writer, read because it targets this feature's model, not because it is this feature's file

The enum value exists for one caller:
`HistoricalImportService.commit_admin`
(`app/services/historical_import_service.py:837-937`), reached from `POST
/api/v1/integrations/historical-imports/{import_id}/admin/commit`
(`app/api/v1/endpoints/historical_import.py:407-433`). This whole module
(`historical_import.py`, `historical_import_service.py`,
`historical_staffing_{engine,commit,service}.py`,
`models/historical_import.py`, `schemas/historical_import.py` — 5,454
lines across 7 files, none of it existing as of pass 13's baseline) is new
and is **not yet claimed by any rotation row** — see the note added to the
rotation table's unclaimed-modules paragraph below. A full seven-dimension
pass over all of it is out of scope for this feature and is not attempted
here. What was traced, because it writes directly into
`admin_hours_entries`:

- **Auth/permission.** Every route in `historical_import.py`, including
  `commit_admin_hours`, is gated
  `Depends(require_permission("integrations.historical_import"))`
  (checked by the same AST walk used on `admin_hours.py` below, extended to
  this file: 31 `@router.*`-decorated routes, 0 missing the permission
  dependency). The file's own module docstring states no default role
  holds this permission; only an explicitly-granted System Owner does.
- **Tenant isolation (XC-3).** `commit_admin_hours` passes
  `str(current_user.organization_id)` — never a client-supplied value — as
  `organization_id` into `service.commit_admin`, which calls
  `self.get(organization_id, import_id, for_update=True)`
  (`historical_import_service.py:225-239`), itself filtering
  `HistoricalImport.organization_id == str(organization_id)` alongside the
  id, and raising a 404-mapped `HistoricalImportNotFound` on a miss — a
  cross-org `import_id` cannot be addressed. Every `AdminHoursEntry` built
  in the commit loop takes `organization_id=org_id` from that already-org-
  scoped `record`, never from request input.
- **Tenant isolation (XC-1, client-influenced FK).** The category id each
  entry is stamped with comes from `record.admin_settings`, which
  `update_admin_settings` (`:686-725`, same file) only ever writes after
  checking every category id against `category_ids = {c.id for c in await
self.admin_categories(record.organization_id)}` — an org-scoped read — so
  a category belonging to another organization can never be saved into the
  mapping `commit_admin` later reads.
  `update_admin_settings` is reached only through `PUT
.../admin-settings`, gated by the same permission, with `org` again taken
  from `current_user.organization_id`.
- **Member identity.** `user_by_key` is built by `_settle_members`
  (`:1718-1749`), which resolves through
  `shift_imports.create_former_members`/`member_directory` — the same,
  already-reviewed member-resolution path the shift-history import uses —
  scoped to `record.organization_id` throughout; not re-derived from
  scratch here, but the call site passes no id that didn't originate from
  the org-scoped `record`.
- **Idempotency / abuse resistance.** `_flush_ledgered` catches
  `IntegrityError` and raises a 409-mapped `HistoricalImportNotReady`
  rather than silently dropping or duplicating rows; a per-source-row
  `ImportedSourceRecord` is written beside each `AdminHoursEntry`
  (`record_kind="admin_hours_entry"`), and `imported_source_ids` (called
  from `_admin_plan`) is read before committing to skip rows already
  imported — a second `commit_admin` call does not duplicate entries. Not
  independently re-verified against two real concurrent requests this
  pass (out of this feature's file scope); recorded as read, not as
  "tested."

No finding in the admin-hours-touching slice: the one new enum value has
a correctly-guarded migration, and the one new writer of
`AdminHoursEntry` is both permission-gated to System Owner only and
org-scoped on every parameter that reaches the insert. The module as a
whole — its CSV/upload handling, its training and staffing commit paths,
its own abuse-resistance and data-exposure posture — has not been given a
seven-dimension pass and should not be read as cleared; it needs its own
rotation row (see the PROGRESS.md note below) rather than being
re-discovered piecemeal the way `evaluations.py`/`history.py`/
`member_supervisors.py` were by SEC-00.

### The frontend delta, read in full

- **`AdminHoursClockInPage.tsx`** (+69/-2, plus a new 117-line test file)
  — W70-5: when a member opens a category's clock-in page while already
  clocked into a _different_ category (one session per member, enforced
  server-side), the page now names that other session and offers its own
  Clock Out button, rather than only showing a rejected-clock-in error.
  `handleClockOutOther` calls the existing, already-reviewed
  `adminHoursClockService.clockOut(otherSession.id)` — the same call the
  normal clock-out button makes — and the backend `clock_out` method
  (`admin_hours_service.py:346-389`) filters
  `AdminHoursEntry.user_id == user_id` **and**
  `AdminHoursEntry.organization_id == organization_id` **and**
  `status == ACTIVE`, so a session id from a `getActiveSession()` response
  cannot be used to close anyone else's session even if read from the
  client. No new endpoint, no new permission, no new client-trusted field.
  Clock-in stays disabled (`disabled={processing ||
Boolean(otherSession)}`) until the other session is closed — a client-
  side convenience; the server's own one-session invariant is what
  actually enforces it.
- **`AllEntriesTab.tsx`** — adds `rwd-table`/`data-label` attributes
  (CLAUDE.md's responsive-table utility) and wraps the method cell in a
  `min-w-0` div. Layout only; no cell's data source changed.
- **`AdminHoursManagePage.tsx`** — swaps a hand-rolled `<h1>`/`<p>` header
  for the shared `AdminPageHeader` component. No request, no permission,
  no new element with a handler.
- **`AdminHoursQRCodePage.tsx`** — two link-label wording changes
  ("Admin Hours Management" → "Admin Hours"). Text only.

Swept all four non-test files for `window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML`, `innerHTML`, a new `fetch(`/`axios` import,
`localStorage`/`sessionStorage`, and the banned `.toLocale*`/`date-fns`
imports: zero hits. `entryMethodLabel()`'s fallback
(`method.replace(/_/g, ' ')` for anything not in
`ADMIN_HOURS_ENTRY_METHOD_LABELS`) means an unmapped method still renders
readably; checked anyway and `import: 'Imported'` is already present in
`constants/enums.ts`'s label map and in the `AdminHoursEntryMethod` value
union — not left to the fallback.

### Route inventory, re-enumerated by AST (not trusted from pass 13's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
finds **30 routes**, byte-identical to pass 13. Depends extracted the same
way, per route (also by AST, not by eye): **17** carry
`Depends(require_permission("admin_hours.manage"))`; **13** carry
`Depends(get_current_user)` alone; 17 + 13 = 30, no route with zero auth
dependency. Full per-route table matches pass 13's and is not repeated
here.

### Standing findings

No open or flagged finding carries forward from passes 1–13 — all were
already closed (by fix or owner decision) as of pass 13, and nothing in
this pass's delta touches any of them. `KNOWN_LIMITATIONS.md`'s two
admin-hours rows were re-read and still match the current code exactly —
no edit needed.

### A new unclaimed module recorded, not reviewed in full here

`historical_import.py` and its five sibling service/model/schema files
(see above) exist in the tree with no rotation row. A note was added to
`docs/security-review/PROGRESS.md`'s "New modules with no rotation row
yet" paragraph so a future pass folds it in (its permission string and
URL prefix both read `integrations`, so Feature 27, Integrations, is the
natural owner) rather than it being rediscovered the way `evaluations.py`
was.

### Completion gate (pass 14)

| Check                                                             | Result                                              |
| ----------------------------------------------------------------- | --------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pin)            | ✅ 0 violations                                     |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pin)    | ✅ 3086 files unchanged                             |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, CI's pin) | ✅ clean                                            |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ 755 revisions, single head `67ad01c43434`        |
| `python3 scripts/generate_schema_docs.py --check`                 | ✅ up to date                                       |
| `python3.13 -m pytest tests/ -q -k "admin_hours"`                 | ✅ 174 passed, 1 pre-existing environment-only skip |
| `python3 scripts/check_route_permissions.py --strict` (repo root) | ✅ 305 routes, 0 errors/warnings                    |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors                                         |
| `cd frontend && npm run lint`                                     | ✅ 0 errors/warnings (`--max-warnings 10`)          |
| `npx vitest run src/modules/admin-hours`                          | ✅ 128 passed (15 files)                            |

No admin-hours source file changed this pass — the real delta (a model
enum value with its own migration, and four cosmetic/UX frontend files)
pre-dates this pass and was reviewed, not written, here. This pass's own
contribution is the trace above, the route re-enumeration, and recording
the new unclaimed `historical_import` module so it is not lost.

Next: Feature 22 (Grants & fundraising).

---

## Pass 13 (2026-11-02) — 0 fixed, 0 new findings; feature remains at zero open findings

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents` returned no
reachable agents). `gh api search/issues -f q='repo:thegspiro/the-logbook
is:pr is:open head:claude/security-review'` returned 0 results — PR #3940
(Feature 20, Compliance, pass 13) had just merged (`275f6b02` → `dffccc891`).
Row 21 (Admin hours) was the first `⬜` in `PROGRESS.md`'s table.

**Baseline `06da5fc4a`** (pass 12's merge, PR #3846). Per-file `git log
06da5fc4a..origin/main` across every file this feature declares in scope
(`endpoints/admin_hours.py`, `admin_hours_service.py`, `models/admin_hours.py`,
`schemas/admin_hours.py`, `utils/admin_hours_settings.py`,
`core/seed_admin_hours.py`, the `admin-hours` frontend module) finds exactly
two commits (`cf8fdae30`, a repo-wide page-header layout fix; `7f0ef2c1d`,
DASH-37's dashboard-tile deep links), touching three frontend files.
`git diff --stat` confirms **zero** diff in all six backend files —
byte-identical to pass 12's merge.

### The frontend delta, read in full

`AdminHoursManagePage.tsx` now reads `?status=pending` from the URL
(`useSearchParams`) to open directly on the Pending Review tab — the
destination for the operations dashboard's "Admin hours" tile
(`dashboard.py:960`, `href="/admin-hours/manage?status=pending"`, part of
DASH-37's unrelated fix making 13 dashboard tiles land on a filtered view
instead of an unfiltered page). `selectTab` writes the param back
(`replace: true`) when Pending Review is chosen and clears it on any other
tab, so a refresh keeps the tab and leaving Pending Review doesn't leave a
stale filter contradicting the UI.

No finding: the param only chooses which **already-fetched-the-same-way** tab
renders first — it does not change what `PendingReviewTab` requests, and
`/admin-hours/manage` is still gated end to end by
`<ProtectedRoute requiredPermission="admin_hours.manage">`
(`modules/admin-hours/routes.tsx:54`), confirmed unchanged by the zero-diff
above, so the new query param cannot be used to reach the manage page's data
without that permission — a browser visiting the URL unauthenticated or
without the grant is redirected before `AdminHoursManagePage` ever reads
`searchParams`. `AdminHoursPage.tsx`'s change is the same repo-wide
`page-header`/`page-header-title` CSS-class swap as `cf8fdae30` — layout only,
no new element, no new handler. Swept both files for
`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, `innerHTML`, a
new `fetch(`/`axios` import, `localStorage`/`sessionStorage`, and the banned
`.toLocale*`/`date-fns` imports: zero hits. The paired new test file
(`AdminHoursManagePage.test.tsx`, 3 cases) asserts the tab opens on Pending
Review only for `status=pending`, defaults to Categories otherwise, and drops
the param when another tab is chosen — read and consistent with the diff.

### The new dashboard reader of this feature's table, read because it touches this feature's model

`dashboard.py`'s two admin-hours queries DASH-37 and an earlier pass added
(the "Pending approvals" tile's count/oldest-age and the admin summary's
`pending_admin_approvals`/`recent_admin_hours`) both filter
`AdminHoursEntry.organization_id == org_id` — verified by direct read at
`dashboard.py:944` and `:1359-1371`, `org_id` resolved from the authenticated
caller, never client-supplied. Not this feature's fix to make (Feature 29,
Reports & analytics, still ⬜), reviewed only because it is a reader of this
feature's model; no finding.

### Route inventory, re-enumerated by AST (not trusted from pass 12's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
finds **30 routes**, byte-identical to pass 12 (confirmed by the zero-diff
above, not independently meaningful, but re-run rather than assumed). Depends
extracted the same way: **17** carry
`Depends(require_permission("admin_hours.manage"))`; **13** carry
`Depends(get_current_user)` alone; 17 + 13 = 30, no route with zero auth
dependency.

### Standing findings

No open or flagged finding carries forward from passes 1–12 — all were
already closed (by fix or owner decision) as of pass 12, and nothing in this
pass's delta (a dashboard deep-link param and a repo-wide layout-class swap)
touches any of them. `KNOWN_LIMITATIONS.md`'s admin-hours rows (including the
one at line 7313 documenting this exact `?status=pending` deep link) were
re-read and still match the current code exactly — no edit needed.

### Completion gate (pass 13)

| Check                                                                | Result                                                            |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                        | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/`                                 | ✅ unchanged (no backend file touched)                            |
| `isort --check-only app/ tests/ alembic/`                            | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                    | ✅ single head, no backend change                                 |
| `python3.13 -m pytest tests/ -q -k "admin_hours"`                    | ✅ passed, no regression (no backend file touched)                |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root) | ✅ 0 errors, 0 warnings                                           |
| `cd frontend && npm run typecheck`                                   | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                        | ✅ 0 errors, 0 warnings                                           |
| `npx vitest run src/modules/admin-hours`                             | ✅ all passing, including the new `AdminHoursManagePage.test.tsx` |

No source file changed this pass — the delta reviewed above (DASH-37's
dashboard link, the repo-wide layout fix, and the new dashboard reader) all
pre-date this pass and were reviewed, not written, here. This pass's only
change is this findings file and the tracker.

Next: Feature 22 (Grants & fundraising).

---

## Pass 12 (2026-10-30) — 0 fixed by the rotation's own scope, 1 fixed-and-tested doc-staleness item (AH2-2), 0 new findings

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (confirmed via
`ListAgents`). `search_pull_requests` (`is:pr is:open head:claude/security-review-`)
returned 0 results — PR #3845 (Feature 20, Compliance, pass 12) had just
merged (`c9d8be24`). Row 21 (Admin hours) was the first `⬜` in `PROGRESS.md`'s
table.

**Baseline `03729af8`** (pass 11's merge, PR #3764). Per-file `git log
03729af8..HEAD` across every file this feature declares in scope
(`endpoints/admin_hours.py`, `admin_hours_service.py`, `models/admin_hours.py`,
`schemas/admin_hours.py`, `utils/admin_hours_settings.py`,
`core/seed_admin_hours.py`, the `admin-hours` frontend module) finds exactly
one commit, `f2ea7ba5` (a repo-wide layout-shift sweep), touching two frontend
files. `git diff --stat` confirms **zero** diff in all six backend files —
byte-identical to pass 11's merge.

### The frontend delta, read in full

`AdminHoursPage.tsx` gains a `useFirstLoadHold` hold on the clocked-in card
(drawn only while a session is open, ~150-230px above the rest of the page)
so the rest of the page doesn't visibly jump once the active-session check
answers — a Cumulative-Layout-Shift fix, not a behavior change. While held,
everything after the page header is `invisible` (never `hidden`), capped at
one second and first-load only; invisible content cannot be clicked, so this
cannot hide an affordance behind a tap that does nothing. No new request, no
change to which data is fetched, no change to any `onClick`/form handler.
Swept the diff for `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`,
`innerHTML`, a new `fetch(`/`axios` import, `localStorage`/`sessionStorage`,
and the banned `.toLocale*`/`date-fns` imports: zero hits. The paired test
file only adds coverage for the new hold state.

### A new external caller of `AdminHoursEntry`, read because it touches this feature's model

`public_stats_service.py` is new (149 lines, `git diff --stat
03729af8..HEAD -- backend/app/` shows it `+149`/`-0`) and reads
`AdminHoursEntry` to compute `total_volunteer_hours` for
`GET /api/public/v1/organization/stats` (`api/public/portal.py:428`). Not
this feature's fix to make — it belongs to Feature 03 (Public surface &
webhooks), already ✅ — but reviewed in full since it is a new reader of this
feature's table:

- **Org scoping.** `volunteer_hours_ytd(db, organization, ...)` takes
  `organization: Organization`, resolved by the caller from
  `api_key.organization_id` (the authenticated public-portal API key's own
  org — never a client-supplied id; `portal.py:396-399`), and every sub-query
  (`AdminHoursEntry.organization_id`, `TrainingRecord.organization_id`,
  `Shift.organization_id` via join, `Event.organization_id` via join) filters
  on `str(organization.id)` consistently. The one correlated `EXISTS`
  subquery (`counted_as_admin_hours`, avoiding double-counting an event
  check-in that also produced an admin-hours entry) carries no org filter of
  its own, but it is bound by `source_rsvp_id == EventRSVP.id` to rows the
  outer, already org-filtered `EventRSVP`/`Event` join has already selected —
  it narrows an org-scoped result set, it does not widen it.
- **Data exposure.** The published figure is a single rounded integer
  (whole hours this calendar year), not a row list — no member name, no entry
  description, no category. It is also gated by the endpoint's existing
  `filter_data_by_whitelist(...)` (`portal.py:437`), so it reaches an
  anonymous caller only if the organization opted the `stats` object in at
  all; this function being newly non-null does not change who can ask.
- **Abuse resistance.** One aggregate query per call (no N+1); the endpoint's
  own docstring states a 100 requests/hour per-API-key rate limit, enforced
  inside `authenticate_api_key` ahead of this call — unchanged by this
  addition.
- **Date handling.** Uses `scheduling_timezone(organization)` /
  `year_to_date()` to bound "this calendar year" in the department's own
  zone rather than the server's, consistent with CLAUDE.md's "a derived date
  is a value" rule — not a finding, recorded because it's exactly the shape
  pass 6's own AH fix (`resolve_org_today`) established for this feature.

No finding. Verified good, not merely read.

### Route inventory, re-enumerated by AST (not trusted from pass 11's count)

A Python `ast` walk over every `@router.*` decorator in `admin_hours.py`
finds **30 routes**, byte-identical to pass 11 (confirmed by the zero-diff
above, not independently meaningful, but re-run rather than assumed). Depends
extracted the same way, per route: **17** carry
`Depends(require_permission("admin_hours.manage"))`; **13** carry
`Depends(get_current_user)` alone; 17 + 13 = 30, no route with zero auth
dependency. Full per-route table matches pass 11's and is not repeated here.

### A stale finding found while reading prior art (Step 2), not this feature's own diff

`docs/app-review/admin-hours.md` (Tier B, a different rotation) pass 2
(2026-08-08) flagged **LOW**: the `start_date`/`end_date` query params on
`list_my_entries`, `list_all_entries`, `export_entries` and `get_summary`
were `datetime.fromisoformat`-parsed with no `try`/`except`, so a malformed
value reached the client as an unhandled `500` instead of a `400`. That
doc's pass 5 (2026-10-20) revisited the module for an unrelated fix and
re-listed this item as "unchanged" — but the fix had already landed three
days earlier (`1b3ca32f` et al., 2026-10-17): `admin_hours.py:58-72` now
defines `_parse_optional_date`, which every one of the four named endpoints
calls, and which wraps `datetime.fromisoformat` in `try`/`except ValueError`
and raises `HTTPException(400, ...)` — read directly at its current lines,
not inferred from a commit message. The fix shipped with no guard test of
its own.

**AH2-2 — LOW — stale "still open" doc note on an already-fixed 500→400 gap — ✅ FIXED (doc) + test added this pass**

Disposition: the code was already correct; this pass (1) corrected
`docs/app-review/admin-hours.md`'s pass-2 entry to say so, citing the fix's
location and date, and (2) added the regression coverage that landed commit
never shipped — `TestParseOptionalDate` in
`tests/test_admin_hours_endpoint_permission_scope.py` (3 tests: missing
value → `None`, valid ISO string parses, malformed string → `HTTPException`
with `status_code == 400`, not an unhandled `ValueError`/500). Confirmed the
malformed-input case would raise an uncaught `ValueError` without the
wrapper (`datetime.fromisoformat("not-a-date")` raises directly — verified
in isolation, not assumed), so the new test is not vacuous. This is a
documentation correction with test backfill, not a behavior change — no
endpoint, schema, or permission touched.

### Standing findings

No open or flagged finding carries forward from passes 1–11 — all were
already closed (by fix or owner decision) as of pass 11, and nothing in this
pass's delta (a frontend layout-shift hold, a new out-of-scope public-stats
reader, and the doc correction above) touches any of them.
`KNOWN_LIMITATIONS.md`'s two admin-hours rows were re-read and still match
the current code exactly — no edit needed.

### Completion gate (pass 12)

| Check                                                                | Result                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pin)               | ✅ 0 violations                                                            |
| `black --check app/ tests/ alembic/` (black 26.10.1)                 | ✅ 2743 files unchanged (after formatting the new test, below)             |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2)              | ✅ clean                                                                   |
| `python3 scripts/validate_migrations.py --strict`                    | ✅ 678 revisions, single head `f90b1124e6f4`                               |
| `python3.13 -m pytest tests/ -q -k "admin_hours"`                    | ✅ 174 passed (171 pre-existing + 3 new), 1 pre-existing skip (`py_vapid`) |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root) | ✅ 280 routes, 0 errors, 0 warnings                                        |
| `cd frontend && npm run typecheck`                                   | ✅ 0 errors                                                                |
| `cd frontend && npm run lint`                                        | ✅ 0 errors, 0 warnings (`--max-warnings 10`)                              |
| `npx vitest run src/modules/admin-hours`                             | ✅ 122/122 (13 files)                                                      |

`black --check` initially flagged the new test file (one reformat needed,
caught before commit); `black` (no `--check`) was run once and the recheck
above is clean. No backend route, schema, model, or permission changed —
the only source-level change this pass made is the 31-line regression test
above; the frontend delta (`f2ea7ba5`) and the new `public_stats_service.py`
reader both pre-date this pass and were reviewed, not written, here.

Next: Feature 22 (Grants & fundraising).

---

## Pass 11 (2026-10-27) — 0 fixed, 0 new findings; feature remains at zero open findings

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (confirmed via
`ListAgents`, no reachable agents). `search_pull_requests`
(`is:pr is:open head:claude/security-review-`) returned 0 results — PR #3761
(Feature 20, Compliance, pass 11) had just merged. Rotation row 21 (Admin
hours) was the first `⬜` in `PROGRESS.md`'s table.

**Baseline `39043668`** (pass 10's merge, PR #3632, docs-only). Per-file
`git log 39043668..HEAD` across every file this feature declares in scope
(`endpoints/admin_hours.py`, `admin_hours_service.py`, `models/admin_hours.py`,
`schemas/admin_hours.py`, `utils/admin_hours_settings.py`,
`core/seed_admin_hours.py`, the `admin-hours` frontend module) finds exactly
two commits, both workflow-review W79 (a phone-layout pass):
`git diff --stat` confirms **zero** diff in all six backend files — they are
byte-identical to pass 10's merge — and four frontend files changed
(`CategoriesTab.tsx`, `PendingReviewTab.tsx`, `SummaryTab.tsx`,
`AdminHoursClockInPage.tsx`).

### The frontend delta, read in full

All four changes are phone-layout/touch-target fixes, not behavior changes:

- **`CategoriesTab.tsx`** — `grid gap-4` → `grid grid-cols-1 gap-4`. The
  category list's details row doesn't wrap, so an implicit single-column
  grid wasn't actually constrained to one column on a narrow viewport
  (comment cites W79-2: "made the page 929px wide on a phone"). No data or
  request path touched.
- **`PendingReviewTab.tsx`** — three containers gain `flex-wrap`/`gap-2` so the
  action row drops under the entry instead of widening the page (W79-3); the
  reject-reason `<input>` switches a hand-rolled class string to the shared
  `form-input` utility (CLAUDE.md Pitfall #17 — this is a net improvement,
  not a regression); the Cancel button gains an explicit `type="button"`
  (prevents an accidental form submit if this ever sits inside a `<form>`)
  and a `touch:min-h-11` 44px target. No change to which entries render, who
  can reject, or what reason text is sent — the input's `value`/`onChange`
  wiring and the reject handler are untouched.
- **`SummaryTab.tsx`**, **`AdminHoursClockInPage.tsx`** — `touch:min-h-11` /
  `inline-flex items-center` added to four existing navigation links/buttons.
  Purely a touch-target-size and layout change; `onClick`/`to` targets
  unchanged.

Swept all four files for `window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML`, `innerHTML`, a bare `fetch(`/`axios` import,
`localStorage`/`sessionStorage`, and the banned `.toLocale*`/`date-fns`
imports: zero hits. None of these files touch an API call, a permission
check, or org/user scoping.

### Other movement checked and found out of scope

- **A new migration touches `admin_hours` only by name, not by table.**
  `git diff --stat 39043668..HEAD -- backend/alembic/versions/` shows 14 new
  migration files; grepping all of them (case-insensitive) for
  `admin_hours`/`AdminHours`/`event_hour_mapping` found one hit:
  `20261023_1916_a8c3b50b6d9b_nfc_card_taps_and_auto_suspend.py:142`, which
  only re-declares the pre-existing `NfcCheckInTarget` MySQL enum
  (`"shift", "event", "admin_hours"`) as part of an unrelated `NfcCardTap`
  table creation (Feature 13's own scope). Confirmed by `grep` for
  `admin_hours_categories`/`admin_hours_entries`/`event_hour_mapping` against
  that file: zero matches — no admin-hours table is created, altered, or
  backfilled.
- **`nfc_tag_service.py`'s one changed line is a re-indent, not a logic
  change.** `git diff` shows `_check_in_admin_hours(organization_id, user,
target_id, direction)` moved from a bare `if/elif` chain into an `else`
  branch (Feature 13's tap-logging refactor, `NfcCardTap`); the call's
  arguments are byte-identical before and after. No admin-hours behavior
  changed.
- `reports_service.py`, `reports.py`, `training_session_service.py`,
  `event_service.py`, `dashboard.py`, `compliance_officer_service.py`,
  `compliance_config_service.py`, `data_export_service.py`, `onboarding.py`,
  `security_middleware.py`, `permissions.py`, `scheduled_tasks.py`,
  `org_template_registry.py`, `saved_report_schedule.py` — grepped for
  added/removed `admin_hours`/`AdminHours` content (via `git diff`, not a
  context-insensitive grep): zero hits in any of them.

### Route inventory, re-enumerated by AST (not trusted from pass 10's count)

A Python `ast` walk over every `@router.*` decorator in
`admin_hours.py` (not a text grep) finds **30 routes**, matching pass 10.
**17** carry `Depends(require_permission("admin_hours.manage"))`; **13**
carry `Depends(get_current_user)` alone (17 + 13 = 30 — pass 10's doc said
"18 … 12", which the AST walk here does not reproduce; the discrepancy is in
that prior pass's prose, not in the code, since this pass's own count sums
correctly and every route still carries one dependency or the other). Every
one of the 13 self-scoped routes was re-read at its current lines and still
either filters the caller's own id or constrains an otherwise-public endpoint
to org-wide reference data read via `current_user.organization_id`:

- `GET /summary` (`admin_hours.py:965-998`) and
  `GET /compliance/{user_id}` (`admin_hours.py:1160-1201`) still route the
  non-admin fallback through `user_has_permission(current_user,
"admin_hours.manage")` (the latter also accepts `compliance.view`) rather
  than a hand-rolled permission scan — the AH-17 fix, re-verified at its
  current lines, unchanged since pass 6.
- The other 11 (`list_categories`, `get_qr_data`, `clock_in`, `clock_out`,
  `clock_out_by_category`, `get_active_session`, `create_manual_entry`,
  `list_my_entries`, `edit_my_entry`, `withdraw_my_entry`,
  `list_event_hour_mappings`) are unchanged since pass 9's own full
  enumeration and were not re-derived line by line this pass, since the
  backend file is confirmed byte-identical to pass 10's baseline above.

### Standing findings

No open or flagged finding carries forward. Every item in passes 1–10 — AH-1
through AH-18, AH21-1 through AH21-4, the per-org self-approval toggle, and
the resync-growth re-queue — was already closed (by fix or by owner decision)
as of pass 10, and nothing in this window's delta (cosmetic frontend layout
only) touches any of the code those findings were about. `KNOWN_LIMITATIONS.md`'s
two admin-hours rows were re-read and still match the current code exactly —
no edit needed.

### Completion gate (pass 11)

| Check                                                             | Result                                                                                                                                                                                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pin)            | ✅ 0 violations                                                                                                                                                                           |
| `black --check app/ tests/ alembic/` (black 26.10.1)              | ✅ 2695 files unchanged                                                                                                                                                                   |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2)           | ✅ clean                                                                                                                                                                                  |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ 663 revisions, single head `c616fa1bd492`                                                                                                                                              |
| `python3.13 -m pytest tests/ -q -k "admin_hours"`                 | ✅ 171 passed, 1 pre-existing skip (`py_vapid`/pywebpush optional dep)                                                                                                                    |
| `python3 scripts/check_route_permissions.py --strict` (repo root) | ✅ 279 routes, 0 errors, 0 warnings                                                                                                                                                       |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors (after `npm ci` from the repo root — sandbox's `node_modules` predated the `@simplewebauthn/browser`/`webauthn` passkeys dependency pair; environment fix, not a code defect) |
| `cd frontend && npm run lint`                                     | ✅ 0 errors, 0 warnings (`--max-warnings 10`)                                                                                                                                             |
| `npx vitest run src/modules/admin-hours`                          | ✅ 121/121 (13 files)                                                                                                                                                                     |

No backend or frontend source file was modified by this pass itself — the
only real delta in this window (W79's four frontend files) is cosmetic phone
layout, already reviewed above and introducing no security-relevant change.
This pass's own contribution is re-enumerating the route inventory by AST,
confirming the backend is byte-identical to pass 10, and verifying the
`admin_hours` name's two outside hits (a migration, a service re-indent)
belong to Feature 13 and touch nothing in this feature's scope.

Next: Feature 22 (Grants & fundraising).

---

## Pass 10 (2026-10-24) — 0 fixed by this pass, 0 new findings; AH-18 (pass 9's one open finding) is now fixed

**Watchdog pickup for the security-review rotation** (`/loop 30m
/security-review`): no open PR's head branch starts with
`claude/security-review-` (`list_pull_requests`, 0 results after PR #3631,
Feature 20 Compliance pass 10, was merged by this same watchdog run), and
the dedicated loop session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not
reachable (`ListAgents`). Rotation row 21 (Admin hours) was confirmed the
next `⬜` by reading `PROGRESS.md`'s table directly on a freshly fetched
`main`.

**Baseline `4a1eeed4`** (pass 9's merge, PR #3451). `git diff --stat` across
every file this feature declares in scope (`endpoints/admin_hours.py`,
`admin_hours_service.py`, `schemas/admin_hours.py`,
`utils/admin_hours_settings.py`, `core/seed_admin_hours.py`, the
`admin-hours` frontend module) shows movement in two backend files and
eleven frontend files — `endpoints/admin_hours.py` itself is untouched, so
the route surface is unchanged from pass 9 (re-enumerated by AST walk:
still 30/30, same permission strings).

- **`admin_hours_service.py` — AH-18 (pass 9's one open finding) is fixed,
  by commit `9789684f` (merged via PR #3464, a dedicated security-sweep
  branch, not this rotation).** Pass 9 flagged `_assert_name_free` as a
  read-then-write race: two officers adding the same category name at once
  could both read "free" and both insert. The fix is exactly CLAUDE.md
  Pitfall #27's two-part pattern — `select(Organization.id).where(...).with_for_update()`
  to lock the contended parent row first, then the name check itself
  rewritten as a `.with_for_update()` locking read (necessary because under
  REPEATABLE READ a plain `SELECT` answers from the transaction's first
  snapshot, which predates the lock). Read the full diff: the lock is taken
  before the check in both the create and rename paths, nothing else in
  this file locks category rows, and no code holding this lock waits on
  one, so there is no lock-order inversion introduced.
  **Guard test:** `tests/test_admin_hours_category_names.py`'s
  `TestTheNameCheckSerializesConcurrentWrites` spies on the exact SQL
  `db_session.execute` emits (compiled for MySQL) and asserts the
  `organizations ... FOR UPDATE` lock statement's index precedes the
  `admin_hours_categories ... FOR UPDATE` check statement's index, for both
  `create_category` and `update_category`; a third test asserts
  deactivating a category takes no lock at all. This proves the mechanism
  (lock-then-locking-read, in order) rather than asserting a race actually
  interleaved — the test's own docstring says why a real two-connection
  race can't be driven inside one rolled-back test transaction. Ran it
  directly: 3/3 pass. AH-18 moves to ✅ FIXED below.
- **`schemas/admin_hours.py` — app-review finding B15 fixed, by commit
  `1f02bcd5` (merged via PR #3477, an app-review branch, not this
  rotation).** `EventHourMappingUpdate.percentage`/`.is_active` previously
  read an explicit JSON `null` the same as an omitted key, so a client
  clearing either field on `PUT /admin-hours/event-mappings/{id}` got a 200
  that silently changed nothing (CLAUDE.md Pitfall #1's "omit vs. explicit
  null" rule, violated in the omit direction). A `field_validator` on both
  fields now raises on an explicit `None`, and does **not** fire for an
  omitted key (the fix's own commit message records this was verified
  rather than assumed — a `Field(None, ...)` default does not re-run
  validators against values pydantic itself supplies). The endpoint still
  maps the resulting `ValidationError` to FastAPI's normal 422, and the
  underlying `apply_updates` write path is untouched. Not itself a security
  finding (data-integrity/correctness, dimension 7), but it is this
  feature's scope, so it is recorded here rather than silently inherited.
  New integration test file
  `test_admin_hours_update_endpoints_integration.py` (263 lines) exercises
  it against a real database — not re-run in full this pass since it's
  pre-existing coverage of an already-landed fix, but included in the
  `-k admin_hours` run below (170/170 pass, no new failures).
- **Frontend (eleven files) — cosmetic only.** The repo-wide AAA→AA contrast
  sweep (`text-*-600`/`text-*-700` → `-700`/`-800` pairings) and a layout
  wrap fix on `CategoriesTab.tsx` (`min-w-0`/`flex-wrap` so a long category
  name no longer pushes its action icons off-card on a narrow phone), an
  `aria`/`title` alt-text addition to the clock-in QR code's `<QRCodeSVG>`,
  and `adminHoursCategoryService.list()` gaining an optional second
  `config` parameter so `CheckInStationPage.tsx` (one of the six genuine
  consumers AH21-2 found) can pass an `AbortSignal` for cancellation on
  unmount — it still calls `createApiClient()`'s shared instance, so CSRF
  and auth are unaffected. Swept all eleven changed files for
  `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`,
  `innerHTML`, a bare `fetch(`/`axios` import, `localStorage`/
  `sessionStorage`, and the banned `.toLocale*`/`date-fns` imports: zero
  hits.

### Findings

**AH-18 — ✅ FIXED (confirmed this pass; fix itself landed in PR #3464, before this pass began)** — see above.

No new findings. Every standing item from passes 1–9 (the per-org SoD
toggle, the resync-growth re-queue, AH-16, CRON2-31-13) was already closed
by the owner decision recorded under pass 5/8; nothing in this window's
delta touches any of them.

### Re-verification (read at current lines)

- **Route inventory, enumerated by AST: 30 routes, 30 authenticated, unchanged
  from pass 9.** `endpoints/admin_hours.py` has no diff since pass 9's
  baseline, so the permission strings (18 routes `require_permission("admin_hours.manage")`,
  12 self/org-scoped on `get_current_user` alone) are unchanged by
  construction, not merely re-asserted.
- **`check_route_permissions.py --strict`:** 273 routes repo-wide, 0 errors,
  0 warnings — same count as pass 9's `AH` section, confirming no route
  drift from any other feature's PR in this window either.

### Completion gate (pass 10)

| Check                                                                                                                                                                                               | Result                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `flake8 app/api/v1/endpoints/admin_hours.py app/services/admin_hours_service.py app/schemas/admin_hours.py app/utils/admin_hours_settings.py app/core/seed_admin_hours.py` (flake8 7.4.1, CI's pin) | ✅ 0 violations                                           |
| `black --check` (same files; black 26.10.1)                                                                                                                                                         | ✅ 3 files unchanged                                      |
| `isort --check-only` (same files; isort 9.0.2)                                                                                                                                                      | ✅ clean                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                   | ✅ 649 revisions, single head `a0195b397bf3`              |
| `pytest tests/ -q -k "admin_hours"`                                                                                                                                                                 | ✅ 170 passed, 1 pre-existing skip (`py_vapid`/pywebpush) |
| `check_route_permissions.py --strict`                                                                                                                                                               | ✅ 273 routes, 0 errors, 0 warnings                       |

No backend or frontend source file was modified by this pass itself — every
change in this window's delta was already landed, correctly, by two other
branches before this pass began; this pass's own contribution is verifying
each against current code (including running AH-18's guard test directly)
rather than trusting the commit message, and recording AH-18's closure here.
`npm run typecheck`/`npm run lint` were not run: no frontend file in this
window's delta needed re-verification beyond the source read above (cosmetic
contrast/layout/alt-text changes, already covered by the repo-wide sweeps'
own completion gates when they landed), and this PR's own diff touches only
this markdown file and `docs/security-review/PROGRESS.md`.

Next: Feature 22 (Grants & fundraising).

---

## Pass 9 (2026-10-20) — 0 fixed, 1 new LOW flagged; one non-rotation commit (`1ae0d0ac`, W70) reviewed in full

**Pickup.** `list_pull_requests` (state open) returned 0 PRs, so this was a
review iteration, not a tend. PR #3449 (Feature 20, Compliance, pass 9) had
merged, docs-only, so there was nothing to record. Row 21 was the first `⬜`.

**Delta since pass 8** (baseline `f698cdc2`). `git diff --stat f698cdc2 HEAD`
over the feature's scope files is not empty: one commit, `1ae0d0ac`
(workflow-review W70), touched `admin_hours_service.py` (+36) and eleven
frontend files. Nothing else under `endpoints/admin_hours.py`, `schemas/`,
`models/`, `utils/admin_hours_settings.py` or `core/seed_admin_hours.py` moved.

### `1ae0d0ac` reviewed against all seven dimensions

- **Backend (`admin_hours_service.py:136-162`, `:170`, `:202-209`).** New
  `_assert_name_free` refuses a second active category of the same name. The
  query filters `AdminHoursCategory.organization_id == organization_id`, binds
  the name as a parameter (`func.lower(func.trim(...)) == name.strip().lower()`),
  and `exclude_id` is the already-org-scoped `category.id` fetched by
  `update_category`, so there is no cross-tenant read and no injection.
  Both endpoints map the new `ValueError` to 400 through `safe_error_detail`
  (`admin_hours.py:123-124`, `:161-162`), not 500. The message echoes only the
  caller's own input back to them in a JSON body. Both routes keep
  `require_permission("admin_hours.manage")`. `update_category` still writes
  through `apply_updates(..., skip={"organization_id", "id"})`.
- **Frontend.** Eleven files: labels, aria names, status wording and a retired
  marker in a filter. A scan of the non-test diff for `dangerouslySetInnerHTML`,
  `innerHTML`, `localStorage`, `sessionStorage`, `fetch(`, `axios`, `window.`,
  `href=` and `eval(` found nothing. No new request is issued.
- **Tests.** `tests/test_admin_hours_category_names.py` is marked `integration`
  (Pitfall #30b) and passes (8).

### Findings

**AH-18 — LOW — the duplicate-name check is a read-then-write with no lock — 🚩 FLAGGED**

`_assert_name_free` reads, then the caller inserts or renames
(`admin_hours_service.py:136-162`, called from `:170` and `:202`). Two
officers submitting the same new name at the same moment both read zero rows
and both insert, so two active categories share a name, which is the state W70
set out to prevent. There is no unique constraint to backstop it, and one is
not possible as written because the rule is case-insensitive and ignores
inactive rows.

Impact is cosmetic and bounded: it needs `admin_hours.manage`, and no
tenancy, money or access decision depends on the name. Closing it would mean
locking the organization row for the duration of a category write, which is a
behavior and lock-order change in a file that already has a documented lock
protocol, so it is flagged rather than applied.

### Re-verification (read at current lines)

- **Route inventory, enumerated by AST: 30 routes, 30 authenticated.** 18 carry
  `require_permission("admin_hours.manage")`; 12 carry `get_current_user`
  only. Each of those 12 is either self-scoped by a `current_user.id` filter
  (`/clock-in`, `/clock-out*`, `/active`, `/entries/my*`, `POST /entries`) or
  reads org-wide reference data filtered on `current_user.organization_id`
  (`/categories`, `/event-mappings`, `/categories/{id}/qr-data`).
- **Client-supplied user ids.** `GET /summary` (`admin_hours.py:965`) and
  `GET /compliance/{user_id}` (`admin_hours.py:1160`) replace the supplied id
  with `current_user.id` unless `user_has_permission()` grants
  `admin_hours.manage` (or `compliance.view` for the latter).
- **Org scoping in the service.** An AST pass over the current
  `admin_hours_service.py` found 46 `select()` statements; 11 have no literal
  `organization_id`, and each was read. Seven take the filter from
  `base_where` / `base_filter` built from `AdminHoursEntry.organization_id`
  (`:681`, `:699`, `:757`, `:779`, `:1192`, `:1207`, `:1221`). Three lock a
  `User.id` row for Pitfall #27 using the caller's own id or an id read back
  from an org-filtered entry query (`:296`, `:621`, `:1308`). One is the
  deliberate all-tenant scheduled sweep, scoped by parameter when the manual
  endpoint calls it (`auto_close_stale_sessions`, called with
  `current_user.organization_id` at `admin_hours.py:947`).
- **Shared files that moved in the window**, each read: `security_middleware.py`
  (`9a23c165`) added two finance export paths and left
  `/api/v1/admin-hours/entries/export` listed; `scheduled_tasks.py` edits left
  `run_admin_hours_auto_close` (`:7089`) calling the sweep with no org, as
  intended; `apiCache.ts` gained `/maintenance` and `/ical-feed` and still
  lists `/admin-hours/` in `UNCACHEABLE_PREFIXES` (`:95`).

### Completion gate (pass 9)

Docs-only diff, so only the checks that can observe it were run:

| Check                                                                                                     | Result                                                                        |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `pytest -k "admin_hours or org_scoping_ratchet or like_escaping or csv_writer_sweep or capacity_locking"` | 240 passed, 1 skipped (`py_vapid`, an optional dependency not installed here) |
| `pytest tests/test_admin_hours_category_names.py`                                                         | 8 passed                                                                      |
| `python3 scripts/validate_migrations.py --strict`                                                         | VALIDATION PASSED                                                             |
| `flake8` / `black` / `isort` / `tsc` / `npm run lint`                                                     | not run: no Python or TypeScript file is in this diff                         |

---

## Pass 8 (2026-10-16) — 0 fixed by this pass, 0 new findings; the feature's last open finding (AH-16) and a related scheduled-task gap (CRON2-31-13) are both now resolved

**Watchdog pickup.** `search_pull_requests` (`is:open head:claude/security-review-`)
returned 0 results at pickup time — the open PR was #3330 (Feature 20,
Compliance, pass 8), merged immediately before this pass started
(`5fabde43`). Row 20 was already ✅; row 21 (Admin hours) was the first `⬜`.

**Not a zero-delta pass.** Pass 7 merged as `727a13e9a` (PR #2978,
2026-10-07). Per-file `git log 727a13e9a..HEAD` against the five declared
backend files finds six non-merge commits (confirmed full-depth history
first: the starting clone was shallow, `git fetch --unshallow` brought in
the rest, and `git merge-base --is-ancestor 727a13e9a HEAD` then reported
`yes`):

- **`e3f236d8b`** (2026-10-11) — **AH-16, this feature's one standing bug-class
  finding since pass 2, is now ✅ FIXED.** Not a rotation commit — a
  cross-cutting owner decision ("stream all three sibling exports — no row
  cap, bounded memory") that also touched the storefront and training
  exports. Verified directly rather than taken from the commit message:
  `export_entries` (`admin_hours.py:909-926`) now hands `StreamingResponse`
  the async generator from `AdminHoursService.stream_entries_csv`, which
  still filters `AdminHoursEntry.organization_id == organization_id`
  (`admin_hours_service.py:1398`, the caller-supplied, non-overridable
  `current_user.organization_id` — no new by-id or client-suppliable
  parameter) and still writes through `SafeCsvChunks` — a drained
  `SafeCsvWriter`, so the formula-injection neutralization Pitfall #15
  requires is unchanged. Memory is now bounded by
  `app/utils/streamed_query.iter_row_batches` (a `db.stream(...
execution_options(yield_per=500))` cursor, read 500 rows at a time) rather
  than one `result.all()` holding the department's complete history. The
  sort gained an `id` tiebreak on equal `clock_in_at` values, which changes
  nothing security-relevant. `export_entries_csv` (the string-returning
  form other callers use) is now a thin `collect_csv(stream_entries_csv(...))`
  join — same output, same org-scoping. `KNOWN_LIMITATIONS.md`'s AH-16 row
  already reads "✅ Resolved 2026-10-11" and matches the code; no edit
  needed. Tests: `tests/test_streamed_exports.py` (already shipped with the
  fix, re-run clean below).
- **`12a430ce5`** (2026-10-11) — **CRON2-31-13, a gap this rotation's own
  Feature 31 (Scheduled tasks) pass had left open, is now ✅ FIXED.** Also
  not a rotation commit for this feature — it belongs to Feature 31's own
  findings doc — but it changes `admin_hours_service.py` directly, so it was
  read in full here too. `auto_close_stale_sessions` force-closed a
  member's open session (a paid-hours state change) with no audit record;
  it now calls `_audit_auto_closed`, which writes one
  `admin_hours.session_auto_closed` event per closed session (not a batched
  summary — a member disputing a capped session can find the record for
  that session alone), carrying the entry, member, category, capped
  clock-in/out, duration, the limit applied, and a `trigger` of
  `"scheduled"` (the 30-minute task, no acting user) or `"manual"` (the
  `POST /entries/close-stale` endpoint, the calling officer named via
  `current_user.id`/`current_user.username` — never a client-suppliable
  value). `organization_id` on the audit event is read from each closed
  entry's own `organization_id`, not a request parameter. No secret, no
  other member's data. `KNOWN_LIMITATIONS.md`'s CRON2-31-13 entry already
  reads "✅ Resolved 2026-10-11" and matches the code.
- **`d59c4cfdad`** (2026-10-12) — a defensive `if max_hours is None: continue`
  guard in the same `auto_close_stale_sessions` loop (the query already
  excludes a null `max_hours_per_session`; this satisfies mypy's narrower
  view, not a behavior change) and a null-safe `clock_out_at` read in the
  audit payload above. Both re-read directly; neither changes which
  sessions close or what the audit event records for a session that does.
- **`99a573420`**, **`c1b61de67`**, **`265a26be3`** (2026-10-09 → 2026-10-14)
  — three mypy-remediation commits. The first two are purely mechanical
  (`Optional[...]` type annotations on existing `scalar_one_or_none()`
  assignments; `Column()` → `Mapped[]`/`mapped_column()` on every field of
  all three admin-hours models) — confirmed by reading the full model diff
  that both `ondelete="SET NULL"` columns (`source_event_id`,
  `source_rsvp_id`) are still `nullable=True` (Pitfall #2) and every
  `with_for_update()` call site, query shape, and relationship is
  byte-identical in substance. The third (`265a26be3`) **does** change
  behavior, by its own commit message's admission — three `int(x)` calls in
  `get_summary` (`admin_hours_service.py:1178-1209`) now read `int(x or 0)`
  so a `SUM()`/`COUNT()` over zero matching rows (a member or category with
  no entries in range) returns `0` instead of raising `TypeError:
int(None)`. This is a null-safety bug fix, not a security-relevant
  behavior change — re-verified the three sites compute a total, not a
  permission or scope decision.

### Re-verification

**Both of this doc's "Confirmed still open" product-decision items were
already resolved by pass 7's own subject commit** (`a2d32fb41`,
per-org self-approval toggle + resync re-queue threshold) — re-confirmed
unchanged at their current lines, not re-derived. **With AH-16 now also
fixed, this feature carries zero open or flagged findings as of this
pass** — the first time since pass 2 that no item in this doc's "Confirmed
still open" section is actually still open.

**Route inventory re-enumerated from scratch**
(`grep -c '^@router\.' admin_hours.py`, not trusted from pass 7's count):
**30 routes, byte-identical to pass 7** — no route added, removed, or
regated. `check_route_permissions.py --strict` — 270 application routes,
0 errors/warnings, unchanged in kind (no new top-level page).

### External callers, re-swept

Grepped all 15 of pass 7's named external backend callers for
`admin_hours`/`AdminHours` content changes (not filename) since
`727a13e9a`, then diffed each hit by added/removed line rather than
context: two real changes, both already reviewed and correct.

- **`reports_service.py`** — `_generate_admin_hours`'s date-range filter
  now calls `resolve_local_range_utc(db, organization_id, start_date,
end_date)` instead of building a bare UTC `datetime.combine(...)` bound —
  the same "a derived date is a value, not an assumption" correction pass
  6 made to this feature's own compliance-year bounds, applied here by
  Feature 29's own rotation. `organization_id` is the caller's own (the
  report is already gated `admin_hours.manage` via `PII_REPORT_PERMISSIONS`
  below); no client-suppliable date crosses a scope boundary. Not this
  feature's fix to make — Feature 29 owns `reports_service.py` — but
  verified correct since it touches an admin-hours query.
- **`reports.py`** — `PII_REPORT_PERMISSIONS` (the map gating
  `admin_hours` report generation at `admin_hours.manage`) moved into
  `saved_report_schedule.py` and is now imported (`PII_REPORT_PERMISSIONS =
_PII_REPORT_PERMISSIONS`) rather than redefined, so the scheduled sender
  — which has no request to hang a `Depends` on — enforces the identical
  gate instead of a second, hand-maintained copy (Pitfall #29). Confirmed
  the relocated map still carries `"admin_hours": "admin_hours.manage"`
  unchanged.

The other 13 named callers (`training_session_service.py`,
`event_service.py`, `nfc_tag_service.py`, `dashboard.py`,
`compliance_officer_service.py`, `compliance_config_service.py`,
`data_export_service.py`, `onboarding.py`, `security_middleware.py`,
`permissions.py`, `scheduled_tasks.py`, `seed_admin_hours.py`,
`org_template_registry.py`) either have zero diff since `727a13e9a` or
their admin-hours-content grep hits are unchanged context lines outside
the changed hunks, confirmed by `git diff` (not a context-insensitive
grep).

### Frontend, re-swept

`git diff --stat 727a13e9a..HEAD` touches 16 frontend files. Inside the
admin-hours module: `AllEntriesTab.tsx`, `PendingReviewTab.tsx`,
`AdminHoursPage.tsx` and `types/index.ts` are PR #3070's entry-method label
fix (`entry.entryMethod.replace('_', ' ')` → `entryMethodLabel(...)`,
plus a fourth `AdminHoursEntryMethod` value the type union was missing) —
display-only, no API/schema/behavior change, already reviewed (that PR
cites no security surface and changes no write path).
`exportCsv.behavior.test.ts` is a mock-signature cleanup paired with
`e3f236d8b`'s own change, not new scope. Outside the module, nine files
changed (`MemberProfilePage.tsx`, `ComplianceRequirementsConfigPage.tsx`,
`Dashboard.tsx`, `CheckInStationPage.tsx`,
`member-profile/{UndoDropControl,StatusChangeReason,StatusChangeReason.test}.tsx`,
`events-settings/HourTrackingSection.test.tsx`) — grepped for
`admin_hours`/`AdminHours` content and read by added/removed line:
`MemberProfilePage.tsx`'s one hit (`showAdminHours`) is an unchanged
context line shifted by an unrelated Google-Workspace-panel insertion
above it; the other eight have zero hits. All nine are unrelated feature
work (Google Workspace account panel, a member-separation effective-date
field, member-profile edit-permission tightening), none touching
admin-hours logic.

## Completion gate (pass 8)

| Check                                                                                                                                                                    | Result                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                                                            | ✅ clean (flake8 7.3.0, CI's pin)                                                                                                                |
| `black --check app/ tests/ alembic/`                                                                                                                                     | ✅ 2369 files unchanged (black 26.5.1, CI's pin)                                                                                                 |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                | ✅ clean (isort 9.0.1, CI's pin)                                                                                                                 |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                        | ✅ 608 revisions, single head `0bbf263a5ff0`                                                                                                     |
| `pytest tests/ -q -k "admin_hours"`                                                                                                                                      | ✅ 144 passed, 1 pre-existing skip (up from 139)                                                                                                 |
| `pytest tests/test_org_scoping_ratchet.py tests/test_admin_hours_endpoint_permission_scope.py tests/test_admin_hours_auto_close_audit.py tests/test_streamed_exports.py` | ✅ 36 passed                                                                                                                                     |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                    | ✅ 270 routes, 0 errors/warnings                                                                                                                 |
| `cd frontend && npm run typecheck`                                                                                                                                       | ✅ 0 errors (after `npm ci` from the repo root — sandbox's `node_modules` predated a `@tiptap/*` dependency; environment fix, not a code defect) |
| `cd frontend && npm run lint`                                                                                                                                            | ✅ 0 errors/warnings (`--max-warnings 10`)                                                                                                       |
| `npx vitest run src/modules/admin-hours`                                                                                                                                 | ✅ 115/115 (12 files)                                                                                                                            |

No source file was modified by this pass itself — both substantive fixes
in the real delta (`e3f236d8b`, `12a430ce5`) already shipped with their own
tests and completion gates before this session started; this pass's own
gate is a re-verification against the current tree, not a check of new
code this pass wrote.

---

## Pass 7 (2026-10-07) — 0 fixed, 0 flagged; one substantial non-rotation commit reviewed in full, both long-standing "confirmed open" items are now resolved

**Not a zero-delta pass, and the delta is not from the rotation itself.**
Per-file `git log 763098b22..HEAD` (`763098b22` is pass 6's merge, PR #2874;
`HEAD` is `db6716d37`, PR #2977, this session's starting commit — confirmed
with `git merge-base --is-ancestor 763098b22 db6716d37`) against the four
declared backend files plus `app/utils/admin_hours_settings.py` (new this
pass) finds exactly one commit:

- **`a2d32fb41`** (2026-10-05, "feat(admin-hours): per-department
  self-approval switch and resync re-queue (AH-21)") — **this implements the
  owner decision this very doc's own "Owner decision (2026-10-05)" section
  at the bottom already describes**, and the KNOWN_LIMITATIONS.md row this
  doc cross-references already reads "✅ Resolved." It is not a
  security-review-rotation commit (no `security-review` branch, no PR
  authored by this rotation) — it is a direct feature commit implementing a
  decision this rotation's own passes 1–6 had carried as "confirmed open by
  design" every single pass. Read in full against all seven checklist
  dimensions below, the same rigor as any other pass's real delta, precisely
  because "the owner already decided and it's already documented as
  resolved" is exactly the kind of claim a later pass would take on faith
  rather than re-deriving — and because this closes two of the three items
  this session's own task brief named as "standing open-by-design," which
  needed verifying against the actual code, not the doc's own say-so.

No other commit in the window touches any of the five files
(`git diff --stat 763098b22..HEAD -- backend/app/api/v1/endpoints/admin_hours.py
backend/app/services/admin_hours_service.py backend/app/models/admin_hours.py
backend/app/schemas/admin_hours.py backend/app/utils/admin_hours_settings.py`
shows only `a2d32fb41`'s own four touched files — `models/admin_hours.py` is
byte-identical, confirming AH-16's unbounded CSV export and the model's two
`ondelete="SET NULL"` columns are untouched).

### `a2d32fb41` reviewed in full against all seven checklist dimensions

**What it does** (from the code, not the commit message): a new
`app/utils/admin_hours_settings.py` reads a two-key `admin_hours` section out
of `Organization.settings` — `allow_self_approval` (bool, **only** a literal
`True` turns it on; `admin_hours_review_settings_in` checks `isinstance(growth,
bool)` before `isinstance(growth, int)` for the sibling field specifically so a
stray `true` can't read as `1`) and `resync_requeue_growth_percent` (int,
clamped to `0..1000`, defaulting to `25` on anything absent or malformed,
including a `bool` — booleans are `int` subclasses in Python, and the reader
explicitly excludes them before the range check). Three call sites consume it:

1. **`approve_or_reject`** (`admin_hours_service.py:1083-1095`) — the
   `assert_different_person` self-approval guard (AH-4, unconditional since
   pass 1) now only fires `if ... and not (await
load_admin_hours_review_settings(self.db, organization_id)).allow_self_approval`.
   The settings read happens **after** the entry's own locking fetch
   (`with_for_update()`, line 1070) and is keyed on the `organization_id`
   parameter the endpoint already threads in as `str(current_user.organization_id)`
   (`admin_hours.py:783`) — never a client-supplied value, so this is not a
   new IDOR surface (checklist #3).
2. **`bulk_approve`** (`admin_hours_service.py:1301-1307`) — same toggle,
   read **lazily**: `allow_self: Optional[bool] = None` is only resolved the
   first time a self-owned entry turns up in the sorted-id loop, so a batch
   containing no self-owned entries costs no extra query (matching the
   method's own existing "read only once needed" pattern this commit's
   comment explicitly mirrors). This sits inside the loop that already holds
   the member-row-then-entry-row lock order pass 3's findings 4/7 established
   — the new read is a plain `SELECT` against `Organization.settings` with no
   lock of its own, which cannot invert that order (it locks nothing).
3. **`credit_event_attendance`**'s resync branch (`admin_hours_service.py:
2007-2043`) — read lazily the same way (`growth_percent: Optional[int] =
None`, resolved only once an `APPROVED` entry's `new_minutes` exceeds its
   `approved_minutes`). `resync_growth_needs_review(approved_minutes,
new_minutes, growth_percent)` is pure integer arithmetic
   (`(new - approved) * 100 > approved * growth_percent`, avoiding a
   float-division rounding trap) and the re-queue additionally requires
   `_determine_post_clockout_status(category, new_minutes) ==
AdminHoursEntryStatus.PENDING` — i.e., it only re-queues when the
   **new** length genuinely would not have auto-approved, not merely
   because it grew. Re-queuing clears `approved_by`/`approved_at` alongside
   the status flip, so a re-queued entry doesn't carry a stale approver
   stamp into its next review.

**Checklist #1 (auth coverage) — the one new route.** `GET
/admin-hours/settings` (`admin_hours.py:852-867`) is gated
`Depends(require_permission("admin_hours.manage"))`, reads
`str(current_user.organization_id)` (never a query/path param — there is
none), and returns only the two resolved booleans/ints through
`AdminHoursReviewSettingsResponse` — no secret, no other member's data.

**Checklist #2 (authorization & role fit) — the write path is deliberately
gated on a _different_ permission than the read.** The settings are written
through the existing `PATCH /organization/settings`
(`organizations.py:144-153`, `require_permission("settings.manage",
"organization.update_settings")`) via a new `AdminHoursSettingsUpdate` schema
field — **not** `admin_hours.manage`, confirmed by reading the endpoint
directly, not inferred from the docstring's claim. This is the correct shape
for a control that relaxes a check on the very permission-holders it
constrains (CLAUDE.md's separation-of-duties framing): an `admin_hours.manage`
holder can read the resolved rule (`GET /settings`) but cannot grant
themselves self-approval — only someone with `settings.manage` can. The
frontend's `ReviewRulesTab.tsx` mirrors this: `canEdit` gates the save
controls on `checkPermission('settings.manage') ||
checkPermission('organization.update_settings')`, and renders a read-only
notice otherwise — client-side convenience only, the real enforcement is the
backend permission check on the write endpoint, same as every other settings
screen in this codebase.

**Checklist #3 (tenant isolation).** Every one of the three new/changed read
sites threads `organization_id` from a value the caller cannot override
(`current_user.organization_id` at the route, or a parameter already
resolved from one earlier in the same call chain) into
`load_admin_hours_review_settings(db, organization_id)`, which filters
`Organization.id == str(organization_id)` — a single-row-by-PK lookup scoped
to the caller's own tenant, not a client-suppliable id. No new by-id query
reads a different shape.

**Checklist #4/#5 (injection, exposure).** No SQL string-building, no CSV, no
HTML. The new response schema (`AdminHoursReviewSettingsResponse`) carries no
secret and nothing PII-shaped. `AdminHoursSettingsUpdate` (the write schema)
is `extra="allow"`, consistent with every sibling `*SettingsUpdate` schema in
`organization.py` (`ApparatusSettingsUpdate`, `InventorySettingsUpdate`,
etc.) — an unrecognized extra key is silently accepted into the stored JSON
and never read back by anything, the same shape those siblings already have,
not a new pattern this commit introduces.

**Checklist #6 (abuse resistance).** Both lazy-read sites (`bulk_approve`,
`credit_event_attendance`) are deliberately structured so the common case —
no self-owned entry in the batch; no approved entry growing on resync — costs
zero extra queries, confirmed by reading the `is None` guards directly. No
unbounded loop, no new N+1 (`load_admin_hours_review_settings` issues exactly
one `SELECT` per call site that actually needs it, not per row).

**Checklist #7 (schema & migration) — no model or migration change at all.**
The two settings live in the existing `Organization.settings` JSON column
(`MutableDict.as_mutable(JSON)`), written through the pre-existing
`OrganizationService.update_organization_settings`, which this commit does
not touch. **Verified the Pitfall #12 (JSON shallow-copy) and Pitfall #20
(JSON canonical-shape) concerns both still hold for this new section, by
reading the generic merge path directly rather than assuming it from the
settings' own simplicity:** `update_organization_settings`
(`organization_service.py:415-470`) does `current_settings =
copy.deepcopy(org.settings or {})` (full deep copy, not the shallow `dict()`
Pitfall #12 warns about) and then `_deep_merge_settings(current_settings,
settings_update)`, which recurses into a dict-valued key rather than
replacing it wholesale (`organization_service.py:72-89`) — so
`ReviewRulesTab.tsx`'s two independent single-field saves (`{
allow_self_approval: … }` then, separately, `{
resync_requeue_growth_percent: … }`) each merge into the existing
`admin_hours` section instead of the second save wiping the first's value.
Confirmed this isn't merely plausible-by-reading: Pydantic's
`model_dump(exclude_unset=True)` on a request body containing only
`{"admin_hours": {"allow_self_approval": true}}` recurses `exclude_unset`
into the nested `AdminHoursSettingsUpdate` model too, so
`resync_requeue_growth_percent` is genuinely absent from the dict handed to
the merge, not merely `None` — the merge's dict-vs-non-dict branch at
`organization_service.py:85` is what makes the _section_ merge rather than
replace, and `exclude_unset` is what keeps the unset sibling field out of the
`updates` dict in the first place; both have to hold for the two independent
saves not to stomp each other, and both do.

### One pre-existing interaction checked, not a finding

The `WITHDRAWN` status (added pass 6, `73b87938f`) and this commit's new
re-queue branch both touch `credit_event_attendance`'s resync path, so the
interaction was checked directly rather than assumed clear because neither
commit's diff mentions the other. The re-queue branch's condition requires
`existing_entry.status == AdminHoursEntryStatus.APPROVED` — a `WITHDRAWN`
entry fails that check and falls through to the unconditional
`existing_entry.clock_in_at = ...` / `duration_minutes = new_minutes` lines
below it, same as before this commit: a resync silently re-times a withdrawn
attendance entry without touching its `WITHDRAWN` status. This is **not new
behavior** — those unconditional update lines predate `a2d32fb41` (they are
the pre-existing resync-in-place design pass 1 reviewed) — and a withdrawn
entry does not count toward any member's hours total regardless of its
recorded duration (confirmed: `get_summary`'s `base_filter`, line 1136-1141,
only includes `APPROVED`/`PENDING`), so this is a data-hygiene quirk (a
withdrawn claim's timestamps silently drift with the event's correction)
rather than a security or over-crediting issue. Recorded here because the
task brief for this pass asked for the interaction to be checked, not because
it is a new or actionable finding.

### Route inventory re-enumerated from scratch

`grep -oE '@router\.(get|post|patch|delete|put)\("[^"]+"' admin_hours.py`
(not trusted from pass 6's count): **30 routes** (was 29 — the one new `GET
/settings`). 13 carry `Depends(get_current_user)`, 17 carry
`Depends(require_permission("admin_hours.manage"))` — 13 + 17 = 30, no
ungated route. Still exactly one gated permission string in this module (no
`.view`/`.manage` mix to check for the XC-2 pattern); the new route uses the
same string as the other 16 management routes.

### Standing findings and fixes re-verified, each read at its current line

- **AH-4 / per-org SoD toggle** — **no longer "open by design."** Resolved
  by this pass's own subject commit, above. `assert_different_person` is now
  conditional on `allow_self_approval`, default `False` (every existing
  installation keeps the unconditional AH-4 guard on upgrade — confirmed by
  reading `admin_hours_review_settings_in`'s default path, not merely citing
  the commit message). `docs/KNOWN_LIMITATIONS.md`'s "Admin hours: no
  per-org self-approval override..." row already reads "✅ Resolved (owner
  decision 2026-10-05)" — re-read directly and confirmed accurate against
  the code, not re-copied.
- **`credit_event_attendance`'s resync growth gap** — **also no longer open.**
  Same commit, same KNOWN_LIMITATIONS.md row. Re-verified the re-queue
  condition requires both the growth-percent breach **and**
  `_determine_post_clockout_status(...) == PENDING` (not merely "it grew"),
  matching the row's own description.
- **AH-16 (`export_entries_csv` unbounded/non-streaming) — still open,
  unchanged.** `export_entries` (`admin_hours.py:896-936`, shifted from pass
  6's 866-898 by the two routes added since) still builds the whole CSV in
  memory via `SafeCsvWriter` wrapped in a single-chunk
  `StreamingResponse(iter([csv_content]), ...)`. Still org-scoped, still
  `SafeCsvWriter` (Pitfall #15) rather than raw `csv.writer`. Unchanged since
  pass 4; `docs/KNOWN_LIMITATIONS.md`'s row for it is still "Open (MED...)" —
  the one item of the task brief's three "standing open-by-design items"
  that remains open, correctly.
- **AH-7 through AH-14, AH21-1 through AH21-4, pass-3's six Codex findings,
  pass-3's two follow-up findings, pass-4's AH-15, pass-5's AH-17, pass-6's
  `73b87938f` member self-service review** — spot-read at their current
  lines rather than re-derived: the target-user org filter in
  `get_user_hours_compliance`, every `with_for_update()` site (now **17** —
  the 14 pass 6 counted, unchanged, since this commit's own settings reads
  take no lock), `apply_updates` in `update_category`, the quarterly-year
  rejection, `user_has_permission` in `get_summary`/`get_user_hours_compliance`,
  and the `MEMBER_EDITABLE_STATUSES`/`withdrawn`-status machinery are all
  present, unmoved in substance, and not touched by `a2d32fb41`'s diff
  (confirmed: `git diff 763098b22..HEAD -- admin_hours_service.py` shows only
  the three call sites and the import line described above — nothing else in
  the 1883-line file changed).

### External callers and migrations, re-swept

`git diff --stat 763098b22..HEAD` against each of the task brief's 15 named
external backend callers finds non-zero diffs in 11 of them
(`training_session_service.py`, `event_service.py`, `nfc_tag_service.py`,
`reports_service.py`, `dashboard.py`, `compliance_officer_service.py`,
`compliance_config_service.py`, `data_export_service.py`, `onboarding.py`,
`security_middleware.py`, `permissions.py` — `scheduled_tasks.py`,
`seed_admin_hours.py`, `org_template_registry.py`, and `reports.py` are
byte-identical). Grepped every changed one for `admin_hours`/`AdminHours`
content (not filename) and read every hit in context: the only two matches
(`event_service.py`'s `from app.models.admin_hours import
EVENT_TYPES_WITHOUT_ADMIN_HOURS` and `permissions.py`'s
`ADMIN_HOURS_VIEW`/`ADMIN_HOURS_LOG` import lines) are both unchanged context
lines inside hunks that touch unrelated code nearby (event_service.py's
changed hunk starts several lines below the import; permissions.py's changed
hunk adds an unrelated `TRAINING_VIEW_ANALYTICS` import) — confirmed by
diffing with `git diff` (which marks added/removed lines with `+`/`-`) rather
than a context-insensitive grep. Zero in-scope delta across all 15.

`git diff --stat 763098b22..HEAD -- backend/alembic/versions/` shows **38**
new migration files (538 total, up from pass 6's — not previously
stated — count; see completion gate). Grepped the content of every one
(case-insensitive, `admin_hours`/`AdminHours`/`event_hour_mapping`): zero
matches. No migration in this window touches either admin-hours table.

### Frontend, re-swept

`a2d32fb41` added `frontend/src/modules/admin-hours/components/ReviewRulesTab.tsx`
(+ its test), and extended `AdminHoursManagePage.tsx` (a new `'rules'` tab
key), `services/api.ts` (`getReviewSettings()`), and `types/index.ts`
(`AdminHoursReviewSettings`, camelCase matching the backend's `to_camel`
alias generator on `admin_hours.py`'s schemas — confirmed by reading
`_RESPONSE_CONFIG` directly). The tab is reachable only through
`/admin-hours/manage`, itself gated `requiredPermission="admin_hours.manage"`
(`modules/admin-hours/routes.tsx:54`) — consistent with the backend's `GET
/settings` gate, so a caller who can't reach the page can't reach the read
either way.

**Six other frontend files changed in the 763098b22..HEAD window
(`ComplianceRequirementsConfigPage.tsx`, `Dashboard.tsx`,
`MemberProfilePage.tsx`, `events-settings/AttendanceSection.tsx`,
`events-settings/types.ts`, `events-settings/PipelineSection.tsx`,
`components/member-profile/AdminHoursSection.tsx` — 7, not 6; corrected
while writing this section) — none from admin-hours work.** `git diff` on
each, grepped for `admin_hours`/`AdminHours` content: `Dashboard.tsx`'s one
hit is an unchanged import-line context row (the actual changed hunk is an
unrelated "Not eligible" messaging feature); `AdminHoursSection.tsx`'s whole
diff is a one-line Tailwind utility swap (`bg-theme-surface rounded-lg p-6
shadow-sm backdrop-blur-xs` → `card p-6`, a card-utility styling sweep
touching ten unrelated components in the same commit) with no logic change;
the other five have zero `admin_hours`/`AdminHours` hits at all. All seven
are unrelated feature work (member-drop undo, qualifications CSV import,
skills-testing offline queue, compliance applicability, event-request
reasons, preferred names) landing in files this doc tracks as outside
consumers, not admin-hours changes.

## Completion gate (pass 7)

| Check                                                                                                                                                                                                       | Result                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                               | ✅ clean                                                                                                         |
| `black --check app/ tests/ alembic/`                                                                                                                                                                        | ✅ 2027 files unchanged                                                                                          |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                   | ✅ clean                                                                                                         |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                        | ✅ 538 revisions, single head `8c4f2a6e1d93`                                                                     |
| `pytest tests/ -q -k "admin_hours"`                                                                                                                                                                         | ✅ 139 passed, 1 pre-existing skip                                                                               |
| `pytest tests/test_org_scoping_ratchet.py tests/test_admin_hours_endpoint_permission_scope.py`                                                                                                              | ✅ 22 passed                                                                                                     |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                        | ✅ 251 routes checked, 0 errors, 0 warnings                                                                      |
| `cd frontend && npm run typecheck`                                                                                                                                                                          | ✅ 0 errors                                                                                                      |
| `cd frontend && npm run lint`                                                                                                                                                                               | ✅ 0 errors (max-warnings 10)                                                                                    |
| `npx vitest run` — `ReviewRulesTab.test.tsx`, `entryTimes.test.ts`, `moduleFetchIntegrity.test.ts`, `exportCsv.behavior.test.ts`, `apiCache.test.ts`, `createApiClient.test.ts`, full `modules/admin-hours` | ✅ all passed (ReviewRulesTab 4/4; admin-hours module 113/113; the five named guard-test files 143/143 combined) |

No source file was modified by this pass itself — `a2d32fb41` (reviewed
above) already shipped with its own tests and completion gate before this
session started; this pass's own gate is a re-verification, not a check of
new code this pass wrote.

---

## Pass 6 (2026-10-03) — 0 fixed by this pass, 0 new findings, substantial real delta reviewed

**Not a zero-delta pass.** Per-file `git log` (the shallow clone here does not
resolve pass 5's merge commit directly — the same artifact every prior pass
has worked around) found four real commits touching the declared backend
surface since pass 5's merge (PR #2585, 2026-09-15):

- **`6850d691f`** (2026-09-26) — moved the admin-hours compliance year/quarter
  bounds from a bare server clock to `resolve_org_today(db, organization_id)`
  (`app/utils/org_timezone.py`), org-scoped on the caller's own org in every
  call site. A quarterly requirement's "current quarter" has no client-
  supplied quarter number, so the method now explicitly rejects a request for
  a year other than the department's current one when any requirement is
  quarterly, rather than silently mixing the live quarter into a response
  graded for a different year (the shape CLAUDE.md's "a derived date is a
  value" corollary warns about) or silently dropping the quarterly items.
  Read in full at its current lines, not inferred from the commit message.
  No finding.
- **`c4eafa98b`** (2026-09-27) — `_lock_owner_row`'s `User`-row lock now
  filters `organization_id` directly (`.where(User.id == owner_id,
User.organization_id == organization_id)`), closing a gap
  `tests/test_org_scoping_ratchet.py` flagged. The owner id it locks was
  already resolved through an org-scoped `AdminHoursEntry` lookup one line
  above, so this was defense in depth rather than a live cross-tenant path —
  confirmed by reading the full call chain, not assumed from the commit
  message. Already fixed; re-verified intact.
- **`73b87938f`** (2026-09-27) — **the real scope of this pass**: two new
  member-self-service routes, `PATCH /entries/my/{id}` and `POST
/entries/my/{id}/withdraw`, plus a new `withdrawn` status. Reviewed in full
  against all seven checklist dimensions (detailed below) rather than
  spot-checked — this is new auth-sensitive surface, not a refactor of
  existing surface.
- **`b65142bd4`** (2026-09-29) — training events stopped crediting admin
  hours (credited to `TrainingRecord` instead, to avoid double-crediting the
  same attendance). Finalizing a training event now also deletes any
  `EVENT_ATTENDANCE`-sourced admin-hours entries it previously wrote
  (`delete_event_attendance_entries_for_event`), org-scoped on
  `organization_id` and narrowed to `entry_method == EVENT_ATTENDANCE` so a
  manually-entered claim is never touched. Reviewed the full call site in
  `event_service.py`; no finding in this feature's own scope (the
  crediting/finalize logic itself is Feature 16/Events', already covered
  there).

One further commit this pass's own per-file `git log` surfaced
(`54eb7e2dd`, a merge-into-feature-branch commit) carries no independent
diff beyond what `73b87938f` already introduced.

### `73b87938f` reviewed in full — member edit / withdraw / resubmit

**Routes** (`admin_hours.py:673-758`): `edit_my_entry`
(`PATCH /entries/my/{entry_id}`) and `withdraw_my_entry`
(`POST /entries/my/{entry_id}/withdraw`), both gated by bare
`Depends(get_current_user)` rather than `require_permission` — correct,
since these are self-service for any authenticated member; authorization
that the entry belongs to the caller is enforced at the service layer, not
the route.

**Self- and org-scoping (checklist #2/#3).** Both delegate to
`AdminHoursService._get_own_open_entry(entry_id, organization_id, user_id)`
(`admin_hours_service.py:923-948`), which calls `_lock_owner_row(entry_id,
organization_id, user_id)` — the `user_id` parameter restricts the owner
lookup itself to that member's own entries — then re-fetches the entry with
`organization_id == organization_id AND user_id == user_id` under
`with_for_update()`. Anyone else's entry, or another org's, resolves to
"Entry not found" (404-equivalent `ValueError`), never a 403 that would
confirm the id exists. Confirmed by reading both methods directly.

**State-machine correctness.** `MEMBER_EDITABLE_STATUSES = (PENDING,
REJECTED)` (`admin_hours_service.py:43-46`) — an `APPROVED` entry is
officer-only, matching the design note in the route's own docstring.
Editing a `REJECTED` entry resubmits it (`edit_own_entry`,
`admin_hours_service.py:950-1002`): status flips back to `PENDING` and
`approved_by`/`approved_at`/`rejection_reason` are cleared, so a resubmitted
claim is graded fresh rather than inheriting a stale officer decision.
`EVENT_ATTENDANCE`-sourced entries are explicitly refused for edit (`"Hours
credited from event attendance follow the event record"`) because a resync
rewrites them in place — but are not excluded from withdraw, matching the
commit's own stated intent.

**New `withdrawn` status.** Additive-only MySQL enum migration
(`20260927_0146_8c47e8945f69`), guarded for both `op.alter_column` directions;
the downgrade converts any `withdrawn` row to `rejected` with a synthetic
reason rather than failing or truncating. `_check_overlap`
(`admin_hours_service.py:1479-1518`) excludes both `REJECTED` and
`WITHDRAWN` from the overlap check, so a withdrawn claim frees its time range
for re-logging, matching the feature's stated intent. No reader anywhere
still filters only on the old four-value set in a way that would mis-handle
a withdrawn row (checked `AdminHoursEntryStatus` usages across both scope
files).

**Schema (checklist #4/#5).** `AdminHoursEntryEdit`
(`schemas/admin_hours.py:159-165`) exposes only `clock_in_at`/
`clock_out_at`/`description`/`category_id` — no `status`, `user_id`, or
`approved_by` a member could smuggle through the shared edit path. Editing
the category re-validates it in-org via `get_category(category_id,
organization_id)` (XC-1).

**Locking order (checklist #7 / Pitfall #27).** `edit_own_entry` and
`withdraw_own_entry` both go through `_get_own_open_entry` →
`_lock_owner_row` → the entry's own locking re-fetch, the same parent-then-
child order `create_manual_entry`/`edit_pending_entry` already use, so a
concurrent create and self-edit for the same member cannot deadlock by
taking the two locks in opposite orders. `with_for_update()` call sites grew
from 11 (pass 5) to 14 — the three new ones are this feature's own locking
reads, not a gap.

**No new finding.** This is new surface, reviewed as such, not a diff
against a known-good baseline — and it held up.

### Standing findings re-verified, unchanged

- **Per-org SoD toggle (AH-4 refinement) — still open by design.**
  `assert_different_person` in `approve_or_reject` (`admin_hours_service.py:1056-1061`)
  is still unconditional; there is still no org setting to permit
  self-approval in a department with one officer. Unchanged since pass 1.
- **`credit_event_attendance`'s resync path can still grow an
  already-APPROVED entry past its category's auto-approve threshold without
  re-review — still open by design.** Re-read the resync branch directly
  (`admin_hours_service.py:1954-1966`): `duration_minutes` is still updated
  in place with no call to `_determine_post_clockout_status`. Unchanged
  since pass 2.
- **AH-16 (`export_entries_csv` unbounded/non-streaming) — still open,
  unchanged.** `export_entries` (`admin_hours.py:866-898`) still builds the
  whole CSV in memory and wraps it in `StreamingResponse(iter([csv_content]),
...)` — a single chunk, not true streaming. Still uses `SafeCsvWriter`
  correctly (Pitfall #15); still org-scoped.
- **AH-17 (pass 5's fix) — re-verified intact.** `get_summary`'s and
  `get_user_hours_compliance`'s scope checks still route through
  `user_has_permission(current_user, "admin_hours.manage")` (and `... or
user_has_permission(current_user, "compliance.view")`), not the hand-rolled
  scan pass 5 replaced.
- **Route inventory re-enumerated from scratch** (not re-read from pass 5's
  count): 29 routes (was 27 — the two new self-service routes), every one
  carrying an auth dependency (`get_current_user` on the 10 self-scoped
  routes including the two new ones; `require_permission("admin_hours.manage")`
  on the remaining 19). No route relies on a bare, ungated dependency.
- Both pass-5-documented "confirmed still open" items remain mirrored in
  `docs/KNOWN_LIMITATIONS.md` (added pass 2) — re-read there too, still
  accurate, no update needed.

## Completion gate (pass 6)

| Check                                                                                          | Result                             |
| ---------------------------------------------------------------------------------------------- | ---------------------------------- |
| `flake8` on the 4 declared backend files                                                       | ✅ 0 violations                    |
| `black --check` on the 4 declared backend files                                                | ✅ 4 files unchanged               |
| `isort --check-only` on the 4 declared backend files                                           | ✅ clean                           |
| `python3 scripts/validate_migrations.py --strict`                                              | ✅ single head (`f26349cdfbfd`)    |
| `pytest tests/ -q -k "admin_hours"`                                                            | ✅ 128 passed, 1 pre-existing skip |
| `pytest tests/test_org_scoping_ratchet.py tests/test_admin_hours_endpoint_permission_scope.py` | ✅ 22 passed                       |
| `cd frontend && npm run typecheck`                                                             | ✅ 0 errors                        |
| `cd frontend && npm run lint`                                                                  | ✅ 0 errors, 0 warnings            |

No source file was modified by this pass itself — this is a documentation-only
re-verification and new-surface review pass.

## Pass 5 (2026-09-15) — 1 fixed (LOW), zero admin-hours-behavioral drift

**Delta re-verification against pass 4's merge (`1fb968938`, PR #2481).** All
four declared backend files (`admin_hours.py`, `admin_hours_service.py`,
`models/admin_hours.py`, `schemas/admin_hours.py`) came back byte-identical to
that commit — `git diff --stat` empty across the board. The four external
backend callers (`training_session_service.py`, `scheduled_tasks.py`,
`event_service.py`, `nfc_tag_service.py`) and the 26-file frontend module plus
its outside consumers were re-diffed too: `scheduled_tasks.py` picked up an
unrelated four-line change (an org-settings email-config read refactor,
`stored_email_section()`), confirmed by line number to sit nowhere near
`run_admin_hours_auto_close` (line 5838, over 2000 lines away); one migration
landed since pass 4 (`3a875bee1`, an onboarding singleton fix) and does not
reference `admin_hours`/`AdminHours` by content; the frontend registries
(`APPLICATION_PAGES.md`, `testingRegistry.ts`, `mobile-route-inventory.ts`)
each picked up one line for an unrelated onboarding route
(`/onboarding/prepare`), not an admin-hours route. Zero in-scope delta.

**Re-verified directly, not inferred from the empty diff** (the same lesson
pass 4 drew from AH-15/AH-16, which the diff could not have surfaced either):
AH-15's reactivation fix (`update_event_hour_mapping`'s
`reactivating = is_active is True and not mapping.is_active` branch, the
`populate_existing=True` locking query, and `effective_percentage` read from
the locked `source_mappings` set rather than the pre-lock `mapping`
reference) is intact at its current lines. The 11 `with_for_update()` call
sites and the 27/27 route count are unchanged (mechanically recounted, not
assumed). Every `select(...)` in `admin_hours_service.py` (~40 sites)
re-swept for org-scoping (#14a/b/c): none missing an `organization_id` filter
or a resolved-in-org parent. No `JSON`/`Mutable` column exists on any of the
three admin-hours models, so #12 does not apply here. The two "confirmed
still open" product-decision items (the unconditional per-org SoD
self-approval guard; `credit_event_attendance`'s resync path growing an
already-`APPROVED` entry without re-review) and AH-16 (`export_entries_csv`
unbounded/non-streaming) are unchanged — re-read at their current lines, not
re-cited from pass 4.

**AH-17 — LOW — `get_summary`/`get_user_hours_compliance` scoped
non-admin callers with a hand-rolled permission scan instead of the shared
matcher — ✅ FIXED**

**What:** both endpoints decide whether a caller may view _another_ member's
data (rather than being silently downgraded to their own) with their own
inline check —

```python
if not any(
    p in ("admin_hours.manage", "*")
    for role in current_user.positions
    for p in (role.permissions or [])
):
    effective_user_id = str(current_user.id)
```

— instead of `user_has_permission(current_user, "admin_hours.manage")`, the
helper `require_permission("admin_hours.manage")` itself resolves through
(`app/api/dependencies.py`, wrapping `permission_matches()`) and that every
other hand-rolled scope check elsewhere in the codebase (`dashboard.py`,
`course_cohorts.py`, `admin_hub.py`) already routes through. The literal
`in (...)` scan matches only the exact strings `"admin_hours.manage"`,
`"compliance.view"` and the bare global `"*"`. It misses two grant shapes
`permission_matches()` treats as equivalent to the exact string:

1. **A module wildcard.** `"admin_hours.*"` (or `"compliance.*"`) is a
   legal permission to assign to a custom position — CLAUDE.md's own
   permissions section documents `"module.*"` wildcards as supported, and
   `require_permission("admin_hours.manage")` (the dependency gating the
   other 16 routes in this file, including the ones that list, edit,
   approve, and bulk-approve _every_ member's entries) already honors it via
   `permission_matches()`. A department that grants an officer
   `"admin_hours.*"` on a custom position can fully manage every member's
   admin-hours entries through this file's other routes, but their own "My
   Hours"-style summary and compliance screens for a member they picked would
   silently swap to the officer's own (near-empty) data instead — a
   correctness bug in the restrictive direction (nobody sees data they
   shouldn't), but a visible one: an officer configured with exactly the
   permission this module's own registry entry (`ADMIN_HOURS_MANAGE`)
   recommends, granted the module-wildcard way, gets a different answer from
   two routes in the same file than from the other sixteen.
2. **An operational rank's default permissions.** `_collect_user_permissions`
   folds in `get_rank_default_permissions(user.rank)` alongside a user's
   assigned positions; the hand-rolled scan only ever read
   `current_user.positions`. No shipped `OPERATIONAL_RANKS` entry currently
   grants `admin_hours.manage` by rank (verified: absent from every rank's
   `default_permissions` list in `app/core/permissions.py`), so this half is
   dormant today rather than exploitable, but it is the same class of gap and
   the same fix closes both without adding a second check.

**Fix:** both call sites now route through `user_has_permission(current_user,
"admin_hours.manage")` (and, for compliance, `... or user_has_permission(
current_user, "compliance.view")`), imported from `app.api.dependencies` —
the same helper, same import, same call shape already used at the four other
sites in the codebase doing this exact "programmatic OR-logic permission
check outside a route dependency" pattern. No behavior changes for a caller
holding the exact string or no grant at all; only the module-wildcard/rank-
default cases (previously silently downgraded) now see the member they asked
for, matching what the route-level `require_permission` gate already allows
them to do elsewhere in this file.

**Guard tests:** `tests/test_admin_hours_endpoint_permission_scope.py` (new,
7 tests, `pytest.mark.unit` — pure permission-gate logic, DB mocked). Three
of the seven were verified to fail against the pre-fix code specifically on
the module-wildcard grant (both endpoints, plus the `compliance.*` variant),
confirming they catch the regression rather than passing vacuously; the
exact-grant and no-grant cases pass unchanged before and after, confirming
the fix does not loosen access for anyone who didn't already have it.

**Completion gate (pass 5):** `flake8`/`black --check`/`isort --check-only`
on both changed files — clean. `pytest -k admin_hours` — 99 passed (92 + 7
new), 1 pre-existing skip. Full backend suite — 12585 passed (12578 + 7 new),
21 pre-existing skips, 0 failed, run twice (once before the fix to confirm
the pre-fix baseline and the new tests' three expected failures, once after
to confirm the fix and the full gate). `validate_migrations.py --strict` —
single head, unaffected (no model changed). No frontend files touched this
pass (zero frontend delta, confirmed above).

---

## Pass 4 (2026-09-11) — 1 fixed (P1), 1 flagged, zero admin-hours-behavioral drift

**AH-15 — P1 — `update_event_hour_mapping` skipped its own percentage
validation on an inactive-to-active transition — ✅ FIXED**

**What:** the method's locking-and-total-validation block ran only when
the caller passed `percentage`. A bare `PATCH /admin-hours/event-mappings/{id}`
with `{"is_active": true}` and no `percentage` (a payload
`EventHourMappingUpdate` — both fields `Optional` — explicitly allows)
reactivated the mapping directly, with no lock and no check against the
source's other active mappings.

**Failure scenario:** a manager deactivates a 100% mapping for a source
(`{"is_active": false}` — no validation needed here, deactivating can only
lower a total). They create a second 100% mapping for the same source
(`create_event_hour_mapping` sums only `is_active.is_(True)` mappings, so
the now-inactive first mapping doesn't count — 0% + 100% passes). They
reactivate the first mapping (`{"is_active": true}`, no `percentage` —
skips the check entirely). The source now has two active mappings at 100%
each. Event finalization (`credit_event_attendance`) walks every active
mapping for the source and credits each one's percentage of the attendee's
duration, so the member is credited 200% of their actual time, split
across two categories. This is the exact class of bug AH-11 and this
pass's own re-verification of it were meant to have closed — the fix just
never reached this one code path into the same invariant.

**Fix:** the lock-and-validate block now also runs when `is_active is True
and not mapping.is_active` (an inactive→active transition), using the
target mapping's existing `percentage` as the effective value when the
caller didn't also send a new one. A no-op `is_active: true` on an
already-active mapping, and any `is_active: false`, still skip it —
neither can push a source over 100%, and the second (deactivation) is the
common, harmless case that shouldn't pay for a lock it doesn't need.

**Correction (Codex review on this fix's own first commit):** the first
version read `effective_percentage` from the `mapping` reference captured
by the initial, unlocked fetch — before the source set's `FOR UPDATE`
lock was taken. SQLAlchemy's identity map returns that same Python object
for a second query against the same primary key within one session and
does not refresh its already-loaded attributes by default, so a
concurrent transaction that changed this mapping's own percentage while
it was inactive (which needs no validation, so nothing blocks it) between
the initial fetch and the lock would leave `effective_percentage` reading
the stale, pre-lock value even after the lock resolved — the exact TOCTOU
gap the surrounding lock exists to close, just moved one step earlier.
Fixed two ways together: the locking query now carries
`.execution_options(populate_existing=True)`, which forces SQLAlchemy to
overwrite the identity-mapped object's attributes from the row the lock
just waited on rather than leaving the pre-lock snapshot in place; and
`effective_percentage` is now read from the target's own row inside the
freshly locked `source_mappings` result, not from the `mapping` reference
captured before the lock. Also trimmed the fix's own code comment, which
Codex separately flagged as a transient PR narrative
(`AGENTS.md`'s "Avoid adding transient debugging narratives to production
source comments") rather than a durable statement of the invariant.

**Where:** `app/services/admin_hours_service.py`, `update_event_hour_mapping`
(the reactivation branch and its locking query).

**Guard tests** (new, `TestEventHourMappingPercentageLocking` in
`tests/test_admin_hours_service.py`): `test_reactivation_is_a_locking_read`
(a bare reactivation issues the `FOR UPDATE` query),
`test_reactivation_rejects_when_total_would_exceed_100` (reproduces the
scenario in "Failure scenario" above and asserts `ValueError` plus that
the mapping is left inactive on rejection), `test_deactivation_skips_the_locking_check`
(confirms deactivation issues no locking query at all — the fix doesn't
regress the cheap path), and
`test_reactivation_reads_percentage_from_the_locked_row` (the TOCTOU
correction's own guard: models the pre-lock and post-lock rows as two
distinct objects with different percentages and asserts validation uses
the post-lock one — the one case where using the pre-lock value would
wrongly pass a total that the post-lock value correctly rejects).

**Second correction (Codex review on the TOCTOU test itself):** that test's
mock `db.execute` returns the hand-constructed `locked_fresh` object
unconditionally, regardless of what execution options the captured query
actually carried — a real `Session`'s identity map, by contrast, would
keep returning the _same_ stale, pre-lock `mapping` instance for a second
query against the same primary key unless `populate_existing=True` forces
a refresh. The mock's unconditional substitution meant the test still
passed with `.execution_options(populate_existing=True)` deleted from the
source — verified directly by temporarily removing it and re-running the
test, which failed only after adding the missing assertion below, not
before. **Fixed:** the test now also asserts
`locking_query.get_execution_options().get("populate_existing") is True`
on the captured statement, so a regression that drops the option fails
this test even though the mock can't reproduce the identity-map behavior
that makes the option necessary in production.

**AH-16 — MED — `export_entries_csv` remains unbounded/non-streaming — 🚩 FLAGGED (carried forward, not newly introduced)**

> **✅ Resolved 2026-10-11 (owner decision: stream all three sibling exports,
> no cap).** `stream_entries_csv` reads through a server-side cursor
> (`app/utils/streamed_query.py`) and the endpoint hands the iterator to
> `StreamingResponse`; the storefront order export and the training report
> CSVs stream the same way. See the KNOWN_LIMITATIONS row; tests in
> `tests/test_streamed_exports.py`. The finding below is kept as written.

**What:** `GET /admin-hours/entries/export` runs one org-scoped query with
no `.limit()` and builds the full CSV in memory before the response
starts. For a long-tenured department's complete, unfiltered history, this
can be a large synchronous query and a large in-memory string.

**Where:** `app/services/admin_hours_service.py`, `export_entries_csv`.

**Why not newly fixed here:** this was already known and explicitly
recorded as out-of-scope by pass 2 (AH21-1's "Follow-up, round 2": _"The
backend query itself remains unbounded/non-streaming, matching the two
other export endpoints with the same shape; still out of this PR's
scope"_) — but pass 2 never carried it into this doc's "Confirmed still
open" list, so it read as resolved by omission once pass 3 and this pass's
own first draft both said "0 flagged." It is not: the query is unchanged,
verified by reading it directly. Bounding it is the same shape as this
codebase's own established pattern for shared, cross-cutting export limits
(`docs/KNOWN_LIMITATIONS.md`'s MSUP-4/MSUP-10, GF-33) — it needs a
page-size or streaming decision shared with the sibling exports
(`reportExportService.exportReport`, the storefront order export) that
have the identical shape, not a drive-by limit on this one caller alone.
Recorded in `docs/KNOWN_LIMITATIONS.md`.

**Scope confirmed via `git merge-base --is-ancestor` against pass 3's merge
commit** (`4ba836420`, PR #2247) — not assumed, and not skipped the way pass
3's own first attempt was. **Corrected sequence (caught by Codex review on
this pass's own first commit — the first draft's chronology was
self-contradictory):** the first `git merge-base --is-ancestor 4ba836420
HEAD` reported "no" against this session's initial, shallow clone. Running
`git fetch --unshallow` succeeded (a fetch that fails with `fatal:
--unshallow on a complete repository does not make sense` against an
already-complete clone — its success is itself evidence the clone was
shallow beforehand) and brought in a few branches the shallow clone hadn't
seen. Only after that did `git rev-parse --is-shallow-repository` report
`false`, and the ancestor check, re-run against the now-complete history,
reported `yes`.

```
git diff --stat 4ba836420..009fb1309 -- \
  backend/app/api/v1/endpoints/admin_hours.py backend/app/services/admin_hours_service.py \
  backend/app/models/admin_hours.py backend/app/schemas/admin_hours.py \
  frontend/src/modules/admin-hours frontend/src/pages/MemberProfilePage.tsx \
  frontend/src/pages/ComplianceRequirementsConfigPage.tsx frontend/src/pages/Dashboard.tsx \
  frontend/src/components/member-profile frontend/src/pages/events-settings \
  frontend/src/modules/membership/pages/CheckInStationPage.tsx
```

`009fb1309` is this PR's last commit before AH-15's fix landed — a fixed,
reproducible endpoint, not `HEAD` (caught by Codex review: the command
originally read `4ba836420..HEAD`, which stops being reproducible the
moment any later commit changes the four backend files, exactly what
AH-15's own fix commit then did — a command that changes its own answer
depending on when it's run is not evidence). Run against that pinned
commit, the result below is exactly reproducible.

**All four backend files (endpoint, service, model, schema) were
byte-identical to pass 3's merge at `009fb1309` — zero backend diff at
that point.** `admin_hours_service.py` is **not** byte-identical to pass 3
at this PR's actual final `HEAD`: `git diff --stat 4ba836420..HEAD --
backend/app/services/admin_hours_service.py` shows 36 insertions/6
deletions once AH-15's fix (below) and its two follow-up corrections are
included. Both statements are true, pinned to different endpoints — the
declared-scope sweep found zero drift at `009fb1309`; the fix an
unrelated re-read of the same file then surfaced is this PR's own commit,
not part of that sweep's result, and is fully reflected in the diff
against the final `HEAD`. Eight frontend files
changed; none touch admin-hours _logic_ (no data-fetching, validation, or
write-path code changed), but two are real behavioral changes rather than
cosmetic chrome, and this pass's first draft mislabeled both (caught by
Codex review across two rounds) — corrected here:

- `aria-label` additions on **four** filter `<select>`s, not two (both the
  status and category selects in each of `AllEntriesTab.tsx` and
  `AdminHoursPage.tsx`) — genuinely cosmetic (an accessibility label, no
  behavior change).
- A contrast-token bump on two badges (`AdminHoursManagePage.tsx`,
  `bg-blue-500`→`bg-blue-600` and `bg-red-500`→`bg-red-800`) — cosmetic.
- Single-line contrast bumps on `MemberProfilePage.tsx`'s photo-remove
  button — cosmetic. **`HourTrackingSection.tsx`'s add-mapping button is
  not** the "outside any admin-hours data path" case the first draft
  claimed: the button's `onClick` invokes `handleAddMapping()`, which calls
  `eventHourMappingService.create(...)` — a real admin-hours write path
  (`create_event_hour_mapping`, AH-11's percentage-locking fix). The diff
  itself only changes the button's class name; it leaves that existing
  write path unchanged rather than sitting outside it, which is the
  accurate claim.
- A `Breadcrumbs` rollout on `CheckInStationPage.tsx` and
  `ComplianceRequirementsConfigPage.tsx` is **not cosmetic either**:
  `Breadcrumbs` renders real `<Link>` navigation (a Home crumb and, via its
  `underHub` prop, a conditional link to the relevant administration hub,
  gated by a live permission check) — new navigation behavior, even though
  it changes no admin-hours data handling. **Both pages carry a real
  admin-hours write path, not only a read (caught by Codex review on the
  same round):** `CheckInStationPage.submitSerial()` posts a tap through
  `nfcCardService.stationCheckIn()` when the station targets
  `NfcCheckInTarget.ADMIN_HOURS` — a clock-in/out write, not a read;
  `ComplianceRequirementsConfigPage.handleSaveProfile()` sends
  `profileHoursReqs` as `admin_hours_requirements` in the compliance
  profile create/update payload — also a write, not the read-only config
  screen the first draft described. Verified both write paths, and the
  category-list read each page also makes, are all untouched by reading
  the diffs directly — inspected, unrelated UI-navigation drift, not a
  cosmetic label, and the pages' own admin-hours reads and writes are both
  unchanged, not only their reads.

**`Dashboard.tsx` is functional drift too, in a third way:** alongside a
`<main>`→`<div data-page-main>` semantic-landmark change (cosmetic), its
inventory tile's issued-gear count changed from
`data.issued_items.reduce((total, item) => total + item.quantity_issued,
0)` to `data.issued_items.length` — a real behavior change (the displayed
number now differs whenever an issued row's `quantity_issued` exceeds 1,
per that diff's own comment: matching the "Issued to Me" list's own
row-count convention on `/inventory/my-equipment` instead of double-
counting quantity). This is inventory-feature drift, not admin-hours
drift — the admin-hours summary card on the same page (the
`getSummary({ userId: currentUser?.id })` call and the `reportingRange.ts`
UTC-day-bounds helper pass 3 reviewed) is unchanged, confirmed by reading
the diff.

None of these three (the mapping button's unchanged write path, the
Breadcrumbs navigation rollout, or the Dashboard inventory count) touch
admin-hours _logic_ — but "zero drift" in this pass's conclusion means
zero drift in admin-hours behavior specifically, not that nothing in the
diff has any behavioral effect. Two of the three are real functional
changes in adjacent features, correctly out of this pass's fix-or-flag
scope but wrongly folded into "all cosmetic" by the first draft.

**Checked external backend callers too, not only the module's own files.**
`grep -rln "admin_hours_service\|AdminHoursService\|from app.services.admin_hours"`
outside the module's own two files finds four callers:
`training_session_service.py`, `scheduled_tasks.py`, `event_service.py`,
`nfc_tag_service.py`. `training_session_service.py` and `nfc_tag_service.py`
have zero diff since `4ba836420`. `event_service.py` and `scheduled_tasks.py`
both changed, but neither diff touches an admin-hours call site — verified
by line number, not by the commit message alone. **Caller inventory
corrected (caught by Codex review on this pass's own first commit — the
first draft's four-call-site list for `event_service.py` omitted a fifth):**
`event_service.py`'s admin-hours call sites are `AdminHoursService(self.db)`
constructions and calls at lines 45, 915, 1105, 2145, 2543, 2556, 2579-2601
— **and** `_annotate_list_items`'s `get_active_mappings_by_source(...)` call
at line 596, which derives the credited-hours figure shown on event cards
and was missed by the first draft's search despite matching the same grep
pattern used to find the other four. All five sit outside `event_service.py`'s
changed hunk (EV-24, a waitlist queue-jump fix, lines 1475-1694).
`scheduled_tasks.py`'s diff is not only CRON3-31-1 (an inactive-org
message/email filter): a second, separately unrelated hunk around lines
2677-2690 changes `run_end_of_shift_summary`'s call-type reporting from raw
slugs to resolved human-readable labels (via a new `CallTrackingService.
type_labels` call) — unrelated to `run_admin_hours_auto_close` (the AH-2
caller, defined at line 5837, referenced at 388/6006/6055), and outside
both of `scheduled_tasks.py`'s changed hunks (2677-2690 and 3517-3995).

**The caller sweep above only found services that import `AdminHoursService`
or `admin_hours_service` — too narrow, the same class of gap as the
frontend consumer sweep (caught by Codex review, two rounds — the first
correction's own five-file inventory was itself incomplete):** several
backend paths read admin-hours data by querying
`AdminHoursEntry`/`AdminHoursCategory` directly, never going through the
service at all. `grep -rln "AdminHoursEntry\|AdminHoursCategory" app/`
outside the module's own two files, `event_service.py`, and
non-source noise (`__pycache__`, `app/models/__init__.py`'s re-export
barrel, `reports.py`'s one comment-only mention with no actual query)
finds **seven**, not five: `reports_service.py`, `dashboard.py` (endpoint),
`compliance_officer_service.py`, `compliance_config_service.py`,
`data_export_service.py`, **and, missed by the first correction's own
search, `app/core/seed_admin_hours.py`** (queries and creates
`AdminHoursCategory`/`EventHourMapping` for onboarding seed data) **and
`app/services/org_template_registry.py`** (registers `AdminHoursCategory`
for org-template import/export). `compliance_config_service.py`,
`data_export_service.py`, `seed_admin_hours.py`, and
`org_template_registry.py` all have zero diff since `4ba836420`. The other
three changed — verified by line number, not by the commit message, the
same method used above:

- `reports_service.py`'s diff (five hunks, lines 1281-1450ish) is entirely
  the same call-type label-resolution feature found in `scheduled_tasks.py`
  above (a new `CallTrackingService.type_labels` import and its use in
  `_generate_shift_reports`) — `_generate_admin_hours`, the method that
  actually queries `AdminHoursEntry`, starts well past line 1700, outside
  every changed hunk.
- `dashboard.py`'s diff (one hunk, lines 226-256, `get_asset_widgets`) is
  unrelated inventory-widget code — its `AdminHoursEntry` query (the
  pending-count widget) is at line 827+, outside the changed hunk.
- `compliance_officer_service.py`'s diff (four hunks, lines 813-1024) is
  this rotation's own Feature 20 (Compliance) pass 4 fix
  (`generate_annual_report`'s applicability filter, PR #2476) — its
  `AdminHoursEntry` query (a member's approved-hours sum) is at line 707,
  before every changed hunk.

None of the three changed files' diffs overlap their own admin-hours query
lines. This closes the gap the caller sweep above left open: every path
that reads `AdminHoursEntry`/`AdminHoursCategory`, service-mediated or
direct, is now accounted for — verified by actually re-running the grep
fresh against the full `app/` tree rather than trusting the first
correction's own recorded count.

**Two more indirect backend consumers, found the same way as the frontend's
API-cache guard above — a caller that doesn't reference the model or the
service by name at all (caught by Codex review):**
`app/services/onboarding.py` imports and calls `seed_admin_hours_data()`
(from `app/core/seed_admin_hours.py`, already in the direct-model inventory
above) during first-run setup — a real, indirect trigger of an
admin-hours-writing function. `app/api/v1/endpoints/reports.py` gates the
`admin_hours` report type at `admin_hours.manage` via its
`PII_REPORT_PERMISSIONS` map (RPT-3's fix, feature 29). Both files changed
since `4ba836420` — `onboarding.py`'s diff (18 hunks, an onboarding-step
renumbering fix among other changes) sits well before the
`seed_admin_hours_data()` call site (line 1556, outside every hunk);
`reports.py`'s diff (three hunks: two import-statement additions and an
`update_saved_report` blind-`setattr`→`apply_updates` fix at line 242) sits
outside the `PII_REPORT_PERMISSIONS` map (lines 51-65) and its lookup
(lines 65-100). Neither diff touches its admin-hours-relevant lines.

**Two cross-cutting authorization/monitoring files also reference
admin-hours without importing the module at all (caught by Codex review):**
`app/core/security_middleware.py` special-cases
`/api/v1/admin-hours/entries/export` (line 1587) for exfiltration
monitoring; `app/core/permissions.py` defines
`ADMIN_HOURS_VIEW`/`ADMIN_HOURS_LOG`/`ADMIN_HOURS_MANAGE` (lines 620-631)
and lists them in `ALL_PERMISSIONS` (lines 782-784) — the permissions
every route in this module enforces. Both files changed substantially
since `4ba836420` (`security_middleware.py`: +438/-84 across four hunks
spanning lines 10-480; `permissions.py`: +247/-84 across six hunks
spanning lines 16-2463) — verified by line number that none of the
changed hunks in either file overlaps its admin-hours-relevant lines: the
export special-case sits well past `security_middleware.py`'s last
changed hunk (which ends around line 480), and the permission
definitions/list entries sit in the gaps between `permissions.py`'s
hunks (before line 590 and again before line 799).

**Migration content, not just chain hygiene, checked against the declared
scope** (CHECKLIST.md's schema-and-migration dimension — `validate_migrations.py
--strict` only proves a single head with no duplicate revisions, it says
nothing about what a migration touches). `git diff --stat 4ba836420..HEAD --
backend/alembic/versions/` shows 45 changed migration files. Grepped every
one of the 45 for `admin_hours`/`AdminHours` (case-insensitive, content not
filename): zero matches. **The first pass of this grep missed the module's
own second table (caught by Codex review):** `EventHourMapping` maps to
`event_hour_mappings`, neither an `admin_hours`/`AdminHours` substring — a
changed migration altering its percentage constraint, indexes, or defaults
would have passed the narrower grep silently. Re-ran including
`event_hour_mappings`/`EventHourMapping`: also zero matches. No migration
in this pass's scope touches either admin-hours table, a column on either,
or a seeded grant.

**Re-ran the frontend consumer sweep from scratch** (not trusting pass 2/3's
recorded list): `grep -rln "admin-hours/services/api\|adminHoursService\|AdminHours"
frontend/src`, excluding the module itself and `.test.` files, returns 13
matches. Seven are the six already-tracked outside consumers plus
`App.tsx` (route registration only, `getAdminHoursRoutes()`). **The first
draft dismissed the other six as non-consumers because none imports the
module's service directly — too narrow a test (caught by Codex review):**
a page can consume admin-hours behavior indirectly, through a shared report
pipeline or a URL contract, without ever importing
`admin-hours/services/api`. Inspected each of the six on that basis:

- `modules/reports/components/renderers/AdminHoursRenderer.tsx` renders the
  `AdminHoursReport` shape the **reports endpoint** returns (a separate
  data path from the module's own service, matching pass 2's AH21-2
  finding) — a real, indirect consumer, just not one reachable through the
  module's service exports. Zero diff since `4ba836420`.
- `modules/reports/pages/ReportsPage.tsx` maps a report category to
  `AdminHoursRenderer` and, like every other category, drives it through a
  shared category-button row and a shared custom-date-range control — **and
  this file changed** (a `btn-md`/`btn-sm` class-utility swap and a
  mobile-layout fix widening the date inputs to fill the row on narrow
  screens, both applied identically to every report category, not an
  admin-hours-specific hunk). Read the diff directly: it touches only
  shared button/date-input styling, nothing that branches on report type or
  changes what data is requested — no admin-hours-specific behavior change.
- `modules/reports/types/index.ts` — **not zero diff (the first correction's
  own claim was wrong, caught by a third Codex round):** it adds an
  eight-line `call_type_labels?: Record<string, string>` field to
  `CallVolumeReport` — the same call-type label-resolution feature found in
  `reports_service.py`/`scheduled_tasks.py` above. `AdminHoursReport`
  (defined ~28 lines below the changed hunk) is untouched — confirmed by
  reading the diff, not by re-asserting the file's earlier "zero diff"
  status.
- `modules/reports/components/renderers/index.ts` is the barrel file behind
  the renderer above — zero diff since `4ba836420`.
- `types/training.ts`'s "AdminHours" match is the unrelated
  `AdminHoursComplianceItem`/training-compliance shape, not this module —
  zero diff since `4ba836420`.
- `constants/nfc.ts` builds/parses the `/admin-hours/{categoryId}/clock-in`
  URL that `AdminHoursQRCodePage.tsx` encodes onto a physical NFC tag and
  that `nfc_tag_service.py` (an already-checked external backend caller,
  zero diff) resolves on scan — a real, indirect consumer via a URL
  contract rather than a service import. Zero diff since `4ba836420`.

All six are genuine or namesake matches; two changed
(`ReportsPage.tsx`, `modules/reports/types/index.ts`), for two different
unrelated reasons, not one — **corrected (caught by Codex review, the
prior draft wrongly attributed both to the same feature):**
`ReportsPage.tsx`'s change is the shared button/date-input styling
described above; `modules/reports/types/index.ts`'s change is the
call-type-label feature. Neither touches admin-hours behavior. The 6-file
directly-imports list from pass 2/3 is still accurate for what it claims
(direct service imports), it just isn't the complete set of _indirect_
consumers, which is now recorded above instead of asserted away.

**One more indirect path, outside the six above (caught by the same Codex
round): the API-cache exclusion itself.** The original grep excluded
`.test.` files, which hid `frontend/src/utils/apiCache.ts` and
`apiCache.test.ts` — both changed since `4ba836420`, and both are a real
admin-hours security control (Pitfall/CLAUDE.md's `UNCACHEABLE_PREFIXES`
— the list that keeps one member's hours out of the shared-cache blast
radius for the next caller). `apiCache.ts`'s diff is entirely new entries
for other modules (apparatus, inventory, training); the existing
`'/admin-hours/'` line itself is an unchanged context line. `apiCache.test.ts`'s
diff **is** admin-hours-relevant: it replaces a single assertion against
`/admin-hours/report` — not a route this app has anywhere — with eleven
assertions against the client's actual GET paths (`/summary` with its real
query string, `/entries/my`, `/entries`, `/entries/export`, `/active`,
`/active-sessions`, `/pending-count`, `/compliance/{id}`, `/categories`,
`/categories/{id}/qr-data`, `/event-mappings`), so a narrowed prefix could
no longer pass this block while leaving a real path cacheable. Ran it:
`npx vitest run src/utils/apiCache.test.ts` — 89 passed. A genuine,
positive strengthening of an admin-hours-adjacent guard test, not a
finding, but it belongs in the record rather than being hidden by a
test-file exclusion in the sweep that found it.

**Spot-verified every backend fix from passes 1-3 is still present at its
current line**, by direct grep against the file content (not inferred from
"the diff is empty"): the AH-7 org filter on `get_user_hours_compliance`'s
target-user fetch (`UserModel.organization_id == organization_id`, line
1880 — see the line-number note at the end of this paragraph); every
`with_for_update()` call site from AH-10/AH-11 and pass 3's Codex-fixed
locking findings 2/4/7. **Corrected count and labels (caught by Codex
review on this pass's own first commit):** the executable
`with_for_update()` sites are **11**, not 12, and two were mislabeled —
`approve_or_reject`'s own lock (omitted from the first draft) and
`_check_overlap`'s conditional lock (`for_update=True`, called from
`create_manual_entry`/`edit_pending_entry`) were transposed. The corrected
inventory, by function rather than by line number (see the note below for
why): `clock_in`'s `User` lock, `_get_active_session`'s entry lock,
`create_manual_entry`'s `User` lock, `edit_pending_entry`'s two locks,
`approve_or_reject`'s lock, `bulk_approve`'s member-then-entry locks,
`_check_overlap`'s conditional lock, and the two event-hour-mapping
percentage locks (`create_event_hour_mapping` and
`update_event_hour_mapping`) — 11 sites, re-verified by
mapping each line number to its enclosing `async def` rather than trusting
the first draft's labels; and the quarterly-compliance rejection logic from
pass 3's finding 8 (the `ValueError` raised before any per-requirement
query runs when a quarterly requirement is requested for a non-current
year).

**Line-number note:** this pass's own code changes (AH-15, then its
TOCTOU follow-up below) shifted every line number after them in the file
twice within this same pass — the first draft's "1561," the second
draft's "1577," and Codex's own "1587" were each correct only against the
commit they were written against. Rather than publish a fourth set of
citations equally likely to go stale against a fifth commit, this
paragraph and the ones above name functions; the two places below that
still cite line numbers (AH-15's own `Where`, and the AH-7 org filter at
line 1880) are checked against the final commit on this PR and are not
expected to shift again, since no further code changes are planned.

**Route inventory re-enumerated mechanically** (`grep -c "^@router\."` plus a
`Depends(...)` extraction, not a manual count): **27/27**, matching every
prior pass. 11 routes carry `Depends(get_current_user)`, 16 carry
`Depends(require_permission("admin_hours.manage"))`, 27 carry
`Depends(get_db)` — no ungated route, one uniform permission string (no
`.view`/`.manage` mix to check for the XC-2 pattern), consistent with pass
1-3's identical finding.

**Confirmed still open, unchanged:** both deliberate product-decision items
from pass 1 (the unconditional per-org SoD self-approval guard, and
`credit_event_attendance`'s resync path growing an already-`APPROVED` entry
without re-review) — re-verified against the current, now-modified
`admin_hours_service.py`; neither sits inside `update_event_hour_mapping`
(AH-15's fix) or `export_entries_csv` (AH-16's flag), and both functions'
own code is unchanged. Cross-referenced and dated in
`docs/KNOWN_LIMITATIONS.md`'s "Admin hours" row, alongside the new AH-16
entry.

**One backend fix and one carried-forward flag this pass, not "no code
changed."** The declared-scope diff against `4ba836420` genuinely found
nothing (all four application files were byte-identical at that point);
AH-15 and AH-16 were found by re-reading `admin_hours_service.py`'s own
code directly — the same re-verification step that spot-checked every
prior fix above — not by the diff, which cannot surface a bug that
predates the diff's own baseline. A "zero diff" scope check is not a
substitute for reading the code it's re-verifying.

## Completion gate (pass 4)

| Check                                                                                                                        | Result                                      |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                | clean (0 violations)                        |
| `black --check app/ tests/ alembic/`                                                                                         | clean                                       |
| `isort --check-only app/ tests/ alembic/`                                                                                    | clean (isort, CI's pinned version)          |
| `python3 scripts/validate_migrations.py --strict`                                                                            | PASSED — single head                        |
| backend tests, scope (`-k "admin_hours"`)                                                                                    | 92 passed (88 + 4 new), 1 pre-existing skip |
| backend tests, full suite (AH-15 touches a shared locking pattern — extra diligence)                                         | 12365 passed, 21 pre-existing skips         |
| `npm run typecheck` (frontend)                                                                                               | 0 errors                                    |
| `npm run lint` (frontend)                                                                                                    | 0 errors, 0 warnings                        |
| `vitest run` — `entryTimes.test.ts`, `moduleFetchIntegrity.test.ts`, `createApiClient.test.ts`, `exportCsv.behavior.test.ts` | 4 files, 53 passed                          |
| `vitest run` — `apiCache.test.ts` (admin-hours-relevant guard, found by widening the consumer sweep)                         | 89 passed                                   |

**Correction (Codex review on this pass's second commit, before AH-15/AH-16
were found):** the first two drafts claimed passes 1-3's frontend
guard-test suite was "re-confirmed still passing," but the recorded gate
only ran `npm run typecheck`/`npm run lint` — neither executes Vitest, so
that claim described a validation that was never performed. Actually run
(`npx vitest run` against the four files pass 3's own guard tests live
in): 4 files, 53 tests, all pass — genuinely re-confirmed rather than
assumed from an unrelated command's exit code. These four files are
unaffected by AH-15's backend-only fix, so their count is unchanged from
passes 1-3; AH-15's own new tests are counted in the backend rows above.

---

## Pass 3 (2026-09-05)

**Backend:** `app/api/v1/endpoints/admin_hours.py` (1,061 L, 27 endpoints),
`app/services/admin_hours_service.py` (1,883 L), model `app/models/admin_hours.py`,
schema `app/schemas/admin_hours.py`.
**Frontend:** the 26-file `modules/admin-hours/` module (grown from pass 2's 21
via three new UI-only files — see below) plus the same 6 outside consumers pass
2 established: `components/member-profile/AdminHoursSection.tsx`,
`pages/events-settings/HourTrackingSection.tsx`, `pages/Dashboard.tsx`,
`pages/MemberProfilePage.tsx`, `pages/ComplianceRequirementsConfigPage.tsx`,
`modules/membership/pages/CheckInStationPage.tsx`.
**Migrations:** none since pass 1 — confirmed by content-grepping every
migration file added since pass 2's merge for an `admin_hours`/`AdminHours`
reference, not by filename.

> **Correction (Codex review round on this open PR):** the paragraph
> below this notice, and the "0 fixes, 0 flagged" conclusion this section
> originally reached, were wrong on two independent counts, both raised by
> Codex review comments and verified against the actual repository rather
> than taken on the bot's word:
>
> 1. **The stated reason for skipping the pass-2 diff was false.**
>    `git merge-base --is-ancestor 991c04d2 <this-PR's-first-commit>` succeeds
>    — `991c04d2` (the pass-2 merge commit) is a genuine, two-parent merge
>    commit and a first-parent ancestor of this PR. There was no shallow-clone
>    or squash problem; the diff that was skipped was available the whole
>    time. Re-run below.
> 2. **Three real bugs were living in the exact code this pass reviewed and
>    called clean**: a lost-duration DST fall-back fold bug in the new
>    `entryTimes.ts` helper, a falsy-zero bug in the at-risk-threshold
>    override, and a quarterly-compliance calculation that ignored the
>    endpoint's own `year` argument. A fourth and fifth issue — the manual-entry/
>    edit-entry overlap check and the entry-mutation paths all being unlocked
>    read-then-write races — were also real, on code this pass explicitly
>    re-verified (AH-12) without checking for the concurrency half of that
>    invariant. See "Codex review round" below for all six, with fixes.
>
> The original text of this section (methodology paragraph and the "no new
> findings" close) is kept below, struck through in spirit but left readable,
> immediately followed by the corrected diff and findings — deleting a wrong
> security conclusion outright is worse than showing what was wrong and what
> replaced it.

### Scope (as originally written — see correction above)

Read the current `admin_hours.py`, `admin_hours_service.py`, and
`admin_hours.py` (model) directly rather than diffing pass 2's merge commit —
this repo's git history is shallow beyond a certain point in this environment
(`git fetch --unshallow` recovered full history, but the pass-2 PR's exact
merge commit reference in this doc, `991c04d2`, does not correspond to a
first-parent merge commit reachable from `main`'s current linear history,
likely a squash), so the fixes below were re-verified against the file
contents themselves — every claim is "read at its current line," not "diffed
against a hash."

**One backend commit landed since pass 2, and it is a correctness fix with no
security dimension**, confirmed by reading its diff directly
(`eb9c2f957`, 2026-08-31, "Stop requirement progress crashing for members who
logged hours"): `get_user_hours_compliance`'s percentage calculation divided a
MySQL `Decimal` (from `func.sum`) by a JSON-derived `float`
(`required_hours`), raising `TypeError` for any member who had logged approved
hours against the category — the empty-sum `or 0` fallback happened to
produce an `int`, so the endpoint only worked for members it had nothing to
report about. Fixed by using the `hours_from_minutes` helper the module's five
other call sites already use, and grading against the un-rounded
`total_minutes / 60.0` rather than the rounded display value. The AH-7
org-scoping filter this calculation sits inside (`UserModel.organization_id ==
organization_id` on the target-user fetch, confirmed still present at its
current line) is untouched by this diff. No migration touches an admin-hours
table since pass 1.

**Frontend: extended scope to cover a change pass 2's own listed outside
consumer went through outside this rotation, which a preliminary pass at this
same iteration missed entirely.** Two PRs (#2233, #2236, both merged
2026-09-04/05, both outside the security-review rotation) changed
`Dashboard.tsx`'s admin-hours summary read — the exact file pass 2 named as
one of the module's 6 outside consumers. Since a security-review pass's job is
to re-verify everything that changed in its declared scope since the last
pass, not only the module's own files, this pass reads both PRs' effect on the
current code rather than treating them as pre-verified because a bot reviewed
them on GitHub:

- **PR #2233** removed a client-side `admin_hours.view` permission gate on the
  dashboard's summary read. Verified this matches actual server behavior: the
  `GET /admin-hours/summary` endpoint (`admin_hours.py:809`) depends only on
  `get_current_user`, no `require_permission` — no default position or rank
  grants `admin_hours.view`, so the removed gate was blocking a read the
  backend has always allowed, leaving every ordinary member's card reading
  "Unavailable." Confirmed no backend permission changed; this is a
  client-side-only fix with no security dimension.
- **PR #2236** (a same-day follow-up after Codex review caught two P1
  consequences of #2233 going unconditional) fixed a genuine defect
  #2233 introduced: `Dashboard.tsx` called `getSummary()` with no `userId`,
  so a caller **holding** `admin_hours.manage` (an officer) got the whole
  organization's total under a card headed "My Hours" — before #2233 this
  only reached wildcard-permission holders (everyone else was gated out of
  the request), so removing the gate widened a latent cross-member data
  exposure to every officer. It also sent bare `YYYY-MM-DD` date bounds,
  which `_parse_optional_date` parses as UTC midnight — the endpoint filters
  `clock_in_at <= end_date`, so every entry logged "today" fell outside the
  month, and the unconverted start cut at UTC midnight rather than the
  department's, pulling in the previous month's tail for any department west
  of UTC.

  **Re-verified fixed at the current code** (`frontend/src/pages/Dashboard.tsx`
  lines ~945–992): `getSummary` is now called with
  `userId: currentUser?.id` explicitly, and both bounds go through
  `startOfReportingDayUTC`/`endOfReportingDayUTC`
  (`modules/admin-hours/utils/reportingRange.ts`, a new file this pass) rather
  than bare date strings. Read `reportingRange.ts` in full: it converts a
  local calendar day to a UTC instant via the existing `localToUTC` helper
  with `useTimezone()`, and the end bound is computed as "midnight opening the
  next day, minus one millisecond" so the whole selected day is covered
  without spilling into the next — correct, and consistent with
  `AdminHoursPage.tsx`'s own use of the same helpers (see below). No new
  by-id query or FK write is involved; this is a request-shaping fix on an
  already self-scoped read.

**Three new files in the module itself, all client-side form UX, no new
server surface:** `utils/entryTimes.ts` (pure date-math for the manual-entry
and pending-review edit forms — `addHours`, `syncEndToStart`),
`components/QuickDurationButtons.tsx` (1/2/4/8-hour preset buttons), and
`utils/reportingRange.ts` (above), wired into `AdminHoursPage.tsx` and
`PendingReviewTab.tsx`. Read all three in full. None issues a network call —
they only pre-fill the `clock_in_at`/`clock_out_at` fields that flow into the
existing, already-reviewed `create_manual_entry`/`edit_pending_entry` submit
paths, whose server-side guards (AH-1's future-time rejection and 24h cap,
AH-12's parity guards including the overlap re-check) apply identically
regardless of how the client arrived at the value. Also verified
`AdminHoursPage.tsx`'s own `fetchMySummary` calls (initial load, post-clock-out,
post-manual-submit) all pass `userId: currentUserId` explicitly — the same
scoping fix as `Dashboard.tsx`, applied independently in this file already
before this pass, not introduced by it.

Swept the full 26-file module plus all 6 outside consumers for the standing
pitfalls: `window.confirm`/`alert`/`prompt` (0 hits), `dangerouslySetInnerHTML`
(0 hits), banned `.toLocale*`/`date-fns`/`toISOString().slice` (0 hits), and
direct `fetch(`/raw `axios` imports (0 hits outside comments and the guard
tests themselves — `moduleFetchIntegrity.test.ts`'s two scans, from AH21-1/
AH21-4, still pass against the module's larger file set).

### Re-verification of pass-1/pass-2 fixes (AH-7 through AH-14, AH21-1 through AH21-4)

Read the current `admin_hours_service.py`, `admin_hours.py` (endpoint), and
the frontend files directly (not re-cited from prior passes):

- **AH-7** — `get_user_hours_compliance`'s target-user fetch still filters
  `UserModel.organization_id == organization_id` (line ~1751), alongside the
  unrelated `eb9c2f957` percentage-calculation fix above.
- **AH-8** — `clock_out` still filters `organization_id`.
- **AH-9** — `update_category` still routes through
  `apply_updates(category, kwargs, skip={"organization_id", "id"})`.
- **AH-10** — `clock_in`'s `User`-row lock (`select(User.id)...with_for_update()`,
  line 226) followed by the locking active-session read is unchanged.
- **AH-11** — both `create_event_hour_mapping` and `update_event_hour_mapping`
  still lock their percentage-sum queries (`with_for_update(of=EventHourMapping)`
  and the complete-locked-set fix respectively, lines 1388/1462).
- **AH-12** — `edit_pending_entry` still applies the future/24h/overlap guards.
- **AH-13** — `_parse_optional_date` still guards all four date-accepting
  endpoints (`list_my_entries`, `list_all_entries`, `export_entries`,
  `get_summary`).
- **AH-14** — `credit_event_attendance`'s stale-cleanup and idempotency
  queries, and `delete_event_attendance_entries`, all still filter
  `organization_id` (re-read in full at lines 1576–1713); the resync branch's
  in-place `duration_minutes` update without re-running
  `_determine_post_clockout_status` is unchanged — see "Confirmed still open"
  below.
- **AH21-1/AH21-4** — `adminHoursEntryService.exportCsv` still routes through
  the shared `createApiClient()` with `responseType: 'blob'` and `timeout: 0`;
  `moduleFetchIntegrity.test.ts`'s bare/`window`/`globalThis`/`self` `fetch(`
  scan and its direct-`axios`-import scan both still pass.
- **AH21-3** — `createApiClient.ts`'s blob-error-JSON-decoding fix is
  unchanged (verified by re-reading the interceptor, not just re-running its
  test).

**Route inventory — re-enumerated from scratch** (AST-equivalent: every
`@router.<verb>` decorator counted and its `Depends(...)` read): **27/27**,
unchanged from pass 1/2. Every route carries either `Depends(get_current_user)`
or `Depends(require_permission("admin_hours.manage"))` — no ungated route, no
mix of `.view`/`.manage` permission strings to check for the XC-2 pattern (the
module uses exactly one permission string for every gated route). Self-scoped
routes (`GET /active`, `GET /entries/my`, `GET /summary`,
`GET /compliance/{user_id}`) re-read directly: `get_summary` and
`get_user_hours_compliance` both force `effective_user_id` to the caller's own
id unless `current_user.positions`/`.permissions` includes
`admin_hours.manage`/`compliance.view`/`*` — independent of the client-supplied
`user_id` query param, matching pass 2's description exactly.

Freshly re-swept every `select(...)` call site in the service (~65 sites) for
a missing `organization_id` filter: none found. Line counts in this doc's
per-pass headers are measured at different points and are not a reliable
diff proxy on their own (the file's current 1,883 L vs. pass 2's stated
1,780 L is a larger gap than the single `eb9c2f957` commit's own +17/-3 diff
accounts for) — this pass verified scope by reading `git log --follow`'s full
commit list for the file and confirming `eb9c2f957` is the only commit
between pass 2's last real change and `HEAD`, not by reconciling line counts.
The two
by-id `User` fetches with no visible org filter (`force_clock_out`'s and
`edit_pending_entry`'s `select(User).where(User.id == entry.user_id)`, used
only to build a display name in the endpoint file) resolve `entry.user_id`
from an already-org-scoped `AdminHoursEntry`/entry object fetched earlier in
the same function — the checklist's named exception, not a gap.

Checked `admin_hours.py` (model) and `admin_hours.py` (schema) for drift: both
`ondelete="SET NULL"` foreign keys (`events.id`, `event_rsvps.id` on
`AdminHoursEntry`) are `nullable=True`; no new column or table since pass 1.

### Confirmed still open — unchanged from pass 1/2

Re-read both items against the current code:

- **Per-org SoD toggle (AH-4 refinement)** — the self-approval guard
  (`assert_different_person` in `approve_or_reject`; the `skipped_self` skip
  in `bulk_approve`) is still unconditional. Unchanged, still deliberate.
- **`credit_event_attendance`'s resync path can grow an already-APPROVED
  entry past its category's auto-approve threshold without re-review** —
  re-read the resync branch (lines 1643–1657) directly: `duration_minutes` is
  still updated in place with no call to `_determine_post_clockout_status`.
  Unchanged, still deliberate per the method's own docstring. Both items
  remain mirrored in `docs/KNOWN_LIMITATIONS.md` (added pass 2), re-read there
  too — still accurate.

**No new findings, no code changes this pass.** (Wrong — see the correction
notice at the top of this pass, and the section immediately below.)

### Codex review round — the actual pass-2..pass-3 diff, and 6 findings

**Methodology fix, done properly this time.** `git merge-base --is-ancestor
991c04d2 a3504199` (this PR's first commit) exits 0. Restricting the diff to
admin-hours-relevant paths (the module itself plus the outside consumers this
doc already tracks) rather than the whole-repo diff (397 files, unrelated
scheduling/services/auth work merged into `main` in between) gives the actual
scope pass 3 should have reviewed:

```
git diff --stat 991c04d2..a3504199 -- \
  frontend/src/modules/admin-hours \
  frontend/src/pages/MemberProfilePage.tsx \
  frontend/src/pages/ComplianceRequirementsConfigPage.tsx \
  frontend/src/pages/Dashboard.tsx \
  frontend/src/components/member-profile \
  frontend/src/pages/events-settings
```

15 files, +2174/-656: `PendingReviewTab.tsx`, `QuickDurationButtons.tsx`,
`AdminHoursPage.test.tsx`, `AdminHoursPage.tsx`, `entryTimes.test.ts`,
`entryTimes.ts`, `ComplianceRequirementsConfigPage.tsx`, `Dashboard.tsx`,
`MemberProfilePage.tsx`, `events-settings/AttendanceSection.tsx` and
`events-settings/index.ts`, plus three unrelated `member-profile/*` files
(`ContactInfoSection.tsx`, `EmergencyContactsSection.tsx`,
`VisibilityControl.tsx`/`.test.tsx` — a contact-info visibility feature, no
admin-hours import). Disposition of each in-scope file:

- **`entryTimes.ts` / `AdminHoursPage.tsx` / `PendingReviewTab.tsx`** — the
  DST fold bug, finding 6 below. Fixed.
- **`ComplianceRequirementsConfigPage.tsx`** — a label/`aria-describedby`
  accessibility pass plus a Pitfall-#19-style notice that
  `grace_period_days` is stored but not read by any compliance calculation
  (pre-existing, unrelated to this rotation's scope — not an admin-hours
  finding). No admin-hours logic changed.
- **`Dashboard.tsx`** — already reviewed correctly by the original text of
  this pass (PRs #2233/#2236, quoted above); re-confirmed against this diff
  directly, no further finding.
- **`MemberProfilePage.tsx`** — layout-only reorganization of where the
  admin-hours summary tile renders plus an "only show if there's content"
  guard; the actual fetch (`fetchAdminHours`, gated on
  `isSelf || checkPermission('admin_hours.manage')`, both client-side
  convenience and independently enforced server-side per AH-7/self-scoping)
  is unchanged. No finding.
- **`events-settings/AttendanceSection.tsx`, `events-settings/index.ts`** —
  new UI section, does not import the admin-hours module (grepped: no
  `adminHours`/`admin-hours`/`AdminHours` reference) — out of this feature's
  scope, not reviewed further here.

One documentation-accuracy note this re-run surfaced on its own: the original
text above claims `utils/reportingRange.ts` is "a new file this pass."
`git show 991c04d2:frontend/src/modules/admin-hours/utils/reportingRange.ts`
succeeds — the file already existed at the pass-2 merge commit. It was
introduced by `5ec8a35d9` ("Rework the personal Admin Hours view around what
a member needs"), before pass 3 began, and the diff above confirms it did
not change again between 991c04d2 and this PR. The file's own review (the
UTC-day-bounds description above) is accurate; only its "new this pass"
provenance claim was wrong.

**Six Codex findings on this PR, all verified against the code directly
(not taken on the bot's word) and all real:**

1. **Methodology** — covered above.
2. **HIGH — unlocked overlap checks on manual hour entries (Pitfall #27).**
   `create_manual_entry` and `edit_pending_entry` both ran `_check_overlap`
   (a plain, unlocked `SELECT COUNT(*)`) and then inserted/saved — a classic
   read-then-write race. Two simultaneous manual-entry submissions for the
   same member (or an edit racing a create) could each see zero overlap and
   both persist overlapping entries. **Fixed:** both methods now lock the
   member's own `User` row (`with_for_update()`, the same "lock the
   guaranteed parent row" pattern AH-10 established for `clock_in`) before a
   `_check_overlap(..., for_update=True)` locking read.
   `edit_pending_entry` locks the `User` row _before_ re-fetching the entry
   itself (see finding 4), in the same order `create_manual_entry` uses, so
   the two methods can't lock the two rows in opposite sequences and
   deadlock against each other.
3. **MEDIUM — zero at-risk-threshold override discarded.**
   `get_user_hours_compliance` computed the effective threshold as
   `best_profile.at_risk_threshold_override or config.at_risk_threshold` —
   `or` treats a deliberate override of `0` (a value the schema explicitly
   permits, and which `training_compliance.py`'s identical field already
   handles correctly) the same as "no override," silently substituting the
   org default. A profile configured to grade any shortfall `non_compliant`
   with no at-risk buffer had that choice discarded. **Fixed:** an explicit
   `is not None` check.
4. **MEDIUM — missing row locks on entry mutation paths (Pitfall #27).**
   `edit_pending_entry`, `approve_or_reject`, and `bulk_approve` all read a
   `PENDING` entry with a plain `SELECT` before mutating it. One officer
   editing an entry's duration while another approves it could both pass the
   pending-state check, and the two updates could combine into an approved
   entry containing hours the approver never reviewed. **Fixed:** all three
   now fetch with `.with_for_update()`. `bulk_approve` additionally processes
   `entry_ids` in sorted (not client-supplied) order — two concurrent
   bulk-approve calls over overlapping id sets, each locking rows in
   whatever order the caller happened to list them, could otherwise lock in
   opposite sequences and deadlock, the same lock-order-inversion shape
   AH-11 hit and fixed on event-hour-mapping percentage locking.
5. **MEDIUM — quarterly compliance ignored the requested year.** For a
   quarterly requirement, `get_user_hours_compliance` built both period
   bounds from `date.today().year` regardless of the endpoint's own `year`
   argument, so `GET /compliance/{user_id}?year=2024` silently graded the
   _live_ 2026 quarter under a response whose annual requirements were
   correctly graded against 2024. **Fixed:** a quarterly requirement now
   grades only when `year == date.today().year` (there is no client-supplied
   quarter number, so a different year has no "current quarter" to answer
   against) and is skipped — not silently mis-dated — otherwise.
6. **MEDIUM — DST fold bug in `entryTimes.ts`'s duration presets.**
   `addHours`/`syncEndToStart` compute a target instant correctly in real
   UTC math, but return only a local wall-clock string. During a DST
   fall-back, that string can denote either of the hour's two real
   occurrences — `localToUTC` always resolves it back to the earlier one —
   so a caller that re-parses the string a second time at submit can
   silently lose up to an hour off the selected duration. Concretely:
   `addHours('2026-11-01T00:30', 2, 'America/New_York')` returns
   `'2026-11-01T01:30'` (correct as _displayed_), but re-parsing that string
   at submit yields only a 1-hour entry instead of 2. **Fixed:** new
   `addHoursExact`/`syncEndToStartExact` return the display string paired
   with the exact UTC instant that produced it (`DerivedEndTime`); a new
   `resolveEndUtc(local, pinned, timezone)` uses that instant when the field
   still matches what was derived (and transparently falls back to ordinary
   parsing the moment the member retypes the field by hand, or the start
   date shifts the end by a calendar-day count rather than a fixed
   duration). `AdminHoursPage.tsx` and `PendingReviewTab.tsx` both carry the
   pin alongside their existing `clock_out_at` state and resolve through it
   at submit. Regression tests in `entryTimes.test.ts` reproduce the exact
   1-hour-short bug against the un-pinned path and assert the pinned path
   preserves the full 2 hours across the fold.

None of these were "flagged, not fixed" — all six are fixed in this PR, with
guard tests (`tests/test_admin_hours_service.py`'s new
`TestCreateManualEntryLocking`, `TestEditPendingEntryLocking`,
`TestApproveOrRejectLocking`, `TestBulkApproveLocking`,
`TestAtRiskThresholdOverrideZero`, `TestQuarterlyComplianceRequestedYear`;
`entryTimes.test.ts`'s new `DST fall-back fold` block).

### Codex follow-up round — 2 more findings on the fix commit (`ef103f81c`)

Codex reviewed the commit that closed the six findings above and posted two
more, both against code that same commit had just changed. Both verified
real against the current code (not taken on the bot's word) and both fixed.

7. **MEDIUM — `bulk_approve` and `edit_pending_entry` still didn't share one
   lock order (Pitfall #27), so they could still deadlock.** The finding-4
   fix above sorted `bulk_approve`'s own batch of entry ids before locking
   them, and had `edit_pending_entry` lock the owning member's `User` row
   before the entry row — but `bulk_approve` never locked any `User` row at
   all, only entry rows. That's two different lock orders, not one shared
   one, and the two can still deadlock: `edit_pending_entry`'s locking
   overlap check (`_check_overlap(..., for_update=True)`) locks _every_
   overlapping entry for that member, not just the one being edited — so a
   batch containing two entries for the same member can deadlock against a
   concurrent edit on one of them:

   ```
   bulk_approve:        locks entry A (sorted-first) ... waits on entry B
   edit_pending_entry:   locks User(M), locks entry B, overlap-check waits on entry A
   ```

   Each transaction holds what the other needs — InnoDB aborts one, surfaced
   as a `500`. **Where:** `app/services/admin_hours_service.py:1051`
   (`bulk_approve`). **Fix:** `bulk_approve` now looks up the distinct set
   of members who own entries in the batch (an unlocked `SELECT ...
DISTINCT user_id ... WHERE id IN (...)`) and locks each member's `User`
   row, in sorted id order, _before_ locking any entry row — the same
   "member rows first, then entry rows, both in a stable order" protocol
   `edit_pending_entry` already followed on its own. Whichever transaction
   reaches a shared member row first now serializes the other on that lock
   directly; neither can end up holding one entry while waiting on another
   that the other side holds. **Guard tests:**
   `TestBulkApproveMemberRowLocking` (new) — asserts the owner lookup is
   unlocked, both member-row locks precede both entry-row locks, member
   locks are taken in sorted id order (not lookup order), and a batch with
   duplicate owners locks that member's row only once; `TestBulkApproveLocking`'s
   two existing tests updated for the new query sequence;
   `TestBulkApproveSeparationOfDuties`'s two existing tests updated the
   same way.

8. **MEDIUM — the quarterly-compliance fix (finding 5, above) replaced a
   wrong answer with a missing one.** Grading a quarterly requirement for a
   non-current year has no meaning (there's no client-supplied quarter
   number, so a past/future year has no "current quarter" to answer
   against) — finding 5 fixed the mis-dated grading by `continue`-ing past
   the requirement instead. That traded a wrong answer for a silently
   incomplete one: a profile with both an annual and a quarterly
   requirement, requested for a past year, now returns `200 OK` with only
   the annual item — a caller has no way to distinguish that from "this
   profile never had a quarterly requirement." **Where:**
   `app/services/admin_hours_service.py:1894`
   (`get_user_hours_compliance`). **Fix:** reject the request outright
   instead of answering with an incomplete list. Before any per-requirement
   query runs, the method now checks whether the applicable profile has a
   quarterly requirement and the requested year isn't the current one; if
   so it raises `ValueError` — this module's existing convention for a
   business-rule rejection (`update_category` routes through
   `apply_updates`, which raises `ValueError` for the same reason). The
   endpoint (`app/api/v1/endpoints/admin_hours.py`) previously caught every
   exception from this call as a bare `500`; it now catches `ValueError`
   first and returns `400`, matching CLAUDE.md's documented `try: ...
except ValueError: 400 / except Exception: 500` pattern already used
   elsewhere in this same file — this endpoint was the one place in the
   module that hadn't adopted it, since nothing had ever raised
   `ValueError` from this call site before. No response-schema change: this
   is a rejected-request shape (an error), not a new "not evaluated" field
   on `AdminHoursComplianceItem` — adding such a field was considered and
   rejected, since `status` is a free string the frontend renders through a
   fixed switch (`AdminHoursPage.tsx`'s `complianceStatusStyle`) that falls
   through any unrecognized value to a red "Behind" badge, which would have
   been a worse, actively misleading outcome for a value meaning "we don't
   know." The one shipped caller of this endpoint never passes an explicit
   `year` (always the default, current-year request), so this changes no
   in-app behavior — recorded in `CHANGELOG.md` anyway because the endpoint
   is still public API surface. **Guard tests:**
   `TestQuarterlyComplianceRequestedYear` extended with
   `test_quarterly_requirement_for_a_past_year_is_rejected`,
   `..._for_a_future_year_is_rejected`, and
   `test_mixed_profile_past_year_rejects_rather_than_dropping_quarterly`
   (the exact both-annual-and-quarterly scenario the finding names, which
   also asserts only the user and compliance-config queries ran — proving
   the rejection happens before any partial data is assembled, not merely
   that the final list came back empty).

## Completion gate (pass 3, corrected, updated for the Codex follow-up round)

| Check                                                   | Result                                   |
| ------------------------------------------------------- | ---------------------------------------- |
| `flake8 app/ tests/ alembic/`                           | clean (0 violations)                     |
| `black --check app/ tests/ alembic/`                    | clean                                    |
| `isort --check-only app/ tests/ alembic/`               | clean (isort 9.0.1, CI's pinned version) |
| `python3 scripts/validate_migrations.py --strict`       | PASSED — 422 revisions, single head      |
| backend tests, scope (`-k "admin_hours or compliance"`) | 392 passed, 1 pre-existing skip          |
| backend tests, full suite                               | 10892 passed, 21 pre-existing skips      |
| `npx tsc --noEmit` (frontend)                           | 0 errors                                 |
| `npx eslint .` (frontend)                               | 0 errors, 0 warnings                     |
| `npx vitest run` — `entryTimes.test.ts`                 | 22 passed (11 new)                       |

6 backend/frontend fixes landed in the first fix commit of this pass
(findings 2-6 above are 5 distinct code changes; finding 1 is the
methodology correction that surfaced them), plus this doc's own correction.
The original "no code changes this pass" and "no new findings" lines above
are wrong and are kept only for the record — see the correction notice at
the top of this pass. A second, follow-up commit fixed findings 7 and 8
above, both raised by Codex against the first fix commit itself — bringing
this pass's total to 8 findings, 8 fixed, across two commits. Backend test
counts (392/10892) reflect that second commit; the frontend counts are
unchanged since neither follow-up finding touched frontend code.

---

## Pass 1 (2026-08-26/27)

**Backend:** `app/api/v1/endpoints/admin_hours.py` (1,052 L, 27 endpoints),
`app/services/admin_hours_service.py` (1,780 L), model `app/models/admin_hours.py`,
schema `app/schemas/admin_hours.py`. Touches `app/services/event_service.py`
(3 call sites threading `organization_id` into a signature change).
**Frontend:** `modules/admin-hours`; not reviewed this pass — backend only,
per rotation scope
**Migrations:** none touched this iteration

---

## Scope

Read in full via three parallel background agents: (A) the endpoint file
end-to-end, (B) the service file's first ~970 lines, (C) the service file's
remaining ~810 lines through EOF. This module is explicitly labeled
HIGH-sensitivity in prior audits — an `admin_hours.manage` holder both logs
their own hours into this pool **and** approves entries from it, so the
self-approval control is the module's core invariant.

Prior context read first: `docs/module-audit/admin-hours.md` (iteration 15)
and `docs/app-review/admin-hours.md` (4 passes, prefix AH2, through
2026-08-09). Both were exhaustive — this pass does not re-derive AH-1
through AH-6, and starts from what grew since 2026-08-09 (endpoint file
+5 L, service file +212 L) plus the one item those passes deliberately left
as a product decision.

## Verified good ✅ (re-confirmed, not re-derived)

- **AH-1** — `create_manual_entry` always starts `PENDING`, rejects a future
  `clock_in_at`/`clock_out_at`, and caps duration at `MAX_MANUAL_ENTRY_MINUTES`
  (24h).
- **AH-2** — `auto_close_stale_sessions` takes an optional `organization_id`;
  the per-org endpoint passes the caller's org, the global scheduled task
  omits it to sweep every org.
- **AH-3** — an auto-approved clock-out stamps `approved_at` (`approved_by`
  stays `None` to denote a system approval).
- **AH-4 / AH-6 (separation of duties)** — the single-entry approve path
  (`approve_or_reject`) still calls `assert_different_person`; `bulk_approve`
  still **skips** (never approves, never aborts the batch) any entry the
  approver owns, tracked via `skipped_self`.
- **AH-5** — `_get_active_session`, `_check_overlap`, and `delete_category`'s
  active-session count all still filter `organization_id`.
- **No impersonation** — `create_manual_entry` sets `user_id` from
  `current_user`, never from the request body; `AdminHoursEntryCreate`
  exposes no `user_id`/`organization_id` field.
- Every client-supplied FK id that gets persisted (`category_id` on
  `clock_in`, `create_manual_entry`, `edit_pending_entry`;
  `admin_hours_category_id` on `create_event_hour_mapping`) is validated
  in-org before storage.
- No SQL injection, no LIKE/ilike anywhere in the module, `SafeCsvWriter`
  used for the entries export (not raw `csv.writer`).

## Findings

### AH-7 — HIGH — `get_user_hours_compliance` resolved a target user with no org filter — ✅ FIXED

**What:** `GET /compliance/{user_id}` restricts **non-admin** callers to
their own id, but any caller holding `admin_hours.manage` /
`compliance.view` / `*` could pass **any** `user_id`, including one from a
different organization. The service then fetched that `User` row
(`select(UserModel).where(UserModel.id == user_id)`, no org filter) and used
its `membership_type`/`positions` to pick a compliance profile from the
**caller's own org**, plus a hours-sum query that also carried no org
filter.
**Where:** `app/services/admin_hours_service.py` — the `User` fetch and the
per-requirement hours-sum query inside `get_user_hours_compliance` (was
unscoped on both).
**Failure scenario:** an officer in Org A with `compliance.view` calls
`GET /compliance/{some-Org-B-user-id}`. The target user's row resolves
regardless of tenant; their `membership_type`/`positions` are matched
against Org A's compliance profiles, and a `category_id` collision (in-org
category ids are UUIDs, so unlikely but not structurally prevented by this
query alone) would sum that user's hours into the response. At minimum this
is a cross-tenant existence/attribute oracle on `User`; independently
identified by two separate review agents (endpoint-side and service-side),
which is why it's rated HIGH despite the hours data itself rarely lining up
in practice — the `User` row and its membership/position data is a real,
reachable cross-tenant read regardless.
**Fix:** both queries now filter `organization_id` — the `User` fetch
directly, and the hours-sum query for defense-in-depth consistency with
every other by-id query in this file (the category id it also filters was
already org-validated earlier in the function, so this one was likely
non-exploitable on its own, but the invariant should hold uniformly).

### AH-8 — LOW — `clock_out` was the one query in this file not yet org-scoped — ✅ FIXED

**What:** `clock_out` filtered only `id` + `user_id` + `status == ACTIVE`,
with no `organization_id` predicate — the exact class of gap AH-5 closed
everywhere else in this module. Not currently exploitable (one org per
user, so `user_id` alone happens to scope correctly), but inconsistent with
the codebase's own stated invariant, and notably: a same-day commit
(`aebfbd84`, part of the apparatus/NFC feature's own review) fixed the
identical shape on the sibling method `clock_out_by_category` and its
commit message explicitly deferred `clock_out` itself "for the Admin Hours
module's own rotation turn" — i.e., this pass.
**Where:** `app/services/admin_hours_service.py` (`clock_out`).
**Fix:** added an `organization_id` parameter, threaded through from
`clock_out_by_category`'s internal call and the endpoint, filtering the
query the same way its sibling already does.

### AH-9 — MED — `update_category` used a blind `setattr` loop — ✅ FIXED

**What:** `for key, value in kwargs.items(): setattr(category, key, value)`.
The method's own docstring already documented the intended behavior
("setting description=None clears it"), but a blind loop applies an
explicit null to **any** field including NOT NULL columns (`name`,
`require_approval`, `is_active`, `sort_order`) — which would reach
`flush()` and raise an unhandled `IntegrityError` (500) instead of a clean 400.
**Where:** `app/services/admin_hours_service.py` (`update_category`).
**Fix:** routed through `apply_updates`, which is the drop-in replacement
for exactly the behavior the docstring already promised — nullable columns
still clear on an explicit null, NOT NULL columns now raise a clean
`ValueError` instead of crashing at flush.

### AH-10 — MED — `clock_in` was a read-then-write race with no lock (Pitfall #27) — ✅ FIXED

**What:** `clock_in` reads `_get_active_session` (a plain SELECT) to check
"no other active session," then inserts a new ACTIVE entry — no row lock
anywhere in between. Two concurrent clock-in requests for the same user
(a double-tap, or two open tabs/devices) could both pass the check and both
insert an ACTIVE row, corrupting the "one active session at a time"
invariant `clock_out`/`get_active_session` depend on.
**Where:** `app/services/admin_hours_service.py` (`clock_in`).
**Fix:** both halves Pitfall #27 requires: locks the caller's own `User`
row first (guaranteed to exist, one per user — the same "lock a guaranteed
parent row" pattern used for SKT-4 in this rotation), then makes the
active-session check itself a locking read (`_get_active_session` gained a
`for_update` parameter, used only here — the plain read path,
`get_active_session`, is unaffected).

### AH-11 — LOW/MED — event-hour-mapping percentage totals could race past 100% — ✅ FIXED (best-effort)

**What:** `create_event_hour_mapping` and `update_event_hour_mapping` each
sum existing active mappings' `percentage` for the same source
(`event_type` or `custom_category`), then write a new/updated percentage —
with no lock on the read. Two concurrent creates/updates for the same
source could both read a total under 100 and jointly exceed it, so more
than 100% of an event's duration gets credited across categories. This is a
data-integrity issue, not a tenant-isolation or auth bypass.
**Where:** `app/services/admin_hours_service.py` (both methods' percentage
sum query).
**Fix:** added `.with_for_update()` to both sum queries. **Residual, stated
plainly:** there is no single row representing "a source" (`event_type` is
a string, not an FK to a lockable row), so this closes the race whenever at
least one mapping for the source already exists — the common case once a
source has any allocation — but does not fully close a race between two
concurrent **first** mappings for a brand-new source. A DB-level unique/
check constraint would close that gap completely; that's a schema decision
left for a future pass, not attempted here.

**Revised after Codex review:** the first version of `update_event_hour_mapping`'s
fix locked only the _other_ mappings for the source, excluding the target
row being updated (`EventHourMapping.id != mapping_id`). Codex correctly
identified a lock-order inversion this introduces: two concurrent updates
to two _different_ mappings under the same source could each lock the row
the other was about to write to (via the exclusion-based sum), then each
block writing their own row at flush — InnoDB resolves that by killing one
side as a deadlock, surfaced to the caller as a 500. Fixed by locking the
**complete** set of mappings for the source — including the target itself —
in one query, ordered consistently by `id`, before reading or writing any
of them; `other_total` is then computed in Python from that locked set. A
second transaction reaching the same source now queues behind the first
instead of each holding what the other needs. `create_event_hour_mapping`
does not have this failure mode (a fresh `INSERT` never needs to acquire a
write lock on an existing row, so there is nothing for its own write to
deadlock against). Guard test:
`test_locked_set_includes_the_target_row_itself` in
`tests/test_admin_hours_service.py`, asserting the target's own id is not
excluded from the locked query.

### AH-12 — LOW — `edit_pending_entry` skipped the guards `create_manual_entry` enforces — ✅ FIXED

**What:** editing a pending entry's times only checked ordering
(`end > start`) and a 1-minute minimum — no future-time rejection, no 24h
cap, and no overlap re-check, even though the entry can be moved just as
freely as the original manual entry could. Prior app-review passes called
this "a parity nit, not a hole" (admin-only surface, entry stays `PENDING`
under the AH-4 approval gate) and left it open; closing it needs no product
decision, just applying the same guards the sibling create path already
has.
**Where:** `app/services/admin_hours_service.py` (`edit_pending_entry`).
**Fix:** added the future check, the `MAX_MANUAL_ENTRY_MINUTES` cap, and an
overlap check via the existing `_check_overlap(..., exclude_entry_id=...)`
(already built for exactly this call, just never wired in).

### AH-13 — LOW — four `datetime.fromisoformat` call sites turned a bad date into a 500 — ✅ FIXED

**What:** `list_my_entries`, `list_all_entries`, `export_entries`, and
`get_summary` all parsed `start_date`/`end_date` query params with a bare
`datetime.fromisoformat(...)`, unguarded by any try/except — a malformed
date string raised an unhandled `ValueError` surfaced as a raw 500. Flagged
by the 2026-08-08 app-review pass as "a module-wide status-code robustness
gap... recorded for a future robustness sweep," not fixed at the time.
**Where:** `app/api/v1/endpoints/admin_hours.py`, all four endpoints.
**Fix:** a small `_parse_optional_date(value, field_name)` helper raises a
clean `HTTPException(400, ...)` on a bad value; all four call sites route
through it.

### AH-14 — LOW — `source_rsvp_id`-keyed queries carried no org filter — ✅ FIXED

**What:** `credit_event_attendance`'s stale-entry cleanup and
idempotency-existence check, and `delete_event_attendance_entries`, all
queried `AdminHoursEntry` by `source_rsvp_id` (and sometimes
`category_id`) with no `organization_id` predicate. `rsvp_id` is always
resolved server-side from an already org-scoped `EventRSVP`/`Event` in
every current caller (confirmed by reading `event_service.py`'s call
sites), so this was not reachable as cross-tenant IDOR from client input —
but it's the same inconsistency-against-the-codebase's-own-invariant class
as AH-5 and AH-8, in code added since the last audit.
**Where:** `app/services/admin_hours_service.py` (`credit_event_attendance`,
`delete_event_attendance_entries`).
**Fix:** added `organization_id` filters to all three queries;
`delete_event_attendance_entries` gained an `organization_id` parameter
(threaded through its two callers in `event_service.py`, one of which —
`_revoke_event_attendance_credit` — also gained the parameter and now
org-scopes its own RSVP lookup via a join to `Event`).

## Confirmed still open — flagged, not fixed (product/design decisions)

- **Per-org SoD toggle (AH-4 refinement)** — re-confirmed unchanged: the
  self-approval guard is unconditional by design; a genuine sole-officer
  department would need a second `admin_hours.manage` holder. Still a
  deliberate product/config decision, not a bug.
- **`credit_event_attendance`'s resync path can grow an already-APPROVED
  entry past its category's auto-approve threshold without re-review.**
  When an event is reopened and an attendee's corrected check-out time
  lengthens their session, the resync update path
  (`credit_event_attendance(resync=True)`) updates `duration_minutes` in
  place on an entry that may already be `APPROVED`, without re-running
  `_determine_post_clockout_status`. The method's own docstring documents
  this as deliberate — status/`approved_by`/`approved_at` are intentionally
  left untouched so a correction doesn't silently revoke an officer's
  already-made review decision — but the flip side is that the same
  mechanism never re-evaluates it either, so an entry can grow past a
  threshold that would have required review had it been that long from the
  start. This is officer/leader-driven (not member self-service), so lower
  severity than a raw self-credit bug, but it's a genuine gap in the
  approval-integrity model that needs a product decision (re-queue for
  review above some growth threshold? leave as-is and rely on the officer
  noticing?), not a unilateral code fix that might contradict the documented
  intent.

## Schema & migration notes

n/a — no model or migration changes this iteration.

## Guard tests added

All in `tests/test_admin_hours_service.py` unless noted:

- `TestClockOutOrgScoped` — `clock_out`'s compiled WHERE clause includes
  `organization_id`.
- `TestClockInLocking` — the User-row lock query and the active-session
  check both render `FOR UPDATE`, against `users` and
  `admin_hours_entries` respectively, in that order.
- `TestUpdateCategoryNullabilityGuard` — `name` (NOT NULL) rejects an
  explicit null; `description` (nullable) still clears.
- `TestEditPendingEntryParityGuards` — an edit that would exceed 24h, land
  in the future, or overlap another entry is now rejected the same as a
  create; the overlap check excludes the entry being edited itself.
- `TestEventHourMappingPercentageLocking` — both `create_event_hour_mapping`
  and `update_event_hour_mapping`'s percentage-sum queries render
  `FOR UPDATE`.
- `TestUserHoursComplianceOrgScoped` — the target-user fetch's compiled
  WHERE clause includes `organization_id`.
- `tests/test_event_attendance_lock.py` — updated the existing
  `delete_event_attendance_entries` call-signature assertion for the new
  `organization_id` argument.
- `test_locked_set_includes_the_target_row_itself` in
  `TestEventHourMappingPercentageLocking` — guards the Codex-caught
  lock-order deadlock: the target mapping's own id must not be excluded
  from the locked source set.

## Completion gate

| Check                                              | Result                  |
| -------------------------------------------------- | ----------------------- |
| `flake8` (changed files)                           | clean                   |
| `black --check` (changed files)                    | clean                   |
| `isort --check-only` (changed files)               | clean                   |
| `python3 scripts/validate_migrations.py --strict`  | PASSED (no migrations)  |
| backend tests, scope (`-k "admin_hours or event"`) | 604 passed, 1 skipped   |
| backend tests, full suite                          | 8846 passed, 22 skipped |

---

## Pass 2 (2026-08-30)

**Backend:** `app/api/v1/endpoints/admin_hours.py`, `app/services/admin_hours_service.py`,
`app/models/admin_hours.py`, `app/schemas/admin_hours.py`.
**Frontend:** established for the first time this pass — `modules/admin-hours/`
(services, store, pages, components, types), plus every outside consumer,
found by a repo-wide import search rather than assumed complete from memory
(a Codex review comment on the first version of this doc caught an
undercounted list — see AH21-2 below):
`components/member-profile/AdminHoursSection.tsx`,
`pages/events-settings/HourTrackingSection.tsx` (event-hour-mapping config,
reachable only through `eventHourMappingService`, not the module's own pages),
`pages/Dashboard.tsx` (read-only monthly hours summary card,
`adminHoursEntryService.getSummary`), `pages/MemberProfilePage.tsx`
(read-only summary + compliance for the viewed member,
`adminHoursEntryService.getSummary` / `adminHoursComplianceService.getUserCompliance`,
gated behind `isSelf || checkPermission('admin_hours.manage')`),
`pages/ComplianceRequirementsConfigPage.tsx` (read-only category list for the
compliance-profile editor, `adminHoursCategoryService.list`), and
`modules/membership/pages/CheckInStationPage.tsx` (read-only category list
for the kiosk clock-in flow, `adminHoursCategoryService.list`).
`modules/reports/components/renderers/AdminHoursRenderer.tsx` was listed as a
consumer by the first version of this doc; it does not import the
admin-hours module at all (it renders the `AdminHoursReport` shape returned
by the reports endpoint, a separate data path) and has been removed from
this list.
**Migrations:** none since pass 1.

### Scope since pass 1's merge (`598a8063`, PR #1903)

`git diff --stat 598a8063..HEAD` against the four backend files: only
`admin_hours_service.py` changed (+24/-7), and the diff is a pre-existing-bug
fix unrelated to this rotation — `get_user_hours_compliance`'s `User` fetch
gained `.options(selectinload(UserModel.positions))`, because a lazy load of
`positions` inside an async session raises `MissingGreenlet` rather than
running the query. It only ever surfaced when an officer looked up _someone
else's_ compliance (checking your own returns the already-loaded
`current_user` object, whose `positions` the auth dependency had already
populated) — not a security regression, and the AH-7 org-scoping fix it sits
inside is unchanged (still filters `UserModel.organization_id ==
organization_id`, confirmed by reading the current diff, not assumed from the
commit message).

`event_service.py` also changed (+28/-0) but is EV-17's fix (feature 16, PR
#1973) threading an org-scoped attachment-path validator through the same
call sites this module's own AH-14 fix touched last pass — read directly and
confirmed unrelated to admin hours' own invariants.

No migration touches an admin-hours table since pass 1 (`git log --oneline
598a8063..HEAD -- backend/alembic/versions` has no admin_hours-referencing
file; confirmed by grepping the changed migration files' content directly,
not by filename).

### Re-verification of pass-1 fixes (AH-7 through AH-14)

Read the current `admin_hours_service.py` and `admin_hours.py` directly
(not re-cited from the pass-1 doc) and confirmed every fix is intact at its
current line:

- **AH-7** (`get_user_hours_compliance`) — `UserModel.organization_id ==
organization_id` still present on the target-user fetch (now alongside the
  unrelated eager-load addition above).
- **AH-8** (`clock_out`) — still filters
  `AdminHoursEntry.organization_id == str(organization_id)`.
- **AH-9** (`update_category`) — still routes through
  `apply_updates(category, kwargs, skip={"organization_id", "id"})`.
- **AH-10** (`clock_in`) — the `User`-row lock (`select(User.id).where(User.id
== user_id).with_for_update()`) followed by the locking active-session read
  (`_get_active_session(..., for_update=True)`) are both still present, in
  order.
- **AH-11** (event-hour-mapping percentage locking) — `create_event_hour_mapping`
  still locks the sum query with `.with_for_update(of=EventHourMapping)`;
  `update_event_hour_mapping` still locks the **complete** source set
  (target row included, ordered by `id`) per the Codex-caught deadlock fix,
  not the narrower excluding-the-target version.
- **AH-12** (`edit_pending_entry`) — future-time rejection, the 24h cap, and
  the overlap check (`exclude_entry_id=entry_id`) are all still present.
- **AH-13** (`_parse_optional_date`) — all four endpoints
  (`list_my_entries`, `list_all_entries`, `export_entries`, `get_summary`)
  still route through it.
- **AH-14** (`source_rsvp_id`-keyed queries) — `credit_event_attendance`'s
  stale-cleanup and idempotency-check queries, and
  `delete_event_attendance_entries`, all still filter `organization_id`.

Re-ran an AST route enumeration from scratch (not a diff against pass 1's
count): **27/27** routes, matching pass 1 exactly. Every route carries either
`Depends(get_current_user)` or
`Depends(require_permission("admin_hours.manage"))` — no ungated route, and
the permission string is uniform across every mutating/admin-view route (no
mix of `.view`/`.manage` to check for the XC-2 pattern). Self-scoped routes
(`/active`, `/entries/my`, `/summary`, `/compliance/{user_id}`) all filter on
the caller's own id server-side, independent of any client-supplied
`user_id` query param — re-read `get_summary`'s and
`get_user_hours_compliance`'s permission-membership checks
(`current_user.positions`/`.permissions`) directly rather than trusting the
pass-1 description.

Also independently re-read every `select(...)` call site in
`admin_hours_service.py` (not a diff — a fresh mechanical sweep, ~60 sites)
for a missing `organization_id` filter: none found. The two by-id `User`
fetches with no visible org filter (`admin_force_clock_out`'s and
`edit_pending_entry`'s `select(User).where(User.id == entry.user_id)`, used
only to build a display name) resolve `entry.user_id` from an
already-org-scoped `AdminHoursEntry` fetched two lines above in the same
function — the checklist's "resolves through an already-org-scoped parent"
exception, not a gap.

### Frontend scope — established for the first time this pass

Pass 1 was explicitly backend-only. Traced every file importing an
admin-hours service, store, or type export: the 21-file `modules/admin-hours/`
module (services/api.ts, the Zustand store, 5 pages, 9 components, 2 type/
util files) plus 6 outside consumers that reach in through the module's own
service exports rather than duplicating them (see AH21-2 — the first version
of this doc's list of "3 outside consumers" was incomplete: it named
`AdminHoursRenderer.tsx`, which does not actually import the module, and
missed `Dashboard.tsx`, `MemberProfilePage.tsx`,
`ComplianceRequirementsConfigPage.tsx`, and `CheckInStationPage.tsx`, found
by re-running the import search repo-wide rather than trusting the original
list). All six outside consumers call only read methods
(`getSummary`/`getUserCompliance`/`list`) — none creates, updates, or
deletes through the admin-hours service, so CLAUDE.md Pitfall #1's
create/update payload semantics don't apply to any of them.

`services/api.ts` — every method routes through `createApiClient()`
(`withCredentials: true`, the CSRF double-submit header on state-changing
methods, and the shared 401-refresh-and-retry interceptor), matching Pitfall
#7's requirement, **with one exception below (AH21-1)**.

Swept the full 21-file module plus all 6 outside consumers for:
`window.confirm`/`alert`/`prompt` (0 hits — destructive actions
(deactivate-category) go through `useConfirm()`; approve/reject/bulk-approve
use inline confirmation UI, not a blocking dialog, which is not this
pitfall's concern), `dangerouslySetInnerHTML` (0 hits), banned
`.toLocale*`/`date-fns` (0 hits — `formatDate`, `formatForDateTimeInput`,
`localToUTC` with `useTimezone()` used throughout
`PendingReviewTab.tsx`/`AllEntriesTab.tsx`), and direct `fetch(` (**1 hit,
AH21-1 below**). `apiCache.ts`'s `UNCACHEABLE_PREFIXES` already carries a
full-prefix `/admin-hours/` entry covering all 27 routes (present since
before this pass; verified, not assumed).

Checked the two update-payload forms against CLAUDE.md Pitfall #1's
create-vs-update semantics: `CategoriesTab.tsx`'s `handleUpdate` sends every
field the form owns on every save, with `description: formData.description
|| null` correctly sending an explicit `null` to clear (not omitting the
key) — matching the update-payload rule even though it doesn't call the
shared `blankToNull` helper by name. `HourTrackingSection.tsx`'s event-hour-
mapping form only creates and deletes mappings (no edit UI reaches
`eventHourMappingService.update`, which is otherwise unused from the
frontend) so the update-payload rule has no live call site to check there.

### AH21-1 — LOW — CSV export bypassed the shared auth client — ✅ FIXED

**What:** `AllEntriesTab.tsx`'s `handleExportCSV` built a plain URL
(`adminHoursEntryService.getExportUrl(...)`) and called the browser's global
`fetch()` directly with a manually-set `credentials: 'include'`, instead of
going through the module's shared axios client
(`services/api.ts`, `createApiClient()`). Functionally it worked — cookies
were sent, and the export is a GET so no CSRF header was needed — but it
bypassed the 401-refresh-and-retry interceptor and the shared error-reporting
integration every other request in this module (and the rest of the app)
gets. Every comparable export elsewhere in the codebase
(`modules/reports/services/api.ts`'s `reportExportService.exportReport`,
`modules/storefront/services/api.ts`) goes through the shared client with
`responseType: 'blob'`; this was the one outlier (confirmed by grepping the
whole frontend for `credentials: 'include'` — 3 hits total, the other two are
`onboarding/services/api-client.ts` and `services/errorReporting.ts`, both of
which run _before_ a session/CSRF context exists, which this export does
not).

**Where:** `frontend/src/modules/admin-hours/components/AllEntriesTab.tsx`
(`handleExportCSV`), `frontend/src/modules/admin-hours/services/api.ts`
(`adminHoursEntryService.getExportUrl`).

**Failure scenario:** an officer's session is on the edge of expiry (the
access-token cookie has lapsed but the refresh cookie hasn't) when they click
Export CSV. Every other request in the app would transparently refresh the
session and retry; this one got a bare 401 from the raw `fetch()`, which the
code correctly surfaced as a generic "Failed to export CSV" toast rather than
crashing — but the export failed where an equivalent list-entries fetch on
the same page, one click earlier, would have silently refreshed and
succeeded. Not a data-exposure or tenant-isolation defect (the export is
still correctly permission-gated and org-scoped server-side, unaffected by
this), but a real, user-visible robustness gap this rotation's own
established pattern (module axios instances must carry the same auth
handling, Pitfall #7) exists to prevent.

**Fix:** replaced `getExportUrl` (URL-builder, paired with a raw `fetch()`)
with `adminHoursEntryService.exportCsv(...)`, an async method on the
existing service that issues the request through the shared `api` client
with `responseType: 'blob'` — the same pattern
`reportExportService.exportReport` already uses. `AllEntriesTab.tsx` now
awaits the Blob directly instead of hand-rolling the fetch/credentials/
error-check sequence. No behavior change from the user's perspective (same
filename, same trigger); the difference is only that a 401 mid-export now
gets the same transparent refresh-and-retry as every other request.

**Follow-up (same finding, caught by Codex review on the PR, round 1):** the
raw `fetch()` this replaced had no timeout at all, while `createApiClient()`
applies `API_TIMEOUT_MS` (30s) to every request. `export_entries_csv`
(`admin_hours_service.py`) runs one org-scoped query with no row cap, then
serializes every row before the response starts — for a long-tenured
department's unfiltered history, that can legitimately exceed 30s, and
routing the request through the shared client would have newly aborted an
export that used to succeed. Verified this is a real risk this specific fix
introduces (not merely a pre-existing pattern the PR's own body already
disclaims): `reportExportService.exportReport` and the storefront order
export have the identical unbounded-query-then-30s-timeout shape, but
neither is touched by this PR, so fixing only admin-hours' new call site is
the correctly-scoped fix rather than widening this PR into those modules.
First fix: added `EXPORT_TIMEOUT_MS` (120s) and passed it as `exportCsv`'s
request timeout.

**Follow-up, round 2 (same finding, Codex correctly rejected round 1's fix):**
120s is still a finite cap — any client-side timeout still aborts a download
the unbounded raw `fetch()` would have let finish once an organization's
history grows past it, so the "regression" wasn't actually resolved, only
raised. Reverted `EXPORT_TIMEOUT_MS`/`constants/config.ts` (dead code once
unused) and set `timeout: 0` on `exportCsv`'s request config instead — axios's
documented "no timeout" value, which exactly restores the raw `fetch()`'s
behavior rather than approximating it with a bigger number. The backend
query itself remains unbounded/non-streaming, matching the two other
export endpoints with the same shape; still out of this PR's scope.

**Guard test:**
`frontend/src/modules/admin-hours/moduleFetchIntegrity.test.ts` — walks
every non-test `.ts`/`.tsx` file under the module and fails on a bare
`fetch(` call, naming the file and line. Verified to fail on reintroduction
by temporarily reinserting a `fetch()` call in `AllEntriesTab.tsx` (failed,
naming the exact line) and confirmed clean after reverting. Broadened
further under AH21-4 below.

### AH21-2 — LOW (documentation accuracy) — "every outside consumer" claim was incomplete — ✅ FIXED

**What:** Caught by a Codex review comment on the PR. This doc's first
version claimed the frontend sweep covered "every outside consumer" but
listed only 3: `AdminHoursSection.tsx`, `AdminHoursRenderer.tsx`, and
`HourTrackingSection.tsx`. A repo-wide import search
(`grep -rln "admin-hours/services/api\|adminHoursService\|AdminHours"
frontend/src`, excluding the module itself) turns up ten matches, not three:
the original three, four more genuine consumers the original search missed
(`pages/Dashboard.tsx`, `pages/MemberProfilePage.tsx`,
`pages/ComplianceRequirementsConfigPage.tsx`,
`modules/membership/pages/CheckInStationPage.tsx`), and `App.tsx` plus three
`.test.tsx` files (route registration and test files, not consumers in the
security-scope sense). `AdminHoursRenderer.tsx` itself does not import the
admin-hours module at all — it renders the `AdminHoursReport` shape the
reports endpoint returns, an unrelated data path — so its inclusion in the
original list was also wrong in the other direction.

Since a pass that "establishes frontend security scope for the first time"
and then marks the feature done is exactly the kind of claim a later pass
would take on faith rather than re-deriving, an incomplete list here would
have let a real consumer go unswept indefinitely.

**Fix:** re-ran the sweep (`window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML`, banned `.toLocale*`/`date-fns`, direct `fetch(`)
against all four newly-found files — 0 hits on all four checks, and all four
call only read methods on the admin-hours service (`getSummary`,
`getUserCompliance`, `list`), so CLAUDE.md Pitfall #1's create/update
payload rules don't apply to any of them. Corrected the consumer list in
the "Pass 2" header and the "Frontend scope" section above (now 6, not 3,
with `AdminHoursRenderer.tsx` removed and a note on why). No code change —
this finding is about the doc's own claim, not the application.

### AH21-3 — MEDIUM — a JSON error body from a `blob`-typed request was silently undecoded, losing the error detail and support code — ✅ FIXED

**What:** Caught by Codex review on `exportCsv`'s new call site, but the
defect is in shared code, not admin-hours' own: `responseType: 'blob'`
applies to axios' error responses too, so a 403/500 with a JSON body
arrives at `error.response.data` as an undecoded `Blob`, not parsed JSON.
`toAppError`/`getErrorMessage` (`utils/errorHandling.ts`) and
`reportApiError`'s support-code extraction (`services/errorReporting.ts`)
both read `data.detail`/`data.message`/`data.code` directly; against a
`Blob` those are all `undefined`, so a failed export's toast degrades to a
generic `statusText` fallback and the Error Monitoring record loses the
`LB-*` support code an administrator would use to match a member's report
to the row.

**Where:** `frontend/src/utils/createApiClient.ts` (response interceptor) —
not admin-hours-specific. `reportExportService.exportReport`
(`modules/reports/services/api.ts`) and the storefront order export
(`modules/storefront/services/api.ts`) share the exact same latent bug,
since both also request with `responseType: 'blob'` through an instance
built by the same `createApiClient()`; neither is touched by this PR.

**Fix:** the fix went in the one place all blob-response callers funnel
through rather than admin-hours' own file, so it covers the other two
call sites too, not just this PR's new one. `createApiClient()`'s response
interceptor now runs first: if `error.response.data instanceof Blob` and
its `type` includes `json`, decode it via `.text()` + `JSON.parse` and
replace `error.response.data` in place, before the 401-retry and
`reportApiError` logic that reads it. A non-JSON blob (e.g. an HTML error
page from a proxy) is left undecoded rather than throwing — downstream
code already falls back to `statusText`/`error.message` for that case, the
same as it did before this fix.

**Guard test:** `frontend/src/utils/createApiClient.test.ts`, new `blob
error responses` block (3 cases) — drives the real interceptor chain
(stub adapter, not a mocked axios) rather than asserting the fix's source:
a JSON error blob's `detail` and `code` both survive to the object
`reportApiError` receives; a non-JSON error blob is left as the original
`Blob` rather than crashing; a successful blob response is untouched.

### AH21-4 — LOW (test coverage) — the guard test scanned only one `fetch(` spelling and no test exercised `exportCsv` itself — ✅ FIXED

**What:** Also caught by Codex review. `moduleFetchIntegrity.test.ts`'s
regex excluded any `fetch(` preceded by a `.`, so a bypass rewritten as
`window.fetch(...)` or `globalThis.fetch(...)` — still a real bypass of
the shared client — would not have been caught; and no test anywhere
actually called `exportCsv()`, so AH21-1's "the fix works" conclusion was
a source scan's absence of one string, never checked against the
function's real behavior (its request shape, or that a failure propagates
instead of being swallowed).

**Fix:** two changes. `moduleFetchIntegrity.test.ts` now runs two checks:
the existing bare-`fetch(` scan, extended to also match
`window.fetch(`/`globalThis.fetch(`/`self.fetch(`; and a new scan
rejecting any direct `import ... from 'axios'` in the module (the other
way to bypass `createApiClient()`). New file
`services/exportCsv.behavior.test.ts` mocks only the module's
`createApiClient` dependency (not `exportCsv` itself, and not `fetch`) and
asserts the real function sends the expected URL, `params`,
`responseType: 'blob'`, and `timeout: 0` (AH21-1 round 2), and that a
rejection from the client propagates to the caller rather than being
swallowed.

**Guard tests:** `moduleFetchIntegrity.test.ts` — verified to fail on
reintroduction by temporarily reinserting a bare `fetch(`, a
`window.fetch(`, and an `import axios from 'axios'` in turn (each failed,
naming the exact file) and confirmed clean after reverting.
`services/exportCsv.behavior.test.ts` — 2 new tests, both passing against
the real `exportCsv` implementation.

### Confirmed still open — unchanged from pass 1

Re-read both items from pass 1's "Confirmed still open" section against the
current code: the per-org SoD toggle (AH-4 refinement) and
`credit_event_attendance`'s resync-can-grow-a-decided-entry gap are both
still present, both still deliberate per the code's own docstrings, and
neither is touched by anything that changed since pass 1. No new open items
in this class this pass.

## Completion gate (pass 2)

| Check                                                               | Result                                                    |
| ------------------------------------------------------------------- | --------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                       | clean (0 violations)                                      |
| `black --check app/ tests/ alembic/`                                | clean (1335 files unchanged)                              |
| `isort --check-only app/ tests/ alembic/`                           | clean (isort 8.0.1, already installed)                    |
| `python3 scripts/validate_migrations.py --strict`                   | PASSED — 394 revisions, single head                       |
| backend tests, scope (`-k "admin_hours"`)                           | 67 passed, 1 skipped                                      |
| `npx tsc --noEmit` (frontend)                                       | 0 errors                                                  |
| `npx eslint .` (frontend)                                           | 0 errors, 8 pre-existing warnings (none in touched files) |
| `npx vitest run` (admin-hours module, 5 files)                      | 67 passed                                                 |
| `npx vitest run` (adjacent: compliance-adminHours + member-profile) | 7 passed                                                  |

No backend files were modified this pass (only the pre-existing eager-load
fix from an unrelated commit landed in scope, reviewed above) — the backend
gate re-confirms nothing regressed, not that new backend code was checked.
Two frontend files modified (`AllEntriesTab.tsx`, `services/api.ts`) plus one
new guard test.

## Owner decision (2026-10-05) — both open items closed

The owner chose "add the toggle and re-queue above a threshold" for the two
items every pass since pass 1 carried as open by design:

- **Per-org SoD toggle.** `Organization.settings["admin_hours"]["allow_self_approval"]`,
  read by `app/utils/admin_hours_settings.py`. Off unless a literal `true`, so
  every installation keeps AH-4 on upgrade. `approve_or_reject` and
  `bulk_approve` skip `assert_different_person` only when it is on. It is
  written through `PATCH /organization/settings` (`settings.manage` /
  `organization.update_settings`), deliberately **not** by an
  `admin_hours.manage` holder alone, since they are the people it relaxes the
  control on. `GET /admin-hours/settings` reports the resolved values to the
  new Review Rules tab.
- **Resync growth re-queue.** `credit_event_attendance(resync=True)` now
  returns an `APPROVED` attendance entry to `PENDING` (clearing `approved_by`
  / `approved_at`) when the correction grows it by more than
  `resync_requeue_growth_percent` of its approved length **and**
  `_determine_post_clockout_status` would pend the new length. Default **25%**,
  configurable per department (0–1000; malformed reads as the default rather
  than failing the resync). Shrinking and small corrections keep the
  officer's decision, as before.

Tests: `tests/test_admin_hours_review_settings.py` (reader, both approval
paths, and the re-queue against a real database);
`ReviewRulesTab.test.tsx`.
