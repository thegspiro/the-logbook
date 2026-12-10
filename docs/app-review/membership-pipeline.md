# Application Review — Membership Pipeline (Tier B)

**Prefix:** `MP2` · **Iteration:** B9 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-06 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-15 (pass 5), 2026-11-26 (pass 6), 2026-11-30 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

---

## Pass 9 (2026-12-10) — the delta, pass 8's open list and every route: 4 fixed, 0 flagged

**Backend:** `services/recruitment_pause_service.py`
**Frontend:** `modules/prospective-members/` (`RecruitmentPauseSection`,
`ApplicantActionPanels`, `ApplicantDetailDialog`, `ProspectiveMembersPage`,
`MyApplicantsPage`, `PipelineBuilder`, `StageConfigModal` and
`stage-config/FormSubmissionConfig`, a new `hooks/useApplicantStagePosition`)

### Scope

Little had changed since pass 8 (merge `8a88ae7bf`). This pass read:

- the delta in the endpoints, the service, the public form route and the
  module's frontend: HEIC accepted for applicant documents, a dead helper
  removed, a closed pipeline now refusing a honeypot submission as it refuses a
  person's, and a long document name wrapping in the election package;
- `b248e33e1`, which sends the day-before medical-screening reminder to
  applicants;
- `74dbb5fe3` (HEIC to JPEG), where it reaches applicant uploads.

It then took up all four items on pass 8's open list, re-checked MP2-46 to
MP2-48, and checked the gate and organization scoping of every route. Each fix
has a test that was seen to fail on the unfixed code: the tests were written
first and run red before the fix went in.

### Fixed — backend

#### MP2-49 — LOW — A pause past its re-open time could not be edited — ✅ FIXED

The settings screen sends the stored re-open date back with every save. Once
that time had passed, and until the hourly task re-opened the pipeline (up to
an hour), `pause()` refused every save with "The re-opening date must be in the
future", so the message and mode could not be changed. A past date is now
accepted when the pipeline is paused and the date is the one already stored,
compared to the minute because the date box has no seconds. The stored value
is kept. Any other past date is still refused, and so is a past date for a
pipeline that has already re-opened. The check moved below the pipeline lock,
so it reads the stored date that the lock holds. Tests:
`test_recruitment_pause.py` → `test_a_passed_reopening_date_kept_unchanged_can_be_saved`,
`test_a_different_passed_reopening_date_is_still_refused`.

### Fixed — frontend

#### MP2-49 (banner) — The pause banner named a re-open time already past

Once the time had passed, the banner still said "It re-opens automatically
on", followed by a time already gone. It now says the pipeline was due to re-open then and re-opens at
the next hourly check. Whether the date has passed is worked out when the
status arrives, not during render. Test: `RecruitmentPauseSection.test.tsx` →
"says a re-opening date that has passed is due, not upcoming". The suite's
`paused` fixture date moved from 2026-03-01 to 2099-03-01: that date was in
the past, so the fixture was testing the case this fix changes rather than an
upcoming re-open.

#### MP2-50 — LOW-MED — Convert and Back were judged against the board's pipeline — ✅ FIXED

On the pipeline page, the drawer's first and last stage came from the board's
pipeline. An applicant from another pipeline can be shown there: "Open existing
applicant" on a duplicate email opens one in any pipeline, and the drawer stays
open across a pipeline switch. For that applicant, their convert stage was not
found in the board's stages. The drawer then offered Advance, which converts
on the defaults or moves the applicant past the Convert dialog (the MP2-26
problem), and it offered Back on their first stage. My Applicants had a
smaller form of the same bug: until the opened applicant's pipeline loaded,
and for good if the load failed, it judged them against the previous
applicant's stages, or against none.

A new `useApplicantStagePosition` hook uses the board's pipeline only when it
is the applicant's own. Otherwise it loads the applicant's pipeline, and it
ignores a pipeline loaded for an applicant shown earlier. Until the position
is known, `stagesKnown` is false and the action panel offers no Back, Skip,
Advance or Convert, with a line saying why. Withdraw, Hold and Reject stay.
Both pages use the hook. Tests: `ProspectiveMembersPage.test.tsx` → "offers
Convert on the convert stage of the applicant's pipeline, not the board's" and
"offers no stage move while the applicant's pipeline is unknown";
`MyApplicantsPage.test.tsx` → "offers no stage move until the shown
applicant's own pipeline has loaded"; `ApplicantActionPanels.test.tsx` →
"offers no stage move".

#### MP2-51 — LOW — A stage save overwrote a pipeline refresh that arrived during it — ✅ FIXED

`handleAddStage` built the new list from the stages captured when Save was
pressed. If the pipeline prop was refreshed during the request, the refresh was
overwritten, and `onPipelineUpdated` told the page that a stage it had just
learned of was gone. Add, edit and delete now build from the latest stages and
pipeline, held in refs, and an add does not duplicate a stage the refresh
already carries. Test: `PipelineBuilder.test.tsx` → "adds the new stage to the
stages shown when the save returns".

#### MP2-52 — LOW — The stage editor showed a check for a form no longer chosen — ✅ FIXED

Each form pick, and each stage opened, started a field check with no stale
guard. A slow answer for the form chosen first replaced the answer for the form
chosen after it, or ended the "Checking…" state early. One `checkForm` in
`StageConfigModal` now carries a request counter, and both callers (the stage
reset and `FormSubmissionConfig`'s picker) go through it. Tests:
`StageConfigModal.formCheck.test.tsx` (two).

### Flagged — owner decisions

None new. MP2-46, MP2-47 and MP2-48 stay flagged, and were re-checked against
the code:

- **MP2-46:** `release_recruitment_hold` still commits the release, and only
  then does `release_held_applicants` call `start_held_application`. The
  hourly task still selects on `recruitment_hold IS NOT NULL` only, so a failed
  start is not retried.
- **MP2-47:** the signed-in `POST /forms/{id}/submit` still has no pause
  pre-check, and the integration still logs and swallows the refusal from
  `create_prospect`. The public route's check is still an unlocked read, so a
  submission racing a "closed" commit is answered "Thank you" with no
  applicant.
- **MP2-48:** `pause()` still re-pauses an open pipeline with no
  `expect_paused` guard. MP2-49 does not widen this: a past date sent to a
  pipeline that has re-opened is still refused.

### Open (LOW, not fixed)

- `GET /validate-form/{form_id}` requires `prospective_members.manage`, while
  adding or editing a form stage also accepts `members.manage`. An officer
  holding only `members.manage` can save a form stage, but its field check
  answers 403, and the editor shows no result. Not fixed because it means
  widening a permission gate.

### Verified correct

- **Screening reminder to applicants (`b248e33e1`):** applicants are chosen
  through `ScreeningRecord.prospect_id`, and only for a record with no
  `user_id`. Both the records and the applicants are filtered on
  `organization_id`. Only `OPEN_PROSPECT_STATUSES` (active, on hold, approved)
  are reminded, so withdrawn, rejected, inactive and transferred applicants are
  skipped, and a test covers withdrawn and rejected. An applicant on hold,
  including one held by a recruitment pause or frozen in a paused pipeline, is
  reminded. That is consistent: their appointment still stands, and their
  private physicals link, which uses the same set, still opens. A pause does
  not cancel screenings. Safe to run twice (pitfall #36): the run claims
  `(screening_record_id, scheduled_date)`, which is unique, in a savepoint
  before sending. A failed send releases the claim, and a crash after a send
  repeats it at most once (at-least-once, stated in the module docstring).
  The applicant's email is sent with no `db`, so no plaintext copy is kept.
- **HEIC for applicant documents (`74dbb5fe3`):** the upload goes through
  `store_upload(..., drop_photo_metadata=True)`. A HEIC is malware-scanned,
  converted to a metadata-free JPEG within the 50 MB limit and stored as
  `image/jpeg` named `.jpg`, under the rules less HEIC. The frontend's
  `accept` list matches the backend rules.
- **Closed-mode honeypot (`forms.py`):** a bot is now refused with the same
  409 as a person in closed mode, and its fake success in other modes uses the
  form's real name and message.
- **Every route** in `endpoints/membership_pipeline.py` (67) has an auth
  dependency:
  - `require_permission`, `require_view_all`, `require_pipeline_reader` or
    `require_prospect_access`;
  - `require_interview_access` for interview edits;
  - `approve_step`, `my-sign-offs` and `my-applicants` take
    `get_current_user` and authorize in the service, by the signer's role or
    their own assignments.

  Each service call passes the caller's organization. Each by-id read resolves
  through an organization-scoped prospect, pipeline or interview, or filters
  `organization_id` itself. This covers documents, links, assignments,
  follow-up requests, interviews and packages. The interview dependency loads
  the interview by id alone, but the service fetch that follows is
  organization-scoped.

- **Client-supplied foreign keys (14c)** are checked against the prospect's own
  pipeline or the organization before they are stored:
  - `step_id` on complete, approve, document, interview, election package and
    follow-up send;
  - `assign_stage`'s stage; `reorder_steps` ids;
  - `event_id` and `election_id`; the package `pipeline_id`;
  - `referred_by` and `target_role_id`; transfer `role_ids`;
  - the assignment `user_id`; a stage's `form_id` and `email_template_id`.
- **Public application paths:** `POST /public/forms/{slug}/submit` is
  rate-limited and CAPTCHA-gated, and refuses a signed-in user from another
  organization. The pipeline is resolved within the form's organization.
  Guest check-in creates applicants in the event's organization and catches a
  pause refusal.

### Completion gate

- Backend:
  - `flake8`, `black`, `isort` and `mypy` on the changed files: clean.
  - `test_recruitment_pause.py`: 54 passed.
  - The pipeline, prospect, event-link, recruitment and screening-reminder
    tests (`pytest -k` on those words): 1,161 passed, 1 skipped (`py_vapid`).
    The first run had 6 failures in training-pipeline tests the filter also
    matches, all `Unknown column 'escalate_after_days'`. That was a stale
    test schema from a merge made today, not a regression; they passed after
    `scripts/repair_schema.py` was run against `intranet_test`.
  - Marker routing (#30b): the unit filter collects none of the pause tests,
    which are all `integration`.
- Frontend:
  - Clean: `npm run typecheck`, `npm run typecheck:tests`, `eslint` over all
    of `src` with no warnings allowed, and `prettier --check` on the changed
    files.
  - `vitest` on `modules/prospective-members` and `pages`: 5,056 passed. With
    the fixes not yet in, all 8 new frontend tests failed, and so did the
    first new backend test. The second backend test pins the refusal that
    stays, so it passes either way.
  - `npm run build` and `check-initial-bundle.mjs`: clean.

---

## Pass 8 (2026-12-05) — the recruitment pause, and pass 7's open list: 12 fixed, 3 flagged

**Backend:** `services/membership_pipeline_service.py`, `services/recruitment_pause_service.py`
**Frontend:** `modules/prospective-members/` (store, `RecruitmentPauseSection`,
`PipelineTable`, `ApplicantDetailDialog` and its sections,
`PipelineSettingsPage`)

### Scope

Since pass 7, `16bf7887f` added pausing and re-opening recruitment per
pipeline: about 4,000 lines across a service, three endpoints, a scheduled
task, two email templates, the public form and a settings section. This pass
read all of it, and re-checked every item pass 7 left open. Each fix has a
test that was seen to fail on the unfixed code; the test commits come before
their fixes.

### Fixed — backend

#### MP2-34 — MED — Two event links racing answered 500 — ✅ FIXED

`link_event` checked for a duplicate, then added and committed with no
savepoint. A double-click, or two coordinators linking the same event, hit
`idx_prospect_event_link_unique` and answered 500. The insert now runs in
`begin_nested()`. A duplicate answers 400 "This event is already linked to the
applicant", and any other integrity error still raises. `_auto_link_event_for_step`
does the same and returns False, so a link racing a kiosk check-in no longer
fails the advance it rides on. Tests: `test_pipeline_link_release_convert.py`.

#### MP2-35 — LOW — A release kept releasing after the pipeline was paused again — ✅ FIXED

`release_held_applicants` checked the pause once, at the start. An officer who
paused again while the release was running saw the remaining applicants
released, emailed "we've re-opened" and started into a paused pipeline.
`release_recruitment_hold` now re-reads the pause with a shared lock and leaves
the applicant held if the pipeline is paused, or if the applicant has moved to
another pipeline. It takes the pipeline lock before the prospect's, the order
`pause()` uses, so the two cannot deadlock.

#### MP2-36 — LOW — An application could miss a pause committed after its first read — ✅ FIXED

`create_prospect` read the pause flag with a plain SELECT. Under REPEATABLE READ
that answers from the transaction's snapshot (pitfall #27), so an application
could enter a pipeline whose pause, and freeze, had just committed.
`paused_pipeline(lock=True)` makes it a shared locking read. The public form's
display check stays unlocked, because it does not act on the answer.

#### MP2-37 — LOW-MED — A manually converted applicant kept an in-progress final stage — ✅ FIXED

`_do_transfer` worked out the stage being completed but never recorded it, so
the converted record, its history and per-stage reports showed the convert
stage IN_PROGRESS. A manual Convert now marks that stage COMPLETED, with the
converting user and the transfer time, creating the row as `complete_step`
does. A completed or skipped row is left alone, and the automatic path is
unchanged, because `complete_step` records it there.

#### MP2-38 — MED — A held application resumed through the generic update was never started — ✅ FIXED

`PUT /prospects/{id}` with `status: "active"` cleared a "new" recruitment hold
but never called `_start_if_taken_off_pause_hold`. `set_prospect_status` does
call it. The applicant sat on the form stage with their answers stored and no
stage email. `update_prospect` now calls the same helper when it writes a
status.

### Fixed — frontend

#### MP2-39 — MED — A pause answer for the pipeline just left was shown under the next — ✅ FIXED

The pause section is reused across pipelines, and the pipeline list stays
clickable while a pause runs. Pausing A and then picking B showed A's banner,
counts and settings under B, and left B busy. A Save then sent A's settings to
B. A late answer for a pipeline no longer shown is now dropped, and a pipeline
change clears `busy`.

#### MP2-40 — LOW — The table advanced an applicant on the convert stage — ✅ FIXED

This is the problem MP2-26 fixed on the board. For an applicant on the convert
stage, the table now offers Convert to Member, which opens their record. The
row's action button also gains an accessible name and `aria-expanded`.

#### MP2-41 — MED — The drawer showed a stale applicant, and reopened when closed — ✅ FIXED

`fetchApplicant` had no stale guard and opened the drawer on every call,
including the re-read after each action. A slow answer for the applicant just
left replaced the one opened next, and a re-read landing after the drawer
closed reopened it. `fetchApplicant` now carries a request token. Re-reads go
through a new `refreshApplicant`, which never opens the drawer and applies only
while the drawer still shows that applicant. Tests: `store/applicantDetail.test.ts`.

#### MP2-42 — MED — The activity log showed the previous applicant's entries — ✅ FIXED

A late answer for applicant A landed after the reset. Because the log was then
not empty, opening B's log never fetched and showed A's. It now loads in a
cancelled effect keyed on the applicant. The refresh-on-open effect fires on
the closed-to-open change only, which removes its `exhaustive-deps`
suppression.

#### MP2-43 — LOW — Documents and linked events could show the previous applicant's — ✅ FIXED

Both sections now ignore a late answer for an applicant no longer shown.

#### MP2-44 — LOW — A settings toggle discarded unsaved edits — ✅ FIXED

Each toggle saves and hands back the server's pipeline, and the page re-seeded
its name, description and inactivity form from it, discarding an unsaved
change. The form now seeds only when another pipeline is picked. Stage counts
still refresh on every change.

#### MP2-45 — LOW — A failed pipeline load read "No pipelines yet" — ✅ FIXED

It now shows `LoadFailedNotice` with Try again.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **MP2-46 — MED —** A held new application is released, committed, and only
  then started. If the start fails, the applicant is left active on the form
  stage, and nothing retries it, because the hourly task looks only for holds.
  The re-open release and the manual resume both have this gap.
- **MP2-47 — LOW —** Closed mode and the form's application path disagree:
  - An application form submitted while signed in has no pre-check, so in
    closed mode the submission is stored with no applicant and an error log.
  - A visitor who passes the public check just as "closed" commits is told
    "Thank you" with no applicant created.
- **MP2-48 — LOW —** Saving on a pause screen that has gone stale pauses
  recruitment again, with no confirmation, after another officer re-opened it.
  It also re-freezes the released applicants. A guard needs an API addition
  (an `expect_paused` flag answered with 409).

### Open (LOW, not fixed this pass)

- Once the re-open time passes, Save Pause Settings is refused ("must be in
  the future") until the hourly task re-opens the pipeline. Meanwhile the
  banner names a time already past.
- Convert and Back are judged against the board's pipeline for an applicant
  shown from another pipeline (from pass 7).
- `handleAddStage` builds from the stages captured at call time (from pass 7).
- The stage editor's form check has no stale guard (from pass 7).

### Verified correct

- **Pause endpoints:** gated on `members.manage`/`prospective_members.manage`,
  fetch the pipeline by id and organization, and write audit events.
- **Pause and re-open:** both lock the pipeline. The freeze uses a locking read
  and commits with the pause. Templates are refused.
- **Releases:** safe to run twice. They lock the prospect, commit before the
  email, and handle a duplicate-email `IntegrityError` in a savepoint.
- **Scheduled task:** runs per organization, catches failures per applicant,
  and emails applicants only, through templates that can be switched off.
- **Re-open dates:** stored as UTC, entered with `localToUTC`, and shown in the
  department's time zone.
- **Public form:**
  - Closed mode refuses with 409 before storing anything.
  - Hold mode holds on the server.
  - The page shows the department's message, cleaned.
- **Migration:** server defaults on NOT NULL columns, guarded steps, and a
  nullable SET NULL foreign key.
- **Casing:** snake_case on both sides; `schemas/membership_pipeline.py` has no
  alias generator.

### Completion gate

- Backend:
  - `flake8`, `black`, `isort` and `mypy` on the changed files: clean.
  - The new tests with `test_recruitment_pause`, the pause migration test and
    `test_capacity_locking`: 126 passed.
  - `pytest -k "pipeline or prospect or event_link"`: 986 passed, 1 skipped
    (`py_vapid`).
  - Marker routing (#30b): the unit filter collects only the two lock tests.
- Frontend:
  - `npm run typecheck`, `npm run typecheck:tests` and
    `eslint --max-warnings 0`: clean.
  - `vitest` on `modules/prospective-members` and `pages`: 4,899 passed. With
    the fixes removed, the 12 new tests failed.
  - `npm run build` and `check-initial-bundle.mjs`: clean.

---

## Pass 7 (2026-11-30) — enrollment, event links, the builder and the drawer: 6 fixed, 4 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the event-link code;
- `_auto_enroll_probationary`;
- the kanban and stats queries;
- the follow-up form service;
- the stage-config editor, the pipeline builder and the conversion modal.

It also confirmed every item on pass 6's open list. Both reads were delegated,
and every finding was re-checked against the code before it was recorded.
Each fix has a test that was red on the unfixed code.

### Fixed

#### MP2-24 — MED — Escape and the header X closed the Convert dialog mid-conversion — ✅ FIXED

The panel's own Escape guard was bypassed by `useDialog`'s document listener,
and the X was never disabled. A coordinator who pressed Escape during a slow
conversion, such as a Google account being created, never saw the result
panel. That panel says whether the welcome email went and whether to retry
from the member's profile. Both are now held while converting. Test:
`ConversionModal.test.tsx` → "does not close on Escape or the close button".

#### MP2-26 — MED — A drag past a mid-pipeline convert stage skipped the Convert dialog — ✅ FIXED

Dragging an applicant forward off a convert stage had one of two results:

- with auto-transfer on, it converted them on the pipeline's defaults, skipping
  the dialog's class, status and password choices;
- with it off, it moved them past the only stage that offers Convert.

The board now refuses the drag and says to open the applicant to convert.
Test: `PipelineKanban.test.tsx` → "sends an applicant on the convert stage to
the drawer to convert".

#### MP2-27 — MED — A refused stage save threw away the whole stage form — ✅ FIXED

The stage editor called `onSave` and closed without waiting. A 400 or 422
toasted and the long email-stage config typed into it was gone. `onSave` now
resolves whether the stage saved, and the editor closes only on success.

Tests:

- `PipelineBuilder.test.tsx` → "keeps the stage dialog and what was typed when
  the save is refused".
- `StageConfigModal.test.tsx`'s mocks now resolve `true`, matching the new
  contract; that file's double-click guard test is unchanged.

#### MP2-28 — LOW — A signing or booking webhook refused by a stage gate answered 500 — ✅ FIXED

The gate's `ValueError` escaped to the Documenso and Cal.com webhooks, so the
provider retried a delivery that is refused every time, and no audit row was
written. The shared helper now treats a refusal as not advanced, logs the
prospect and stage ids, and moves on. Test:
`test_integrations_webhook_advance.py` → `test_a_stage_gate_refusal_is_not_advanced_rather_than_raised`.

#### MP2-29 — LOW — The auto-transfer refusal log named the matched member — ✅ FIXED

The log line spliced in the transfer's message, which carries the member's
name and email; the endpoint redacts the same message on purpose. It now logs
the prospect id and the matched user id (pitfall #33). Test:
`test_membership_pipeline_service.py::TestAutoTransferRefusalLog`.

#### MP2-25 — LOW — The membership-type buttons ignored access — ✅ FIXED

A read-only viewer pressed one and got a 403 toast; the server needs work
access. The buttons are now disabled without it. Tests:
`ApplicantDetailDialog.access.test.tsx` → "does not let an interviewer change
the membership type", with a control for a case manager.

### Flagged — owner decisions and escalations (`KNOWN_LIMITATIONS.md`)

- **MP2-30 — MED-HIGH, escalated —** Automatic probationary enrollment builds
  the enrollment row by hand. It skips the requirement progress rows, the
  starting phase and the dates a normal enrollment sets, so a converted
  member's enrollment can never finish a phase. The fix shares
  `enroll_member`'s row building without its commit, which is a cross-module
  change beyond a review fix.
- **MP2-31 —** The delete-stage warning counts active applicants only, while
  the delete moves on-hold ones too.
- **MP2-32 —** A required stage added ahead of existing applicants blocks
  their conversion.
- **MP2-33 —** Viewing the status page resets the inactivity clock.

### Open (not fixed this pass)

- **MED:** `fetchApplicant` has no stale guard, and every refetch reopens the
  drawer.
- **MED:** the activity log, linked events and documents in the drawer race
  when switching applicants. The documents race can tick one applicant's
  requirement with another's document.
- **MED:** Convert and Back are judged against the board's pipeline for an
  applicant from another pipeline.
- The table's Advance has the convert-stage problem MP2-26 fixed on the board.
- Settings toggles re-seed the inactivity form.
- A pipeline load failure reads "No pipelines yet".
- `handleAddStage` builds from stale stages.
- The stage editor's form check has no stale guard.
- Two event links racing answer 500 (no `IntegrityError` handling).
- A manually converted applicant keeps an in-progress final stage.
- `ApplicantDetailDialog` carries an `exhaustive-deps` suppression.

### Verified good ✅

- **Event links:** org-scoped on both sides, deletes cascade, and the meeting
  gate counts settled check-ins only.
- **Kanban and stats:** grouped aggregates, the same exclusions as the list,
  shared scope clauses.
- **Follow-up forms:** submit locks the request and applicant, every id is
  org-checked, cleared fields write NULL, and reminders send then stamp under a
  locked recheck (#36).
- **Frontend:**
  - snake_case types match the backend;
  - update paths send explicit nulls;
  - double submits are guarded;
  - dialogs follow #21 and #31, and deletes use `useConfirm`.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - `pytest -k "pipeline or prospect or webhook or log_call or follow_up"`:
    1,203 passed, 1 skipped (the optional `py_vapid`).
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run src/modules/prospective-members`: 420 passed in 46 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — the lifecycle pass 5 did not read, and the screens: 8 fixed, 7 flagged

### Scope, stated plainly

Pass 5 read the update methods. This pass read what it named as unread:

- stage advance and regress, and the stage gates;
- auto-advance;
- conversion to a member;
- the inactivity sweep;
- the public status page and its link;
- the activity log;
- the interview and election-package rules.

It also read the prospective-members screens beyond their payload builders:

- the board and table;
- the applicant drawer;
- documents, election packages and the interview page;
- settings.

Nine backend findings were reproduced first against the real database. Every fix has a test that failed on the unfixed code.

**Not read:**

- Backend: `prospect_access.py` (access control is the security review's), the event-link code, `_auto_enroll_probationary`, the kanban and stats queries, the follow-up form service.
- Frontend: most of the stage-config editor, the pipeline builder and the conversion modal's steps.

### Frontend

**MP2-9 — MED — A document filed at an earlier stage showed as meeting this stage's requirement — ✅ FIXED**

- The tick counted documents uploaded at any stage. The advance gate counts only those filed at the current stage, so the tick showed green and Advance then failed with "Missing required documents".
- The tick now counts as the gate does.

**MP2-10 — MED-HIGH — Bulk actions could reach applicants no longer on screen — ✅ FIXED**

- The selection survived a pipeline switch, a filter, a page change, and a reject or convert from the drawer.
- The bar counted hidden rows, and a bulk Reject, Hold or Advance sent their ids, including applicants of the pipeline viewed before. The inactive-purge selection had the same problem.
- Both selections now keep only rows on screen.

**MP2-11 — MED — One applicant's election package could appear in another's drawer — ✅ FIXED**

- The package fetch neither cleared the previous package nor dropped a stale answer.
- A slower response for the first applicant, or a failed fetch for the second, left the first's package showing. Its notes seeded the form, and Save Draft sent them to the second applicant's package.
- The fetch now clears first and is token-guarded, like the store's other fetches.

**MP2-12 — MED — The interview page could show, and post for, the previous applicant — ✅ FIXED**

- It rendered whichever applicant the store held. Coming from another applicant's page, that applicant showed.
- If this applicant's fetch failed (a 403 after unassignment), the previous applicant stayed on screen and the interview form posted to their id. With an empty store, a failed fetch spun forever.
- It now shows only the applicant in its address, and the error when that applicant cannot load.

### Backend

**MP2-13 — MED — A rejected, withdrawn, on-hold or inactive applicant could be converted to a member — ✅ FIXED**

- `transfer_to_membership` refused only an applicant already transferred. Every other forward move goes through `_assert_movable`; conversion now does too.

**MP2-15 — LOW-MED — An applicant reactivated and left idle again was never marked inactive again — ✅ FIXED**

- The sweep skipped anyone it had ever marked. Counted as critical rather than warned, they got no warning email either.
- A mark now counts only if it postdates the last reactivation.

**MP2-16 — LOW — The checklist gate counted ticks instead of matching them — ✅ FIXED**

- `["x", "x", "x"]` passed a three-item checklist, as did ticks of items since renamed.
- Ticks are now matched against the configured labels (normalized, as the document gate normalizes types).

**MP2-17 — LOW — A stage email's "track your application" link could already be expired — ✅ FIXED**

- The email used the token's existing timestamp, so for an applicant whose link was over 30 days old the emailed link returned 404.
- It now refreshes the timestamp when it includes the link, as the status-page stage already did.

### Flagged for the owner (in `docs/KNOWN_LIMITATIONS.md`)

- **MP2-14 (LOW-MED) — A manual conversion emails the new member's login before the commit.**
  - A commit that then fails (a username or membership-number race) leaves the applicant with credentials for an account that does not exist.
  - Deferring the email to after the commit was tried and reverted. `test_prospect_transfer_password.py` pins that the transfer result never carries the sender, which would hold the plaintext password in a closure.
  - Closing this needs a way to send after the commit that does not carry the password. That is a design decision, not a one-line fix.
- **MP2-18 (HIGH) — A Reference Check stage cannot be completed.**
  - The gate counts `action_result.references`, and nothing writes that key. So Advance always fails, and Skip is refused on a required stage, which is the default.
  - The drawer's panel shows "0 of ? references received", and the "auto-advance when all references are verified" box has no reader (pitfall #19).
  - Decide: build reference capture, or stop enforcing the stage.
- **MP2-19 (MED) — A "not elected" vote is undone by creating a new package.**
  - The gate reads only the latest package, and a new draft passes it. So Advance, and Convert, go through after a failed vote.
- **MP2-20 (LOW-MED) — The Interview Panel gate is weaker than its template says.**
  - Repeat interviews by one person count toward the total, and any one positive recommendation passes. So one interviewer's `recommend` plus `do_not_recommend` advanced the applicant past "two interviews with positive recommendations".
- **MP2-21 (MED) — The Medical Screening panel reads data nothing writes.**
  - It shows "No screening data recorded yet" whatever the gate, which grades `ScreeningRecord` rows, decides.
  - The fix needs the backend to expose its grading, as it does for interviews (pitfall #29).
- **MP2-22 (LOW) — Stage-entry effects run only on a forward advance.**
  - The stage email, status-page link and meeting auto-link do not run on creation, assign-stage or regress. A pipeline whose first stage is an automated email sends nothing to a new applicant.
- **MP2-23 (LOW) — State left behind:**
  - a withdrawn or rejected applicant's package stays on its ballot and is tallied;
  - a regressed stage keeps its approvals and ticks;
  - one member can sign two approval roles;
  - the duplicate-member check refuses conversion on a name match alone, with no override and a message that says "email".

### Open (not flagged)

- **LOW — Emails sent before the commit:** stage, status-link, follow-up and completion emails go out inside the transaction. A failed commit leaves an email describing a move that did not happen.
- **LOW — Other backend items:**
  - The Documenso webhook answers 500 to a stage-gate refusal, so the provider retries.
  - The auto-transfer refusal log names the matched member (pitfall #33).
  - A converted applicant keeps an in-progress final stage.
  - A stage added later has no progress row for existing applicants.
  - The inactivity clock is `updated_at`, which a status-page view resets.
- **LOW — Frontend:**
  - Kanban drag and the table's Advance ignore a convert stage mid-pipeline.
  - `fetchApplicant` has no stale guard and always reopens the drawer.
  - The activity log and other drawer sections race when switching applicants.
  - Convert/Back use the board's pipeline for an applicant from another.
  - The membership-type buttons show without `can_work`.
  - Column sort sorts the loaded page only.
  - Settings toggles re-seed the inactivity form.
  - The timeline and the strip use different completion rules.
  - `fetchPipeline` has no stale guard.

### Mechanical checks

- **Route gating:** 64 routes.
  - 19 call `require_permission` directly.
  - 45 go through the module's own dependencies: `require_pipeline_reader`, or `require_prospect_access(Level.…)`, which admits the permission or an assignment to the applicant.
- **Status filters:** no `== UserStatus.ACTIVE` gates.
- **Search:** both `LIKE` sites escape.

### Completion gate (pass 6)

| Check                                        | Result                                                 |
| -------------------------------------------- | ------------------------------------------------------ |
| pipeline, prospect and membership tests      | ✅ **1,386 passed**, 1 skipped (optional `pywebpush`)  |
| new tests                                    | ✅ 5 backend (real database), 5 frontend; failed first |
| `flake8` / `black` / `isort` (changed files) | ✅ clean                                               |
| mypy ratchet                                 | ✅ 0 errors, matching the baseline                     |
| prospective-members frontend tests           | ✅ 414 passed (45 files)                               |
| `npm run typecheck` / `npm run lint`         | ✅ 0 errors / 0 warnings                               |

---

## Pass 5 (2026-10-15) — `PUT /pipelines/{id}` answered a null NOT NULL column with a 500 (1 fixed, 1 dead schema removed, 1 contract note)

Lens for this pass: the update-payload discipline the B4–B8 passes applied
(`exclude_unset`, `apply_updates`, an explicit `null` on a NOT NULL column), driven
through the **real handlers**, plus an AST dead-code scan that counts `tests/` as a
reference source. The module is large — **53 routes, an 8,848-line service, 1,076
lines of schemas** — and this pass reads its update paths, not its pipeline logic;
see "Not read" below.

### MP2-6 — LOW — `PUT /pipelines/{id}` returned 500 for `{"name": null}` — ✅ FIXED

`PipelineUpdate` types every field `Optional`; `name` and `public_show_future_stages`
are NOT NULL. `MembershipPipelineService.update_pipeline` applies the payload with
`apply_updates`, which refuses the null by raising `ValueError`, and the other four
update handlers in the file (`update_step`, `update_prospect`,
`update_election_package`, `update_interview`) turn that into a 400. `update_pipeline`
was the one handler with no `try/except ValueError`, so the error escaped as an
unhandled 500.

**Reproduced before fixing:** a new integration test drives the five update
endpoints over HTTP against the real schema and sends `null` for every NOT NULL
field the schemas can name (derived from schema and model: 9 fields — pipeline 2,
step 2, prospect 4, election package 1; the interview schema has none). On the
unmodified handler **2 of 15 failed — `pipeline-name` and
`pipeline-public_show_future_stages`, both 500**; the other 13 passed. The handler
now catches `ValueError` and answers 400 through `safe_error_detail`, like its
siblings. The nullable half is paired with it (`description` on a pipeline and a
step, `notes` on a prospect, `coordinator_notes` on a package still clear), so a
guard that rejected every null would fail the file too.

Reachability: low. The pipeline builder always sends a name, so this needs a direct
API client; the cost was a bare 500 instead of a message naming the field.

### MP2-7 — INFO — `PipelineKanbanColumn` (backend schema) had no reference anywhere — ✅ REMOVED

The AST scan of 246 definitions across the service, endpoints, schemas, models and
`prospect_privacy` flagged five names. **Four were false positives** — a
`@field_validator`, a `@model_validator` and a `@validates` listener, each
registered by its decorator and so never named elsewhere (`_defaults_when_unset`,
`_bound_items`, `_class_and_status_together`, `_sync_status_token_hash`); they were
read before being kept. The fifth, `schemas/membership_pipeline.py::
PipelineKanbanColumn`, appears in no `.py`, `.ts`, `.tsx` or `.md` file in the
repository besides its own definition (the board is built from `ProspectListResponse`
rows grouped on the client). Removed.

### MP2-8 — INFO — `sort_order` is accepted on a step update and silently ignored — 🚩 NOTED, contract only

`PipelineStepUpdate` declares `sort_order`, but `update_step` strips it
(`_STEP_PROTECTED_FIELDS`: a stage moves through `reorder_steps`, because a generic
update could write a value another stage already held). The stage-edit modal still
re-sends the stage's current `sort_order` on every edit, which is harmless, and a
`null` is ignored the same way instead of refused. So the field is accepted and does
nothing — the shape CLAUDE.md #19 warns about, in a mild form (no UI offers it as a
setting). The behaviour is pinned by a test so it cannot drift; removing the field
from the schema and from `mapStageUpdateToBackend` would make the contract honest
and is a small follow-up, deliberately not bundled into this fix.

### Verified good ✅ (this pass)

- **Update handlers.** All five dump with `exclude_unset`; no `exclude_none` anywhere
  in the endpoint file. Every service update goes through `apply_updates` with a
  protected-field set; none uses a `setattr` loop.
- **Routes without `require_permission`.** Two of 53, both deliberate and
  documented in their docstrings: `GET /my-sign-offs` and `POST
/prospects/{id}/approve-step` authorize by the approval role the caller holds, the
  second returns a minimal result rather than the PII-bearing record, and the first
  filters out the caller's own application (the router-level self-access guard cannot
  run on a route without a `prospect_id` path parameter).
- **Frontend update payloads.** `updateApplicant` / `updateStage` / `updatePipeline`
  send a key only when a value is present, with explicit `null` as the clear for the
  nullable fields (`target_role_id`, `inactivity_timeout_days`, the contact fields);
  the types say so. `/prospective-members/` is in `UNCACHEABLE_PREFIXES`, and the
  module's own `createApiClient` instance does not use the response cache at all.
- Related suites: 1,256 backend tests (prospect, pipeline, membership, org-scoping
  ratchet, CSV, LIKE, capacity) pass.

### Not read (scope, stated plainly)

The 8,848-line service was read at its update methods and the lines around them, not
as a whole. Stage advance / regress, auto-advance, the form-integration and email
side effects, conversion to a member, the public status page, the activity log and
the interview / election-package business rules were **not** re-read — earlier passes
and the existing tests cover the FK and PII findings recorded below; a clean result
here says nothing new about them. The prospective-members frontend (16,798 lines) was read only at
its three update payload builders and its cache classification.

### Completion gate (pass 5)

| Check                                                                                    | Result                                                                                                                      |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/`                                                                     | ✅ exit 0, no output                                                                                                        |
| `black --check app/ tests/`                                                              | ✅ 1718 files unchanged                                                                                                     |
| `isort --check-only` (changed files)                                                     | ✅ clean                                                                                                                    |
| new backend file, mutation-checked                                                       | ✅ 15 pass with the fix; **2 fail with the handler change stashed** (`pipeline-name`, `pipeline-public_show_future_stages`) |
| marker routing                                                                           | ✅ `-m "not integration and not slow and not docker"` selects 0 of 15; `-m integration` selects 15                          |
| backend tests (prospect, pipeline, membership, org-scoping ratchet, CSV, LIKE, capacity) | ✅ **1256 passed, 1 skipped** (optional `pywebpush`)                                                                        |
| `check_route_permissions.py --strict`                                                    | ✅ 0 errors, 0 warnings (no route added or removed)                                                                         |
| frontend                                                                                 | n/a — no frontend file changed, so `tsc` / `eslint` / `vitest` were not re-run                                              |

Two sandbox faults surfaced while gating, neither in the code: the Python used here
lacked `nh3` (a pinned dependency in `requirements.txt` that `main` had added), which
made 16 test files fail to collect, and the local database predated `main`'s newest
migration (`Unknown column 'inventory_items.also_called'`). I installed `nh3==0.3.7`
and ran `alembic upgrade head` + `repair_schema.py`; the re-run is the 1256 above.

---

## Pass 4 (2026-08-09) — MP2-5: two client-FK gaps the MP-5 sweep missed

Pass 4 ran the INV-4-style FK audit across the whole module (a sub-agent mapped
every create/update/advance/bulk path). Everything MP-5/MP2-2 hardened holds —
`referred_by`, `pipeline_id`, `election_id`, `event_id`, `role_ids`,
`interviewer_id` (server-set to `current_user`), and the advance/regress targets
(computed from the prospect's own pipeline) are all validated or server-derived.
The audit found **two** client-supplied FK writes the earlier MP-5 sweep missed.

### MP2-5 — LOW/MED — Two client-supplied FKs stored without an in-org check — ✅ FIXED

1. **`add_prospect_document.step_id`** — the one MP-5 sibling that was skipped.
   `create_interview` and `create_election_package` both reject a `step_id` that
   isn't in the prospect's own pipeline, but `add_prospect_document` stored it raw
   (and then drove `_try_auto_advance_step` off it). Added the same
   `step in prospect.pipeline.steps` guard → `ValueError` ("Step does not belong to
   this prospect's pipeline") on a foreign/other-pipeline step.

2. **`email_template_id` on the step writers** (`create_pipeline` inline steps,
   `add_step`, `update_step`) — a client-supplied FK to the **org-scoped**
   `EmailTemplate` (used when the stage email fires), stored with no check and
   **not** in `_STEP_PROTECTED_FIELDS`, so `update_step`'s generic `setattr` could
   re-point it too. Added a shared `_assert_email_template_in_org` helper
   (`assert_in_org(..., allow_none=True, label="email template")`) on all three
   writers (present-key-guarded on update).

**Latent-500 corrected along the way:** the `create_pipeline`, `add_step`, and
`update_step` **endpoints had no `ValueError` handling** (only `reorder_steps` and
the prospect endpoints did), so the new guards — and any future service
`ValueError` — would have surfaced as 500s. All three gained the module-standard
`except ValueError → 400 + safe_error_detail` (the same latent-500 shape closed in
B7). No behavior change for valid callers (the pipeline builder selects templates
from an org-scoped list); a foreign id is now a clean 400. **6 tests added**
(`TestStepEmailTemplateValidation`, `TestProspectDocumentStepValidation`).

### Still flagged (unchanged)

- **MP-7 message generalization** (product call, `KNOWN_LIMITATIONS.md`).
- **Step-in-pipeline check helper** — now that `add_prospect_document` joins
  `complete_step`/`create_interview`/`create_election_package` as a fourth caller
  of the same `step in prospect.pipeline.steps` idiom, a shared helper is a
  reasonable small DRY follow-up (not done this pass — the inline form is clear and
  each call site reads its own error).

**Completion gate (pass 4):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · `test_membership_pipeline_service.py` **10 passed**
(4 + 6 new) + `test_membership_pipeline_enum_validation.py` unchanged (all DB-free).

---

## Pass 3 (2026-08-09) — latent-500 on step/status enums; E712 swept

Re-verified the landed fixes hold (MP2-1 `pipeline_name` set in `get_prospect`;
MP2-2 `referred_by` `assert_in_org` on create+update; MP-6 sensitive-field activity
log records `{"changed": True}`). The B1 latent-500 lens then surfaced a genuine
recurrence — and a couple of false positives that a read cleared.

### MP2-3 — LOW/MED — `step_type` / `action_type` / prospect `status` 500 on a bad value — ✅ FIXED

**What:** these three fields were typed as free `str` on their request schemas but
map to **strict MySQL ENUM** columns, and are inserted **raw** — `create_step`/
`update_step` build/`setattr` `step_type`+`action_type` (service 148-149, 316-317,
and the un-protected `update_step` setattr loop), and `update_prospect` setattrs
`status` (line 934; `status` is **not** in `_PROSPECT_PROTECTED_FIELDS`). So an
out-of-set value passed Pydantic, reached MySQL, and 500'd (or stored `''` under
non-strict mode). The B1 class.

**Fix:** `@field_validator`s on `ProspectUpdate.status` (→ `ProspectStatus`) and
`PipelineStep{Create,Update}.{step_type,action_type}` (→ `PipelineStepType` /
`ActionType`), each deriving its value set from the model enum, lowercase-normalizing
and rejecting unknowns → 422. Request-only, so responses are untouched; the pipeline
builder and applicant forms send only valid values, so no valid caller is affected.
**10 tests added.**

**Two lens false positives, cleared by reading (no change):**

- `Interview{Create,Update}.recommendation` — flagged, but `create_interview` derives
  it via `InterviewRecommendation(recommendation)` (a `ValueError` the interview
  endpoints already convert to 400), so it's a clean 400 today, not a 500. Left as-is.
- `ElectionPackageUpdate.status` — flagged, but `ProspectElectionPackage.status` is a
  plain **String** column, not an ENUM, so there's no 500 path. Left as-is.

### MP2-4 — NIT — 4 `== True/False  # noqa: E712` swept — ✅ FIXED

Converted the 4 boolean-column E712 comparisons in
`membership_pipeline_service.py` (`is_template`, `is_default` ×2,
`TrainingProgram.active`) to `.is_(...)`, removing every E712 noqa.

### Still flagged (unchanged)

- **MP-7 message generalization** — whether the 409 "existing member" message should
  name the archived member at all (product call, `KNOWN_LIMITATIONS.md`).
- **Step-in-pipeline check helper** — minor DRY if a fourth caller appears.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit` 0
(no frontend change) · eslint unaffected · new enum-validation tests **10 passed** +
existing MP tests **16 passed** (all DB-free; the `db_session` errors are the known
no-MySQL fixture failures).

---

## Pass 2 (2026-08-06)

Re-verified pass 1 (MP-5/6/7 fixed). This module was pre-scanned in the BXC
cross-cutting sweep, which flagged two items to resolve here with proper module
context.

### MP2-1 — LOW→MED (live UI defect) — ProspectResponse.pipeline_name never populated — ✅ FIXED

`ProspectResponse` declares a flat `pipeline_name`, and the applicant detail view
renders it (`InterviewPage.tsx:189`, `ApplicantDetailDrawer.tsx:988`), but only
the **list** endpoint built it — the detail / create / update / advance / regress
endpoints returned the raw `ProspectiveMember` ORM row, which has a `pipeline`
relationship but no flat `pipeline_name` attribute, so it always serialized null
and the "Pipeline:" line was silently omitted (a guarded degrade, the DOC2-1
pattern). **Fixed** at the single choke point: `get_prospect` eager-loads
`pipeline`, and every one of those five paths returns through it
(`create/update/complete_step` via `return await self.get_prospect(...)`, advance/
regress fetch through it), so `get_prospect` now sets
`prospect.pipeline_name = prospect.pipeline.name` (free — relationship already
loaded; non-mapped attribute, never persisted).

### MP2-2 — LOW — `referred_by` reassignable to a foreign user (XC-1) — ✅ FIXED

`ProspectUpdate` exposes `referred_by` (a `User` FK), but the update
protected-set listed the **relationship** name `referrer`, not the **column**
`referred_by` — so the setattr loop stored a client-supplied referrer id
unvalidated, and `create_prospect` did the same. Dangling-only (never
name-projected; the prospect keeps its own `organization_id`), so no disclosure —
but a clean XC-1 gap. **Fixed** with an in-org `is_in_org(User, …)` check on both
create and update (mirrors MP-2's `pipeline_id` validation). Closes one entry from
the BXC-1 dangling batch.

### Latent 500 corrected (MM-1 class)

Wiring the `referred_by` guards exposed that **neither the `create_prospect` nor
the `update_prospect` endpoint wrapped `ValueError`** — so MP-2's existing
`raise ValueError("Invalid pipeline")` was already surfacing as a **500, not the
intended 400**, and the new referrer guards would have too. Both endpoints now
convert `ValueError → 400` via `safe_error_detail` (matching the module's other
write endpoints), which also corrects MP-2's error contract. The stray
function-local `safe_error_detail` import was promoted to a module import.

---

## Pass 1 (2026-08-06)

**Prefix:** `MP2` · **Iteration:** B9 · **Reviewed:** 2026-08-06

**Backend:** `endpoints/membership_pipeline.py` (1,763 L),
`services/membership_pipeline_service.py` (4,236 L),
`models/membership_pipeline.py`, `schemas/membership_pipeline.py`
**Frontend:** `modules/prospective-members`
**Prior audit:** `docs/module-audit/membership-pipeline.md` (iteration 9) — MP-1/2/3/4
fixed; MP-5 (XC-1 create paths), MP-6 (sensitive PII in the activity log), MP-7
(inconsistent PII disclosure on the two "existing member" paths) left open.

This module handles **sensitive applicant PII** (DOB, home address, background
checks, government IDs), so the two PII-shaped findings (MP-6, MP-7) got the
weight, not just the integrity one (MP-5).

---

## Scope

Tier B: the three open findings plus the broader lens. The security pass had
already established that tenant isolation is solid here — **every by-id read/write
is org-scoped or resolved through an org-scoped parent, and XC-3 does not occur**
— and that file upload/download is a model implementation (magic-byte MIME, UUID
paths, traversal guard). Re-verified, not re-derived.

## Findings

### MP-5 — LOW — Create paths stored client ids without validation (XC-1, integrity) — ✅ FIXED

Three write paths accepted a client-supplied `step_id`/`pipeline_id` and
persisted it with no consistency check. All resolve the prospect org-scoped
first, so there was **no cross-org disclosure** — the risk was a dangling /
mis-attributed FK inside the caller's own tenant. `MembershipPipelineStep` has no
`organization_id` column (it is scoped through its pipeline), so the fix
validates each id against the **prospect's own pipeline steps** (already
eager-loaded by `get_prospect`) rather than the shared `assert_in_org` helper:

- **`complete_step`** — previously created a `ProspectStepProgress` even when the
  `step_id` wasn't in the prospect's pipeline (the `if step:` guard skipped
  validation but the write happened regardless). Now rejects an unknown
  `step_id` with `ValueError` (→ 400) before writing. The redundant second
  step-lookup later in the method was removed (the first binding is unchanged).
- **`create_election_package`** — `pipeline_id`/`step_id` were stored verbatim.
  Now: a `pipeline_id` differing from the prospect's is validated in-org via the
  org-scoped `get_pipeline`, and `step_id` must belong to the effective
  pipeline's steps.
- **`create_interview`** — `step_id` was stored verbatim. Now validated against
  the prospect's pipeline steps.

All three are `prospective_members.manage`-gated, so this is data-integrity
hardening. Endpoints already convert `ValueError → 400`.

### MP-6 — LOW — Sensitive PII persisted in the activity log — ✅ FIXED (data-minimized)

`update_prospect` recorded the old→new **values** of every changed field into
`ProspectActivityLog.details`, which `GET /prospects/{id}/activity` returns to any
`prospective_members.view` user (compounding the reach MP-1 closed). So editing a
prospect's date of birth or home address wrote the plaintext old and new DOB /
street / city / state / zip into a log table read by a wider audience than needs
it.

**Fix:** for a small allowlist of sensitive fields — `date_of_birth`,
`address_street`, `address_city`, `address_state`, `address_zip` — the log now
records `{"changed": True}` instead of `{"from": ..., "to": ...}`. The audit trail
still shows _that_ the field changed, by whom, and when (the accountability the
log exists for) without persisting the PII value. Non-sensitive fields (name,
status, notes, membership type) keep the full old→new record.

**Note (accepted, not changed):** `create_prospect`'s endpoint also writes the
applicant email into a `log_audit_event` (`event_data.prospect_email`). That is
the **security audit log** — a separate, access-restricted store where an email is
a reasonable identifier for a "prospect created" event — not the member-readable
activity log. Left as-is.

### MP-7 — LOW — Inconsistent PII disclosure on the two "existing member" paths — ✅ FIXED

`POST /prospects/check-existing` deliberately strips its matches to
`status` + `match_type` (with a comment saying so), but `POST /prospects`
returned the full archived-member match — **`name`, `email`, `user_id`** in a
structured `existing_member_match` object plus a `reactivate_url` embedding the
`user_id` — in the 409 body, contradicting the sibling endpoint's stated intent.

**Two things made this an easy, safe fix rather than a product debate:**

1. The frontend **never consumes** `existing_member_match` or `reactivate_url`
   (confirmed by grep across `modules/prospective-members`). It runs its own
   `check-existing` pre-check and, on the 409, only toasts the message.
2. The structured dict body was in fact **mis-rendering**: `toAppError` has no
   dict-`detail` branch, so `data.detail || data.message` resolved to the dict
   object and the toast would show `[object Object]`.

**Fix:** the 409 now returns a plain-string `detail` (the human-readable
message), dropping the `user_id`/`reactivate_url` disclosure and repairing the
toast in one change. The message still names the matched member so leadership can
recognize who to reactivate.

**Flagged (residual, product call):** the message can echo an archived member's
**stored** name/email, which — when the match is by name — may be an email the
caller didn't supply. This is the same disclosure `check-existing` chose to
avoid; whether to generalize the message ("an archived member matches — check the
archived list") is a product decision about how much leadership should see.
Recorded in `KNOWN_LIMITATIONS.md`.

## Verified good ✅ (re-confirmed)

- MP-1 (applicant-PII reads no longer reachable with generic `members.view`),
  MP-2 (`create_prospect` validates `pipeline_id` in-org), MP-3/MP-4 (leave
  `user_id` + date-order) all remain fixed.
- Tenant isolation solid across all 62 endpoints; `_do_transfer` copies within
  the prospect's org and validates roles; file download org-scoped + traversal
  guarded; search LIKE escaped.

## Duplication

The step-membership check (`any(str(s.id) == str(step_id) for s in
pipeline.steps)`) now appears in three methods. It is a one-liner over an
already-loaded collection; extracting a helper is optional and was not done to
keep the fix minimal. Recorded as a minor future cleanup, not a defect.

## Dead code

None new. The MP-7 fix removed a genuinely-unused response shape
(`existing_member_match`/`reactivate_url`).

## Documentation

`docs/module-audit/membership-pipeline.md` updated: MP-5/MP-6/MP-7 moved to
resolved with the same reasoning. `check-existing`'s stripping comment is now
accurate for both endpoints.

## Future development

1. **MP-7 message generalization** — the one residual product call: decide
   whether the 409 message should name the archived member at all.
2. **Extract the step-in-pipeline check** into a small private helper if a fourth
   caller appears.

## Completion gate

| Check                                 | Result                                                                                                                                                                                                                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (both modified files)        | ✅ 0 violations                                                                                                                                                                                                                                                      |
| `black --check` (both modified files) | ✅ unchanged                                                                                                                                                                                                                                                         |
| `tsc --noEmit`                        | ✅ n/a — no frontend change                                                                                                                                                                                                                                          |
| `eslint`                              | ✅ n/a — no frontend change                                                                                                                                                                                                                                          |
| backend tests                         | ✅ `test_membership_pipeline_flow` + `test_integrations_webhook_advance`: 5 passed, 12 DB-fixture errors (no MySQL — known sandbox limit). No logic failures. All existing `complete_step` tests pass valid in-pipeline steps, so the MP-5 guards don't affect them. |
