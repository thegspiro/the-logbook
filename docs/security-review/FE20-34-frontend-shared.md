# Security Review — Feature 34: Frontend Shared (pass 20)

**Prefix:** `FE20` · **Iteration:** 34 · **Reviewed:** 2026-12-08 · **PR:** TBD

**Frontend:** `utils/apiCache.ts`, `services/apiClient.ts`, `utils/createApiClient.ts`,
`utils/errorHandling.ts`, `services/errorTracking.ts`/`services/errorReporting.ts`,
`services/api.ts` (global barrel), all 15 `modules/*/services/api.ts` files
(re-enumerated: **15**, up from pass 19's 14 — `modules/links/services/api.ts` is
newly created), the eight second-per-module clients (re-enumerated: 8, unchanged
from pass 19 — `historicalImportApi.ts`, `historyImportApi.ts`,
`equipmentCheckApi.ts`, `publicPortalApi.ts`, `evaluationsApi.ts`,
`shiftSettingsApi.ts`, `publicSiteApi.ts`, `services/seatHoursService.ts`),
`components/ProtectedRoute.tsx`, `stores/authStore.ts`,
`stores/learningProgressStore.ts`, `stores/pendingSyncStore.ts`,
`stores/skillsTestingStore.ts`, `stores/practicalSkillsStore.ts`, plus a
repo-wide sweep for new `api.get(`/`api.post(` etc. call sites, new
`axios.create(`/`createApiClient(` call sites, new top-level files under
`stores/`, `services/`, `utils/`, `contexts/`, `localStorage.setItem`/
`sessionStorage.setItem` call sites, hardcoded secret/token literals, and XSS
sinks (`dangerouslySetInnerHTML`/`innerHTML =`/`document.write`/`eval(`) since
the pass-19 baseline.
**Backend:** read-only cross-reference only, same convention as passes 16–19 —
`backend/app/api/public/screening_info.py` (confirms the new
`GET /public/v1/physicals/{token}` applicant info page the frontend's new
`publicScreeningInfoService` calls is token-verified before any DB work, 404s
uniformly on every failure mode — forged/expired token, departed applicant,
module disabled — rate-limited at 60 req/min/IP with a 300s lockout, sends
`Cache-Control: no-store`, and resolves its document download through
`file_storage_service`'s existing per-organization path confinement) and
`backend/app/core/error_codes.py` (confirms `LB-AUTH-008`/`LB-AUTH-009` are
exactly the two CSRF error codes the new `shouldEndSessionAfterRefreshFailure`
excludes from forcing a sign-out, matching its own comment). Not re-reviewed as
this feature's own scope otherwise.
**Migrations:** none written or reviewed as in-scope. 872 revisions, single
head `9d800ce9510b`, confirmed via `validate_migrations.py --strict`.

**0 fixes, 0 new findings. 1 carried-forward finding (FE19-2) re-confirmed open, unchanged.**

---

## Method

1. **Step 0/1 (rotation-level):** confirmed independently rather than trusted —
   `gh api repos/thegspiro/the-logbook/pulls?state=open` (filtered to
   `claude/security-review-*` head branches) returned zero results, checked
   fresh against `origin/main` immediately before starting and re-checked
   immediately before opening this pass's own PR. `PROGRESS.md`'s rotation
   table had row 34 as the sole non-`✅` row, with Feature 33 (Core
   infrastructure, PR #5067) having just merged. Clean pickup, no concurrent
   session — this is a watchdog pickup (the dedicated loop session for this
   rotation was unreachable via `ListAgents`).
2. **Established the baseline:** `1a2d1695` (`1a2d169518c61ef065094df55ef1e35fa5924273`)
   — PR #4913's merge commit (pass 19's own PR), confirmed via
   `gh api repos/thegspiro/the-logbook/pulls/4913 --jq .merge_commit_sha`
   rather than assumed from the findings file's prose.
3. **Re-read prior art:** `CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`'s
   most recent pass (pass 21, 2026-12-04 — the `apiCache.ts`/cache-exclusion
   mechanism and the standing egress/S3 TOCTOU items, unchanged by this
   feature's own scope), and `FE19-34-frontend-shared.md` in full (its
   "Verified good" and "Considered, not a finding" sections — nothing there is
   reopened by this pass's diff; its one open finding, FE19-2, re-verified
   below).
4. **Diffed every declared-scope file against `1a2d1695`.** Real deltas: 11
   files with content changes (`services/apiClient.ts`,
   `utils/createApiClient.ts`, `utils/errorHandling.ts`,
   `services/errorReporting.ts`, `utils/apiCache.ts`, and six module
   `services/api.ts` files — `admin-hours`, `grants-fundraising`, `history`,
   `links` (new), `medical-screening`, `prospective-members`) plus one brand
   new module client (`modules/links/services/api.ts`). All other
   declared-scope files (`services/api.ts`, `components/ProtectedRoute.tsx`,
   `stores/authStore.ts`, `stores/learningProgressStore.ts`,
   `stores/pendingSyncStore.ts`, `stores/skillsTestingStore.ts`,
   `stores/practicalSkillsStore.ts`, `services/errorTracking.ts`, and the
   other 9 module `services/api.ts` files plus all 8 second-per-module
   clients) are byte-identical to the baseline — confirmed by `git diff`, not
   inferred from an empty stat line.
5. **Read the five real client/cache deltas in full, side by side with their
   pre-baseline versions:**
   - `services/apiClient.ts` / `utils/createApiClient.ts` — both replaced an
     unconditional `await handleExpiredSession()` on any refresh failure with
     `if (shouldEndSessionAfterRefreshFailure(refreshError)) await
handleExpiredSession()`, a new function in `utils/errorHandling.ts`.
     Traced the new function's four branches (see Verified good) against
     CLAUDE.md's own documented policy ("An authoritative auth failure clears
     `has_session`... a transport failure with no HTTP response requires
     sign-in... an explicit database outage response leaves the session
     intact") — this is that policy's first implementation, not a
     divergence from it; `createApiClient.ts`'s version additionally fixes a
     pre-existing bug where the rejected promise carried the **original**
     401's `error`, not the refresh attempt's `refreshError` (now correctly
     `Promise.reject(refreshError instanceof Error ? refreshError : ...)`,
     matching `apiClient.ts`'s own existing behavior).
   - `utils/apiCache.ts` — one new `UNCACHEABLE_PREFIXES` entry,
     `/training/skills-testing/candidates`, with an inline justification
     comment ("disambiguating member references for training officers").
     Confirmed the route exists (`skills_testing.py:1051`, `POST
/candidates`) — mechanical correctness only; the PII judgment behind it
     is Feature 19 (Skills testing)'s own scope.
   - `services/errorReporting.ts` — one new `sanitizePath()` regex redacting
     `/physicals/{token}` the same way four existing patterns already redact
     other token-bearing paths. Read against the four existing patterns: same
     shape (`.replace(/(\/physicals\/)[^/?#]+/gi, '$1[REDACTED]')`), same
     `[REDACTED]` placeholder, applied before the error ever reaches Sentry.
6. **Read the new module client, `modules/links/services/api.ts`, in full.**
   Uses `createApiClient()` (not a bare `axios.create()`) — carries the
   standard `withCredentials: true`, CSRF header and 401-refresh wiring
   verified at pass 19 and re-confirmed unchanged this pass (step 8). Its one
   search parameter uses `search || undefined` (Pitfall #1-correct, not `??`).
   No new axios instance.
7. **Read the one genuinely new raw-`axios` call site**,
   `medical-screening/services/api.ts`'s new `publicScreeningInfoService`
   (`import axios from 'axios'`, not `createApiClient()`). This is the same
   established pattern as `publicShiftEvaluationService.ts`,
   `formsServices.ts`, and `history/services/publicWidget.ts` — a token-in-URL
   public page with no session, deliberately bypassing the signed-in client's
   401-refresh-and-redirect since there is no session to refresh. Confirmed by
   `grep -rn "^import axios from 'axios'"` that this is the fourth instance of
   an existing, already-reviewed pattern, not a new one. Cross-referenced the
   backend route it calls (`backend/app/api/public/screening_info.py`, Method
   step "Backend" above) since this is a brand new call site this feature's
   sweep is specifically chartered to catch.
8. **Re-enumerated every axios-instance-creating file fresh**
   (`grep -rln "axios.create(" frontend/src`): still exactly two —
   `services/apiClient.ts` and `utils/createApiClient.ts` (a third hit,
   `passwordChangeGate.test.ts`, is test code constructing a throwaway
   instance to assert against, not a production client). Re-enumerated every
   module `services/api.ts` (**15**, `find src/modules -path
"*/services/api.ts"`, up from 14) and confirmed each one's client source
   directly: 13 call `createApiClient()` (up from 12 — `links` is the new
   one), 2 (`ip-security`, `testing`) import the global cached
   `apiClient.ts` instance — same split as pass 19 once the new module is
   added. Re-enumerated every `createApiClient(` caller tree-wide: 20 files
   (13 module `api.ts` + 7 of the 8 second-per-module clients —
   `seatHoursService.ts` is the 8th and also calls it), one more than pass
   19's 19 (the new `links/services/api.ts`).
9. **Repo-wide sweep since `1a2d1695`** (commits touching `frontend/src/`):
   - **New top-level files under `stores/`, `services/`, `utils/`,
     `contexts/`:** 2 non-test files — `services/attendanceWaiverSeriesService.ts`
     (read in full: calls the already-wired global `apiClient`, no new axios
     instance, a read-only `GET .../series-eligibility`), `utils/ballotItemLabel.ts`
     (read in full: pure display-string formatting, no network call, no
     security surface).
   - **New `localStorage.setItem`/`sessionStorage.setItem` call sites:** 4
     hits, all `localStorage.setItem('has_session', '1')` — more call sites of
     the existing documented non-token session flag (CLAUDE.md: "a
     lightweight `has_session` flag in `localStorage` tells `loadUser()`
     whether to attempt an API call on page refresh"), not a new storage
     pattern or a token.
   - **Hardcoded secret/token literal sweep:** zero production hits. Every
     match is a UI label/test ("Client Secret" field labels and their
     show/hide toggle in an OAuth settings form, `type="password"`
     confirmed on the input) or a mocked test credential.
   - **XSS sink sweep** (`dangerouslySetInnerHTML`/`innerHTML =`/
     `document.write`/`eval(`): **one new hit**, `components/ux/RichText.tsx`
     (new component). Read `utils/richText.ts` in full: `sanitizeRichText()`
     runs a private `DOMPurify` instance with a fixed allowlist
     (`ALLOWED_TAGS` — `p`, `br`, `strong`, `em`, `u`, `h2`, `h3`, `ul`, `ol`,
     `li`, `blockquote`, `a`; `ALLOWED_ATTR` — `href` only;
     `ALLOWED_URI_REGEXP` restricted to `https?:`/`mailto:`, so no
     `javascript:` URI survives), with an `afterSanitizeAttributes` hook
     forcing `rel="noopener noreferrer"` on every surviving `<a>`. Cross-checked
     against the backend mirror, `backend/app/utils/rich_text.py`: same tag
     set, same `{"a": {"href"}}` attribute map — the comment's claim that the
     two are kept in sync is true, confirmed by reading both, not assumed.
   - **New `axios.create(` sites:** zero (the three total hits above are the
     same two production clients plus one test file, unchanged in count from
     pass 19).
   - **New GET call sites vs. `UNCACHEABLE_PREFIXES`:** the only new
     production call site reaching a credentialed client with user-identifiable
     data is `attendanceWaiverSeriesService.getSeriesEligibility()`, already
     covered by the existing waiver-API prefix entries (its own module
     comment states "The route is under the same uncached bases"), confirmed
     by reading the `BASES` map against `UNCACHEABLE_PREFIXES` directly. The
     new `publicScreeningInfoService`/`links` call sites use uncached clients
     (bare `axios`, `createApiClient()` respectively — neither has a cache
     interceptor at all, per the SEC-00 pass-4 standing finding re-confirmed
     at pass 19 and unchanged here).
10. **Re-ran the feature's own backend guard test directly**
    (`backend/tests/test_api_cache_pii_exclusions.py`): all 4 tests pass,
    unaffected by this pass's one new `UNCACHEABLE_PREFIXES` entry (additive
    only).
11. **Completion gate** run per Step 6 below.

## Verified good ✅

- **`shouldEndSessionAfterRefreshFailure` correctly implements CLAUDE.md's
  documented three-way auth-failure policy, and both call sites were broken
  in the opposite direction before this change.** The function
  (`utils/errorHandling.ts:392-408`) returns `true` only for (a) a transport
  failure with no HTTP response (`isNetworkError(error)` true, not a
  cancelled request) — "the server may have committed rotation, in which
  case retrying the cookie would trigger replay detection", matching the
  documented rule verbatim — (b) an HTTP 401, and (c) an HTTP 403 **unless**
  its `code` is `LB-AUTH-008` or `LB-AUTH-009`. Confirmed those two codes are
  exactly `AUTH_CSRF_MISSING`/`AUTH_CSRF_INVALID` in
  `backend/app/core/error_codes.py:46-47` — a CSRF rejection happens before
  refresh credentials are even checked, so it proves nothing about session
  validity, matching the function's own comment. Any other status (500, 503,
  etc. — "an explicit database outage response leaves the session intact for
  a later retry") falls through to `false`. Before this pass, both call sites
  called `handleExpiredSession()` unconditionally on **any** refresh failure,
  including a transient 500 from the refresh endpoint during a brief outage —
  this fix makes the documented policy real rather than aspirational, it does
  not loosen anything: the two cases that must end the session (401, and the
  no-response transport case) still do.
- **`createApiClient.ts`'s version of this fix also closes a real,
  independent bug**: the rejected promise on a refresh failure carried the
  **original** request's `error` (the stale 401), not `refreshError` (the
  refresh attempt's own failure) — `return Promise.reject(error instanceof
Error ? error : ...)` before this pass, now `refreshError`. A caller
  catching the rejection to inspect the failure reason was shown the wrong
  one. `apiClient.ts` already used `refreshError` correctly; this pass makes
  the two clients consistent.
- **The new `links` module client is wired identically to every other
  `createApiClient()` consumer** — `withCredentials`, the CSRF double-submit
  header, and the shared 401-refresh-and-retry are inherited from
  `createApiClient.ts` itself, which is byte-identical to the pass-19
  baseline (confirmed by empty diff, read in full regardless). Its one
  user-supplied value (`search`) is coerced with `|| undefined`, not `??`.
- **The one new raw-`axios` call site (`publicScreeningInfoService`) is the
  same established, already-reviewed pattern as three existing public-token
  services**, not a new category of risk — confirmed by enumerating every
  `import axios from 'axios'` site tree-wide (4 total, 3 pre-existing). The
  backend route it calls (`backend/app/api/public/screening_info.py`)
  verifies the signed token and re-checks the applicant's pipeline status and
  the organization's module enablement on every request, 404s uniformly
  regardless of which check failed (no information leak about _why_ a link
  is dead), rate-limits by IP before any DB work, and sends
  `Cache-Control: no-store` — read in full, not assumed from its docstring.
- **The one new XSS sink (`RichText.tsx`'s `dangerouslySetInnerHTML`) is safe
  by construction**: its only input is `sanitizeRichText()`'s output, a
  `DOMPurify` call with a fixed tag/attribute allowlist that excludes every
  script-bearing element and every event-handler attribute, restricts link
  `href` to `http(s)`/`mailto`, and forces `rel="noopener noreferrer"` on
  every link — verified by reading `utils/richText.ts` in full, not the
  component's comment alone, and cross-checked against the backend's mirror
  allowlist (`app/utils/rich_text.py`), which matches.
- **No new `axios.create(` site, no new unguarded storage write, and no new
  hardcoded secret**, confirmed by repo-wide sweep since `1a2d1695` (Method
  step 9).
- **Module and second-per-module client counts (15 / 8) are correctly
  re-enumerated, not carried forward from pass 19's count** — the one new
  module (`links`) is wired through the standard path, and the other 14 are
  byte-identical to their pass-19 content.

## Considered, not a finding

- **`event-requests/status/{token}/feedback` is still read through the
  credentialed global client rather than a bare, cookie-free instance**
  (recorded by FE17, re-confirmed unchanged by FE19, re-confirmed unchanged
  again this pass — `services/outreachFeedbackServices.ts:36,41` is
  byte-identical to the baseline). Not re-litigated as a new finding.

No product decision from this pass needs mirroring into
`KNOWN_LIMITATIONS.md`. `FE5-34-1` (inventory catalog caching trade-off)
re-confirmed unchanged (`docs/KNOWN_LIMITATIONS.md`, unaffected by this pass's
diff).

## Documentation corrections

None needed.

## Schema & migration notes

n/a — no owned tables; this feature is frontend-only.
`validate_migrations.py --strict`: 872 revisions, single head `9d800ce9510b`,
confirmed clean as part of the completion gate.

## Findings

### FE19-2 — LOW — a thrown session reset during sign-**in** skips the notification-badge clear and the device-claim bookkeeping, unlike sign-out — OPEN, re-confirmed unchanged

Carried forward from pass 19, not re-derived. `claimDeviceForMember`
(`frontend/src/stores/authStore.ts:234-268`) still calls `runSessionResets()`
at line 259 with no surrounding `try`/`catch`, in contrast to
`endSessionLocally` (`:598-650`), which wraps the equivalent call — confirmed
by reading both functions directly this pass, not inferred from the empty
`git diff` on `authStore.ts`. No registered reset throws today (every
`reset()` registered via `registerSessionReset` is still a synchronous
Zustand `set()` over plain data), so this remains a dormant, non-live gap
rather than an active one. Not fixed, for the same reason pass 19 gave: making
sign-in symmetric with sign-out is a product decision about what a thrown
reset during sign-in should surface as, and there is no failing reset today to
verify a fix against. Left FLAGGED/OPEN for an owner decision; no change to
`KNOWN_LIMITATIONS.md` needed since pass 19 already left it there as a
by-design open item rather than mirroring a fresh entry.

## Guard tests added

None — 0 fixes this pass, so no new invariant needs a guard test. The
existing cross-cutting guard suite (`test_api_cache_pii_exclusions.py`,
`dialogDismissIntegrity.test.ts`, etc.) and the scoped frontend suite below
already cover every class re-swept above.

## Completion gate

| Check                                                                                                                                                                                       | Result                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1, CI's pin)                                                                                                                                             | ✅ 0 violations                              |
| `black --check app/ tests/ alembic/` (26.10.1, CI's pin)                                                                                                                                    | ✅ clean, 3771 files unchanged               |
| `isort --check-only app/ tests/ alembic/` (9.0.2, CI's pin)                                                                                                                                 | ✅ clean                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                           | ✅ 872 revisions, single head `9d800ce9510b` |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                           | ✅ 355 routes checked, 0 errors, 0 warnings  |
| `pytest tests/test_api_cache_pii_exclusions.py`                                                                                                                                             | ✅ 4 passed                                  |
| `cd frontend && npm run typecheck` (whole frontend)                                                                                                                                         | ✅ 0 errors                                  |
| `cd frontend && npm run lint` (whole frontend, `--max-warnings 10`)                                                                                                                         | ✅ 0 errors, 0 warnings                      |
| Scoped frontend suite (`authStore`/`skillsTestingStore`'s 4 files/`RichText`/`apiClient`/`richText`/`sessionReset`/`apiCache`/`errorHandling`/`createApiClient`/`ProtectedRoute`, 13 files) | ✅ 396 passed                                |

No backend source changed this pass (read-only cross-reference only), so the
backend gates above are a re-verification against the current tree, not a
check of this pass's own edits — stated explicitly per Step 6's instruction,
not implied by a clean result.

Diff scope for this pass: 11 feature-owned files with real content deltas
since the `1a2d1695` baseline (`services/apiClient.ts`,
`utils/createApiClient.ts`, `utils/errorHandling.ts`,
`services/errorReporting.ts`, `utils/apiCache.ts`, and 6 module
`services/api.ts` files), 1 brand-new module client (`modules/links/services/api.ts`),
2 new top-level shared files outside this feature's own owned
set, and 1 new shared-component file (`components/ux/RichText.tsx` +
`utils/richText.ts`) — all reviewed in full against all seven checklist
dimensions, plus this findings file and `PROGRESS.md`.
