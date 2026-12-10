# Application Review — Equipment Check / Shift Completion (Tier B)

**Prefix:** `EC2` · **Iteration:** B7 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-06 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-14 (pass 5), 2026-11-26 (pass 6), 2026-11-30 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

---

## Pass 9 (2026-12-10) — the prefill's truck, and pass 8's open list (4 fixed, 0 flagged)

**Backend:** `services/equipment_check_service.py`,
`api/v1/endpoints/equipment_check.py`
**Frontend:** `modules/inventory/components/MoveNfcTagDialog.tsx`,
`pages/EquipmentCheckForm.tsx`, `pages/MyChecklistsPage.tsx`,
`services/equipmentCheckApi.ts`

### Scope

Since pass 8 (`0ed01ee69`), equipment-check code changed in two places only:
`5c741e126` lets a long serial number wrap on the check form, and My
Checklists shows a failed item's note in the detail view. Both are correct.
`78c8dbc58` locks shift reports in `shift_completion_service.py`, which is
B-scheduling's (SCH2-47) and was not re-reviewed here.

This pass took pass 8's open list, re-enumerated the 54 routes in
`endpoints/equipment_check.py` (every one carries a permission gate, is
self-scoped, or scopes itself by permission, as recorded under EC-7), and
re-read the write paths (`submit_check`, `submit_standalone_check`,
`complete_incomplete_check`, the photo upload), the prefill, My Checklists and
the report tabs. No `== UserStatus.ACTIVE` gate is in the module. Each fix has
a test that was seen red on the unfixed code.

### Fixed

#### EC2-48 — LOW — Move tag sent the earlier choice while a search loaded — ✅ FIXED

`MoveNfcTagDialog.tsx:144`. EC2-47 drops a choice once new results arrive
without it, but until they arrive the old choice stood and Move tag sent it,
so an officer who searched again and tapped Move straight away moved the tag
onto a place the new search was about to take off the screen. Move tag is now
disabled while a search is loading. Test: `MoveNfcTagDialog.test.tsx` → "does
not move the tag while a new search is still loading".

#### EC2-49 — LOW — A type-level checklist prefilled from whichever truck ran it last — ✅ FIXED

`equipment_check_service.py:3273` (`_latest_finished_check`),
`endpoints/equipment_check.py:1111,1135`, `equipmentCheckApi.ts:117`,
`EquipmentCheckForm.tsx` (both prefill effects). Pass 8's first open item. The
form sent the template's apparatus, which a type-level checklist does not
have, so the "last count" for Engine 2 could be Engine 1's: counts and level
readings were seeded from another truck, and the seal shortcut compared the
tag in front of the crew with another truck's tag. Seeds carry no status, so
nothing was filed unseen, but the crew was shown the wrong truck's numbers.

Both prefill endpoints now take an optional `shift_id`. When no apparatus is
sent, the server reads the shift (scoped to the caller's organization) and
counts only checks on that shift's apparatus: shift checks through
`Shift.apparatus_id`, because a department on basic apparatus stores no
apparatus id on the check, and standalone checks through their own apparatus
id. A shift from another organization, or one with no apparatus, narrows
nothing, which is the old answer. An apparatus, when sent, still wins. A
standalone check of a type-level checklist sends no shift and keeps the old
behaviour (see Open). Tests: `test_equipment_check_last_results_db.py` →
`TestTypeLevelChecklistReadsThisTrucksLastCheck` (two tests, integration) and
`EquipmentCheckFormSeals.test.tsx` → "last-check scope".

One existing assertion changed with the code, on purpose: "asks for the
previous seals of the template it is checking" now expects the shift as the
third argument, because the form now sends it.
`test_last_seals_response_shape.py` passes `shift_id=None` when it calls the
handler directly, since an unset `Query` default is truthy.

#### EC2-50 — LOW — A failed history load read "No check history found." — ✅ FIXED

`MyChecklistsPage.tsx:769`. The completed-checks panel showed the empty state
when its load failed, telling a member their checks were never filed. It now
says the history could not be loaded and offers Try again, the way the
active list already does. Test: `MyChecklistsPage.historyError.test.tsx`.

#### EC2-51 — LOW — Finishing a draft raised restock reports that named nobody — ✅ FIXED

`equipment_check_service.py:2811`. `complete_incomplete_check` recounted a
line already on the draft without the member's id, so a restock report the
count raised had no `restock_reported_by`, and the apparatus inventory showed
no reporter. A first submit and a newly answered line on a draft both passed
it; `test_every_submit_path_passes_the_submitter` inspects the source for
`_create_check_items` calls only, so it missed this direct call. Test:
`test_equipment_check_service.py` → `TestCompletingADraftNamesWhoCountedShort`
(unit, mocked session).

### Stale record corrected

Pass 8 listed `run_post_shift_validation` and `run_end_of_shift_summary` as
committing once per organization. Both commit after each shift
(`scheduled_tasks.py`, "Send, then commit this shift's stamp"), so an error on
one shift no longer resends the others. A failing shift still ends that
organization's run, and the shifts after it go out on the next run, inside the
lookback window. The event-reminder runner belongs to the events review.

### Flagged

None new. EC2-21 (completing one check twice at once) stays flagged. A row
lock on the check alone would not close it: the draft's lines are then read
by a plain select from the request's snapshot, and locking them is a range
lock on `check_id` that would be taken before the template-item writes. The
unique key on (check, template item) recorded there is still the fix.

### Open (LOW, not fixed this pass)

- A standalone check of a type-level checklist still prefills from any truck:
  it has no shift to send, and the form sends no apparatus for it.
- The trends tab's template list has no retry when it fails to load, and its
  item list offers header and text rows, which have no results.
- `get_my_checklist_history` bounds `start_date` / `end_date` at UTC midnight
  rather than the department's. No screen sends them today.

### Completion gate

- Frontend:
  - `npm run typecheck`, `npm run typecheck:tests`,
    `npx eslint src --max-warnings 0`: clean.
  - `npx prettier --check` on the changed files and docs: clean.
  - `npx vitest run src/modules/inventory src/*.test.ts`: 167 files, 2,295
    tests passed. Each new test failed before its fix.
  - `npm run build` and `node scripts/check-initial-bundle.mjs`: clean.
- Backend:
  - `python -m flake8 app/ tests/`, `black --check app tests`,
    `isort --check-only app tests`: clean.
  - `pytest -q tests/ -k "equipment_check or equipment"` with
    `DB_NAME=intranet_test`: 791 passed, 1 skipped (`py_vapid`).
  - Marker routing (#30b): the no-database selection collects none of
    `test_equipment_check_last_results_db.py`.
  - `python3 scripts/check_endpoint_permissions.py --strict`: 0 errors, 0
    warnings.

---

## Pass 8 (2026-12-05) — pass 7's open list: 6 fixed, 0 flagged

**Backend:** `services/scheduled_tasks.py`, `services/equipment_check_service.py`
**Frontend:** `modules/inventory/pages/EquipmentCheckForm.tsx`,
`components/EquipmentCheckTemplateList.tsx`, `components/MoveNfcTagDialog.tsx`

### Scope

Since pass 7, only `554a4e332` touched equipment-check code. It sets
`photo_urls=None` when a check's items are created, which is right: photos
reach an item only through the photo endpoint after the check exists. This
pass took up pass 7's open list. B3 had already fixed `NfcTagsCard`'s load
error (INV2-35). Each fix has a test that was seen red on the unfixed code;
the test commits come before their fixes.

### Fixed

#### EC2-45 — MED — A retry after a lost answer bypassed the replay guard — ✅ FIXED

The standalone check's submission key lived only as long as the form.
Reopening a check whose submit landed but whose answer was lost restored the
draft with a new key, so the retry was filed as a second check. The key and
its payload signature are now saved with the draft and restored on reopen
when the answers are unchanged. A draft saved before this change gets a
fresh key. The key is cleared with the draft once the server confirms the
check or the offline queue takes it. Tests:
`EquipmentCheckFormSubmissionKey.test.tsx`, with a control for an old-shape
draft.

#### EC2-42 — LOW — The shift reminder named only basic apparatus, from an unscoped lookup — ✅ FIXED

The start-of-shift reminder and the end-of-shift summary looked the unit up
in `BasicApparatus` by id alone. A department on the full Apparatus module
got no apparatus line, and a lookup unscoped by organization could name
another department's unit. Both now use `resolve_apparatus_display_map`.
Tests: `test_shift_reminder_apparatus_and_stamps.py` →
`TestShiftReminderApparatusLine` and `TestEndOfShiftSummaryApparatusLine`.

#### EC2-43 — LOW — One shift's error resent the other shifts' reminders — ✅ FIXED

`run_shift_reminders` committed its stamps once per organization, so an
error on one shift rolled back the stamps of every shift sent before it, and
those reminders went out again on the next run. Each shift now runs in its
own savepoint and commit; a failing shift is logged and skipped. The order
stays send-then-stamp, so a reminder can still arrive twice after a crash
between the two (pitfall #36). Test: `TestShiftReminderStampIsPerShift`.

#### EC2-44 — LOW — The "last check" prefill read the wrong check — ✅ FIXED

`get_last_check_results` and `get_last_check_seals` now share
`_latest_finished_check`, which:

- orders by completion (`coalesce(updated_at, checked_at)`), not by when a
  draft was first saved — a finished check is never written again, which the
  comment requires any future edit path to keep true;
- passes over a standalone check that did not record every checkable item.

Tests: `test_equipment_check_last_results_db.py`, with a control for a full
standalone check.

#### EC2-46 — LOW — The template list reloaded the page, and its switch was too small — ✅ FIXED

The three in-app links are react-router `Link`s, and the active switch uses
`toggle-track-sm` / `toggle-knob-sm`, which carry the 44px touch target.
Tests: `EquipmentCheckTemplateList.test.tsx`.

#### EC2-47 — LOW — The move-tag dialog kept a choice across a new search — ✅ FIXED

A choice the new results no longer list is dropped; one they still list is
kept, so the dialog can never move a tag to an item not on screen. Tests:
`MoveNfcTagDialog.test.tsx`.

### Flagged

None. Pass 7's EC2-36 to EC2-41 stay as recorded in `KNOWN_LIMITATIONS.md`.

### Open (LOW, not fixed this pass)

- For a type-level checklist, the prefill still reads any truck's last
  check: the form sends the template's apparatus, which a type-level template
  does not have. Fixing it needs the form to send the shift, and the backend
  to filter through `Shift.apparatus_id`, since shift checks store no
  apparatus id for departments on basic apparatus.
- `run_post_shift_validation`, the event-reminder runner and
  `run_end_of_shift_summary` still commit once per organization, the class
  EC2-43 fixed for shift reminders.
- While a move-tag search is loading, Move tag still uses the earlier choice.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean; mypy clean on the two services.
  - `pytest -k "equipment_check or equipment or checklist or shift_reminder"`:
    1,001 passed, 1 skipped (`py_vapid`); the scheduled-task tests: 107
    passed.
  - Marker routing (#30b): both new files are integration and collect none
    in the no-database job.
- Frontend:
  - `npm run typecheck`, `npm run typecheck:tests` and
    `eslint src --max-warnings 0`: clean.
  - `vitest run src/modules/inventory` with the touch-target and hover-reveal
    integrity tests: 138 files, 2,062 tests passed. With the fixes removed,
    the 6 new tests failed.
  - `npm run build` and `check-initial-bundle.mjs`: clean.

---

## Pass 7 (2026-11-30) — supply, linking, reminders and the board: 7 fixed, 6 flagged

### Scope

Pass 6 named what it did not read. This pass read it.

**Backend:**

- the supply overview and expiring-stock views;
- catalog linking;
- checklist editing and cloning;
- `get_last_check_results`;
- the start-of-shift reminder and `supply_expiration_alerts`.

It also confirmed exactly how the replay guard (EC2-17) matches a repeated
submission.

**Frontend:**

- `ChecklistsAdminPage` and the fleet readiness board;
- the NFC, strip, contents and clone components.

**From B3:** three equipment-check findings recorded by app review B3 pass 7.

Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code.

### Fixed

#### EC2-29 — MED — A retried unscheduled check could be filed twice — ✅ FIXED

Each submit minted a new `client_submission_id`. A standalone check that
timed out after the server filed it was answered "Could not submit the check.
Try again." The retry carried a new key, so the replay guard never matched and
a second check was filed. The key is now kept across retries of the same
answers until the server has the check or the offline queue holds it.

The guard answers a repeated key with the check it stored. A retry whose
answers changed therefore gets a new key, so the crew's edits are not dropped.
That rule comes from the backend read of the guard.

Tests: `EquipmentCheckFormCounts.test.tsx` → "retries an unscheduled check
under the same submission key" (red first). Its companion, "sends a changed
check under a new submission key", passes on the old code too and guards
against overcorrecting.

#### EC2-30 — MED — My Checklists showed a failed load as "Nothing to check right now" — ✅ FIXED

A crew read the empty state as no check due, and skipped the shift check. A
failed load now says a check may be due that is not shown, with Try again.
Test: `MyChecklistsPage.complete.test.tsx` → "says the checklists could not be
loaded instead of that nothing is due".

#### EC2-31 — MED — The fleet board showed a failed load as an empty fleet — ✅ FIXED

- A failed load left the board reading "No apparatus found", with a link to
  set up templates.
- The member's own checklists loaded in the same `Promise.all`, so their
  failure alone blanked the board.

The two now load apart, and a failed readiness load says so. Tests:
`FleetBoardPage.test.tsx` → "says readiness could not be loaded…" and "still
shows the fleet when only the member's own checklists fail".

#### EC2-32 — MED — The reports showed a failed load as nothing to report — ✅ FIXED

- The Failures tab caught a failure and did nothing, so it read "No failed
  items found for this period". After a failed date change it kept the
  previous range's list.
- The Compliance tab showed its toolbar alone.

Both now clear the old data and show an error with Try again. Tests:
`EquipmentCheckReportsPage.test.tsx` and `.compliance.test.tsx`.

#### EC2-33 — MED — A failed template load read "No check templates configured" — ✅ FIXED

The empty state offered "Create First Template", which led admins to
re-create checklists that already exist. Test:
`EquipmentCheckTemplateList.test.tsx` (new).

#### EC2-34 — MED — The apparatus Findings tab gave an all-clear when supply failed to load — ✅ FIXED

It said "Nothing aboard this apparatus is expiring within 30 days or reported
short" about stock nobody had checked. It now says the list could not be
loaded. Test: `ApparatusDetailPage.findings.test.tsx` (new).

#### EC2-35 — MED — Shift reminders named checklists the crew is never offered — ✅ FIXED

`resolve_check_templates` read an apparatus's type from the full `Apparatus`
table only. A BasicApparatus id found no type, so no type filter was added,
and the reminder named every type-level checklist with that timing, such as
the Ladder's on an Engine shift. The end-of-shift reminder then reported those
as outstanding, though the crew could never do them. The type is now read
through `resolve_apparatus_ref`, as the service reads it, and no type means no
type-level checklist. Tests:
`test_shift_template_equipment_checks.py` → `test_a_basic_apparatus_names_only_its_own_type`
and `test_an_unknown_apparatus_names_nothing`.

Three tests in `test_shift_scheduled_tasks.py` set up a type-less checklist on
an apparatus id that resolves to nothing, which only the old, wider fallback
named. Their fixture now builds a real engine and an engine checklist; their
assertions are unchanged.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **EC2-36 — MED —** The fleet board and the apparatus page admit
  `scheduling.manage`, but their endpoints require `inventory.check_view`. A
  President, for example, sees the card and gets a 403.
- **EC2-37 — MED —** Cloning a checklist copies the source truck's serial,
  lot and expiry dates.
- **EC2-38 — LOW —** A lot used up or corrected leaves the item's own expiry
  date as a fallback, so a phantom date shows.
- **EC2-39 — MED —** Re-linking or unlinking a catalog item with lots aboard
  hides those lots from recall.
- **EC2-40 — LOW —** Pending and no-show assignees get the reminder and appear
  on its roster.
- **EC2-41 — MED —** Any edit takes a checklist inactive (EC2-22), and that
  hides the truck's stock from the supply overview and the weekly email.

### Open (LOW, not fixed this pass)

- The start-of-shift reminder has no apparatus line for departments on the
  full Apparatus module, and its name lookup is not org-scoped.
- The "last check" prefill:
  - reads any truck's check for a type-level checklist;
  - orders by when a check was started, not finished;
  - takes a partial standalone check as the last one.
- The start reminder's stamps are committed per organization, so one shift's
  error resends the others' reminders.
- The template list uses `<a href>` for in-app routes, and its active switch
  is hand-built without a 44px target.
- `NfcTagsCard` shows "No NFC tags are linked" above a load error. The
  move-tag dialog keeps a choice across a new search.
- **MED, from review:** the standalone check's submission key lives only as
  long as the form. If a submit lands but its answer is lost, leaving and
  reopening the check restores the draft with a new key, so a retry bypasses
  the replay guard. The fix is to persist the key with the saved draft and
  clear it once the submission is confirmed or queued. That changes the
  draft's stored shape, so it was left for its own change.

Fixed after review on this PR, each with a test that was red first:

- The Findings tab dropped a stale supply list when a reload failed.
- The compliance and failure-log reports keep the newest request's answer
  when an older one fails late.
- The fleet board says when the member's own checks could not be loaded,
  instead of dropping the "checks waiting" strip without a word.

### Verified good ✅

- **Replay guard:** keyed on the organization and the client key, then
  checked against the stored shift and template. A unique constraint catches
  two deliveries racing past the lookup.
- **Supply views:** every lookup is org-scoped, and expiry uses the
  department's date.
- **Linking:** both sides are validated in-org (#14c), and the cross-template
  link and unlink lock their rows.
- **Supply alert:** recipients use `User.is_active` (#32), the in-app copy is
  deduplicated, and logging is well-formed (#33).
- **Frontend:**
  - the clone dialog resets on open and guards double submit;
  - NFC taps resolve in order;
  - the contents check refuses scans while loading;
  - no `??` reaches an outgoing value, and every dialog goes through `Modal`.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - `pytest -k "equipment_check or shift_template or scheduled_task or
reminder or supply or readiness"`: 1,666 passed, 1 skipped (the optional
    `py_vapid`).
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run src/modules/inventory`: 2,032 passed in 135 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — performing and filing a check: 10 fixed, 6 flagged

### Scope, stated plainly

Pass 5 named what it did not read, and this pass read those parts:

- check submission and completion;
- auto-fail and expiry;
- the failure alert and the apparatus deficiency flag;
- standalone checks;
- the readiness board's rules;
- the check-detail PDF;
- the reminder tasks;
- on the frontend: the check form, My Checklists, the reports, the check log and checklist settings.

Every fix below has a test that failed on the unfixed code. The backend findings were first reproduced by a probe against the real service.

**What the frontend findings depend on:** crews perform checks in the accordion form. The guided sweep (`experience="sweep"`) is reached only from the builder's preview, which never submits, so sweep-only findings are latent and rated lower for that.

**Not read:**

- Backend: the supply overview and expiring-stock views, catalog linking, checklist editing, `get_last_check_results`, the start-of-shift reminder body, `supply_expiration_alerts`.
- Frontend: most of the accordion's render code, the sweep bridge and adapter in detail, `ChecklistsAdminPage`, the fleet board, and the NFC, strip, contents and clone components.

### Frontend

**EC2-9 — MED-HIGH — An unchecked count was submitted as a count — ✅ FIXED**

- Where: `EquipmentCheckForm.buildSubmissionItems`.
- The form seeds a count item with the truck's running total or the last check's number, unanswered. On submit it sent that as `quantity_found` even when the item was still `not_checked`.
- The server takes any `quantity_found` as a recount and resets the truck's count and lots to it. So an incomplete check overwrote the running total with a number nobody took, and could raise restock lines.
- An unchecked item now sends no count or level.

**EC2-10 — HIGH — Continuing a started check wiped the answers since its last save — ✅ FIXED**

- "Continue checklist" loads the incomplete check from the server and replaced the form's answers with it.
- The local draft, which holds everything answered since, restores first, so it was overwritten. Autosave then wrote the older answers back over the draft, though the leave dialog promises progress is kept.
- A draft only exists after the last submit, so the crew's answered items in it now win, item by item, and the server's copy fills the rest.

**EC2-11 — MED — Checklist Settings could save defaults over the department's values — ✅ FIXED**

- A failed read left the defaults on screen, and every save sends the whole `checklist_timing` block. So one toggle wrote the defaults over all four real values.
- A failed read now says so and offers a retry, and nothing can be changed until the settings load.

**EC2-12 — LOW-MED — The compliance tab labelled an incomplete check "Fail" — ✅ FIXED**

- It now shows Incomplete.

**EC2-13 — LOW — An incomplete check opened from history was titled "Completed checklist" — ✅ FIXED**

### Backend

**EC2-14 — LOW — The check PDF printed an incomplete check as FAIL — ✅ FIXED**

- It now prints INCOMPLETE, matching the screen.

**EC2-15 — MED — The server's expiry check read the item's date, not the earliest lot aboard — ✅ FIXED**

- A top-up swap writes the fresh lot's date onto the item and leaves the expired lot on the truck.
- `_resolve_expiration` read only the item's date, so a check filed an expired pen as passing with `is_expired=False`. That covers a direct API call, or yesterday's offline check synced today.
- The form and the failure-note rule already read the earliest lot. The server now does too, for items that track expiry.

**EC2-16 — HIGH — Finishing a check saved part-way never alerted or flagged the truck — ✅ FIXED**

- A first submit sends the failure alert and sets the apparatus's deficiency flag. `complete_incomplete_check` did neither.
- The form resubmits a resumed check through that path, so any check that was ever saved as a draft never alerted, however badly it failed.
- Completion now does both, from the same alert builder (`_failure_alert_items`) the first submit uses.
- Whether failures inside a check left _incomplete_ should alert is EC2-19.

**EC2-17 — LOW-MED — A retried unscheduled check filed a second record — ✅ FIXED**

- The form sends `client_submission_id`, but `StandaloneEquipmentCheckCreate` had no such field and dropped it, and `submit_standalone_check` had no replay path.
- Both now match the shift path: a repeat returns the check already filed, and a key that filed a different check is refused (409). The unique constraint already existed.

**EC2-18 — LOW — A saved draft stopped the end-of-shift reminder — ✅ FIXED**

- `run_end_of_shift_checklist_reminders` counted any check row as done. `is_check_completed`, which the shift screens use, treats a draft as outstanding. A draft now still gets its reminder.
- `run_post_shift_validation` has the same shape. It is recorded as open below rather than changed without a test of its own.

### Flagged for the owner (in `docs/KNOWN_LIMITATIONS.md`)

- **EC2-19 (HIGH) — Failures inside an incomplete check send no alert and leave the truck unflagged.**
  - A crew can mark the SCBA out of service and leave one optional item unchecked, and nobody is told.
  - Decide whether a failed or out-of-service line alerts and flags the apparatus whatever the check's overall status.
- **EC2-20 (MED-HIGH) — Any passing check clears the apparatus's deficiency flag.**
  - That includes a different checklist on the same truck, or a three-item standalone check.
  - The dashboard and the compliance report read that flag, while the fleet board takes the last check of each checklist, so the two disagree (pitfall #29).
  - Decide one rule, probably the board's.
- **EC2-21 (MED) — Completing a check takes no row lock, and nothing stops duplicate item rows.**
  - Two completions at once insert the missing rows twice, doubling report counts and the count side effects.
  - The fix needs a unique key on (check, template item), which is a migration that must settle any duplicates already stored (pitfall #35).
- **EC2-22 (MED) — The board and compliance report rebuild history from the checklists active today.**
  - Any edit unpublishes a checklist until it is republished. Meanwhile its past occasions drop out, its last failed check stops counting, and for a truck-specific checklist the type-level one is substituted retroactively.
- **EC2-23 (MED) — "Required" is not enforced by the server.**
  - The accordion blocks Submit until required items are answered; the sweep does not.
  - Decide whether a required item blocks filing.
- **EC2-24 (LOW-MED) — Editing a checklist mid-shift refuses the check a crew is part-way through.**
  - The crew gets "Template is not applicable", and the offline queue discards the entry after its retry limit. `content_revision` is never compared at submit.

### Open, not flagged

- **MED — The lot-quantity lock is incomplete.** `swap_item_lot` and `report_item_used` lock the item, but its lots arrive through a selectin load without `FOR UPDATE` and are not refreshed. `set_item_quantity`, `update_deployed_lot` and the count reconcile take no lock at all (pitfall #27). The fix is local, but it needs a two-session test against MariaDB that this pass did not write.
- **MED — Resuming an unscheduled check files a new one.** `MyChecklistsPage` submits it through `submitStandaloneCheck` instead of `PUT /checks/{id}/complete`, which the frontend service has no method for, so the old record stays incomplete.
- **LOW/MED — The board marks an overnight shift's end-of-shift check missed** after midnight, while My Checklists uses the shift's end time.
- **LOW/MED — The board's "last check" has no tiebreak** between two shifts on one date.
- **LOW — Other backend items:**
  - `run_post_shift_validation` counts drafts as done.
  - My check history bounds dates at UTC midnight.
  - The compliance report counts drafts as completed.
  - The failure email is sent before commit, so a failed commit has already emailed (pitfall #36 ordering).
  - Completion's count reconcile records no author.
- **LOW — Other frontend items:**
  - Reports and check-log loads can lose to a stale response.
  - The failures export ignores the item filter.
  - The stock-swap overlay is not a dialog (no role, focus trap or Escape).
  - The sweep's progress screens use the phone's date.
  - A photo-upload failure leaves the unscheduled draft behind.
  - A resumed check drops its seals and recorded replacement dates.

### Mechanical checks

- **Route gating:** 54 routes, all gated.
  - 22 need `inventory.check_manage`; the rest are combinations of view, submit and manage.
  - Four are scoped by sign-in alone, and are correct:
    - `my-checklists` and its history are the member's own;
    - `/log` narrows itself to the member without `check_view`;
    - the CSV sample is a static file.
  - `templates/{id}/changelog` is gated at the decorator.
- **Status filters:** no `== UserStatus.ACTIVE` gates.
- **Search:** every `LIKE` passes `escape=`.

### Completion gate (pass 6)

| Check                                                    | Result                                              |
| -------------------------------------------------------- | --------------------------------------------------- |
| equipment-check, shift task, PDF kit and readiness tests | ✅ **673 passed**, 1 skipped (optional `pywebpush`) |
| new tests                                                | ✅ 7 backend, 6 frontend; each seen to fail first   |
| `flake8` / `black` / `isort` (changed files)             | ✅ clean                                            |
| mypy ratchet                                             | ✅ 0 errors, matching the baseline                  |
| inventory frontend tests                                 | ✅ 2,015 passed (133 files)                         |
| `npm run typecheck` / `npm run lint`                     | ✅ 0 errors / 0 warnings                            |

One existing test's fixture changed:
`test_completion_repairs_legacy_timing_from_template` now gives its check no
apparatus, because completion now also updates the apparatus deficiency flag
(EC2-16), which that timing test is not about.

---

## Pass 5 (2026-10-14) — template and compartment edits answered a null NOT NULL column with a 500; the builder could send one (3 fixed, 1 dead schema removed)

Lens for this pass: the update-payload discipline CLAUDE.md #1 describes
(`exclude_unset`, `apply_updates`, an explicit `null` on a NOT NULL column),
driven through the **real handlers**, and then followed up the wire into the
builder that sends the payloads. Same lens as the B4/B5/B6 passes of this
rotation; none of them had looked at this module for it.

### EC2-6 — LOW/MED — `PUT /templates/{id}` and `PUT /compartments/{id}` returned 500 for a null NOT NULL column — ✅ FIXED

`EquipmentCheckTemplateUpdate` and `CheckTemplateCompartmentUpdate` type every
field `Optional`, the handlers dump with `exclude_unset`, and both service methods
(`update_template`, `update_compartment`) applied the dict with a bare
`for key, value in data.items(): setattr(...)`. A `null` for a NOT NULL column
(`name`, `check_timing`, `template_type`, `is_active`, `sort_order` on templates;
`name`, `sort_order`, `is_header`, `container_type`, `is_sealed` on compartments)
was written onto the row and rejected by the database at commit: an
`IntegrityError`, which no handler caught. The handlers already turn a
`ValueError` into a 400; the service just never raised one. The item update
(`update_item`) had been moved to `apply_updates` earlier, so it already behaved.

**Reproduced before fixing:** a new integration test drives the three update
endpoints over HTTP against the real schema and sends `null` for every NOT NULL
field the schema can name (derived from the schema and the model: 16 fields, plus
the item's `compartment_id` as its own case). On the unmodified service **10 of 21 failed, all
500s — 5 template and 5 compartment fields**; the 6 item fields and the 3
nullable controls already passed. Both loops now call `apply_updates`, so a
cleared NOT NULL column is a 400 naming the field. Nullable columns
(`description` on all three) still clear — the control half is in the same file,
so a guard that rejected every null would fail it.

The existing service unit test `test_mutation_advances_revision` broke on the
change: its compartment stand-in had no `name`, and the old loop had been silently
skipping the unknown attribute (`hasattr`), so that case never exercised a write.
`apply_updates` reports an unknown field instead of dropping it, so the stand-in
now has the `name` it is updated with.

### EC2-7 — LOW — the builder's Save could send `null` for two NOT NULL columns — ✅ FIXED

This is why EC2-6 was reachable and not only a direct-API-client problem.
`EquipmentCheckTemplateBuilder.handleSave` sent

- `container_type: comp.containerType || null` — a compartment whose storage type
  was set to **Custom…** with the label left blank, and
- `expiration_warning_days: numberOrNull(item.expirationWarningDays)` — an item
  whose warning-days box had been emptied by hand.

Both columns are NOT NULL with no cleared state. The component's own auto-save
path already said so in a comment (`name` and `expiration_warning_days` "stay
`|| undefined`") while the batch Save, whose comment claims to use "the same
coercions", did not. Result before this pass: the compartment PUT was a 500 and
the whole Save reported failure; after EC2-6 alone it would have been a 400 with
a message about a field the user never saw. Both now omit the key when blank (the
stored value stays), and the two update types in `types/equipmentCheck.ts` drop
`| null` for them so the compiler enforces it. A frontend test covers both and was
mutation-checked **per field** (reverting each line alone fails the test).

### EC2-8 — INFO — `LastSealRecord` (backend schema) had no caller — ✅ REMOVED

An AST scan of 260 definitions across the check service, readiness service,
shift-completion service, the endpoint file and its schema module found one
unreferenced name in `app/`: `schemas/equipment_check.LastSealRecord`. The
`/templates/{id}/last-seals` endpoint returns a bare dict it camel-cases by hand
(its own comment says there is no response schema), and
`tests/test_last_seals_response_shape.py` pins that real wire shape. The class was
referenced only by a test that exercised the class itself. Removed with that test.
My first removal failed collection because the scan covered `app/` and `scripts/`
but not `tests/`; the collection error is what found the importer, and it is why
the finding above says "no caller in `app/`" and not "no references".

### Stale record corrected — EC-7 and EC-11 are closed, not open

Passes 3 and 4 above list **EC-11** (compliance metrics hardcoded to 0) and
**EC-7 residual** (submit endpoints on bare `get_current_user`) as "still flagged".
Both were resolved on 2026-10-11 by the owner's decision, recorded in
`docs/KNOWN_LIMITATIONS.md` (the "Equipment-check: read endpoints bypass…" row,
✅ Resolved). Verified against the code: all 52 routes carry a permission
dependency except `/my-checklists`, `/my-checklists/history`, `/log`,
`/csv-sample` and the changelog; the first two are self-scoped, `/log` scopes by
permission in the handler (a caller without `inventory.check_view` sees only their
own checks), the changelog carries a route-level `inventory.check_manage`
dependency (my route parser read only the function signature and listed it as bare
until I read the decorator), and the CSV sample is a static file. The submit
routes gate on `inventory.check_submit`.

### Verified good ✅ (this pass)

- All three update handlers dump with `exclude_unset`; none uses `exclude_none`.
  `update_item` was already on `apply_updates`; `update_deployed_lot` documents and
  implements "omitted leaves alone, null clears" for the two clearable fields.
- Every route in `endpoints/equipment_check.py` carries a permission dependency or
  the self-scoping described above; no route was added or removed since pass 4, so
  no route registry changed.
- The module builds its frontend axios instance with the shared client; no
  `window.confirm` / `alert` / `prompt` in `modules/inventory`.

### Not read (scope, stated plainly)

The module is 2,141 lines of endpoints, 6,008 of service, 1,381 of schemas and
17,255 lines of `EquipmentCheck*.tsx` pages and their tests in the frontend. This pass read the
route inventory, every update path in the service, the builder's save and
auto-save payloads, and the submit/seal paths only by their permission gates and
by what the existing tests pin. It did **not** read check submission or
auto-fail logic, the readiness/compliance service, the check form
(`EquipmentCheckForm.tsx`), photo upload, the supply and lot-swap flows, or the
PDF/CSV exports. A clean result says nothing about those.

### Completion gate (pass 5)

| Check                                                                                    | Result                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/`                                                                     | ✅ exit 0, no output                                                                                                                                                                                                                                    |
| `black --check app/ tests/`                                                              | ✅ 1698 files unchanged                                                                                                                                                                                                                                 |
| `isort --check-only` (changed files)                                                     | ✅ clean                                                                                                                                                                                                                                                |
| `npm run typecheck`                                                                      | ✅ exit 0 (after narrowing the two update types)                                                                                                                                                                                                        |
| `eslint` (3 changed frontend files)                                                      | ✅ no output                                                                                                                                                                                                                                            |
| new backend file, mutation-checked                                                       | ✅ 21 pass with the fix; **10 fail with the service unmodified** (5 template + 5 compartment, all 500)                                                                                                                                                  |
| marker routing                                                                           | ✅ `-m "not integration and not slow and not docker"` selects 0 of 21; `-m integration` selects 21                                                                                                                                                      |
| new frontend test, mutation-checked                                                      | ✅ passes; fails with the compartment line reverted, and (separately) with the item line reverted                                                                                                                                                       |
| backend tests (equipment, shift completion, readiness, NFC, print documents, last-seals) | ✅ **1034 passed, 1 skipped** (optional `pywebpush`). A first run showed 12 finance errors (`Unknown column 'charge_access'`): my local schema predated `main`'s newest migration; rebuilt with `alembic upgrade head` + `repair_schema.py`, then clean |
| frontend `src/modules/inventory`                                                         | ✅ 113 files, **1661 passed**                                                                                                                                                                                                                           |
| `check_route_permissions.py --strict`                                                    | ✅ 0 errors, 0 warnings (no route added or removed)                                                                                                                                                                                                     |

---

## Pass 4 (2026-08-09) — invariants re-verified; no code change

Pass 3 closed the substantive items (EC2-4 read-leak, EC2-3 write-side FK
validation, the three latent-500 endpoints, EC2-5 E712). Pass 4 confirmed the
landed state holds:

- **EC2-4 read-leak fix intact** — the `item_names` lookup still filters
  `InventoryItem.organization_id == organization_id` (service ~1361), so a foreign
  `inventory_item_id` resolves to no name.
- **EC2-3 write-side FK validation intact** — `_validate_item_fks`
  (`inventory_item_id` + `equipment_id` via `is_in_org`/`assert_in_org`) is present
  (8 FK-validation refs), and `_get_compartment` gates `parent_compartment_id`.
- **E712-free** — 0 `# noqa: E712` in both `equipment_check_service.py` and
  `shift_completion_service.py`.

Open items unchanged: **EC-11** (compliance-cadence model — a feature) and **EC-7
residual** (whether submit endpoints should require `equipment_check.submit` — an
owner intra-org permission call). Neither is a defect.

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a · `test_equipment_check_service.py` **12 passed** (DB-free).

---

## Pass 3 (2026-08-09) — a read-leak pass 2 misclassified; EC2-3 closed

Re-verifying EC2-3 (which pass 2 called "integrity-only, not projected by name")
found that one of its FKs **is** projected by name — an actual cross-tenant read
leak, not a dangling reference. Fixed that plus the write-side sweep.

### EC2-4 — MED — Foreign `inventory_item_id` leaks the item name into the checklist — ✅ FIXED

**What pass 2 missed:** `get_my_checklists` resolves each item's `inventory_item_id`
to an `inventory_item_name` in the response (service ~1337). The adjacent
`apparatus_names` lookup filters `organization_id`, but the **`item_names`
(InventoryItem) lookup did not** — and `inventory_item_id` is a client-supplied FK
that `add_item`/`update_item` store **raw** through their generic constructors/setattr
loops (only `compartment_id` was validated, per EC2-2). So a manager who sets an
item's `inventory_item_id` to another org's inventory item causes that org's item
**name** to render in the checklist every member on the shift sees — the EC2-1 shape,
which pass 2 had ruled out for this FK.

**Fix (two layers, mirroring EC2-1):**

1. _The leak:_ the `item_names` lookup now filters
   `InventoryItem.organization_id == organization_id` — a foreign id resolves to no
   name. This is the definitive guard regardless of how a bad id was stored.
2. _Write side (EC2-3, now closed):_ a new `_validate_item_fks` validates
   `inventory_item_id` **and** `equipment_id` in-org (via `is_in_org`) on `add_item`,
   `update_item`, and `add_compartment`'s nested-item path; `parent_compartment_id`
   is validated via the org-scoped `_get_compartment` on `add_compartment` /
   `update_compartment`.

**Latent-500 corrected along the way:** the `add_compartment`, `update_compartment`,
and `add_item` **endpoints had no `ValueError` handling** (only `update_item` did), so
the new guards — and any pre-existing service `ValueError` — would have surfaced as
500s. All three gained the module-standard `except ValueError → 400 + safe_error_detail`
(the same latent-500 class pass 2 fixed on `update_template`). **6 tests added**
(`TestItemFkValidation`, `TestCompartmentParentValidation`); the module's existing
equipment-check service tests still pass.

### EC2-5 — NIT — 2 `== True  # noqa: E712` in shift_completion swept — ✅ FIXED

`shift_completion_service.py` carried 2 boolean-column E712 suppressions
(`User.is_active`, `SkillEvaluation.active`); converted to `.is_(True)`. The main
`equipment_check_service.py` was already E712-free.

### Still flagged (unchanged)

- **EC-11** — compliance metrics (`checks_expected`/`overdue_count`) hardcoded to 0;
  needs an expected-check-cadence model (feature).
- **EC-7 residual** — the submit endpoints keep bare `get_current_user` (each
  org-scopes its target); whether writes should require `equipment_check.submit` is
  the owner's intra-org permission call.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit` 0
(no frontend change) · eslint unaffected · `test_equipment_check_service.py`
**12 passed** (6 + 6 new) + sibling equipment tests 18 passed (all DB-free; the
shift_completion `db_session` errors are the known no-MySQL fixture failures).

---

## Pass 2 (2026-08-06)

Re-verified pass 1 (EC-8 by-id reads, EC-1…EC-10 all intact; EC-11 still a
flagged feature). Then applied the B2/B4 update-bypass lens to the template CRUD
— the create/clone paths validate their apparatus in-org, so the question was
whether the **update** paths, which share one generic `setattr` loop, do too.
They did not, in two different ways.

### EC2-1 — MED — `update_template` re-parents to a foreign apparatus → apparatus-name leak — ✅ FIXED

`create_template`/`clone_template` validate the apparatus is in-org, but
`update_template` applied `EquipmentCheckTemplateUpdate` (which **exposes
`apparatus_id`**) through a `setattr` loop guarded only by `PROTECTED_FIELDS`
(`{id, organization_id, created_at, updated_at, created_by}` — **not**
`apparatus_id`). So `PUT /templates/{id}` with a foreign `apparatus_id` stored it,
and the checklist/supply listings (`get_my_checklists`, `get_supply_overview`)
resolve `apparatus_id` to an apparatus **name** via a lookup that had **no org
filter** — so the foreign org's apparatus name read back. The AP2-1 shape.

**Fixed both layers:** `update_template` validates a reassigned `apparatus_id`
via the shared `is_in_org` (None clears it — a generic template); and both
`apparatus_name` lookups now filter `Apparatus.organization_id == organization_id`
(defense-in-depth, so no stray foreign id ever resolves a name). The
`update_template` **endpoint had no `ValueError` handling** — the guard would have
surfaced as a 500 — so it (and `update_item`) gained the module's standard
`except ValueError → 400 + safe_error_detail`, matching `create_template`/
`clone_template`. (Same latent-500 class pass 1 found on MM-1.)

### EC2-2 — MED — `update_item` re-parents an item into another org's checklist (cross-org write) — ✅ FIXED

`CheckTemplateItemUpdate` exposes `compartment_id`, and `update_item` ran it
through the same unguarded `setattr` loop. A check item has **no
`organization_id` of its own** — it is org-scoped only via
`compartment → template`. So setting `compartment_id` to a **foreign** org's
compartment doesn't dangle: it **transfers the item out of the caller's org and
into the target org's checklist**, carrying the caller's `name`/`description`/
`serial_number`. That is a cross-tenant _write_ (checklist tampering), a step
beyond EC2-1's read leak. **Fixed:** `update_item` validates a reassigned
`compartment_id` via the org-scoped `_get_compartment` before re-parenting.

### EC2-3 — LOW — Remaining dangling FKs on the same setattr loop — ✅ FIXED (found stale 2026-11-25, security-review pass 17)

The other client FKs reachable through the item/compartment update loops —
`inventory_item_id` and `equipment_id` on items, `parent_compartment_id` on
compartments — were **not** validated either, but they were integrity-only: none
moved the row's org membership (unlike `compartment_id`) and none was projected by
name into a response (the responses carry scalar ids). Same dangling-FK class as
AP2-2 / INV-4-remainder.

**Fixed** by commit `f37e67603` (merged 2026-11-11, outside both this rotation and
the security-review rotation — this entry had simply never been revisited since).
`EquipmentCheckService._validate_item_fks` now rejects an out-of-org
`inventory_item_id`/`equipment_id` via `is_in_org`, with an explicit `EC2-3 / EC2-4`
comment citing this finding, and `_validate_compartment_parent` now requires a
reassigned `parent_compartment_id` to resolve org-scoped (`_get_compartment`) **and**
share the same `template_id` — tighter than this finding asked for. Re-verified by
reading both helpers and their three call sites directly (not taken on the commit
message's word) during the security review's Feature 14 pass 17
(`docs/security-review/EC-14-equipment-check-shifts.md`).

### EC-7 residual (submit endpoints on bare auth) — unchanged

`submit_check` / `submit_standalone_check` / `complete_incomplete_check` still
gate on `get_current_user` (any member), not `equipment_check.submit`. Re-confirmed
each org-scopes its target (shift/template/apparatus), so this is an **intra-org
permission-granularity** decision, not a cross-tenant hole — left as the owner call
pass 1 recorded, deliberately not reopened.

---

## Pass 1 (2026-08-06)

**Prefix:** `EC2` · **Iteration:** B7 · **Reviewed:** 2026-08-06

**Backend:** `endpoints/equipment_check.py` (34), `endpoints/shift_completion.py`
(21), `services/equipment_check_service.py`, `shift_completion_service.py`,
`equipment_check_pdf.py`
**Prior audit:** `docs/module-audit/equipment-check.md` — the heaviest audit
iteration (EC-1…EC-5 real cross-tenant writes, all fixed). EC-8 (unscoped
by-id changelog reads) and EC-11 (compliance metrics stubbed) left open.

---

## Scope

Tier B: the two open findings. The security pass had already found and fixed the
genuine cross-tenant writes (EC-1/EC-2 apparatus-deficiency and template-item
write-back, EC-3 viewer-writable swap, EC-4 clone XC-3) — re-verified those are
intact, worked the residual.

## Findings

### EC-8 — LOW — Unscoped by-id reads for changelog metadata — ✅ FIXED (the two real cases)

The prior audit listed four endpoints (`delete_compartment`, `delete_item`,
`add_item`, `update_item`) that read a row by id with no org filter to build
changelog text. Working through them, they split into two kinds:

- **Read-before-validate** (`delete_compartment`, `delete_item`): the raw
  `select(...).where(id == x)` ran _before_ the org-scoped mutation. I verified
  this was already harmless — the changelog is written only after
  `if not deleted: raise 404`, so a foreign id's transient read is always
  discarded — but org-scoped the reads anyway, reusing the service's own
  `_get_compartment` / `_get_item` getters (template-join, org-filtered). Now a
  foreign id never loads at all.
- **Read-after-validate** (`add_item`, `update_item`): these read the
  compartment's `template_id` _after_ an org-scoped `service.add_item` /
  `update_item` succeeded, so the id is already proven in-org. Not an EC-8
  exposure — left as-is, noted here so the distinction is on record rather than
  re-investigated.

With the two genuine cases closed, **every by-id read in this module is now
org-scoped** — no exceptions for the next reader to reason about, which is the
value of closing an explicitly-harmless finding.

### EC-11 — LOW — Compliance metrics hardcoded — 🚩 FLAGGED (feature, unchanged)

`get_compliance_report` still returns `checks_expected = 0` and
`overdue_count = 0`. This is unchanged and correctly deferred: computing them
needs an **expected-check-cadence model** (how often each apparatus is supposed
to be checked) that doesn't exist in the schema. It is an incomplete feature, not
a defect — a real design task (a per-apparatus/per-template cadence field + a
scheduler comparison), not a review-time fix.

## Verified good ✅ (re-confirmed)

- The EC-1…EC-5 fixes are intact: `_update_apparatus_deficiency` and
  `_load_template_items_map` are org-scoped, `swap_item_lot` is
  permission-gated, `clone_template` org-resolves its target apparatus.
- EC-6 (trainee_id org-validated when shift absent), EC-7 (read endpoints now
  `equipment_check.view OR .submit`), EC-9 (`get_report` org-filtered), EC-10
  (completion path re-applies the auto-fail rule) all remain fixed.
- 55/55 endpoints authenticated.

## Duplication

None introduced. Reusing `_get_compartment`/`_get_item` in the endpoints
_removed_ two inline raw-select duplications of logic the service already owned.

## Dead code

None; no TODO/FIXME.

## Documentation

`docs/module-audit/equipment-check.md`: EC-8 now resolved (the two real cases);
EC-11 stands as a flagged feature.

## Future development

1. **Expected-check-cadence model** (EC-11) — the one substantive open item in
   this module. A per-template or per-apparatus "expected every N days" field
   would let `get_compliance_report` compute real `checks_expected` /
   `overdue_count` instead of zeros. This is also what the A3 finding about
   task-run observability would consume.
2. **A submit-permission gate on the write endpoints** (noted in EC-7's
   resolution as a separate deliberate decision) — the submit endpoints keep
   bare authentication; whether writes should require `equipment_check.submit`
   is an owner call.

## Completion gate

| Check                | Result                                                                         |
| -------------------- | ------------------------------------------------------------------------------ |
| `tsc --noEmit`       | ✅ 0 errors (no frontend change)                                               |
| `flake8 app/ tests/` | ✅ 0 violations                                                                |
| `black --check`      | ✅ 503 files unchanged                                                         |
| `eslint`             | ✅ clean                                                                       |
| backend tests        | ✅ **2517 passed, 0 failed**. 648 errors, all `db_session` fixture (no MySQL). |

</content>
