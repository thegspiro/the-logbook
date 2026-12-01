# Security Review — Feature 34: Frontend Shared (pass 18)

**Prefix:** `FE18` · **Iteration:** 34 · **Reviewed:** 2026-12-01 · **PR:** [#4837](https://github.com/thegspiro/the-logbook/pull/4837)

**Frontend:** `utils/apiCache.ts`, `services/apiClient.ts`, `utils/createApiClient.ts`,
`utils/errorHandling.ts`, `services/errorTracking.ts`/`services/errorReporting.ts`,
`services/api.ts` (global barrel), all 14 `modules/*/services/api.ts` files
(re-enumerated: 14, unchanged in count from pass 17), the eight second-per-module
clients (re-enumerated: 8, up from 6 at pass 17 — `historicalImportApi.ts`,
`historyImportApi.ts`, `equipmentCheckApi.ts`, `publicPortalApi.ts`,
`evaluationsApi.ts`, `shiftSettingsApi.ts` unchanged, plus two new:
`modules/public-portal/services/publicSiteApi.ts`,
`services/seatHoursService.ts`), `components/ProtectedRoute.tsx`,
`stores/authStore.ts`, `stores/learningProgressStore.ts`,
`stores/pendingSyncStore.ts`, `stores/skillsTestingStore.ts`,
`stores/practicalSkillsStore.ts`, plus a repo-wide sweep for new
`api.get(`/`api.post(` etc. call sites, new `axios.create(`/`createApiClient(`
call sites, new top-level files under `stores/`, `services/`, `utils/`,
`contexts/`, `localStorage.setItem`/`sessionStorage.setItem` call sites,
hardcoded secret/token literals, and XSS sinks
(`dangerouslySetInnerHTML`/`innerHTML =`/`document.write`/`eval(`) since the
pass-17 baseline.
**Backend:** read-only cross-reference only, same convention as passes 16–17 —
every backend endpoint a new frontend call site in this diff reaches belongs to
a feature that already owns (or will own) review credit elsewhere:
`backend/app/schemas/youth_firesetter.py` (confirms the new `/youth-firesetter/`
cache exclusion is warranted — `child_first_name`/`child_age`/`guardian_name`/
`guardian_phone`/`guardian_email` on every response shape), and
`backend/app/api/v1/endpoints/public_site.py` (confirms the new
`publicSiteApi.ts` client reaches only `settings.manage`-gated routes, so the
authenticated, CSRF-carrying client it uses is the correct choice). Not
re-reviewed as this feature's own scope otherwise.
**Migrations:** none written or reviewed as in-scope. 852 revisions, single
head `d2f6a8c4e1b7`, confirmed via `validate_migrations.py --strict`.

**0 fixes, 0 new findings.**

---

## Method

1. **Step 0/1 (rotation-level):** already done by the orchestrating session
   before this pass started — confirmed independently rather than trusted:
   `gh api repos/thegspiro/the-logbook/pulls?state=open` filtered to
   `claude/security-review-*` head branches returned zero results, and
   `docs/security-review/PROGRESS.md`'s rotation table has row 34 (Frontend
   shared) as the only `🔄`, every other row `✅`, confirming this is a clean
   pickup, not a second concurrent session on the same feature.
2. **Established the baseline:** `ec711f82b` — PR #4711's merge commit, the
   real pass-17 write-up (`FE17-34-frontend-shared.md`), confirmed via
   `gh api repos/thegspiro/the-logbook/pulls/4711 --jq merge_commit_sha`
   rather than assumed from the findings file's own prose.
3. **Re-read prior art:** `CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`
   Pass 19 (the current newest section — re-confirms the cross-cutting
   `test_api_cache_pii_exclusions.py` guard suite clean app-wide, not just on
   this feature's diff), and `FE17-34-frontend-shared.md` in full, including
   its "Verified good" and "Considered, not a finding" sections. Nothing there
   is reopened by this pass's diff. `docs/KNOWN_LIMITATIONS.md`'s `FE5-34-1`
   (inventory catalog cache trade-off) re-confirmed unchanged, not
   re-litigated.
4. **Diffed every declared scope file against `ec711f82b`.** Byte-identical:
   `utils/createApiClient.ts`, `utils/errorHandling.ts`,
   `services/errorTracking.ts`, `services/errorReporting.ts`,
   `components/ProtectedRoute.tsx`, `stores/authStore.ts`,
   `stores/learningProgressStore.ts`, `stores/pendingSyncStore.ts`,
   `stores/skillsTestingStore.ts`, `stores/practicalSkillsStore.ts`, all 14
   module `services/api.ts` files, and 6 of the 8 second-per-module clients
   (only the two new ones below did not exist at the baseline). Real deltas
   read in full: `services/api.ts` (one new re-exported type,
   `CommunityFeedbackType` — no runtime code), `services/apiClient.ts` (one
   new entry in the `isAuthEndpoint` allowlist, `/auth/mfa/challenge`), and
   `utils/apiCache.ts` (two new `UNCACHEABLE_PREFIXES` entries —
   `/minutes-records` trailing-slash fix and `/youth-firesetter/` — plus three
   new `RELATED_PREFIXES` entries for `/crr`, `/outreach-goals`,
   `/apparatus-events`). All landed as part of other features' own rotation
   passes in this window (confirmed by `git log -S` pinning the
   `/minutes-records` fix to PR commit `64134b7259`, "security(meetings-
   minutes): 1 fix, 0 flagged (pass 17)" — Feature 24's own credit, not this
   pass's), already correct; read and verified rather than re-applied.
5. **Re-enumerated every axios-instance-creating file fresh**
   (`grep -rln "axios.create(" frontend/src`): still exactly two —
   `services/apiClient.ts` and `utils/createApiClient.ts`. Re-enumerated every
   `createApiClient(` caller fresh, across the whole tree, not just
   `services/api.ts` paths: 20 real call sites (12 module `api.ts` files using
   the factory directly + 2 module `api.ts` files using the global
   `./apiClient` instead + 8 second-per-module clients, counted and matched
   against the file list in the scope line above) — no bespoke `axios.create`
   anywhere outside the two factory files.
6. **Repo-wide sweep since `ec711f82b`** (540 commits, 241 non-merge):
   - **New top-level files under `stores/`, `services/`, `utils/`,
     `contexts/`:** 3 non-test files — `services/seatHoursService.ts`,
     `services/youthFiresetterServices.ts`, `utils/skillResultMatch.ts`. All
     read in full; see Verified good.
   - **New `localStorage.setItem`/`sessionStorage.setItem` call sites:**
     7 added lines, all in test files except one real production change —
     `modules/onboarding/services/api-client.ts`'s 401-retry path (see
     Verified good) — and the well-established `has_session` flag pattern.
     Zero new tokens, credentials, or PII written to either store.
   - **Hardcoded secret/token literal sweep:** zero hits.
   - **XSS sink sweep** (`dangerouslySetInnerHTML`/`innerHTML =`/
     `document.write`/`eval(`): zero new hits anywhere in the diff
     (production or test).
   - **New GET call sites vs. `UNCACHEABLE_PREFIXES`/`UNCACHEABLE_SUBSTRINGS`:**
     the only new production GET call sites reaching a cache-eligible client
     are `youthFiresetterServices.ts` (6 routes under `/youth-firesetter/`,
     global client) and `publicSiteApi.ts`/`seatHoursService.ts` (both
     `createApiClient()`, which never reads/writes the shared cache
     regardless of the denylist — see Verified good). Traced each; see below.
   - **Ran the feature's own backend guard test directly**
     (`backend/tests/test_api_cache_pii_exclusions.py`), which checks this
     invariant across the _entire_ application by statically resolving every
     GET route's `response_model` schema against a PII field-name ratchet,
     not just this pass's diff: all 4 tests pass.
7. **Completion gate** run per Step 6 below.

## Verified good ✅

- **The two new `UNCACHEABLE_PREFIXES` additions are correct and were already
  landed by their owning features' own passes, not left for this one to
  catch.** `/minutes-records` (trailing slash dropped so the bare
  `GET /minutes-records` list route — `minutes.py:89`, `@router.get("",
response_model=list[MinutesListItem])`, mounted at the `/minutes-records`
  prefix — is covered, not just a specific record's detail) is Feature 24's
  own fix, pinned to commit `64134b7259` via `git log -S`. `/youth-firesetter/`
  is new, matching the new `youthFiresetterServices.ts` client; confirmed
  against `backend/app/schemas/youth_firesetter.py`'s
  `YouthFiresetterCaseResponse` (`child_first_name`, `child_age`,
  `guardian_name`, `guardian_phone`, `guardian_email` — a minor's PII on every
  response shape, not just the detail view), so the prefix (not merely a
  substring) is the right breadth: there is no cacheable sub-path under this
  resource. `test_api_cache_pii_exclusions.py` passes with both entries in
  place.
- **The three new `RELATED_PREFIXES` entries are additive, not a narrowing of
  invalidation, and each is traced to a real cross-resource write:** `/crr` →
  `/dashboard`+`/admin-hours` (a CRR activity log entry credits or removes
  Admin Hours and moves the Outreach Impact/Overview widgets);
  `/outreach-goals` → `/dashboard` (goals render on the Overview, sourced from
  the community-engagement report); `/apparatus-events` →
  `/events`+`/dashboard` (claiming/leaving a crew seat marks the member going
  or not on the underlying event). `invalidateAfterMutation()`'s own logic
  (`getResourcePrefix` + `invalidateByPrefix` on the mutated resource, then
  the same on each `RELATED_PREFIXES` entry) is unchanged from pass 17 — only
  the map's data grew.
- **Every one of the 20 real `createApiClient(`/global-`apiClient` call sites
  this pass counted is accounted for, and `createApiClient.ts` itself is
  byte-identical to the `ec711f82b` baseline** — still wires
  `withCredentials: true`, the CSRF double-submit header, and 401 →
  `performSharedRefresh()` → retry on every instance it creates, and the
  cache-invalidation bridge (`invalidateAfterMutation` on a successful
  mutation) that pass 17 verified is unchanged. The two newest second-clients
  (`publicSiteApi.ts`, `seatHoursService.ts`) both call the bare
  `createApiClient()` factory and carry no bespoke axios config of their own —
  read both files in full, zero deviation from the established pattern.
- **`publicSiteApi.ts` reaches only `settings.manage`-gated routes**
  (`backend/app/api/v1/endpoints/public_site.py`: every one of its six routes
  — `GET/PUT /settings`, `GET/POST /posts`, `GET/PATCH/DELETE
/posts/{post_id}` — carries `Depends(require_permission("settings.manage"))`
  directly, none bare), so using the authenticated, CSRF-carrying
  `createApiClient()` client (rather than a bare, cookie-free `fetch`/`axios`)
  is the correct choice, not an oversight.
- **`seatHoursService.ts` carries no PII beyond what the already-reviewed
  roster screen already displays** (`user_id`, shift/hour/call counts per
  member) and reaches `GET /scheduling/seat-hours`, which sits under the
  pre-existing `/scheduling/` prefix in `UNCACHEABLE_PREFIXES` — moot anyway,
  since this client never touches the shared cache (see above), but confirmed
  consistent rather than assumed.
- **`services/apiClient.ts`'s new `/auth/mfa/challenge` entry in
  `isAuthEndpoint` is a correctness fix, not a new trust boundary.** Read the
  surrounding logic in full: `isAuthEndpoint` only suppresses the automatic
  cookie-refresh-and-retry behavior for a 401 on the listed endpoints, because
  a 401 from `/auth/mfa/challenge` means the short-lived temp token issued
  mid-MFA has expired — there is no session to refresh yet, and attempting one
  would, per the existing comment, trigger the backend's replay-detection and
  revoke all of that user's real sessions. Adding this path to the suppression
  list narrows when a (meaningless, and actively harmful) refresh attempt is
  made; it does not change what credentials are sent, read, or exposed. No new
  header, cookie, or endpoint is introduced.
- **`modules/onboarding/services/api-client.ts`'s new `authHint` restore on
  stale-session recovery does not create a new auth bypass.** Read the full
  401-retry path: on a stale onboarding session (server-side session wiped,
  e.g. a database reset mid-setup), the client used to call `clearSession()`
  (which also drops the `has_session` localStorage flag) and start a fresh
  onboarding session. If that happened _after_ the System Owner account had
  already been created and signed in via httpOnly cookie, dropping the flag
  silently signed them out of the main app at the end of setup, because
  `ProtectedRoute`/`loadUser()` gate on it. The fix captures the flag's value
  before clearing, and restores it only after a **new** `/onboarding/start`
  call succeeds for that same browser — which, per the code's own comment,
  only succeeds for the signed-in owner's cookie once an organization row
  exists. The flag itself carries no authority (it is a hint that triggers a
  cookie-validated `loadUser()` call, never a credential by itself, per
  CLAUDE.md's own `has_session` convention), so restoring it changes nothing
  about what is authenticated — it only stops a true owner from reading as
  logged out. No token, password, or session id is read, stored, or
  transmitted differently by this change.
- **No token (access, refresh, or bearer) written to `localStorage` or
  `sessionStorage`** anywhere in the diff since `ec711f82b` — confirmed by
  reading every new `.setItem(` call (7 total; 6 are test setup/teardown, 1 is
  the `has_session` restore above, which is the documented non-credential
  flag).
- **No hardcoded secret/token literal, and no new XSS sink**, added anywhere
  in the diff (production or test).
- **`services/api.ts`'s only change is a pure type re-export**
  (`CommunityFeedbackType`) — no runtime code, no new client, no new cache
  behavior.
- **`utils/skillResultMatch.ts` (new) touches neither the network nor browser
  storage** — grepped for `localStorage`/`sessionStorage`/
  `dangerouslySetInnerHTML`/`innerHTML`/`document.write`/`eval(`/`api\.`: zero
  hits. It is a pure lookup helper mirroring a backend grading function
  (`_find_criterion_result`/`_find_section_result`), with the same
  id-before-label precedence on both sides to avoid two same-labeled entries
  silently sharing one grade — a correctness note, not a security one.
- **The per-account login lockout, CSRF/auth plumbing, and
  `ProtectedRoute`/`authStore` logic are all unchanged since pass 17**
  (byte-identical diffs, not assumed). Re-read `ProtectedRoute.tsx` directly
  regardless of the empty diff: auth, forced-password-change, forced-MFA-
  enrollment, permission (single and OR-list), role, and module checks all
  return early with a `Navigate`/blocked-state render _before_ `children` is
  ever reached — there is no code path that renders the protected subtree
  (and therefore no path that fires that subtree's own data fetches) ahead of
  a redirect.
- **The PWA service worker's `/api/` routes stay `NetworkOnly`**
  (`frontend/vite.config.ts`'s `runtimeCaching` entry for
  `/^.*\/api\/.*/`) — byte-identical diff, re-read directly rather than
  trusted from the empty diff stat.

## Considered, not a finding

- **`event-requests/status/{token}/feedback` is still read through the
  credentialed global client rather than a bare, cookie-free instance**
  (recorded by FE17 as a consistency note, re-confirmed unchanged this pass —
  not re-litigated as a new finding).

No product decision from this pass needs mirroring into
`KNOWN_LIMITATIONS.md`. `FE5-34-1` (inventory catalog caching trade-off)
re-confirmed unchanged.

## Documentation corrections

None needed.

## Schema & migration notes

n/a — no owned tables; this feature is frontend-only.
`validate_migrations.py --strict`: 852 revisions, single head
`d2f6a8c4e1b7`, confirmed clean as part of the completion gate.

## Guard tests added

None. Every invariant this pass touched is already covered by an existing
guard: `test_api_cache_pii_exclusions.py`'s four tests (ran directly, all
pass — see Method step 6) for the cache-exclusion claims, and the existing
`apiCache.test.ts`/`createApiClient.test.ts`/`errorHandling.test.ts`/
`authStore.test.ts`/`ProtectedRoute.module.test.tsx` suites (ran directly, all
pass — see Completion gate) for the unchanged behavior this pass re-verified.
Per CLAUDE.md Pitfall #37, no fix was drafted this pass that needed disproving
against an unfixed tree — every real delta found was already correct in the
tree this pass started from.

## Completion gate

| Check                                                                                                                                                                             | Result                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `flake8 app/ tests/ alembic/` (3.13.18, CI's pin `flake8==7.4.1`)                                                                                                                 | ✅ 0 violations                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                           | ✅ clean, 3620 files unchanged               |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                        | ✅ clean                                     |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                              | ✅ 852 revisions, single head `d2f6a8c4e1b7` |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                 | ✅ 347 routes checked, 0 errors, 0 warnings  |
| `pytest tests/test_api_cache_pii_exclusions.py tests/test_like_escaping.py tests/test_csv_writer_sweep.py tests/test_org_scoping_ratchet.py tests/test_endpoint_auth_coverage.py` | ✅ 32 passed                                 |
| `cd frontend && npm run typecheck` (whole frontend)                                                                                                                               | ✅ 0 errors                                  |
| `cd frontend && npm run lint` (whole frontend, `--max-warnings 10`)                                                                                                               | ✅ 0 errors, 0 warnings                      |
| Scoped frontend suite (apiCache/apiClient/createApiClient/errorHandling/authStore/ProtectedRoute + the 5 new/changed files' own tests, 14 files)                                  | ✅ 555 passed                                |

Diff scope for this pass: 3 feature-owned files with real deltas since the
`ec711f82b` baseline (`services/api.ts`, `services/apiClient.ts`,
`utils/apiCache.ts`), 3 new top-level `services`/`utils` files, 2 new
second-per-module clients, and 1 pre-existing file with a real logic change
outside the declared scope list but touching this feature's own `has_session`
convention (`modules/onboarding/services/api-client.ts`) — all reviewed in
full against all seven checklist dimensions, plus this findings file and
`PROGRESS.md`.
