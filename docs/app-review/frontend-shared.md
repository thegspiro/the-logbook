# Application Review — Frontend Shared (Tier B)

**Prefix:** `FE` · **Iteration:** B27 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-31 (pass 5), 2026-11-30 (pass 6), 2026-12-03 (pass 7),
2026-12-05 (pass 8), 2026-12-11 (pass 9) · **(final Tier B item)**

---

## Pass 9 (2026-12-11) — a shop cart handed to the next member, and an edit field that submitted its form (2 fixed, 1 flagged)

### Scope

The shared layer's delta since pass 8 (`4dfe82989..c72ce9f26` under
`components/`, `hooks/`, `stores/`, `services/`, `utils/`, `contexts/`,
`constants/`, `styles/`, `App.tsx` and `layouts/`): 40 commits, 85 files. Most
of it is feature components already reviewed by their own pass-9 iterations
(B2, B4, B5, B8, B13, B16, B17, B18, B21). Read here as shared code:

- `useLoadData`, which now reports a failed load and keeps only the newest
  answer, and its six callers' `error` checks;
- `RichTextEditor`'s described-by and invalid attributes, against
  `@tiptap/core`'s `setOptions` as installed;
- the `check_in_open` urgency in `eventHelpers`, the Needs You band, the list
  card, the presentation map and the Events page's live announcement;
- the new service calls (`setEmailKindRequired`, `previewMonthlyEmail`,
  `recordAttendanceExport`, the paged `getEventRSVPs`, `findRepeatVisits`'
  exclusion, `softDeleteVote` by receipt), each against its backend route;
- the `/analytics/metrics` cache exclusion, `RSVP_NEEDS_RETENTION_DAYS`, the
  `/history/stations` breadcrumb, the HEIC accept list and `TrainingSectionStrip`.

Then the same defect class in neighbouring code: every Zustand store against
the session-reset registry (pass 7's FE2-17), and every shared component's
buttons for a missing `type` inside a form (pass 7's FE2-21).

Not read: `MonthlyEmailsSettings` and `RequirementModal` past their service
calls (B18 reviewed both), and the feature folders under `components/`
(election-detail, event-detail, forms, settings, labels), which their modules'
pass-9 reviews covered.

### Fixed

#### FE2-24 — MED — The shop handed the previous member's cart to the next one — ✅ FIXED

**Where:** `modules/storefront/store/storefrontStore.ts`.
**What:** the store holds the cart (personalization text included, which is
usually a name to embroider), the member's own orders and the open window, and
nothing cleared it at sign-out or sign-in. `loadStorefront` keeps the in-memory
cart when it is for the same window, so on a shared station the next member to
open the store was shown the previous member's cart, and the next add saved it
under their own id. My Orders showed the previous member's orders until the
new load answered, and for good if it failed. The existing test "is not shown
to another member" cleared the store by hand, as if sign-out did.
**Fix:** the store registers its `reset()` with the session-reset registry, and
a load that answers after a reset is dropped. Each member's saved cart stays in
`localStorage` under their id and comes back at their next load.
**Test:** `storefrontStore.test.ts` — the cart across two members through
`runSessionResets()`, the orders emptied, and an orders load answering after
the reset. All three failed on the unfixed store and pass now.

#### FE2-25 — LOW — InlineEdit's Save and Cancel submitted a surrounding form — ✅ FIXED

**Where:** `components/ux/InlineEdit.tsx`.
**What:** pass 8 noted the two buttons have no `type`. Inside a `<form>` both
are submit buttons, so saving or cancelling an inline edit also submitted the
form around it. `InlineEdit` has no consumer today; it is in the UX library
CLAUDE.md tells new screens to use.
**Fix:** both are `type="button"`.
**Test:** `InlineEdit.test.tsx` → "inside a form": the Save and Cancel cases
failed on the unfixed component (the form's submit handler was called) and pass
now. A third case, Enter saving once without submitting, passed before the fix
as well; it is kept as a guard, not as evidence.

### Flagged (`KNOWN_LIMITATIONS.md`)

- **FE2-26 (LOW) — sixteen module stores are not in the session-reset
  registry.** Footers, email templates, officers and scheduled emails
  (communications), medical screening, org chart, legal documents, membership,
  finance, grants, prospective members, facilities, onboarding, reports,
  minutes and apparatus keep what they loaded until the page reloads. Sign-out
  navigates within the app, so on a shared station the next member who opens
  one of those screens sees the previous member's loaded view until their own
  load answers. Every one of them sits behind a module permission, and with one
  department per installation the next member holding that permission could
  read the same department-wide lists; the exposure is a selected record (a
  member's profile, a screening record) and the previous member's filters.
  Whether to register a reset in each store or to reload the page on sign-out
  is a choice between a per-store change and one that also drops every cache
  and module chunk.

### Re-verified (unchanged)

- FE2-10 (Testing Home entry gated on `settings.manage`), FE2-11 (date-only
  values read as midnight UTC), FE2-12 (`lazyWithRetry`'s guard never cleared)
  and FE2-13 (no clamp past the last page) all still hold as flagged in pass 6.
- No shared component other than `InlineEdit` renders a typeless button inside a
  form: `Pagination`, `EmptyState`, `MobileItemCard` and `MobileCheckoutCard`
  are never placed in one, and the dialogs portal to `document.body`.

### Verified good ✅

- `useLoadData`: a stale answer cannot overwrite a newer one, `loading` is
  cleared only by the newest load, and all six callers show a load failure
  before an empty state.
- `RichTextEditor`'s attribute effect is safe before the view mounts:
  `setOptions` stores the options and returns until there is a view.
- `getEventUrgency`: an unparseable window or start time cannot reach `live` or
  `check_in_open`; every consumer that branched on `live` also handles
  `check_in_open`, and the presentation map is exhaustive by its type.
- `getEventRSVPs` pages at 200 under the route's `le=500`; the other new calls
  match their routes (`void-by-receipt`, `member-email-policy/kinds/{kind}`,
  `monthly-emails/preview`, `rsvps/export-record`, `exclude_activity_id`), and
  the preview response's two fields need no casing (Pitfall #5).
- `/elections`, `/crr/` and `/rsvps` stay uncacheable; the new mutations
  invalidate their own prefix, and `/crr` and `/event-requests` keep their
  related prefixes.

### Completion gate

- From `frontend/`: `npm run typecheck`, `npm run typecheck:tests` and
  `npx eslint src --max-warnings 0` are clean, and `prettier --check` passes on
  the four changed sources and three changed docs.
- Integrity tests, `components/ux`, `modules/storefront`, `stores` and
  `sessionReset`: 85 files / 1024 tests passed. Each new test passes alone
  with `-t`.
- `npm run build` and `check-initial-bundle.mjs` pass at 404.8 KB gzipped under
  the 407 KB budget.
- `check_docs_links.py`: 563 files, 0 broken links. No route added, no backend
  change.

## Pass 8 (2026-12-05) — three shared components (3 fixed, 0 flagged)

Lens for this pass: the shared layer's delta since pass 7 — chiefly the one form
to decline and ask to be excused (`3d5d50597`), the documents service's server
filenames, the error reporter's physicals redaction, the Short Links and
physicals navigation entries, the election screens and the long-text wrapping
sweep — and pass 7's not-done item. Hooks, services and stores were read against
the backend endpoints they call; the shared components separately. Each fix has
a test committed before it and seen red on the unfixed code.

The partial RSVP save findings (FE2-22 and FE2-23) are covered by the
[B17 Events review](events.md) as EV2-51 and EV2-52.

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

`DateRangePicker` is in the entry chunk. Escape is handled inline rather than
through `useEscapeToClose` to keep the first-load cost down.

Follow-up (PR review): on a narrow Equipment Check Reports screen the picker
sits inside a `Modal`, and `useDialog` listens for Escape on the document in the
bubble phase. The menu's Escape bubbled on to it, so it closed the whole date
dialog instead of just the menu. The handler now stops propagation, and only
when it is closing an open menu, so a second Escape still closes the dialog.
`DateRangePicker.test.tsx` covers both presses inside a real `Modal`.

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
- After rebasing, the build and `check-initial-bundle.mjs` pass at 403.1 KB
  gzipped under the existing 407 KB budget.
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
