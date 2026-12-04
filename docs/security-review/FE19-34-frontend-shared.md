# Security Review — Feature 34: Frontend Shared (pass 19)

**Prefix:** `FE19` · **Iteration:** 34 · **Reviewed:** 2026-12-04 · **PR:** TBD

**Frontend:** `utils/apiCache.ts`, `services/apiClient.ts`, `utils/createApiClient.ts`,
`utils/errorHandling.ts`, `services/errorTracking.ts`/`services/errorReporting.ts`,
`services/api.ts` (global barrel), all 14 `modules/*/services/api.ts` files
(re-enumerated: 14, unchanged in count from pass 18), the eight second-per-module
clients (re-enumerated: 8, unchanged from pass 18 — `historicalImportApi.ts`,
`historyImportApi.ts`, `equipmentCheckApi.ts`, `publicPortalApi.ts`,
`evaluationsApi.ts`, `shiftSettingsApi.ts`, `publicSiteApi.ts`,
`services/seatHoursService.ts`), `components/ProtectedRoute.tsx`,
`stores/authStore.ts`, `stores/learningProgressStore.ts`,
`stores/pendingSyncStore.ts`, `stores/skillsTestingStore.ts`,
`stores/practicalSkillsStore.ts`, plus a repo-wide sweep for new
`api.get(`/`api.post(` etc. call sites, new `axios.create(`/`createApiClient(`
call sites, new top-level files under `stores/`, `services/`, `utils/`,
`contexts/`, `localStorage.setItem`/`sessionStorage.setItem` call sites,
hardcoded secret/token literals, and XSS sinks
(`dangerouslySetInnerHTML`/`innerHTML =`/`document.write`/`eval(`) since the
pass-18 baseline.
**Backend:** read-only cross-reference only, same convention as passes 16–18 —
`backend/app/schemas/medical_screening.py` (confirms the new `GET/PUT
/medical-screening/info` physicals-information-page endpoints carry no
per-member PHI — office contact details and an FAQ, not a screening record —
so their continued coverage by the existing `/medical-screening/` prefix is
conservative-but-correct rather than a gap) and
`backend/app/api/v1/endpoints/medical_screening.py` (confirms `GET /info` is
`get_current_user`-gated, read-only department policy text, explicitly
documented in its own docstring as "not audit-logged" because it names no
person; `PUT /info` requires `medical_screening.manage`). Not re-reviewed as
this feature's own scope otherwise.
**Migrations:** none written or reviewed as in-scope. 857 revisions, single
head `f4a8c2e6b9d1`, confirmed via `validate_migrations.py --strict`.

**1 fix, 0 new findings beyond the one fixed, 0 flagged.**

---

## Method

1. **Step 0/1 (rotation-level):** confirmed independently rather than trusted:
   `gh api repos/thegspiro/the-logbook/pulls?state=open` returned `[]` against
   freshly-fetched `main` (`18e2f793`, then fast-forwarded further by this
   pass's own `git pull`). `docs/security-review/PROGRESS.md`'s **Open PR**
   row already recorded "None" with Feature 34 named as the next pick, and
   the rotation table has row 34 as the sole non-`✅` row. Clean pickup, no
   concurrent session.
2. **Established the baseline:** `2854d560` — PR #4837's merge commit (pass
   18's own PR), confirmed via `gh api repos/thegspiro/the-logbook/pulls/4837
--jq merge_commit_sha` rather than assumed from the findings file's prose.
3. **Re-read prior art:** `CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`'s
   `apiCache.ts`/cache-exclusion sections (passes 1–4, still the standing
   mechanism), `FE18-34-frontend-shared.md` in full (its "Verified good" and
   "Considered, not a finding" sections — nothing there is reopened by this
   pass's diff), and `docs/app-review/frontend-shared.md`'s pass 7
   (2026-12-03, `B27`) — a **different review track**, run the day before this
   pass's baseline, that landed real changes inside this feature's own
   declared scope (`authStore.ts`, `skillsTestingStore.ts`,
   `createApiClient.ts`/`apiClient.ts`, a new `utils/sessionReset.ts`). Its
   "Not done" section explicitly named a gap left inside this feature's scope
   — see Finding FE19-1 below. `docs/KNOWN_LIMITATIONS.md`'s `FE5-34-1`
   (inventory catalog cache trade-off) re-confirmed unchanged, not
   re-litigated.
4. **Diffed every declared scope file against `2854d560`.** Real deltas (6
   files): `services/apiClient.ts`, `utils/createApiClient.ts` (both: the
   inline blob-error-decode block extracted to a shared
   `utils/decodeBlobErrorBody.ts`, called identically from both — a pure
   refactor, byte-for-byte equivalent logic, confirmed by reading the
   extracted helper against the removed inline block), `stores/authStore.ts`
   (new `runSessionResets()` / `useNotificationCountStore.clear()` calls on
   both the sign-in and sign-out boundaries — the app-review track's own
   fix for FE2-17/FE2-18/FE2-19, read in full), `stores/skillsTestingStore.ts`
   (request-sequencing added to `loadTemplates`/`loadTests` plus a new
   `reset()` registered with the session-reset registry — FE2-17's own fix;
   **`loadTest`/`loadSummary` were left unguarded, which is FE19-1**),
   `modules/medical-screening/services/api.ts` (two new wrapper methods for
   the physicals info page — read against the backend schema, not PHI),
   `modules/scheduling/services/api.ts` (one `PlatoonRosterEntry.status`
   union widened by a new literal, `'time_off'` — a type-only change, no
   runtime code, no new call site). All other declared-scope files
   (`utils/apiCache.ts`, `utils/errorHandling.ts`, `services/errorTracking.ts`,
   `services/errorReporting.ts`, `services/api.ts`, `components/ProtectedRoute.tsx`,
   `stores/learningProgressStore.ts`, `stores/pendingSyncStore.ts`,
   `stores/practicalSkillsStore.ts`, all 14 module `services/api.ts` files
   except the one listed above, and all 8 second-per-module clients) are
   byte-identical to the baseline — confirmed by `git diff`, not inferred from
   an empty stat line.
5. **Re-enumerated every axios-instance-creating file fresh**
   (`grep -rln "axios.create(" frontend/src`): still exactly two —
   `services/apiClient.ts` and `utils/createApiClient.ts`. Re-enumerated every
   module `services/api.ts` (14, `find src/modules -path "*/services/api.ts"`)
   and confirmed each one's client source directly: 12 call `createApiClient()`,
   2 (`ip-security`, `testing`) import the global cached `apiClient.ts`
   instance — same split as pass 18. Re-enumerated every `createApiClient(`
   caller tree-wide: 19 files (12 module `api.ts` + 7 of the 8
   second-per-module clients — `seatHoursService.ts` is the 8th and also
   calls it), matching pass 18's "20 real call sites" once the two
   global-client module files are added back in.
6. **Repo-wide sweep since `2854d560`** (562 commits):
   - **New top-level files under `stores/`, `services/`, `utils/`,
     `contexts/`:** 2 non-test files — `utils/decodeBlobErrorBody.ts` (traced
     above), `utils/sessionReset.ts` (the session-reset registry itself; read
     in full — a `Set<() => void>` of zero-argument callbacks, runs each
     wrapped in its own try/catch and rethrows only the first failure after
     all have run, touches neither the network nor browser storage).
   - **New `localStorage.setItem`/`sessionStorage.setItem` call sites:** zero.
   - **Hardcoded secret/token literal sweep:** zero production hits (3 hits
     in a new `authStore.test.ts` block are a mocked `login({ username:
'testuser', password: 'password123' })` call in test code, not a real
     credential).
   - **XSS sink sweep** (`dangerouslySetInnerHTML`/`innerHTML =`/
     `document.write`/`eval(`): zero new hits anywhere in the diff.
   - **New `axios.create(` sites:** zero.
   - **New GET call sites vs. `UNCACHEABLE_PREFIXES`:** the only new
     production GET call site is `medicalScreeningService.getInfoPage()`
     (`GET /medical-screening/info`), already covered by the existing
     `/medical-screening/` prefix entry, and additionally served through the
     module's own `createApiClient()` instance, which has no cache
     interceptor at all regardless of the denylist (SEC-00 pass 4's standing
     finding, re-confirmed below).
   - **Ran the feature's own backend guard test directly**
     (`backend/tests/test_api_cache_pii_exclusions.py`): all 4 tests pass.
7. **Completion gate** run per Step 6 below.

## Verified good ✅

- **The physicals-information-page endpoints carry no per-member data and are
  correctly reached through the module's own (uncached) client.**
  `ScreeningInfoPageResponse` (`backend/app/schemas/medical_screening.py:523`)
  is office contact details, hours, instructions and an FAQ list — no
  `user_id`, no candidate/subject field anywhere in its graph — and
  `get_info_page`'s own docstring (`medical_screening.py:689`) states it is
  "not audit-logged" for exactly that reason: it describes department policy,
  not a person. `medicalScreeningService.getInfoPage()`/`updateInfoPage()`
  (`frontend/src/modules/medical-screening/services/api.ts:121-141`) call the
  module's `createApiClient()` instance, which the existing
  `/medical-screening/` prefix entry in `UNCACHEABLE_PREFIXES` would exclude
  from caching in any case even though the data is not PHI — belt-and-braces,
  not a gap.
- **No new `localStorage`/`sessionStorage` write, no new XSS sink, no new
  `axios.create(` site, and no new hardcoded secret**, added anywhere in the
  diff since `2854d560` (Method step 6).
- **The blob-error-decode refactor is behavior-preserving.**
  `utils/decodeBlobErrorBody.ts` is the same branch (`data instanceof Blob &&
data.type.includes('json')`), the same `JSON.parse(await data.text())`, and
  the same silent-fallback `catch` as the inline block it replaced in both
  `apiClient.ts` and `createApiClient.ts` — read side by side against the
  pre-baseline inline version, not assumed from the diff's framing comment.
  It closes a real pre-existing asymmetry (the global client's blob error path
  was unguarded until this refactor's companion fix landed it on both clients
  at once), which is why both call sites changed together rather than one
  drifting from the other.
- **The axios-instance count and auth wiring are unchanged and still hold at
  every one of the 14 module clients.** `createApiClient.ts` itself
  (`withCredentials: true`, the CSRF double-submit header on
  POST/PUT/PATCH/DELETE, 401 → the shared `performSharedRefresh()` → retry, no
  `Authorization` header bridge) is byte-identical to the pass-18 baseline —
  read in full this pass regardless, not trusted from the empty diff.
- **`authStore.ts`'s new session-change hooks close a real, previously-flagged
  gap and do not introduce a new one on the sign-out path.**
  `endSessionLocally` wraps `runSessionResets()` in its own try/catch
  (`authStore.ts:625-634`) specifically so a thrown reset cannot skip the
  badge clear, the token/localStorage purge, or `set({ ...isAuthenticated:
false })` — confirmed by reading the full function, not just the diff hunk.
  `runSessionResets()` itself (`utils/sessionReset.ts:20-33`) already runs
  every registered reset inside its own per-callback try/catch and rethrows
  only the first failure after all have run, so even an unguarded caller
  (see FE19-2 below) still has every store cleared before the throw
  propagates — the stores-left-dirty failure mode this whole mechanism exists
  to prevent cannot actually happen from a reset throwing.
- **`PlatoonRosterEntry.status`'s new `'time_off'` literal is a type-only
  widening with no runtime code and no new call site** — confirmed by
  `git diff` showing only the union type declaration changed in
  `scheduling/services/api.ts`.

## Considered, not a finding

- **`event-requests/status/{token}/feedback` is still read through the
  credentialed global client rather than a bare, cookie-free instance**
  (recorded by FE17 as a consistency note, re-confirmed unchanged this pass by
  reading `services/outreachFeedbackServices.ts:36,41` directly — not
  re-litigated as a new finding).

No product decision from this pass needs mirroring into
`KNOWN_LIMITATIONS.md`. `FE5-34-1` (inventory catalog caching trade-off)
re-confirmed unchanged (`docs/KNOWN_LIMITATIONS.md:9306-9325`).

## Documentation corrections

None needed.

## Schema & migration notes

n/a — no owned tables; this feature is frontend-only.
`validate_migrations.py --strict`: 857 revisions, single head `f4a8c2e6b9d1`,
confirmed clean as part of the completion gate.

## Findings

### FE19-1 — MED — `loadTest`/`loadSummary` could write a departed examinee's record back after a shared-station session change — ✅ FIXED

**What:** `skillsTestingStore.loadTemplates`/`loadTests` gained request
sequencing in the 2026-12-03 app-review fix (FE2-17) so a list load still in
flight at a session boundary cannot overwrite the cleared store once it
resolves. `loadTest` (opens one examinee's scored result by id) and
`loadSummary` (the examiner's own dashboard tile) were not given the same
guard — explicitly named as "Not done" in `docs/app-review/frontend-shared.md`
pass 7's own write-up.
**Where:** `frontend/src/stores/skillsTestingStore.ts:345` (`loadTest`,
pre-fix) and `:744` (`loadSummary`, pre-fix) — both set state unconditionally
on resolution, with no check against the session-reset registry.
**Failure scenario:** on a shared station, Examiner A opens a candidate's
skills test (`loadTest('t-1')`, candidate name and prior scores in flight over
the network) and then signs out before the response lands — or Examiner B
signs in immediately after, on the same device, before A's request resolves.
`runSessionResets()` clears `currentTest` to `null`. A's `loadTest` promise
then resolves, and the old code path set `currentTest` back to A's candidate's
full record — now visible on B's screen, under B's session, with nothing on
screen to say it is stale. The identical shape applies to `loadSummary` and
the previous examiner's aggregate counts.
**Impact:** MED — the same class SEC4-3 and FE2-17 both guard against
(member-identifiable records surviving a shared-terminal session boundary),
on the two single-record loads in this store that the sibling fix did not
reach. Not reachable by an external attacker; reachable by the ordinary
sequence of two people using one shared examination-room terminal in the
normal course of giving skills tests back-to-back.
**Fix:** added `currentTestRequestSeq`/`summaryRequestSeq` module-level
counters, the same mechanism `loadTemplates`/`loadTests` already use:
`loadTest` and `loadSummary` each capture the counter's value at the start of
the call and check it still matches before writing their result (success or
error) into the store; `reset()` bumps both counters alongside the two it
already bumped, so a reset mid-flight orphans any load in progress.
`frontend/src/stores/skillsTestingStore.ts:194-195` (counters), `:345-388`
(`loadTest`), `:744-756` (`loadSummary`), `:793-800` (`reset`). Verified by
writing the two new tests in `skillsTestingStore.sessionReset.test.ts` against
the **unfixed** code first — both failed, asserting the stale record was
written into `currentTest`/`summary` (Pitfall #37) — then applying the fix and
confirming both go green, alongside the existing 58 tests across
`skillsTestingStore.test.ts`, `.offline.test.ts`, and `.coldstart.test.ts`
(no regression).

### FE19-2 — LOW — a thrown session reset during sign-**in** skips the notification-badge clear and the device-claim bookkeeping, unlike sign-out — FLAGGED

**What:** `claimDeviceForMember` (the sign-in-side counterpart to
`endSessionLocally`) calls `runSessionResets()` with no surrounding
try/catch, unlike the sign-out path, which was deliberately given one in the
same 2026-12-03 fix (FE2-18) specifically so a thrown reset could not skip the
cleanup that follows it. On sign-in, a thrown reset propagates straight out of
`claimDeviceForMember` and skips `useNotificationCountStore.getState().clear()`,
`releaseHeldWorkFor(userId)`, and `writeDeviceMember(userId)`.
**Where:** `frontend/src/stores/authStore.ts:234-268` (`claimDeviceForMember`
— no try/catch around `runSessionResets()` at line 259), contrasted with
`:598-650` (`endSessionLocally`, which wraps the equivalent call).
**Failure scenario:** no registered reset currently throws — every `reset()`
registered via `registerSessionReset` today is a synchronous Zustand `set()`
call over plain data, so this is not live today. If a future reset does throw
(a reset that reads a ref, calls an API, or touches `IndexedDB`), signing in
would surface as a failed login to the member even though the backend
authenticated them and every store was in fact cleared (`runSessionResets()`
itself still runs every registered callback before rethrowing the first
failure, per its own design) — a robustness/UX defect, not a data leak, since
the clearing that matters for the shared-terminal class this pass is about
still completes either way.
**Impact:** LOW. No disclosure: the stores this mechanism protects are
cleared regardless, because `runSessionResets()` runs every callback before
rethrowing. The gap is in `claimDeviceForMember`'s own three follow-up steps,
and the worst concrete consequence found is a stale notification-badge count
or a missed restore of the signing-in member's own held offline work — not
another member's data appearing.
**Fix:** not applied. Making sign-in symmetric with sign-out here is a
product decision (should a reset failure during sign-in be swallowed the way
sign-out swallows it, surfaced as a distinct "signed in, but something did
not reset" state, or retried?) rather than a mechanical one — and there is no
reset today that can exercise it, so there is nothing to verify a fix against
without inventing a failing reset for the purpose. Flagged for an owner
decision rather than guessed at.

## Guard tests added

| Test                                                                                                      | Invariant asserted                                                                                                                                |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skillsTestingStore.sessionReset.test.ts::drops an open-test load that answers after the session changed` | A `loadTest` promise resolving after `runSessionResets()` has cleared `currentTest` to `null` must not write the previous examinee's record back. |
| `skillsTestingStore.sessionReset.test.ts::drops a summary load that answers after the session changed`    | Same invariant for `loadSummary`/`summary`.                                                                                                       |

Both were run against the pre-fix code first and failed with the stale record
present (Pitfall #37), then passed after the fix. The existing
`test_api_cache_pii_exclusions.py` (4 tests) and
`skillsTestingStore.sessionReset.test.ts`'s two pre-existing tests (list-load
variant, FE2-17) were re-run and still pass, confirming no regression to the
mechanism this fix extends.

## Completion gate

| Check                                                                                                                                                                             | Result                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `flake8 app/ tests/ alembic/` (3.13.18, CI's pin `flake8==7.4.1`)                                                                                                                 | ✅ 0 violations                              |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                           | ✅ clean, 3678 files unchanged               |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                        | ✅ clean                                     |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                              | ✅ 857 revisions, single head `f4a8c2e6b9d1` |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                 | ✅ 348 routes checked, 0 errors, 0 warnings  |
| `pytest tests/test_api_cache_pii_exclusions.py tests/test_like_escaping.py tests/test_csv_writer_sweep.py tests/test_org_scoping_ratchet.py tests/test_endpoint_auth_coverage.py` | ✅ 32 passed                                 |
| `cd frontend && npm run typecheck` (whole frontend)                                                                                                                               | ✅ 0 errors                                  |
| `cd frontend && npm run lint` (whole frontend, `--max-warnings 10`)                                                                                                               | ✅ 0 errors, 0 warnings                      |
| Scoped frontend suite (`apiCache`/`apiClient`/`createApiClient`/`errorHandling`/`authStore`/`ProtectedRoute`/skillsTestingStore's 4 files, 10 files)                              | ✅ 367 passed                                |

No backend source changed this pass (read-only cross-reference only), so the
backend gates above are a re-verification against the current tree, not a
check of this pass's own edits — stated explicitly per Step 6's instruction,
not implied by a clean result.

Diff scope for this pass: 6 feature-owned files with real deltas since the
`2854d560` baseline (`services/apiClient.ts`, `utils/createApiClient.ts`,
`stores/authStore.ts`, `stores/skillsTestingStore.ts`,
`modules/medical-screening/services/api.ts`,
`modules/scheduling/services/api.ts`), 2 new top-level `utils/` files, and
this pass's own fix to `stores/skillsTestingStore.ts` plus its guard test —
all reviewed in full against all seven checklist dimensions, plus this
findings file and `PROGRESS.md`.
