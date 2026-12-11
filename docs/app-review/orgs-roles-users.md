# Application Review — Orgs / Roles / Users (Tier B)

**Prefix:** `ORU2` · **Iteration:** B21 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-25 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-11 (pass 9)

**Backend:** the privilege-management surface — `endpoints/roles.py` +
`role_service.py` + `core/permissions.py`, `endpoints/organizations.py` +
`organization_service.py`, `endpoints/users.py` + `user_service.py`,
`endpoints/member_status.py`.
**Prior audit:** `docs/module-audit/orgs-roles-users.md` (iteration 21) — ORU-1
(create-member escalation), ORU-2/3/5 (settings secret leaks), ORU-4 (cross-tenant
module read), ORU-6, ORU-8 (PII), ORU-9 fixed; ORU-7 (role-edit ceiling, last-admin,
member-role guard) left open.

---

## Pass 9 (2026-12-11) — the ID-card tabs pass 8 left open, touch targets, and the welcome email's log lines: 7 fixed, 1 flagged

### Scope

New since pass 8 (`2f43588c9..origin/main`), restricted to this module's
paths. All of it was read:

- `600c24f1a`: `PUT /users/me/event-needs` now copies the saved needs onto
  the member's own RSVPs to events not yet over
  (`EventService.apply_saved_needs_to_upcoming_rsvps`), and the Event Needs
  settings card says so. The rest of that change is B17's.
- `387266065`: two `== True  # noqa: E712` leave lookups in
  `member_leave_service.py` became `.is_(True)`. Same rows.
- `a51da698f`: a comment on `Session.token` in `models/user.py`. The hashing
  itself is B23's.
- `710fb7d1b` (AP2-33, AP2-44): EVOC levels refuse to delete a level members
  hold, and a failed refresh after a save no longer reads as a failed save.
  This touches pass 8's ORU2-48 screen.
- `5c741e126`, `f05393259`: `break-all` and `wrap-break-word` on a file name
  in member import and on the contact-email error in Settings.

No change in the delta touched `roles.py`, `organizations.py`,
`member_status.py`, `core/permissions.py`, the role, organization or user
services, or a schema. No permission grant changed.

The pass then took up pass 8's open list, re-checked its flags, and ran the
rule sweeps. Each fix has a test that was red on the unfixed code.

### Fixed — frontend

#### ORU2-54 — MED-LOW — A failed ID-card settings load left the retention field open to save — ✅ FIXED

**Where:** `frontend/src/modules/membership/components/idCardsAdmin/IdCardSettingsTab.tsx`.

**Before:** when the settings could not be read, the field stayed on screen,
blank, with Save enabled for any valid number (`months === saved` is never
true against a `null`). Saving replaced a retention period nobody had seen,
and a shorter one deletes taps overnight. Pass 8 recorded only the missing
`role="alert"`.

**Now:** the field and Save appear only after a successful load. A failed load
is an alert with Try again. A skeleton shows while it loads.

**Test:** `MemberIdCardsAdminPage.test.tsx` → "does not offer the retention
field when the settings could not be read".

#### ORU2-55 — LOW-MED — Coverage kept the previous window's cards after a failed load — ✅ FIXED

**Where:** `idCardsAdmin/CoverageTab.tsx`.

**Before:** changing "Treat a card as unused after" from 180 to 365 days and
failing to load left the 180-day lists, member count and Revoke buttons under
the 365-day label. The error had no `role="alert"` or Try again.

**Now:** a failed load clears the lists, and the error is an alert with Try
again.

**Test:** "drops the previous window's cards when coverage for a new one
fails".

#### ORU2-56 — LOW — The card roster kept old cards and their selection beside a reload error — ✅ FIXED

**Where:** `idCardsAdmin/CardRosterTab.tsx`.

**Before:** a reload that failed after a bulk change left the previous cards
on screen, still selected, with the bulk-action bar live.

**Now:** a failed load clears the cards and the selection, and the error is an
alert with Try again.

**Test:** "drops the old roster and its selection when a reload fails".

#### ORU2-57 — LOW — The storage location panel's load error had no Try again — ✅ FIXED

**Where:** `frontend/src/components/settings/StorageLocationPanel.tsx`.

**Now:** the alert carries a Try again button.

**Test:** `StorageLocationPanel.test.tsx` → "offers Try again when where files
are stored could not be read".

#### ORU2-58 — LOW — The credential show and hide toggles were about 16px on a phone — ✅ FIXED

**Where:** `AuthSettingsSection.tsx` (3), `EmailSettingsSection.tsx` (4),
`StorageSettingsSection.tsx` (3).

**Now:** each toggle carries `touch-target-phone`, centred on the input's
right edge, and the inputs' right padding is `pr-12` so typed text does not
run under the larger box. A mouse still gets the compact icon.

**Tests:** "credential toggles meet the touch minimum" in the three section
test files (ten cases).

#### ORU2-59 — LOW — The label printers' Edit, Remove and close buttons were below the touch minimum — ✅ FIXED

**Where:** `frontend/src/components/settings/LabelPrintersSection.tsx`.

**Now:** each carries `touch-target-phone`.

**Test:** `LabelPrintersSection.test.tsx` → "gives each printer's icon buttons
the touch minimum".

### Fixed — backend

#### ORU2-60 — LOW — The welcome email's log lines carried the member's username and email address — ✅ FIXED

**Where:** `backend/app/api/v1/endpoints/users.py:756` and `:838`
(`create_member`).

**Before:** "Welcome email requested for new user: {username}" and "Failed to
send welcome email to {address}: {error}". Pass 6 recorded this (pitfall
#33, second half).

**Now:** both lines name the new member by id.

**Test:** `test_orgs_roles_users_pass9_integration.py` → "the welcome email
logs name the member by id". It drives `create_member` with a welcome email
whose send fails, runs the background task and reads the log.

### Flagged (`KNOWN_LIMITATIONS.md`)

- **ORU2-61 (LOW) — The welcome email's failure line still carries the
  provider's error text.** A refused recipient's error usually names the
  address, so ORU2-60 keeps it out of the line's own wording but not out of
  the error. Logging the exception's class alone would keep it out and lose
  the reason (a refused address, a failed sign-in to the mail server, a
  timeout).
- ORU2-34 to ORU2-36 (pass 7) and ORU2-5 to ORU2-10 (pass 6) are unchanged:
  nothing in the delta touched those paths. ORU2-5 was re-read:
  `POST /users/{id}/reactivate` still needs only `members.manage`, with no
  account ceiling or step-up.

### Open (LOW, recorded here only)

- `users.py:619` logs the `IntegrityError` of a member create that hit a
  unique index. MySQL's duplicate-entry message quotes the duplicate value,
  which is a username, an email address or a member number.
- `GET /roles/{id}/users` returns each holder's email and is not in
  `UNCACHEABLE_PREFIXES`. No screen calls it today, so nothing is cached; a
  screen that starts calling it should add the prefix.
- Still present from pass 6:
  - Members Admin's profile drawer is unreachable (nothing opens it).
  - `useMembershipStore` has no consumer outside its own test.
  - The Role Management route requires `positions.manage_permissions`, while
    `GET /roles` needs only `positions.view`.
  - The other pass-6 log lines (`role_service.py`, the departure clearance)
    were not re-read.

### Verified good ✅

- **Event needs (`600c24f1a`):** the RSVP sync is self-scoped and
  org-scoped. It updates only the caller's RSVPs in their own department,
  only ones the member answered themselves (a host's addition is untouched),
  never a declined one, and dietary only where the event asks. It flushes
  inside the route's one commit. The route stays unaudited by design.
- **Leave lookups (`387266065`):** `.is_(True)` selects the same rows, and no
  suppression is left in the file.
- **EVOC levels (`710fb7d1b`):** the delete refusal is org-scoped, and the
  screen's pass-8 behaviour holds: a levels failure hides the ladder, a
  programs failure does not.
- **Gates:** `check_endpoint_permissions.py --strict` checked 2,439
  handlers with 0 errors and 0 warnings. Only the changed handlers above were
  read by hand.
- **Rules:** the LIKE, CSV, log-call-shape, account-status and org-scoping
  sweeps pass.
- **PII caching:** `/users`, `/roles/user/`, `/roles/my/`,
  `/roles/admin-access`, `/organization/`, `/nfc-tags` and `/nfc-activity`
  are in `UNCACHEABLE_PREFIXES`. The member-status, service-history,
  supervisor, qualification, leave and leave-request routes all sit under
  `/users`.
- **Payloads:** no update path changed, so pass 8's finding stands: updates
  send null to clear and creates omit blanks.

### Not read

- The member profile's failed inventory, training and admin-hours loads
  (pass 6's open item) were not re-checked.
- `roles.py`, `organizations.py` and the user services were not re-read
  beyond the delta and the ORU2-5 check.

### Completion gate

- **Backend:**
  - `flake8`, `black --check` and `isort --check-only` are clean on
    `users.py` and the new test file.
  - `scripts/mypy_ratchet.py` reports 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict` checked 2,439 handlers: 0
    errors, 0 warnings.
  - The member-create, welcome-email, logging, pass 6 to 9 and sweep tests:
    191 passed. Every `test_user*`, `test_member*`, `test_role*`,
    `test_organization*`, `test_permission*` and `test_position*` file (94
    files): 1,552 passed. Both runs used `DB_NAME=intranet_test`.
  - The new file collects no tests for the unit job.
- **Frontend:**
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0` are
    clean.
  - `components/settings`, `modules/membership`, the Settings page tests and
    the touch-target, hover-reveal and dialog-scroll scans: 403 passed in 37
    files. The 29 source-scan tests at `src/` root: 192 passed.
  - `npm run build` is clean. `check-initial-bundle.mjs` reports 404.7 KB
    gzipped, inside the 407.0 KB budget.
  - `prettier --check` is clean on every changed file.

## Pass 8 (2026-12-05) — concurrent writes, failed loads read as empty, and member screens that showed another member: 10 fixed, 0 new flags

### Scope

The only in-scope change since pass 7 is `96395c8df` (Short Links). It adds
`links.view` and `links.manage`, and a `links` module flag that is off by
default. Its grant migration only adds missing grants, only to system
positions, and can be run twice safely. Adding grants is the safe direction
(pitfall #23).

The pass then worked through pass 7's open list. Both reads were delegated,
and every finding was re-checked against the code before it was recorded.
Each fix has a test that was red on the unfixed code. No permission check was
changed. ORU2-40 to ORU2-46 are unused.

### Fixed — backend

#### ORU2-37 — MED — A double-tapped first consent answered 500 — ✅ FIXED

**Cause.** Both saves found no row and both inserted one, so the second hit
`idx_user_consent_unique` (pitfall #36).

**Fix.** `set_consent` now locks the member's row and then reads the consent
with a locking read, so the second save updates the row the first one
committed. Locking the consent read alone would deadlock on the insert,
because there is no row to lock.

#### ORU2-38 — MED — A stint replacement could reopen a drop made meanwhile — ✅ FIXED

**Cause.** `PUT /users/{id}/service-periods` checked "one open stint, only
while serving" against an unlocked copy. A drop committed in between was
missed, and the stint the drop had closed was saved back open.

**Fix.** The member row, then the stints, are now locked in the same order the
status-change path takes them (pitfall #27). A save that conflicts with a drop
now answers 400.

#### ORU2-39 — LOW/MED — Two checklist acknowledgements at once lost one — ✅ FIXED

**Cause.** The new list was built from an unlocked read of the settings.

**Fix.** The route now reads the settings under the organization lock that
the write already takes. `get_organization_settings` gains an optional
`for_update` parameter, which is off by default.

All three tests drive two committing sessions: `test_orgs_roles_users_pass8_integration.py`.

### Fixed — frontend

#### ORU2-47 — MED — Label printers read a failed load as no printers, then moved the default — ✅ FIXED

**What happened.** When the list failed to load, the section said "No label
printers yet". Add then pre-ticked Default, so saving moved the default off
the department's existing printer.

**Now.** A failed load shows an alert with Try again. Default is pre-ticked
only when the list loaded and is empty.

**Follow-up (review of #4980).** Try again clears the error before the list
arrives, so Add opened during a retry still pre-ticked Default from the empty
in-flight list, and the ticked box survived the list arriving. `startCreate`
now also requires the load to have finished. Test: "does not pre-tick Default
when Add is opened while a retry is still loading".

#### ORU2-48 — MED — EVOC levels read a failed load as an empty ladder — ✅ FIXED

**What happened.**

- A failed load of the levels read as "No EVOC levels configured", and Add
  Level suggested level 1 again.
- A failed load of the training programs labelled every linked level "No
  certifying program".

**Now.** Either failure shows an alert with Try again, and Add Level waits for
a successful load.

**Follow-up (review of #4980).** Treating a programs failure as a failed load
hid the ladder from every department running Apparatus without Training: the
programs come from the Training router, whose module gate answers 403
`LB-ORG-002`, so Try again could never succeed. Only a levels failure now hides
the ladder. When the programs cannot be read, the ladder stays, a linked level
reads "Linked to a training program, not shown because …" instead of
uncertified, and the linking control is locked with the stored link kept, so a
save sends it back unchanged. A switched-off module shows no error; any other
programs failure shows a programs-only alert with its own Try again. Tests: the
"a department that does not run Training" block and the rewritten
programs-failure tests in `EvocLevelsSettingsSection.test.tsx`.

#### ORU2-49 — LOW/MED — The ID-card tap log kept the previous filter's rows after a failure — ✅ FIXED

**What happened.** After a failed load, the previous filter's taps and total
stayed on screen, and Export stayed available.

**Now.** A failed load clears both, and the error is an alert with Try again.

#### ORU2-50 — LOW/MED — Sign-in, Storage and Email credential fields had no accessible names — ✅ FIXED

**What happened.** A screen reader announced client secrets, keys and
passwords as unnamed fields.

**Now.**

- Labels are tied to their inputs.
- The show and hide toggles are named.
- The pickers are named groups with `aria-pressed`.
- The no-platform warning is `role="alert"`.

#### ORU2-51 — MED — A member profile could show another member's data — ✅ FIXED

**What happened.** Moving from one member to another keeps the page mounted.
A late answer for the first member replaced the second on the second's
address, beside the second member's edit actions. A failed load for the
second member left the first member's leave, training and hours on screen.

**Now.** Each load drops an answer for a member no longer shown, and the
per-member records are cleared when the member changes.

#### ORU2-52 — MED — The admin edit form could be filled with another member's record — ✅ FIXED

**What happened.** The same late-answer race refilled the form with the first
member's record, and Save then wrote it to the second member.

**Now.** Only the latest load fills the form.

#### ORU2-53 — LOW — Consent saves shared one in-flight slot — ✅ FIXED

**What happened.** Answering a second consent re-enabled the first while its
save was still running.

**Now.** Each consent is held until its own save answers, tracked in a ref.

### Flagged

No new flags. ORU2-34 to ORU2-36 are unchanged.

### Open (LOW, recorded here only)

- The ID-card Coverage and Settings tabs show their load error without
  `role="alert"` or Try again.
- The ID-card roster keeps old cards beside a reload error.
- `StorageLocationPanel`'s load error has no Try again.
- These buttons are below the 44px touch minimum:
  - the show and hide buttons in the credential fields, about 16px;
  - the label printers' Edit and Remove buttons.

### Verified good ✅

- **Settings writes:** the other `update_organization_settings` callers send
  whole sections, and profile visibility, event needs and the bottom
  navigation replace whole values (pitfall #12).
- **Clears and searches:** no `exclude_none`, no skip-on-None writes, and no
  unescaped `like` in scope.
- **Payloads:** update payloads clear with `null`, and create payloads omit
  blanks.
- **Dialogs:** deletes use `useConfirm`.
- **Secrets:** settings secrets are still returned redacted and never stored
  on the client. Pass 7's guard against saving over settings that failed to
  load is intact.
- **Rank editor:** `98360492a`, the rank editor seat queue, is correct.

### Completion gate

- **Backend:**
  - `flake8`, `black` and `isort` are clean on the changed files.
  - `mypy_ratchet.py` reports 0 errors.
  - `check_endpoint_permissions.py --strict` reports 0 errors.
  - Serial runs passed:
    - 286 tests: the consent, service-history, member-status, organization
      settings and setup-checklist tests, plus the sweep tests;
    - 651 tests: every file touching these paths.
  - The new file collects no tests for the unit job.
- **Frontend:**
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0` are
    clean.
  - 41 files, 535 tests passed.
  - The build is clean, and the initial bundle is 407.0 KB, the same as main.

## Pass 7 (2026-12-01) — anonymization, the tier scan, settings, member import and the screens pass 6 left unread: 9 fixed, 3 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the backend:
  - `create_member` beyond number and rank;
  - the photo, passkey, anonymize, audit-history and consent routes;
  - the setup checklist, profile and retention routes;
  - `roles.py` beyond the holder listing;
  - service history, shift release, leave-request voting and tier
    advancement;
- the frontend:
  - member import, audit history, My Crew and the ID-card pages;
  - waiver management's leave actions;
  - the ranks/EVOC, email, storage, sign-in and label-printer settings;
  - the profile's service, supervisor, qualification and voting sections.

Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Anything that would change who may do what, or how
members sign in, is flagged, not changed. Each fix has a test that was red on
the unfixed code.

### Fixed — backend

#### ORU2-25 — MED — Anonymizing could erase a member reinstated a moment earlier — ✅ FIXED

`get_user_for_anonymization` read the member unlocked, and the departed-status
check ran on that read. A reactivation or undo-drop committed while an
anonymization was under way went unseen, and the member was scrubbed anyway
(reproduced: `status=active` with `anonymized_at` set), an irreversible
erasure of a current member. The read now locks and refreshes the row, as the
status paths do. Test: `test_orgs_roles_users_pass7_integration.py` → "a
member reinstated meanwhile is not anonymized".

#### ORU2-26 — MED — The unattended tier scan could strip the only administrator — ✅ FIXED

Moving a member into an administrative tier clears their rank, and the
department's only administrator can hold that role by rank alone. ORU2-11
guarded the manual paths; the scheduled scan was not (reproduced: one scan
left no administrator). The scan now holds that member where they are and
counts them as `kept_for_administrator`, with nobody there to refuse to.
Test: "the tier scan keeps the only administrator's rank".

#### ORU2-27 — LOW/MED — A retention save could revert another settings change — ✅ FIXED

The retention route read the organization unlocked and wrote the whole
settings document back, so a change another save committed in between was put
back (reproduced; the ORU2-13 class). The read now locks and refreshes the
row. Test: "a retention save keeps a settings change made meanwhile".

#### ORU2-28 — LOW — Adding a member could lose the record of who added them — ✅ FIXED

The `user_created` audit row was written after the member's commit and not
committed; a directory link failing afterwards rolled the session back and
took the row with it (reproduced: the member existed, no audit row). It is now
committed with the member. Test: "the creation audit survives a failed
directory link".

### Fixed — frontend

#### ORU2-29 — MED/HIGH — A failed settings load could be saved over the department's SSO and mail settings — ✅ FIXED

The Email, Storage and Sign-in sections start from built-in defaults (no
email, local storage, local passwords). A failed load, or a failed profile or
module list in the same `Promise.all`, left the defaults on screen behind a
toast, and each section saves its whole object with an explicit null
replacing what is stored: one Save of Sign-in switched a department off its
SSO provider and blanked the client secret. The settings now load on their
own, and while they have failed those three sections show the failure with
Try again instead of a form. Test: `SettingsPage.loadFailure.test.tsx`.

#### ORU2-30 — MED — Member import could create the members of a file no longer shown — ✅ FIXED

A file could be swapped or removed while one was being checked or imported.
The first file's check answering last filled the preview under the second
file's name, and Import then created the first file's members; an import
under way kept creating them under the new file's header. A new file is not
taken, and Remove is not offered, while a check or import is running. Test:
`ImportMembers.test.tsx` → "a file is not swapped mid-check".

#### ORU2-31 — MED — Waiver management showed a failed training-waiver load as no waivers — ✅ FIXED

Every failure to load training waivers was turned into an empty list, meant
for the 403 of a department without Training. A server error hid every
standalone training waiver as "No active waivers.", inviting duplicates. Only
the 403 now reads as none; any other failure is shown with Try again. Test:
`WaiverManagementPage.test.tsx` → "when training waivers cannot be loaded".

#### ORU2-32 — LOW/MED — Two quick taps on a rank's seat chips lost one — ✅ FIXED

Each tap sent a list built from the rank as last rendered, so tapping
Engineer then Officer sent `[engineer]` then `[officer]`, and whichever the
server took last dropped the other seat. A rank's seat changes are now sent in
order, each with the whole list as of its tap. Test: `useRankEditor.test.ts`
→ "keeps both seats when two are tapped before the first save answers".

#### ORU2-33 — LOW/MED — A failed "Load More" on audit history skipped a page — ✅ FIXED

The page number advanced before the fetch and stayed advanced when it failed,
so the next click asked for the page after: 50 entries missing from a trail
an officer reads as complete. A failed history load also said "There are no
recorded changes for this member yet". The page now advances only once its
entries are in, the empty state waits for a successful load, and the error is
an alert. Test: `MemberAuditHistoryPage.test.tsx` → "app review B21 pass 7".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **ORU2-34 (MED) —** A role can be deleted, removed from a member, or renamed
  by someone who does not hold its permissions.
- **ORU2-35 (MED) —** Anonymizing a member does not reach their audit history,
  which still returns their username, email and changed addresses.
- **ORU2-36 (LOW) —** An officer with `members.manage` can replace or remove a
  more privileged member's photo.

### Open (recorded here only)

- Two first-time consent saves at once (a double tap) hit the unique index and
  answer a 500.
- `PUT /users/{id}/service-periods` validates "one open stint, no overlaps"
  without locking the member, so a status change at the same moment can leave
  two open stints.
- Acknowledging two setup-checklist items together can lose one (an unlocked
  read of the settings; reasoned from the code, not reproduced).
- EVOC levels, label printers and the ID-card tap log show a failed load as an
  empty list; on label printers "Add" then pre-ticks Default and moves it off
  the existing printer.
- The Sign-in, Storage and Email settings' credential inputs have no
  accessible names, and several error messages here have no `role="alert"`.

### Verified good ✅

- **Roles:** create, update and clone apply the grant ceiling; system roles
  cannot be deleted, renamed or re-kinded; name uniqueness is checked under
  the organization lock; every by-id read is org-scoped and the continuity
  guards run under their lock.
- **Create member:** pre-checks with an `IntegrityError` backstop answering
  409, rank and role ceilings before anything is written, step-up for a grant,
  and the base position always attached.
- **Passkeys:** org-scoped listing; removal refuses self-removal, applies the
  reset ceiling, signs out every session and notifies the member.
- **Photo:** content sniffing, a 5 MB cap, a malware scan and re-encoding.
- **Anonymize:** refuses self, applies the ceiling, needs step-up, scrubs
  broadly and is irreversible in practice.
- **Leave-request voting and shift release** lock what they decide on; the
  requester cannot decide their own request.
- **Frontend:** member import guards formulas in its error report and
  template and omits blanks; My Crew and the supervisor, qualification,
  service and voting sections send null to clear and tell a failed load from
  an empty one; leave edits send `blankToNull`; settings secrets round-trip
  redacted; no native dialogs or backdrop closes in scope.

### Completion gate

- Backend:
  - `flake8` and `isort` on the changed files, and `black --check` on all of
    `app/` and `tests/`: clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - The test files driving member creation, anonymization, retention and the
    tier scan: 443 passed.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the settings, waiver, audit-history, import and rank
    files: 336 passed in 28 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — member lifecycle, administrators, settings and the member screens (14 fixed, 6 flagged)

Earlier passes covered the privilege-escalation surface and the update payloads. This pass checked whether the workflows hold:

- status transitions and what they do to a member
- leaves of absence
- the membership-tier ladder
- the last-administrator guards
- organization settings writes
- member numbers
- the roster, profile, account and role screens

Backend candidates were reproduced against the real test database first. Every fix has a test that failed on the unfixed code, except ORU2-17, whose race needs two connections.

### Flagged (in `docs/KNOWN_LIMITATIONS.md` → "Members — Decisions From App Review B21 Pass 6")

| Id      | Severity | Finding                                                                                                                                                                                 |
| ------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORU2-5  | MEDIUM   | Undo-drop and reactivate skip the account ceiling and step-up that a status change applies: a `members.manage`-only officer restored a `*` holder (reproduced).                         |
| ORU2-6  | MEDIUM   | "On leave" means a status to the admin hub and a leave record to the leave widget and to training and scheduling. The counts disagree, and the widget counts ended leaves (reproduced). |
| ORU2-7  | LOW      | An officer can record overlapping or duplicate leaves; the member-request path extends instead (reproduced).                                                                            |
| ORU2-8  | LOW      | Suspended → dropped → undo-drop to "leave" succeeds, though suspended → leave is refused (reproduced).                                                                                  |
| ORU2-9  | LOW      | Position member counts and the holders list include soft-deleted members.                                                                                                               |
| ORU2-10 | LOW      | The roster's Total and the dashboard's member total count differently; dropped members are in Total but in no tile.                                                                     |

### Fixed — backend

- **ORU2-11 (MED): clearing the sole administrator's rank removed the last administrator.**
  - Rank defaults carry `members.manage` for the chief officers.
  - A profile save clearing the rank, or a move to the administrative class (which clears it), left no administrator (reproduced).
  - Both now go through the continuity guard, taking its lock first.
- **ORU2-12 (MED): the general settings route rewrote the membership-tier ladder.**
  - It skipped every guard the tier endpoint enforces: removing an occupied tier, years that fall as the ladder rises, and duplicate ids (reproduced).
  - The key is now stripped there, as the waiver policies already are.
- **ORU2-13 (LOW/MED): settings saves read the organization unlocked** and wrote the whole JSON back. A save could revert a concurrent locked writer's change (reproduced in one session). Both settings writers now lock and re-read.
- **ORU2-14 (LOW): extending or re-activating a leave by edit left the member rostered** on the new days (reproduced). Creating a leave and approving an extension already released those shifts; this edit now does too.
- **ORU2-15 (LOW): the last-administrator guard refused moving the sole administrator to probationary** (reproduced). Probationary is a current status that can sign in. The guard now uses `ACTIVE_ACCOUNT_STATUSES` (pitfall 32).
- **ORU2-16 (LOW): a blank member number was stored as `''`**, so the second member saved blank hit the unique index as a 500 (reproduced). A blank is now stored as no number.
- **ORU2-17 (LOW): manual and automatic archiving read the member unlocked.** An archive racing a reinstatement could write ARCHIVED over the restored member. Both now lock and re-read.
- **ORU2-18 (LOW): blocked privilege-escalation attempts never reached the audit trail.** The alert's datetime and enums failed JSON encoding, and the write rolled back with only a log line (reproduced). Alerts are now serialized explicitly at all six sites.

### Fixed — frontend

- **ORU2-19 (MED): address and photo errors on the member profile were never shown.**
  - A refused address save spun and stopped without a word, and a too-large photo did nothing.
  - The message then appeared later inside whichever contact editor or status dialog opened next.
  - Each now has its own message.
- **ORU2-20 (MED): a refused row action on Members Admin replaced the page with a bare error box**, roster gone, until a reload (for example, removing the last administrator's position). Only a failed load now replaces the page, and it offers Retry.
- **ORU2-21 (LOW/MED): the member profile read the static module catalogue**, which says every module is on.
  - A department with Training off fetched records the module gate refused, and showed an empty Training card on every profile.
  - It now reads the department's switches.
- **ORU2-22 (LOW): the roster's delete dialog reset on every page re-render**, re-enabling its buttons and wiping the typed name mid-delete. It now resets on the member's id.
- **ORU2-23 (LOW): My Account stored an emptied middle name, phone, mobile or address field as an empty string** rather than clearing it.
- **ORU2-24 (LOW): Role Management's Delete could be sent twice.**

### Open (recorded here only)

- Moving straight from one member's profile to another (back/forward, a deep link) keeps the first member's sections until the second's load, and a slow first answer can land over it. No in-app link does this.
- On the profile, a failed inventory, training or admin-hours load reads as an empty section, including "No equipment is assigned to this member."
- Dead code:
  - Members Admin's profile drawer is unreachable, and would send `''` as a member number if wired up.
  - `membershipStore` has no consumers.
  - A comment in `MemberAdminEditPage` about the rank save is out of date.
- Log lines in `users.py`, `role_service.py` and the departure clearance carry usernames, emails and position names where an id would do (pitfall 33, second half).
- The Role Management route requires `positions.manage_permissions`, while `GET /roles` needs only `positions.view`.

### Verified good ✅ (this pass)

- **Status state machine:**
  - no-ops are refused and ARCHIVED is isolated;
  - row locks re-read under the lock, with the continuity lock taken first;
  - service stints, separation dates (department timezone), NFC cards, shift release and drop clearances follow a change;
  - sign-in is cut at once.
- **Admin continuity:**
  - locked recounts on position edit and delete;
  - the last `*` holder is protected;
  - role assignment checks continuity, the grant ceiling and the base position.
- **Member numbers:** the generator locks and never reissues a held or reserved number.
- **Tier config:** locks, and validates order, duplicates and occupancy.
- **Settings:** deep copy, deep merge and secret placeholders preserved.
- **Frontend:**
  - update payloads on the admin edit page and the contact editors send nulls;
  - probationary members are counted as current;
  - dates are calendar dates;
  - the tiers, leave and visibility sections show failures with Retry;
  - the auth store clears member data on sign-out.

### Not read (scope, stated plainly)

- **Backend:**
  - `create_member` beyond number and rank;
  - the photo, passkey, anonymize, audit-history and consent routes;
  - the setup checklist, profile and retention routes;
  - `roles.py` beyond the holder listing;
  - the service-history internals, shift release, leave-request voting and tier advancement in detail.
- **Frontend:**
  - member import, audit history, My Crew and the ID-card pages;
  - waiver management's leave actions;
  - the ranks/EVOC, email, storage, auth and label-printer settings;
  - the profile's service, supervisor, qualification and voting sections.

**Existing tests changed (harness only, no assertion):**
`test_administrative_rank_restriction.py` and `test_stepup_on_rank_and_role_grants.py`
drive the profile and membership-type routes with a mocked session that has no
members to count. They now patch out the continuity lock and the new rank guard,
which `test_orgs_roles_users_pass6_integration.py` proves against the database.

### Completion gate (pass 6)

| Check                                                   | Result                                                                                                                                                                              |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` / `black` / `isort` (changed files)            | ✅ clean                                                                                                                                                                            |
| mypy ratchet                                            | ✅ 0 errors, matching the baseline                                                                                                                                                  |
| `check_endpoint_permissions.py --strict`                | ✅ 0 warnings                                                                                                                                                                       |
| new backend tests                                       | ✅ 8, each failed on the unfixed code                                                                                                                                               |
| members, roles, organization and security tests         | ✅ 9,598 passed, 2 skipped, and 16 failed: mocked-session tests the new guard reached. Those were patched (below) and pass, as does the rest of the last-failed rerun (815 passed). |
| `npm run typecheck` / ESLint (changed files) / Prettier | ✅ clean                                                                                                                                                                            |
| member, profile, account and role page tests            | ✅ 240 passed in 6 files; 8 new tests, 7 failed first and 1 is a guard that held                                                                                                    |

---

## Pass 5 (2026-10-25) — seven fields acknowledged a null and ignored it (7 fixed)

Lens for this pass: the update-payload contract (omit = keep, `null` = clear, a value =
set) driven through the real handlers, the method of B18–B20, on the four update routes
that write a model row: `PATCH /roles/{id}`, `PATCH /users/{id}/profile`,
`PATCH /users/{id}/contact-info` and `PATCH /users/leaves-of-absence/{id}`. The
organization settings routes write JSON blobs rather than columns and are out of the
test's reach. A test reads each route's schemas from the application's OpenAPI document,
builds a row from the model, and sends `null` for every field. A field must be refused
(exactly 400 or 422, value unchanged) when its column is NOT NULL or its response cannot
hold `None`, and must clear otherwise.

**The test was made stricter for this module, and the stricter half found most of it.**
Until now the "may be cleared" half asserted a 200 and a readable row. A handler that
skips a null answers 200 too, so it passed. The half now seeds the column with a value
first and asserts it is empty afterwards. That is what exposed the role description, and
it should be applied to the training, scheduling and finance tests, which still assert only
the status for clearable fields (not done here; see below). It cannot seed encrypted or
JSON columns, so those are read from the handler instead.

This is the privilege-management surface, so to be explicit: none of these changes alters
who may do what. Each refuses a request that previously did nothing, and the frontend
sends none of the nulls (its update types exclude them, and the role form sends a field
only when it changed).

### ORU2-2 — LOW — a null on four role fields answered 200 and changed nothing — ✅ FIXED

`RoleService.update_role` takes keyword arguments and reads `None` as "not provided", so
`PATCH /roles/{id}` with `name`, `description`, `permissions` or `priority` as `null`
returned 200 and left the role as it was. `name`, `permissions` and `priority` are NOT NULL
columns, so there was nothing a null could mean. `description` is nullable, and an
acknowledged request that does not clear it is the failure the contract is meant to
prevent. **Fixed:** `RoleUpdate` inherits `RefusesNull` and answers 422; to empty a
description, send an empty string, which is what the role form already does.

### ORU2-3 — LOW — a null email or notification preferences on contact-info answered 200 and changed nothing — ✅ FIXED

`update_contact_info` guards both with `is not None`. `email` is NOT NULL, and preferences
are merged, never cleared. The test found `email`; `notification_preferences` has the same
guard and was added by reading it, the encrypted/JSON seeding gap above hid it from the
test. **Fixed** with `RefusesNull` on `ContactInfoUpdate`. `phone` and `mobile` are
untouched: a null clears them, as the handler's comment says and the test confirms.

### ORU2-4 — LOW — a null on the profile's emergency contacts answered 200 and changed nothing — ✅ FIXED

`update_user_profile` pops `emergency_contacts` and writes it only if it is not None, so
a null was dropped behind a 200; an empty list is how contacts are removed. **Fixed** with
`RefusesNull` on `UserUpdate`.

### Checked and left alone

- `member_class` and `member_status` accept a null and do not end up empty: the
  reconciliation listener on `User` re-derives them from `membership_type`, so the stored
  value is the default. The test names this in `_REDERIVED` rather than treating it as a
  failure.
- All 90 endpoints in `roles.py`, `organizations.py`, `users.py` and `member_status.py`
  (13, 29, 32 and 16) carry an auth dependency (an AST scan).

### Not done

- **The seeded-clear assertion is not yet in the training, scheduling or finance tests.**
  It is cheap and should be tried on each; an ignored null in those modules would not have
  been seen.
- **Organization settings routes** (`PATCH /organization/settings*`, `/profile`,
  `/modules`) and the `PUT /users/{id}/roles` / `service-periods` / `qualifications`
  whole-object routes are not in the test.
- **The harness is a fourth copy** and should move to a shared helper.
- The other five checklist dimensions were not re-run beyond the scan above; passes 1–4
  stand, including the ceiling guards recorded in pass 4.

**Completion gate (pass 5):** `flake8 app/ tests/` 0 · `black --check app/ tests/` clean ·
`isort` clean on the changed files · `mypy` on `schemas/role.py` and `schemas/user.py` clean ·
no frontend change · new `test_roles_users_update_endpoints_integration.py` 42 pass, 0
selected under the unit job's marker expression; 8 cases failed before the schema changes
(5 refused, 3 not cleared, one of which was the finding above and two the re-derived fields
now named in the test) · 2,329 tests selected by
`role|user|member|permission|position|privilege|contact|rank|leave|organization|org_|model_updates|ceiling`
pass. **Environment note:** the first full run of that group showed 248 failures, all
`CONSTRAINT users.emergency_contacts failed`; they reproduce on a clean `main` and were the
sandbox database sitting one revision behind (`3d67883cd461` against head `3f2593e8071e`,
today's encrypt-date-of-birth migration). `alembic upgrade head` cleared them, and the
248 plus the new file pass: 595 passed.

---

## Pass 4 (2026-08-09) — invariants re-verified, no code change

Re-verified this highest-risk (privilege-escalation) module's ceiling guards hold:

- **ORU-7a/7b** — `_enforce_permission_grant_ceiling` / `_enforce_role_edit_ceiling`
  wired into the role create/update/grant paths; last-admin/lockout protection
  intact (6 ceiling refs in `roles.py`).
- **ORU-7d (CRITICAL)** — `_enforce_rank_grant_ceiling` wired into both
  `create_member` and `update_user_profile` (rank-change path), so a rank can't be
  used to grant permissions beyond the caller's own (3 ceiling refs in `users.py`).
- **Latent-500 lens clean** (user/role/org enum fields typed in the request
  schemas); **E712-free** across `role_service.py`/`organization_service.py`/
  `user_service.py`.

Open item unchanged: **ORU-7c** — mass-editing the org-wide `member` role can
escalate every member at once; intended (an org-wide role _should_ be broadly
editable) but sharp — an optional confirmation/guard is the owner's call.

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — verified clean on the privilege-escalation surface

Re-verified the module's permission-ceiling guards all hold — the crux of this,
the highest-risk module:

- **ORU-7a/7b** — `_enforce_permission_grant_ceiling` / `_enforce_role_edit_ceiling`
  (`roles.py` 51/87) are wired into the role create/update/grant paths (228/312/327/452);
  last-admin/lockout protection intact.
- **ORU-7d (CRITICAL)** — `_enforce_rank_grant_ceiling` (`users.py` 673) is wired into
  both `create_member` (234) and `update_user_profile` (1314, only when the rank
  actually changes), so a `users.create`/`members.manage` holder still can't mint or
  self-assign a rank carrying permissions beyond their own. `test_rank_grant_ceiling.py`
  4/4 pass.

**Latent-500 lens clean:** the enum columns (`identifier_type`, `leave_type`,
`organization_type`, `status`) are all properly typed in the user/role/org request
schemas — no free-string→ENUM path. **E712-free** across `role_service.py`,
`organization_service.py`, `user_service.py`.

### Still flagged (unchanged)

- **ORU-7c** — mass-editing the org-wide `member` role can escalate every member at
  once; intended (an org-wide role _should_ be broadly editable) but sharp. An
  optional dedicated confirmation/guard is the owner's call, in `KNOWN_LIMITATIONS.md`.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · `test_rank_grant_ceiling.py` **4 passed** (DB-free); no
code changed.

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified pass-1 ORU-7a (`_enforce_role_edit_ceiling`) and ORU-7b (last-admin
retention) hold. The privilege-escalation lens then found a **CRITICAL** parallel
escalation path the role-ceiling work didn't cover.

### ORU-7d — CRITICAL — Operational rank bypassed the permission-grant ceiling — ✅ FIXED

Effective permissions are the **union of a member's positions _and_ their
operational rank** (`_collect_user_permissions` in `dependencies.py`:
`perms.update(get_rank_default_permissions(user.rank))`). Every role/position
grant is ceiling-checked — `_enforce_role_grant_ceiling` blocks a caller from
handing out permissions beyond their own — but **rank had no such ceiling**, and a
rank change is gated only on `members.manage`. The `fire_chief` rank's
`default_permissions` include `settings.manage`, `security.manage`, and
`positions.manage_permissions`; the default **secretary** position holds
`members.manage`/`users.create` but none of those. Two live exploit paths:

- `POST /users` (`create_member`) — needs only `users.create`; it set
  `rank=user_data.rank` **unchecked** while only `role_ids` were ceiling-checked.
  A secretary creates a member with `rank="fire_chief"` and a chosen `password`,
  then logs in as a near-superadmin.
- `PATCH /users/{id}/profile` (`update_user_profile`) — `rank` is a "restricted
  field" gated on `members.manage` only, so a secretary sets **their own**
  `rank="fire_chief"` and instantly gains `settings.manage`/`security.manage`.

This defeats the exact segregation the settings-secret work (ORU-2/3) established.
**Fix:** a new `_enforce_rank_grant_ceiling` mirrors the role ceiling — a rank may
be assigned only if every permission it grants is within the caller's own
effective permissions (wildcards honored via `_has_permission`), else `403` +
`report_privilege_escalation_attempt` (CRITICAL alert). Wired into `create_member`
(any provided rank) and `update_user_profile` (only when the rank actually
changes, so ordinary profile edits aren't blocked). A chief keeps setting any
rank; a secretary can still set low ranks that carry ≤ their own permissions. 4
DB-free regression tests (`test_rank_grant_ceiling.py`).

**Flagged (unchanged):** ORU-7c (org-wide `member` role mass-escalation). Two LOW
latent-500s noted (both effectively unreachable): `acknowledge_setup_checklist_item`
and `create_member`'s `generate_next_membership_id` (100k-collision cap) raise
`ValueError` outside a 400-mapping wrapper. Lenses 1–4 otherwise clean:
`update_user_profile` uses an `ALLOWED_PROFILE_FIELDS` allowlist (no
`role_ids`/`permissions`/`organization_id` mass-assignment), every by-id read/write
is org-scoped, and role assignment validates `Role.organization_id`.

---

## Scope

Tier B: the open ORU-7 items on the highest-risk surface (privilege escalation).
The H2 role-grant ceiling, tenant isolation, self-or-admin gates, and secret
handling were re-confirmed. One ORU-7 sub-item turned out already-fixed (doc drift),
one was fixed here, one stays flagged.

## Findings

### ORU-7a — MEDIUM (privilege sabotage) — Could edit/gut a MORE-privileged role — ✅ FIXED

`_enforce_permission_grant_ceiling` (on `update_role`) only validated the **new**
permission list and **early-returns on an empty list**. So a privileged-but-not-`*`
caller (e.g. a Fire Chief) could:

- set the `*` "System Owner" role's permissions to `[]` (the empty-list bypass), or
- downgrade it to their own subset,

wiping/sabotaging the tenant's wildcard admin. The grant ceiling stopped
_raising_ a role above your level but not _editing a role already above it_.

**Fix:** a new `_enforce_role_edit_ceiling` runs when the caller is changing a
role's permissions (`role_update.permissions is not None`): it fetches the role's
**current** permissions and requires the caller's own ceiling to cover them —
i.e. you cannot edit a role more privileged than you could have created. A `*`
holder edits anything; a Fire Chief editing the `*` role is now 403'd and the
attempt is reported to security monitoring. Legitimate edits (a role at or below
your level) are unaffected. **3 unit tests added.**

### ORU-7b — last-admin / lockout protection — ✅ ALREADY FIXED (doc drift corrected)

The audit flagged "no last-admin / lockout protection anywhere." It exists:
`assert_role_change_retains_administrator` (`admin_continuity_service.py`) recounts
the whole org with the proposed permissions and raises `LastAdministratorError` if
no active member would still satisfy `members.manage`. It is wired into
`update_role` (both system and custom branches) and `delete_role`. This closed
since the audit; the module-audit is corrected.

### ORU-7c — org-wide `member` role mass-escalation — 🚩 FLAGGED (intended-but-sharp)

The baseline `member` role every user carries can be escalated up to the caller's
own ceiling (no dedicated guard on the baseline role beyond the grant ceiling).
This is intended (an admin can grant all members a new capability) but sharp — a
dedicated confirmation/guard on the org-wide role is a product decision. Unchanged;
recorded in `KNOWN_LIMITATIONS.md`.

## Verified good ✅ (re-confirmed)

- ORU-1 (`create_member` calls `_enforce_role_grant_ceiling`), ORU-2/3/5 (settings
  secret preservation + redaction), ORU-4 (module migration org-scoped), ORU-6,
  ORU-8 (PII gate on with-roles + it_team), ORU-9 (membership-id TOCTOU lock,
  member-status state machine) all hold.
- H2 ceiling wildcard logic correct (`permission_matches`); orgs endpoints derive
  org from `current_user` only; self-or-admin on all `get_current_user` user
  mutations; no password/MFA-secret leaks.

## Documentation

`docs/module-audit/orgs-roles-users.md` updated: ORU-7a fixed, ORU-7b marked
already-fixed (doc drift), ORU-7c stands.

## Future development

1. **ORU-7c** — optional dedicated guard/confirmation on mass-editing the org-wide
   `member` role.

## Completion gate

| Check                      | Result                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (endpoint + test) | ✅ 0 violations                                                                                                               |
| `black --check`            | ✅ unchanged                                                                                                                  |
| `tsc --noEmit`             | ✅ n/a — no frontend change                                                                                                   |
| backend tests              | ✅ `test_role_service` + `test_permission_matching` **25 passed**; `test_role_edit_ceiling` **3 passed** (new). No DB needed. |
