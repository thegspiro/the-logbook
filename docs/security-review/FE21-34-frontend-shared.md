# Security Review — Feature 34: Frontend Shared (pass 21)

**Prefix:** `FE21` · **Iteration:** 34 · **Reviewed:** 2026-12-18 · **PR:** TBD

**Frontend:** `utils/apiCache.ts`, `services/apiClient.ts`, `utils/createApiClient.ts`,
`utils/errorHandling.ts`, `services/errorTracking.ts`/`services/errorReporting.ts`,
`services/api.ts` (global barrel), all 15 `modules/*/services/api.ts` files
(re-enumerated: **15**, unchanged from pass 20), the nine second-per-module
clients (re-enumerated: **9**, up from pass 20's 8 —
`modules/finance/services/reimbursementApi.ts` is newly created),
`components/ProtectedRoute.tsx`, `stores/authStore.ts`,
`stores/learningProgressStore.ts`, `stores/pendingSyncStore.ts`,
`stores/skillsTestingStore.ts`, `stores/practicalSkillsStore.ts`, plus a
repo-wide sweep for new `api.get(`/`api.post(` etc. call sites, new
`axios.create(`/`createApiClient(` call sites, new top-level files under
`stores/`, `services/`, `utils/`, `contexts/`, `localStorage.setItem`/
`sessionStorage.setItem` call sites, hardcoded secret/token literals, and XSS
sinks (`dangerouslySetInnerHTML`/`innerHTML =`/`document.write`/`eval(`) since
the pass-20 baseline.
**Backend:** read-only cross-reference only, same convention as passes 16–20 —
`backend/app/api/v1/endpoints/hours_board.py`, `knowledge_test_library.py`,
`qualifications.py` and `reimbursement_requests.py` (the four backend
endpoint files new since the baseline, to confirm every new frontend call site
this pass's sweep caught reaches an org-scoped, permission-gated route and that
any PII it carries is already covered by `UNCACHEABLE_PREFIXES`). Not
re-reviewed as this feature's own scope otherwise — the services and models
behind these routes belong to Training/Qualifications and Finance's own
rotation rows.
**Migrations:** none written or reviewed as in-scope. 919 revisions, single
head `7ae174f4c2a9`, confirmed via `validate_migrations.py --strict`.

**0 fixes, 0 new findings. 1 carried-forward finding (FE19-2) re-confirmed open, unchanged.**

---

## Method

1. **Step 0/1 (rotation-level):** confirmed independently rather than trusted —
   `gh api "repos/thegspiro/the-logbook/pulls?state=open&per_page=100"`
   (filtered to `claude/security-review-*` head branches) returned zero
   results among 6 open PRs total, checked fresh against `origin/main`
   immediately before starting. `PROGRESS.md`'s rotation table had row 34 as
   the sole non-`✅` row, with Feature 33 (Core infrastructure, pass 20, PR
   #5413) having just merged (`8af68e608`, already this worktree's head).
   Clean pickup, no concurrent session — this is a watchdog pickup (the
   dedicated loop session for this rotation, `session_011T1ZyyLrD5HagusgK9uDw2`,
   was unreachable).
2. **Established the baseline:** `3eeff95b` (`3eeff95b586d6d1ca8857ce09d05f9a902066fbd`)
   — PR #5068's merge commit (pass 20's own PR), confirmed via
   `gh api repos/thegspiro/the-logbook/pulls/5068 --jq .merge_commit_sha`
   rather than assumed from the findings file's prose.
3. **Re-read prior art:** `CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`'s
   most recent pass (pass 22, 2026-12-08 — the `apiCache.ts`/cache-exclusion
   mechanism and the standing egress/S3 TOCTOU items, unchanged by this
   feature's own scope; its "two new orphaned modules" note, `history_stations.py`
   and Short Links, is a different rotation row and not re-litigated here), and
   `FE20-34-frontend-shared.md` in full (its "Verified good" and "Considered,
   not a finding" sections — nothing there is reopened by this pass's diff;
   its one open finding, FE19-2/FE20's re-confirmation, re-verified below).
4. **Diffed every declared-scope file against `3eeff95b`.** Real deltas:
   `utils/apiCache.ts`, `services/api.ts` (barrel re-exports only),
   `services/errorTracking.ts` (dead-code removal only), and nine module
   `services/api.ts` files with content changes (`apparatus`, `finance`,
   `grants-fundraising`, `history`, `medical-screening`,
   `prospective-members`, `reports`, `scheduling`, `storefront`) plus one
   brand new second-per-module client (`modules/finance/services/reimbursementApi.ts`)
   and real deltas to two existing second-per-module clients
   (`modules/scheduling/services/shiftSettingsApi.ts`,
   `modules/integrations/services/historicalImportApi.ts`). All other
   declared-scope files (`services/apiClient.ts`, `utils/createApiClient.ts`,
   `utils/errorHandling.ts`, `services/errorReporting.ts`,
   `components/ProtectedRoute.tsx`, `stores/authStore.ts`,
   `stores/learningProgressStore.ts`, `stores/pendingSyncStore.ts`,
   `stores/skillsTestingStore.ts`, `stores/practicalSkillsStore.ts`, and the
   other 6 module `services/api.ts` files plus the other 7 second-per-module
   clients) are byte-identical to the baseline — confirmed by `git diff`, not
   inferred from an empty stat line.
5. **Read `utils/apiCache.ts`'s full diff.** Two new `UNCACHEABLE_PREFIXES`
   entries with inline justification comments — `/hours-board` (member names
   beside their hours; a settings save must show at once) and
   `/training/knowledge-test-library` (answer keys) — and one new entry,
   `/analytics/metrics`, added for staleness rather than PII (the dashboard
   polls it every 10s and a 30s-fresh cached copy answered stale two polls in
   three; consistent with other non-PII entries already in the same array,
   e.g. `/organization/settings/file-storage/status`). Confirmed both PII
   routes exist: `hours_board.py:50,69` (`GET /hours-board/status`,
   `GET /hours-board`), `api.py:253-254` (`knowledge_test_library` mounted at
   `/training/knowledge-test-library`). Two new `RELATED_PREFIXES` entries
   (`/scheduling` → `+/qualifications`, `/users` → `/qualifications`) are
   cache-invalidation correctness, not a security property.
6. **Read the new second-per-module client in full**
   (`modules/finance/services/reimbursementApi.ts`, 119 lines). Uses
   `createApiClient()` (not a bare `axios.create()`) — carries the standard
   `withCredentials: true`, CSRF header and 401-refresh wiring verified at
   pass 20 and re-confirmed unchanged this pass (step 9 below). Its two
   optional list filters use `params?.includeInactive || undefined` and
   `params?.status || undefined` / `params?.fiscalYearId || undefined`
   (Pitfall #1-correct, not `??`). No new axios instance. Cross-referenced the
   backend route it calls (`backend/app/api/v1/endpoints/reimbursement_requests.py`)
   — mounted at `/finance` (`api.py:709-712`), already covered end-to-end by
   the existing `/finance/` entry in `UNCACHEABLE_PREFIXES`
   (`apiCache.ts:152`), so no new cache-exclusion entry was needed; its
   module-level docstring states by-id reads go through `_readable_request`
   (caller's own request, `finance.view`/`finance.manage`, or a named
   decider), matching the permissionless-route baseline's new justification
   comment for `get_reimbursement_request`/`download_reimbursement_document`
   (`backend/tests/permissionless_route_baseline.txt:476-482`) — read as a
   cross-reference only, not re-derived; the by-id org-scoping itself is
   Finance's own rotation row's scope.
7. **Read the two new backend-only cross-reference files, `qualifications.py`
   and `hours_board.py`, in full**, since this pass's frontend sweep is
   specifically chartered to catch every new call site reaching a backend
   route for the first time. `qualifications.py`'s three write routes each
   resolve `organization_id = str(current_user.organization_id)` and pass it
   into the service layer before the by-id `update`/`delete` (lines 125-144,
   153-174) — org-scoped, not merely permission-gated (checklist §3/XC-3).
   The catalogue response carries no member PII (label/description/code
   only), consistent with it not being added to `UNCACHEABLE_PREFIXES`.
8. **Read the real deltas to the two existing second-per-module clients.**
   `shiftSettingsApi.ts` added trainer-qualification and medical-clearance
   defaulting helpers (`trainerQualificationsOf`/`clearanceSeatsOf`/
   `clearanceEnforcementOf`) that settle an unknown-shaped stored value to a
   safe default rather than passing it through — the file's existing
   org-scoped localStorage-mirror mechanism (keyed by `organization_id`,
   documented in its own `SEC (multi-tenant)` comment block) is untouched.
   `historicalImportApi.ts` added three new methods
   (`getMeetingPreview`/`updateMeetingSettings`/`commitMeetings`) and one
   (`reviewShownStaffingLeftovers`) through the same `api` instance the file
   already used — no new client, no new auth pattern.
9. **Re-enumerated every axios-instance-creating file fresh**
   (`grep -rln "axios.create(" frontend/src`): still exactly two —
   `services/apiClient.ts` and `utils/createApiClient.ts` (the third hit,
   `passwordChangeGate.test.ts`, is test code, unchanged from pass 20).
   Re-enumerated every module `services/api.ts` (**15**, unchanged) and
   confirmed the 13/2 createApiClient()/global-apiClient split is unchanged
   (`ip-security`, `testing` still import the global cached instance
   directly). Re-enumerated every `createApiClient(` caller tree-wide: **22**
   files (13 module `api.ts` + 9 second-per-module clients), up from pass
   20's 20 — the one new file is `finance/services/reimbursementApi.ts`.
10. **Repo-wide sweep since `3eeff95b`** (restricted to brand-new files, per
    `git diff --diff-filter=A`, under `stores/`, `services/`, `utils/`,
    `contexts/`):
    - **New top-level files:** 4 non-test files —
      `services/hoursBoardService.ts` (read in full: calls the global cached
      `apiClient`, no new axios instance, matches the new
      `/hours-board` cache exclusion's own justification comment),
      `utils/driveFolderId.ts` (read in full: pure string parsing, no network
      call), `utils/pageHeading.ts` (read in full: DOM query helper for
      accessibility, no network/storage call), `utils/submissionKey.ts` (read
      in full: generates a 16-byte idempotency key via
      `crypto.getRandomValues` — not `Math.random()` — for de-duplicating a
      public form's repeat submission, matching Pitfall #36's "name the id
      that makes the second run a no-op" shape; cross-referenced the backend,
      which hashes it with `sha256` before storing and enforces a per-form
      `UniqueConstraint` on the digest (`backend/app/models/forms.py:361-362,394`,
      `backend/app/utils/submission_keys.py:16-17`) — this is Public Forms'
      own feature scope, confirmed only as a cross-reference since the
      frontend generator is the new file in this sweep).
    - **New `localStorage.setItem`/`sessionStorage.setItem` call sites:** all
      hits trace to either the existing documented `has_session` flag pattern
      or `modules/onboarding/services/api-client.ts`'s pre-login
      `SecureApiClient` (a non-`createApiClient()` client by design, since no
      session exists yet before the System Owner is created — out of this
      feature's declared scope, reviewed under the Onboarding module's own
      module-audit; its change this delta only stops clearing the
      in-progress setup draft on a mid-setup 401, which is a correctness fix,
      not a new storage-of-credentials pattern — no JWT/session token is
      written to any Storage API by this or any other new file).
    - **Hardcoded secret/token literal sweep:** zero production hits. The one
      new match, `const PASSWORD = 'Hydrant$Blue947'`, is a test-only
      constant in a new onboarding test fixture
      (`AdminUserCreation.trim.test.tsx`), not shipped code.
    - **XSS sink sweep** (`dangerouslySetInnerHTML`/`innerHTML =`/
      `document.write`/`eval(`): zero new hits, in new files or as an added
      line in an existing file (`git diff` grep for added
      `dangerouslySetInnerHTML`/etc. lines: none). `RichText.tsx`/`richText.ts`
      (pass 20's addition) are unchanged.
    - **New `axios.create(` sites:** zero (same two production clients plus
      one test file as pass 20).
11. **Re-ran the feature's own backend guard test directly**
    (`backend/tests/test_api_cache_pii_exclusions.py`): all 4 tests pass,
    unaffected by this pass's two new `UNCACHEABLE_PREFIXES` entries
    (additive only) and one freshness-only entry.
12. **Cross-checked the four new backend endpoint files against
    `permissionless_route_baseline.txt`'s diff since the baseline** — every
    new self-scoped (no-permission-dependency) route this delta added
    (`get_hours_board`/`get_hours_board_status`, and others outside this
    feature's own scope) carries a dated justification comment stating the
    scoping mechanism, read directly rather than assumed from the grep;
    `tests/test_endpoint_auth_coverage.py` passes, confirming the baseline
    file and the live route set still agree.
13. **Completion gate** run per Step 6 below. `frontend/node_modules` was
    absent in this worktree at the start of this pass (a fresh worktree, not
    a prior `npm ci`); populated via `npm ci` from the repo root against the
    committed lockfile (never `npm install`, per CLAUDE.md's lockfile
    guidance) before `typecheck`/`lint`/the scoped vitest run — noted because
    a missing `node_modules` is itself indistinguishable from a real
    `tsc`/eslint failure until diagnosed, and the fix must be `npm ci`, not a
    lockfile regeneration.

## Verified good ✅

- **Both new `UNCACHEABLE_PREFIXES` PII entries (`/hours-board`,
  `/training/knowledge-test-library`) correspond to real, newly-mounted
  backend routes**, confirmed by reading `hours_board.py` and the `api.py`
  mount line directly, not assumed from the comment (Method step 5).
- **The new second-per-module client (`finance/services/reimbursementApi.ts`)
  is wired identically to every other `createApiClient()` consumer** —
  `withCredentials`, the CSRF double-submit header, and the shared
  401-refresh-and-retry are inherited from `createApiClient.ts` itself, which
  is byte-identical to the pass-20 baseline (confirmed by empty diff, read in
  full regardless). Its optional query params are coerced with `|| undefined`,
  not `??` (Pitfall #1).
- **The new PII-bearing route it reaches (`/finance/reimbursement-requests`)
  is already covered by the existing `/finance/` `UNCACHEABLE_PREFIXES`
  entry** (`apiCache.ts:152`) — confirmed the router mount prefix is exactly
  `/finance` (`api.py:709-712`), so no gap exists despite the endpoint file
  itself being brand new.
- **The one brand-new idempotency-key generator (`utils/submissionKey.ts`)
  uses a CSPRNG (`crypto.getRandomValues`, 128 bits), not `Math.random()`**,
  and is a dedup key, not a credential — confirmed by reading the file and
  its one caller chain (`PublicFormPage.tsx` → `formsServices.ts`'s
  `submission_key` field) and the backend's hashed, uniquely-constrained
  storage of it.
- **No new `axios.create(` site, no new unguarded storage write, and no new
  hardcoded production secret**, confirmed by repo-wide sweep since
  `3eeff95b` restricted to genuinely new files (Method step 10).
- **Module and second-per-module client counts (15 / 9) are correctly
  re-enumerated, not carried forward from pass 20's count** — the one new
  second-per-module client (`finance/reimbursementApi.ts`) is wired through
  the standard path, and every other file in both counts is byte-identical to
  its pass-20 content.
- **The two new qualification-catalogue by-id write routes
  (`update_department_qualification`, `delete_department_qualification`)
  resolve `organization_id` from `current_user` and pass it into the service
  layer before the by-id operation**, not merely gated by
  `require_permission("training.manage")` — read directly in
  `qualifications.py:117-144,146-174` (checklist §3/XC-3; the service-layer
  filter itself is Training/Qualifications' own rotation row, not
  re-verified here beyond this cross-reference).

## Considered, not a finding

- **`event-requests/status/{token}/feedback` is still read through the
  credentialed global client rather than a bare, cookie-free instance**
  (recorded by FE17, re-confirmed unchanged by FE19 and FE20 —
  `services/outreachFeedbackServices.ts:36,41` is byte-identical to the
  baseline). Not re-litigated as a new finding.
- **`modules/onboarding/services/api-client.ts`'s `SecureApiClient` is a
  deliberate, separately-reviewed exception to the `createApiClient()`
  pattern** (no logged-in session exists before the System Owner is
  created), and its change this delta (no longer discarding the in-progress
  setup draft on a mid-setup session-renewal 401) is a correctness fix, not a
  new security-relevant pattern. Out of this feature's declared scope
  (Onboarding has its own module-audit file); noted here only because it
  surfaced in the repo-wide `localStorage`/`sessionStorage` sweep.

No product decision from this pass needs mirroring into
`KNOWN_LIMITATIONS.md`. `FE5-34-1` (inventory catalog caching trade-off)
re-confirmed unchanged (`docs/KNOWN_LIMITATIONS.md`, unaffected by this pass's
diff).

## Documentation corrections

None needed.

## Schema & migration notes

n/a — no owned tables; this feature is frontend-only.
`validate_migrations.py --strict`: 919 revisions, single head `7ae174f4c2a9`,
confirmed clean as part of the completion gate.

## Findings

### FE19-2 — LOW — a thrown session reset during sign-**in** skips the notification-badge clear and the device-claim bookkeeping, unlike sign-out — OPEN, re-confirmed unchanged

Carried forward from passes 19 and 20, not re-derived. `claimDeviceForMember`
(`frontend/src/stores/authStore.ts:234-268`) still calls `runSessionResets()`
at line 259 with no surrounding `try`/`catch`, in contrast to
`endSessionLocally` (`:598-...`), which wraps the equivalent call — confirmed
by reading both functions directly this pass (the file is byte-identical to
the pass-20 baseline), not inferred from an empty `git diff`. No registered
reset throws today (every `reset()` registered via `registerSessionReset` is
still a synchronous Zustand `set()` over plain data), so this remains a
dormant, non-live gap rather than an active one. Not fixed, for the same
reason passes 19 and 20 gave: making sign-in symmetric with sign-out is a
product decision about what a thrown reset during sign-in should surface as,
and there is no failing reset today to verify a fix against. Left
FLAGGED/OPEN for an owner decision; no change to `KNOWN_LIMITATIONS.md`
needed since pass 19 already left it there as a by-design open item rather
than mirroring a fresh entry.

## Guard tests added

None — 0 fixes this pass, so no new invariant needs a guard test. The
existing cross-cutting guard suite (`test_api_cache_pii_exclusions.py`,
`dialogDismissIntegrity.test.ts`, etc.) and the scoped frontend suite below
already cover every class re-swept above.

## Completion gate

| Check                                                                                                                                                                                                                                                 | Result                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1, CI's pin)                                                                                                                                                                                                       | ✅ 0 violations                              |
| `black --check app/ tests/ alembic/` (26.10.1, CI's pin)                                                                                                                                                                                              | ✅ clean, 4066 files unchanged               |
| `isort --check-only app/ tests/ alembic/` (9.0.2, CI's pin)                                                                                                                                                                                           | ✅ clean                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                     | ✅ 919 revisions, single head `7ae174f4c2a9` |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                     | ✅ 365 routes checked, 0 errors, 0 warnings  |
| `pytest backend/tests/test_api_cache_pii_exclusions.py backend/tests/test_endpoint_auth_coverage.py`                                                                                                                                                  | ✅ 5 passed                                  |
| `cd frontend && npm run typecheck` (whole frontend; `node_modules` populated via `npm ci` first, see Method step 13)                                                                                                                                  | ✅ 0 errors                                  |
| `cd frontend && npm run lint` (whole frontend, `--max-warnings 10`)                                                                                                                                                                                   | ✅ 0 errors, 0 warnings                      |
| Scoped frontend suite (`authStore`/`skillsTestingStore`'s 4 files/`practicalSkillsStore`/`pendingSyncStore`/`learningProgressStore`/`ProtectedRoute.module`/`apiClient`/`apiCache`/`errorHandling`/`createApiClient`/`RichText`/`richText`, 15 files) | ✅ 426 passed                                |

No backend source changed this pass (read-only cross-reference only), so the
backend gates above are a re-verification against the current tree, not a
check of this pass's own edits — stated explicitly per Step 6's instruction,
not implied by a clean result.

Diff scope for this pass: 3 feature-owned files with real content deltas
since the `3eeff95b` baseline (`utils/apiCache.ts`, `services/api.ts` barrel
re-exports, `services/errorTracking.ts` dead-code removal), 9 module
`services/api.ts` files with real content deltas, 1 brand-new
second-per-module client (`modules/finance/services/reimbursementApi.ts`), 2
existing second-per-module clients with real deltas
(`shiftSettingsApi.ts`, `historicalImportApi.ts`), and 4 new top-level
shared files outside this feature's own declared file set (3 read in full as
benign, 1 read in full as a Pitfall #36-shaped idempotency key) — all
reviewed in full against all seven checklist dimensions, plus this findings
file and `PROGRESS.md`.
