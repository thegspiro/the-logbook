# Security Review — Feature 31: Scheduled Tasks (pass 17)

**Prefix:** `CRON17` · **Iteration:** 31 (pass 17) · **Reviewed:** 2026-12-04

**Backend:** `backend/app/api/v1/endpoints/scheduled.py` (82 L, 2 routes,
**unchanged since pass 4**), `backend/app/services/scheduled_tasks.py` (9306
L, 94 registered tasks, **unchanged from pass 16**).
**Frontend:** none — unchanged (no frontend code references
`/scheduled/tasks` or `/scheduled/run-task`).
**Migrations:** none this pass — no commit since the pass-16 baseline
touches this feature's scope.

---

## Step 0

Confirmed fresh against `origin/main`: `gh api
repos/thegspiro/the-logbook/pulls?state=open` returns zero PRs with a
`claude/security-review-` head branch. `docs/security-review/PROGRESS.md`'s
rotation table had drifted — row 27 (Integrations) still read `⬜` despite
its own pass 17 (PR #4905) having merged, and rows 28–30 still carried
`✅ (pending PR merge)` for PRs #4906/#4907/#4908, all three already merged.
Corrected all four rows in this pass's own commit (see PROGRESS.md's "Open
PR" section for the root cause — a prior pass's merge-conflict resolution on
this file). Row 31 (Scheduled tasks) is the first genuine `⬜` once that
bookkeeping is corrected, matching the rotation's own narrative that
Scheduled tasks is next once Feature 30 merges.

## Scope and method

Loaded, in order: `docs/security-review/CHECKLIST.md`,
`docs/security-review/SEC-00-cross-cutting-baseline.md`, and
`CRON16-31-scheduled-tasks.md` (pass 16) in full, plus the sibling
`docs/app-review/scheduled-tasks.md` (app-review track, through pass 6,
dated 2026-11-02, nothing newer) and confirmed `docs/module-audit/` has no
scheduled-tasks file (unchanged since pass 16). Every item either track
left open was re-verified at its current location below, not re-derived.

**Baseline and delta, confirmed by diff, not narrative.** Pass 16's own
merge commit is `75eefe67` (PR #4827, "security(scheduled-tasks): pass 16 —
0 fixed, 1 flagged"). `git diff 75eefe67..origin/main` restricted to this
feature's full scope —

- `backend/app/api/v1/endpoints/scheduled.py`
- `backend/app/services/scheduled_tasks.py`
- `backend/app/core/background_claim.py`
- `backend/main.py` (the scheduler loop and claim/renewal functions it owns)

— returns **zero diff on all four**. 21 commits landed on `main` since the
baseline, touching 41 other files (facilities store, training waiver
settings panel), none in this feature's scope. `scheduled.py` was read in
full to confirm it is unchanged byte-for-byte from the version quoted in
CRON16 (same two routes, same gating, same docstring correcting the stale
"5 of 38 tasks" list from CRON-3).

**Registry re-count, not trusted from pass 16's number.** Walked `SCHEDULE`
and `TASK_RUNNERS` by a fresh `ast.walk` (handling both `Assign` and
`AnnAssign`, independent of pass 16's script): both 94, `SCHEDULE ⊕
TASK_RUNNERS = ∅` (symmetric difference empty — the two registries name
exactly the same task ids). Unchanged from pass 16's count, consistent with
zero diff in the file that declares them.

## Route inventory

| Method | Path                  | Auth dependency                                       | Permission                                      | Org-scoped                                | Notes                                                                                                                                   |
| ------ | --------------------- | ----------------------------------------------------- | ----------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/scheduled/tasks`    | `Depends(require_permission(...))`                    | `admin.access` OR `settings.manage`             | n/a — lists task metadata, no row data    | Generated from `SCHEDULE`, cannot drift from `/run-task`'s own dispatch table.                                                          |
| POST   | `/scheduled/run-task` | `Depends(require_permission(...))`, `Depends(get_db)` | `system.run_tasks` (wildcard System Owner only) | Each runner iterates every org internally | Audited via `log_audit_event` + explicit `db.commit()` **before** the run (so the attempt is durable even if the runner itself raises). |

Both routes re-read in full this pass (reproduced above); both carry a
`Depends(require_permission(...))` auth dependency with no bare, ungated
path — confirmed by the same AST walk used for the registry count, which
also enumerates route decorators and found exactly these two in this file.

## Verified good ✅

- **Both routes gated, as above.** `run-task` is restricted to the single
  wildcard `system.run_tasks` grant (platform System Owner) because every
  runner it dispatches has whole-platform, cross-org side effects —
  confirmed by reading the two-route file directly, not assumed.
- **94/94 `SCHEDULE`/`TASK_RUNNERS` parity**, re-derived this pass by a fresh
  AST walk rather than trusted from pass 16's figure.
- **Zero diff across all four scope files** since the pass-16 baseline
  (`git diff 75eefe67..origin/main`), so every runner-level finding and
  "Verified good" claim pass 16 recorded — the three new tasks' idempotency
  and org-scoping shapes, the CRON-40 scheduler-claim fix, the CRON-41
  sent-log fix — still describes the code at this commit unchanged.
- **The audit-then-commit ordering in `run_scheduled_task`** (endpoint,
  lines 60–79) is unchanged: the manual-trigger audit event is committed
  immediately, before the runner executes, so a runner that raises cannot
  take the audit row down with it in the session-scoped rollback
  (`core/database.py`'s `get_session`). Re-read directly, not re-derived
  from the docstring's own claim.

## Findings

No new findings this pass. Two items carried forward, re-verified at their
current location and unchanged in substance:

### CRON16-1 — LOW — `attendance_waiver_decline_reminders.sweep` does not filter `Organization.active` — OPEN (carried forward, unchanged)

**What:** `sweep`'s organization query
(`backend/app/services/attendance_waiver_decline_reminders.py:139-143`) is
still a bare `select(Organization.id)`, narrowed only by the caller-supplied
`organization_ids` for a manual single-org run — not by activity. Every
other org-iterating loop in `scheduled_tasks.py` filters
`Organization.active.isnot(False)`.
**Where:** `backend/app/services/attendance_waiver_decline_reminders.py:139-143`
(re-read this pass; line numbers and query text unchanged from CRON16-1).
**Failure scenario:** unchanged from pass 16 — latent today because nothing
in the codebase sets `Organization.active` to `False` (no org-deactivation
flow exists); would become live the day one ships, silently continuing to
email/notify a decommissioned department's members about declined sessions
while every sibling task in the file goes correctly silent for that org.
**Impact:** low today, as before.
**Fix:** not applied this pass either, for the same reason CRON16 gave: the
file is owned by the Attendance Waivers feature area (not reviewed
end-to-end by this iteration), and its own test suite
(`test_attendance_waiver_decline_reminders.py`) asserts specific row counts
and ordering that a drive-by filter change risks invalidating without that
suite being read in full first. Recorded again so the next iteration that
either reviews Attendance Waivers directly, or revisits this file, applies
the one-line `.where(Organization.active.isnot(False))` fix with that fuller
context.

### App-review CRON-4 — LOW — Raw exception strings returned to the trigger caller — OPEN (carried forward, unchanged)

**What:** every runner that catches its own per-org exception still puts
`str(e)` directly into its result payload (12 call sites, confirmed by
`grep -c '"error": str(e)' scheduled_tasks.py` returning 12, unchanged from
the count implied by pass 16's zero diff), which `POST /run-task` returns to
the caller verbatim, bypassing `safe_error_detail()`.
**Where:** `backend/app/services/scheduled_tasks.py` (12 sites, e.g. lines
1123, 1766, 2087) and `backend/app/api/v1/endpoints/scheduled.py` (the
endpoint that returns the runner's result unmodified).
**Failure scenario:** unchanged from the app-review track's original
recording — an unsanitized DB exception (potentially carrying SQL fragments
or table names) reaches an API response.
**Impact:** low — gated to `system.run_tasks`, the single most-privileged
platform principal, not any org-scoped admin.
**Why still open:** re-verified the app-review track's own reasoning still
holds — these strings are the operator's only debugging signal for a
failing task, and routing them through `safe_error_detail()` would flatten
most of them to a generic message, a net loss for the person who needs them
to diagnose a stuck task. The suggested right fix (log the full exception,
return a correlation id) is a small design change, not a mechanical
substitution, so it stays a flagged design item rather than something this
pass applies unilaterally.

### App-review CRON-42 — LOW — Three officer email digests are re-sent on every restart — OPEN (carried forward, unchanged)

**What:** `run_inventory_low_stock_alerts`, `run_supply_expiration_alerts`
and `run_nfpa_retirement_alerts` still carry no sent-log; confirmed
unchanged by the zero-diff check above (all three runners live in
`scheduled_tasks.py`, which has no delta since the baseline).
**Where:** `backend/app/services/scheduled_tasks.py` (the three named
runners).
**Failure scenario:** unchanged — a deploy or container restart re-sends the
same digest to quartermasters/gear officers, because the `dedupe_key` passed
to `officer_alert_copies` only de-duplicates the in-app bell entry, not the
email.
**Impact:** low — reaches officers only, not members; the bell entry stays
correctly de-duplicated.
**Why still open:** the app-review track's own reasoning is unchanged and
still applies — a correct fix is a per-org/per-category/per-period marker
row, written after the send, which is its own change and its own test per
runner rather than a rider on an unrelated feature's pass.

## Schema & migration notes

None — no commit since the pass-16 baseline touches a table or column in
this feature's scope. Alembic chain re-confirmed single head this pass (see
Completion gate).

## Guard tests added

None this pass. All three carried-forward findings are OPEN/FLAGGED rather
than FIXED (same disposition pass 16 gave two of them, and the app-review
track gave the third), so no guard test is warranted — a test asserting
today's un-filtered/un-logged/un-sanitized behavior would need rewriting
the moment any of these fixes eventually lands, which is not a useful
merge-blocking guard.

## Completion gate

| Check                                                                                                                        | Result                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned)                                                               | ✅ 0 violations                                                             |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned)                                                      | ✅ clean, 3678 files unchanged                                              |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned)                                                   | ✅ clean                                                                    |
| `python3.13 scripts/validate_migrations.py --strict`                                                                         | ✅ single head (`f4a8c2e6b9d1`), 857 revisions                              |
| `set(SCHEDULE) == set(TASK_RUNNERS)` registry re-count (fresh `ast.walk`)                                                    | ✅ 94/94, unchanged from pass 16                                            |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root)                                                         | ✅ 348 routes, 0 errors/warnings                                            |
| Scoped `pytest` (`-k "scheduled or cron or background_claim or attendance_waiver_decline or inventory_overdue or run_task"`) | ✅ 246 passed, 1 pre-existing environment-only skip (`pywebpush`), 0 failed |
| `cd frontend && npm run typecheck`                                                                                           | ✅ 0 errors                                                                 |
| `cd frontend && npm run lint`                                                                                                | ✅ 0 errors/warnings (exit code 0)                                          |

Pip-installed the CI-pinned lint trio fresh this pass
(`flake8==7.4.1 black==26.10.1 isort==9.0.2 flake8-pytest-style==2.2.0
--no-deps`) rather than trusting whatever `backend/requirements.txt`
resolves (it currently pins `flake8==7.5.0`, which the CI lint job
overrides with an explicit `pip install` — a pre-existing mismatch between
the requirements file and the CI job's own pin, outside this feature's
scope to fix; noting it here rather than silently working around it).

**Summary: 0 fixed, 0 new findings.** Every file in this feature's declared
scope is byte-identical to the pass-16 baseline; this pass's contribution is
independent re-verification (fresh route/registry enumeration, fresh diff
against the real baseline commit, fresh completion gate), plus the
`PROGRESS.md` bookkeeping correction described under "Step 0" above.
