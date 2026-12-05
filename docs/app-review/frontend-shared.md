# Application Review — Frontend Shared (Tier B)

**Prefix:** `FE` · **Iteration:** B27 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-31 (pass 5), 2026-11-30 (pass 6), 2026-12-03 (pass 7),
2026-12-05 (pass 8) · **(final Tier B item)**

---

## Pass 8 (2026-12-05) — a partly saved decline that swallowed the next answer, and three shared components (5 fixed, 0 flagged)

Lens for this pass: the shared layer's delta since pass 7 — chiefly the one form
to decline and ask to be excused (`3d5d50597`), the documents service's server
filenames, the error reporter's physicals redaction, the Short Links and
physicals navigation entries, the election screens and the long-text wrapping
sweep — and pass 7's not-done item. Hooks, services and stores were read against
the backend endpoints they call; the shared components separately. Each fix has
a test committed before it and seen red on the unfixed code.

### Fixed — hooks

#### FE2-22 — MED — After a partly saved decline, a changed answer was never saved — ✅ FIXED

When the RSVP saved as Not going but the request to be excused failed, the form
stayed open in a "send only the request" state. If the member then switched to
Going, or edited the note, guest count or series choice, and submitted, the RSVP
save was still skipped: the form closed and the page refreshed as if it had
saved, while the server still said Not going. Any change to what the RSVP says
now ends that state, so the next submit saves the RSVP again
(`hooks/useRSVPForm.ts`; `useRSVPForm.excuse.test.ts`).

#### FE2-23 — LOW — Closing the form after a partly saved decline left the page stale — ✅ FIXED

Only a full success refreshed the event page, so a member who closed the form
instead of resubmitting kept seeing the answer they had just replaced. Closing in
that state now refreshes once.

### Fixed — shared components

#### FE8-C1 — LOW — A tapped tooltip never dismissed itself — ✅ FIXED

A tap shows the tooltip with a two-second auto-hide, but the browser's
compatibility mouseover and, on a focusable child, a focus event followed and
cancelled it, so the tooltip stayed over the content until the next tap
elsewhere. `show()` now leaves a pending tap's auto-hide alone
(`components/ux/Tooltip.tsx`).

#### FE8-C2 — LOW — DateRangePicker: an unattached label, a menu Escape could not close, small presets — ✅ FIXED

On Scheduling reports, Event analytics, Equipment-check reports and Skills-testing
records:

- the visible label was a `<label>` with no control, so neither date field was
  named by it; it now names the two fields as a group;
- the Presets menu closed only on a click of its scrim, so a keyboard user could
  not put it away; Escape now closes it and returns focus to the button;
- the preset items were about 32px tall on touch and now carry `touch:min-h-11`.

`DateRangePicker` is in the entry chunk, so this adds 99 bytes to every first
load. Escape is handled inline rather than through `useEscapeToClose`, which cost
another 102. The first-load budget moves from 407 KB to 408 KB in its own commit,
as the two before it did.

#### FE8-C3 — LOW — A long link or path in minutes ran out of its card on a phone — ✅ FIXED

`RichText` let no unbroken token wrap, in either branch: Minutes detail, public
minutes, Suggestions and History articles. Both containers now carry
`wrap-break-word`, which is inherited by the links in the rich subset. Nothing is
hidden or shortened. This is the case the `LinkifiedText` sweep (`894906371`) did
not reach.

### Pass 7's not-done item

`loadTest` and `loadSummary` in the skills-testing store were given request
sequences by the security review's pass 19 (`466794c5d`), with tests. Nothing was
added here. `cacheIfExamining` runs before the sequence check but compares the
examiner with the signed-in user when the answer arrives, so a late load cannot
write the previous examiner's test to the offline copy.

### Observations (not findings)

- If ElectionResults' refresh after a vote fails, the tally on screen gives way to
  "Results not available yet", and the fetch has no request sequence. Small; a
  product call.
- `InlineEdit` has no consumers, and its Save and Cancel buttons lack
  `type="button"`.

### Verified good ✅

- `useExcuseRequestForm`: the request is validated before anything is saved, blank
  fields are omitted on create, documents go only where the workflow takes them.
- `attendanceWaiverService.declinedWithoutAsking` matches the 204 route on the
  training and meeting routers; the eligibility types match the schema.
- Document downloads take the server's filename with a fallback, `/documents` is
  never cached, and `file_name` is nullable on both sides.
- The error reporter's `/physicals/` redaction covers the page and the public API,
  and no signed-in path contains it.
- `PublicRecruitmentPause`, `ModuleSettingsData.links` and the ballot item label
  match their schemas' casing (Pitfall #5).
- Short Links' nav, top nav, command palette and breadcrumb entries use the same
  module and permission gates as the route and the backend; `/links`,
  `/links/:linkId` and `/physicals/:token` are in all three route registries
  (Pitfall #30a).
- The election screens' re-read after a refused vote cannot race a proxy switch;
  the CommandPalette's highlighted row, Enter target and `aria-activedescendant`
  agree.

### Completion gate

- From `frontend/`: `npm run typecheck`, `npm run typecheck:tests` and
  `eslint src --max-warnings 0` are clean. Hooks, stores, services, utils,
  contexts, event detail: 226 files / 2980 tests passed; `components/ux`,
  `components/layout` and the integrity tests: 127 files / 1223 passed; each new
  test passes alone with `-t`.
- The build is clean; `check-initial-bundle.mjs` passes at 416,872 bytes under the
  408 KB budget.
- `check_route_permissions.py --strict`: 351 routes, 0 errors. No backend change.

## Pass 7 (2026-12-03) — an RSVP that erased its accommodation, sessions that outlived sign-out, and what pass 6 left undone (8 fixed, 0 flagged)

Lens for this pass:

- The shared layer's delta since pass 6: the RSVP needs prefill, the rank editor's seat
  queue, the session-reset registry, the skills-testing store, and the Physicals
  navigation.
- The three items pass 6 listed as not done.

A separate reader traced the delta against the backend endpoints it calls. Each fix has
a test that went red on the unfixed code first.

### Fixed

- **FE2-16 — HIGH — reopening an RSVP erased the accommodation stored on it.**
  - The 2026-12-02 prefill marked both needs boxes as touched, even when the profile
    held nothing.
  - The API never echoes an RSVP's needs. Every member who answered before
    2026-12-02 has an empty profile.
  - So reopening "Update RSVP" to change a guest count sent
    `accessibility_needs: null`, and the backend wrote it, behind a success toast.
  - Only a saved value now counts as touched, so an empty profile leaves what is
    stored alone (`useRSVPForm.needs.test.ts`).
- **FE2-14 — MED — the inventory screens stopped updating live after a dropped
  connection.**
  - `useInventoryWebSocket` reset its retry count on open, then read "1006 with no
    retries" as a refused upgrade. An open connection that drops also closes with
    1006: a server restart, a laptop waking, wi-fi changing. So the screens were never
    reconnected.
  - Every socket's close also cleared the one shared reference. An old socket's late
    close therefore orphaned the new one, which stayed open after unmount.
  - Each connection's state now belongs to its own effect run. A dropped open
    connection reconnects, and a first refusal still does not. The existing
    `eslint-disable` for the circular callbacks is gone (`useInventoryWebSocket.test.ts`,
    new).
- **FE2-15 — MED — the global client lost a blob export's error, and its step-up
  prompt.**
  - axios applies `responseType: 'blob'` to error bodies. The module clients decoded
    the JSON back; the global client did not.
  - So its 22 blob calls reported a generic failure without the server's detail or
    support code.
  - Its step-up and deliberate-503 checks read `data.code` and could not see it, so
    a blob export behind step-up never prompted for re-verification.
  - Both clients now call one helper, `utils/decodeBlobErrorBody.ts`, first in their
    error interceptors (`apiClient.test.ts`).
- **FE2-17 — MED — the skills-testing store outlived the session.**
  - The store holds candidate names, scores and the open test result, and nothing
    reset it.
  - On a shared station, the next examiner saw the previous one's list and open
    result until their own loads landed, and for good if a load was slow.
  - It now has `reset()` and registers with the session-reset registry. A list load
    still in flight cannot write the previous member's rows back
    (`skillsTestingStore.sessionReset.test.ts`, new).
- **FE2-18 — LOW — a failing session reset stranded the member signed in.**
  `runSessionResets()` rethrows the first failure. Inside `endSessionLocally`, that
  throw skipped the badge clear, the local purge and clearing the user. The teardown
  now completes, and the failure is rethrown once the member is out (`authStore.test.ts`).
  - `registerSessionReset` now returns a function that unregisters the reset. This
    is backward compatible; the test uses it to clean up.
- **FE2-19 — LOW — the unread badge survived a sign-in that replaced an expired
  session.** Only logout cleared it, so a new member whose first poll failed saw the
  previous member's count. Sign-in clears it too (`authStore.test.ts`).
- **FE2-20 — LOW/MED — a seat tap queued behind a failed save stored the failed
  seat.**
  - Each queued send carried its list as of its tap. When the first failed, the
    hook toasted "Failed" and reread the ladder.
  - The second tap then sent a list that still held the failed seat, and it
    succeeded. The server held the seat the member was told had failed, and the
    screen showed neither.
  - A failure now drops the rest of that rank's queue, and the ladder is read once
    the queue drains (`useRankEditor.test.ts`).
- **FE2-21 — MED — removing a file from a dropzone inside a form submitted the
  form** (from pass 6's not-done list, where only the leak was known).
  - The remove button had no `type`, so in the suggestion form or a waiver's
    attachment field it submitted the form.
  - Preview URLs were revoked only on remove, so a replaced file's preview, and
    every preview when the page closed, stayed in memory for the life of the tab.
  - The button is `type="button"` and meets the 44px touch minimum. A replaced
    preview is revoked, and every preview is revoked on unmount
    (`FileDropzone.test.tsx`).

### Checked and found correct

- **Event needs endpoint:** `GET/PUT /users/me/event-needs` is self-scoped. Its schema
  is snake_case, matching `types/user.ts`, and it falls under the `/users` uncacheable
  prefix.
- **What the RSVP form sends:** needs are not sent for "not going", and dietary
  restrictions only where the event asks. This matches `_remember_event_needs`.
- **Leave and decline rules:** the decline-note default and the leave/waitlist rules
  match the backend's `on_leave` refusal.
- **Physicals navigation:** the entry is gated on the module only, as the route is.
- **New response fields:** `never_copied`, `health` and `excused` exist under the same
  names on the backend.

### Not done

- `loadTest` and `loadSummary` in the skills-testing store carry no request sequence.
  The reset empties the store, but a single-record load answering after a session
  change can still write it back until the next screen's load.
- Whether a member's saved needs should replace a different note written for one
  event is the 2026-12-02 owner decision. It is unchanged here.

### Completion gate

- `npm run typecheck` and `npm run typecheck:tests` are clean.
- `eslint src --max-warnings 0` is clean.
- The build is clean, and so is `check-initial-bundle.mjs`.
- The covering Vitest suites pass: hooks, stores, services, `components/ux`, the
  waiver and communications consumers, inventory pages and `touchTargetIntegrity`.
- No backend change.

## Pass 6 (2026-11-30) — the shared layer's delta: a child's case file cacheable, drops that ignored `accept`, and a drawer with no way out (8 fixed, 4 flagged)

Lens for this pass: what changed since 2026-10-31 in the shared services, cache, stores,
hooks and utilities, and in the shared `components/ux` and `components/layout`, each
read against the routes and backend endpoints it touches. Feature component folders
belong to their features' reviews. Each fix has a test that went red on the unfixed code
first.

### Fixed

- **FE2-2 — MED — changing the navigation layout erased the department logo.** The
  layout switch sends `branding-updated` with `{ navigationLayout }` alone. The shell
  read the missing logo as "no logo" and showed the stock one until a reload. Only an
  event carrying the logo now changes it (`AppLayout.navigationLayout.test.tsx`).
- **FE2-3 — MED — FileDropzone ignored `accept` on a drop, and kept several files in a
  single-file zone.** The browser applies `accept` only in the picker, so a PDF
  dropped on a photo zone went to the photo upload. A single-file zone listed three
  dropped files, while its consumers take the first. A dropped file is now checked
  against `accept` (MIME wildcard, exact type or extension), and a single-file zone
  keeps one and says so (`FileDropzone.test.tsx`, new). The waiver document field keeps a wrong-type file in its list with its own reason, by design, so it opts out with `enforceAccept={false}`.
- **FE2-4 — LOW/MED — the same file could not be chosen twice** (after removing it,
  or after a failed upload): the input's value was never cleared. It now is.
- **FE2-5 — MED — the phone side drawer had no way out but a page.**
  - Escape did nothing, although its focus trap kept Tab inside.
  - "More" opened it but could not close it (the bottom bar sits above the drawer's
    backdrop).
  - A closed drawer was only moved off-screen, so its links stayed in the tab order
    and were read out.
  - It now matches TopNavigation: Escape closes it, "More" toggles, and a closed
    drawer is invisible on a phone (`SideNavigation.mobileDrawer.test.tsx`, new).
- **FE2-6 — MED — `/youth-firesetter/` was cacheable.** The case routes return a
  child's first name and age, the guardian's contact details and case notes. None of
  those fields are in the PII ratchet's field list, so it could not see them, and no
  screen calls the routes yet. The Youth Firesetter screen (#4793) added the same `UNCACHEABLE_PREFIXES` entry while
  this pass was open; this pass pins the case routes in
  `test_api_cache_pii_exclusions.py`, so dropping the entry fails the backend suite.
- **FE2-7 — LOW/MED — a seat claim on an apparatus event left the event page and the
  dashboard stale for 90 seconds.** Claiming or leaving a seat changes the member's
  RSVP, and scheduling nights creates events, so `/apparatus-events` now also
  invalidates `/events` and `/dashboard` (`apiCache.test.ts`).
- **FE2-8 — LOW/MED — an expired MFA challenge signed the member out.**
  `/auth/mfa/challenge` answers 401 for an expired temp token, mid-MFA, when there is
  no session to refresh. It was missing from the global client's auth-endpoint list,
  so the 401 went to refresh, failed, and hard-redirected to the login page. This is
  the sibling of the `/auth/mfa/login` fix (`apiClient.test.ts`).
- **FE2-9 — LOW — `useTrainingLinkageData` never settled under StrictMode.** Its
  answers counted down from 3, StrictMode runs the effect twice, and the count reached
  -3. The template form's reconciliation therefore never ran in development or on the
  E2E server. It now records which loads answered (`useTrainingLinkageData.test.ts`,
  new).

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **FE2-10 — LOW.** The Testing Home menu entry is gated on `settings.manage`, but the
  route is deliberately open to every member who tests.
- **FE2-11 — LOW.** `isPastDate`, `isFutureDate` and `daysUntil` read a date-only
  value as midnight UTC, so a due date reads overdue on its own due day (from 19:00
  the evening before in New York).
- **FE2-12 — LOW.** `lazyWithRetry`'s reload guard is never cleared after a successful
  recovery, so a terminal left open goes to the error page on the next deployment
  instead of reloading.
- **FE2-13 — LOW.** The shared pager has no fallback past the last page. On Action
  Items, completing the only item on the last page leaves an empty page with no pager
  back. 27 of 37 pages never clamp.

### Not done

- `useInventoryWebSocket` stops reconnecting after a dropped connection (close code
  1006 on an open socket is read as a refused upgrade). A late close of an old socket
  can also clear the newer one's reference.
- The global client does not decode a JSON error body on a blob download, so a failed
  export reports "Request failed" without its detail or support code. The module
  clients do decode it.
- FileDropzone does not revoke preview URLs on replace or unmount, and its remove
  button is under the 44px touch minimum.

**Completion gate (pass 6):** see the PR. Existing test files gained cases, and the
`AppLayout` test's navigation mocks now render the `logoPreview` prop. No existing
assertion changed.

## Pass 5 (2026-10-31) — the cache exclusion list, measured against the API (FE2-1)

Lens: the one HIPAA control the shared layer owns — `UNCACHEABLE_PREFIXES` in
`utils/apiCache.ts` — checked against what the backend actually returns, rather
than against the previous passes' reading of it. The list is hand-maintained, so
the only way to know it is complete is to compare it with the routes.

**Method.** Build the app's OpenAPI document; for every GET route not excluded by
the list or its substrings (94 prefixes and 18 substrings are parsed out of the
TypeScript file), resolve the 200 response schema, and collect the routes whose
fields look like personal data (`email`, `phone`, `first_name`, `last_name`,
`display_name`, `address`, `*_name`, and so on). 94 routes matched. Almost all are
an object's own `name` (an apparatus, a role, a course) or a business contact (a
vendor, a facility), which are not member data. Reading the rest turned up three
that are.

### FE2-1 — LOW/MED — Saved-report recipients and the portal access log were cacheable — ✅ FIXED

- **`GET /reports/saved`** returns each saved report's `email_recipients`, a list
  of email addresses. The same class as `/message-history` and
  `/email-templates/scheduled`, both already excluded as recipient PII.
- **`GET /public-portal/access-logs`** returns external callers' `ip_address`,
  `user_agent` and `referer`, and its point is to show newly flagged requests, so a
  stale page hides the entry the viewer opened it to see. The `/security/` and
  `/ip-security/` logs are excluded for the same reason.

Both are added to `UNCACHEABLE_PREFIXES`; `/public-portal/api-keys` (key names
only) stays cacheable. **Tests:** two cases in `apiCache.test.ts`, seen to fail
before the entries and pass after.

### FE2-2 — LOW — An inventory item's detail names the holder and is cacheable — 🚩 FLAGGED (owner decision)

`GET /inventory/items/{id}` sets `assigned_to_name` (`endpoints/inventory.py:2068`),
and the response is redacted per viewer. It is the same disclosure class as the
excluded `/inventory/checkout/`, but an earlier decision (FE9-34, with its own
test) deliberately keeps the item list and detail cacheable. Reversing that also
uncaches the item's other sub-routes. Not changed; recorded in
`KNOWN_LIMITATIONS.md` for a decision.

### Not changed

- `GET /training/skills-testing/candidates` returns id + display name only, as a
  capped name search; the cache holds one entry per search string and is cleared on
  logout. Left as is.
- A permanent guard — a backend test that fails when a GET route with strongly
  member-identifying fields is not covered by the list — is the real fix for a
  hand-maintained list. It needs an allowlist for the business-contact false
  positives above and was not built here; see Future development.

**Completion gate (pass 5):** `npm run typecheck`, `npm run lint`, prettier on the
touched files; `apiCache.test.ts` 95 passed; `flake8`/`black` n/a (no backend
change).

---

## Pass 4 (2026-08-09) — invariants re-verified; Tier B pass 4 closed — no code change

The final Tier B item. Re-verified the shared-frontend infrastructure:

- **FE-2 (HIPAA cache exclusion) holds** — the PII/PHI list endpoints stay in
  `UNCACHEABLE_PREFIXES` with the trailing-slash bug fixed; the exclusion runs via
  `url.startsWith(prefix)`. This is also where this session's Decision-2/Decision-3
  PII gating interacts — the excluded set is intact.
- **FE-1 holds** — `toAppError` handles object/array `detail` (no `[object Object]`).
- **Auth invariants** — httpOnly-cookie auth, shared `refreshPromise`, CSRF
  double-submit, `has_session` flag (no token in localStorage) unchanged.
- **Banned date/number APIs** — the shared layer still passes ESLint's
  `toLocaleDateString`/`date-fns` bans and Pitfall #1 (`||` not `??` on outgoing form
  values).

The backend DNS-rebinding convergence this session (B11 push, B12 integrations) is
server-side and doesn't touch the shared frontend. Open: the accumulated
frontend-cleanup follow-ups (unused `markLogRead`) — a future dedicated frontend
iteration, not defects.

**Completion gate (pass 4):** no code changed; `tsc --noEmit` **0**; `eslint` **0**
across the shared scope; shared-layer tests unchanged.

---

## Pass 3 (2026-08-09) — verified clean, no code change

The backend enum-latent-500 / E712 lenses that drove much of pass 3 don't apply to
the frontend; the frontend-specific checks were re-run instead:

- **FE-2 (HIGH) holds** — the PII list endpoints stay in `UNCACHEABLE_PREFIXES` with
  the trailing-slash bug fixed: `'/users'` (no slash, so `GET /users` is covered),
  plus `/medical-screening/` and the other PHI/PII prefixes; the exclusion runs via
  `url.startsWith(prefix)` (`apiCache.ts` 224). This is also where this session's
  Decision-2/Decision-3 PII gating interacts — the excluded set is intact.
- **FE-1 holds** — `toAppError` handles an object/array `detail` (no `[object Object]`).
- **Auth invariants** — httpOnly-cookie auth, shared `refreshPromise`, CSRF
  double-submit, and the `has_session` localStorage flag pattern unchanged (no token
  in localStorage).
- **Banned date/number APIs** — the whole frontend still passes ESLint (which enforces
  the `toLocaleDateString`/`date-fns` bans) and Pitfall #1 (`||` not `??` on outgoing
  form values) was re-confirmed by the clean lint + type-check.

**Gate (definitive, whole frontend after every pass-3 change):** `tsc --noEmit` **0**;
`eslint` **0** across the shared scope (`services`/`utils`/`hooks`/`contexts`/
`components`); shared-layer tests **476 passed (27 files)**. No code changed.

### Still flagged (unchanged)

- The frontend-cleanup follow-ups accumulated across the backend passes (unused
  `markLogRead`, the `uploader_name`/`folder_name` note now resolved by DOC2-1) — a
  future dedicated frontend-cleanup iteration, not defects.

**Frontend:** the shared layer — `services/` (global `api.ts`, `apiClient.ts`,
`errorTracking.ts`), `utils/` (`apiCache.ts`, `errorHandling.ts`, `createApiClient.ts`,
`simpleMarkdown.ts`, date/currency formatting, offline queues), `stores/`
(`authStore.ts`), `hooks/`, and shared `components/ux/`.
**Prior audit:** none — this layer was explicitly deferred from the module audits to
this iteration. So this is a first pass, security-first.

---

## Pass 2 (2026-08-08) — frontend six-lens sweep

Re-verified pass-1: no `dangerouslySetInnerHTML` anywhere in `src/`; the shared
render helpers text-render (`simpleMarkdown` + `LinkifiedText` scheme-allowlist
hrefs); the global (`apiClient.ts`) and factory (`createApiClient.ts`) axios
instances both set `withCredentials` + CSRF double-submit and share one
`refreshPromise`; only `has_session` in `localStorage`; FE-1 object-`detail`
handling holds; no banned date APIs in the shared layer. The **HIPAA cache-exclusion
lens** then surfaced a real, systemic leak.

### FE-2 — HIGH — Bare PII list endpoints escaped the cache exclusion (trailing-slash prefix bug) — ✅ FIXED

`isCacheable(url)` tests `url.startsWith(prefix)` against `UNCACHEABLE_PREFIXES`, so
a prefix written **with a trailing slash** (`/users/`) matches `/users/123` but
**not the bare list endpoint** `/users` — which is exactly the URL the roster
service hits (`api.get('/users')` on the cached global instance). The list response
(names, emails, phones, emergency contacts) was therefore cached in the in-memory
SWR store for up to 90s — a HIPAA §164.312 cache-exclusion violation. The list
already knew this trap: `/elections`, `/officers`, and `/audit-logs` deliberately
omit the trailing slash "so the list endpoint is covered too" — six sensitive
entries simply missed it. **Six confirmed live** (each verified on the cached global
`api` instance hitting the bare path): `/users` (roster PII, **HIGH**), `/messages`
(private member-to-member messages, **HIGH**), `/integrations` (configs with API
keys/webhook secrets, **MED-HIGH**), `/documents`, `/errors` (user context +
tracebacks), `/notifications/my`. **Fix:** drop the trailing slash on all six (now
`startsWith` covers list _and_ sub-paths; no cacheable endpoint is lost since every
`/x/…` sub-path was already excluded). Verified no collision — e.g. `/messages`
does not catch `/message-history` (its own exclusion), `/events` list stays
cacheable. **2 hardening additions** in the same edit: `/meetings` (attendee PII +
notes/motions in the list/detail) and `/event-requests` (external contact PII) were
cacheable with no exclusion at all — added, matching the `/minutes-records` and
`/rsvps` precedent. Regression test pins all eight bare-list exclusions plus the
non-collision (`apiCache.test.ts`, 71 pass).

**Correction (2026-08-27, FE2-34):** the LOW item previously flagged here — "the
module-factory (`createApiClient.ts`) 401 handler redirects to `/login` without
the global handler's `/onboarding` guard or `clearCache()`" — does not describe
the current code and appears to have been stale even when written.
`createApiClient.ts` imports and calls `handleExpiredSession` directly from
`services/apiClient.ts` (`import { handleExpiredSession, performSharedRefresh }
from '../services/apiClient'`); it is the same function the global client uses,
onboarding guard and `clearCache()` included, not a divergent implementation.
No fix needed. Lenses 1/2/4/5/6 clean.

---

## Scope

A broad security-first survey of the shared frontend infrastructure (XSS surfaces,
the HIPAA cache-exclusion list, auth/CSRF plumbing, error handling), plus the
review's correctness/dead-code lenses. The layer is well-tested (co-located
`.test.ts` throughout) and in good shape; one concrete correctness bug was fixed.

## Findings

### FE-1 — LOW/MED — `toAppError` rendered a structured object `detail` as "[object Object]" — ✅ FIXED

`toAppError` (the shared unknown→`AppError` converter used by every store and async
handler) handled a **string** `detail` and a **422 array** `detail`, but for an
**object** `detail` it did `message = data.detail || …` — so a dict detail (e.g. a
409 `{ message, warning_type }`, which several endpoints raise) became the object
itself, surfacing as literal `[object Object]` in the toast. **Fix:** added an
object-detail branch that extracts `detail.message` (falling back to `data.message`
/ `statusText`), and widened the response type to include a `Record`. Now any
endpoint returning a structured detail shows a real message. **2 regression tests
added** (object detail with a message; object detail without one falls through).
This also generalizes the one-off repair made for the membership-pipeline 409
(MP-7) — the shared handler now covers the whole class.

## Verified good ✅ (security survey)

- **No stored-XSS in the shared render helpers.** `simpleMarkdown.ts` builds output
  with `React.createElement` (never `innerHTML`) and restricts link schemes to
  `http/https/mailto`; `LinkifiedText.tsx` emits React text nodes + `<a href>` where
  the href regex only matches `https?://…` (no `javascript:`), with
  `rel="noopener noreferrer nofollow"`. The only two `dangerouslySetInnerHTML`
  grep hits are the comments in those files stating they _don't_ use it.
- **The HIPAA cache-exclusion list is thorough and well-maintained.**
  `apiCache.ts` `UNCACHEABLE_PREFIXES` (57 entries) + `UNCACHEABLE_SUBSTRINGS` cover
  auth, users, security, medical-screening, the full training-PHI surface,
  prospective-members, finance, inventory-per-member, elections, documents,
  compliance, integrations, storefront, and the event-roster sub-resources — each
  with a rationale comment. Mutations auto-invalidate by URL prefix.
- **Auth plumbing matches the documented model** — `services/api.ts` uses
  `withCredentials` + the CSRF double-submit interceptor + the shared-`refreshPromise`
  401 refresh; `authStore` keeps only the `has_session` flag in `localStorage`, never
  tokens. `createApiClient` centralizes the module-axios auth config (Pitfall #7).

## Dead code / duplication

- `check_field_whitelisted` (backend portal.py) is intentionally retained (a test
  asserts it) — noted in B26, not here.
- No shared-layer dead code found worth removing this pass; the offline-queue
  utilities (`genericOfflineQueue`, `offlineQueue`, `shiftReportOfflineQueue`) share
  a pattern but are feature-specific, not true duplication.

## Documentation

The shared utilities are unusually well-commented (rationale on the cache list,
XSS-safety notes on the render helpers). No doc inaccuracies found.

## Future development

0. **A cache-exclusion guard (FE2-1)** — a backend test that parses `UNCACHEABLE_PREFIXES` and
   fails when a GET route with strongly member-identifying response fields is not
   covered, with an allowlist for business contacts (vendors, facilities).

1. **`toAppError`** — consider surfacing `detail.warning_type` as `AppError.code`
   for structured 409s (would let callers branch without the `extractPhaseGateWarning`
   special case). Not done — out of scope for the bug fix.
2. **Cache-exclusion lint** — a unit test that fails when a new `/api/v1` route
   returning member PII isn't in `UNCACHEABLE_PREFIXES` would make the list
   self-policing (today it relies on reviewer diligence).

## Completion gate

| Check                    | Result                                             |
| ------------------------ | -------------------------------------------------- |
| `tsc --noEmit`           | ✅ 0 errors                                        |
| `eslint` (changed files) | ✅ 0 errors                                        |
| frontend tests           | ✅ `errorHandling.test.ts` **34 passed** (+2 new). |
