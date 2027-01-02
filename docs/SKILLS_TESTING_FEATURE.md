# Skills Testing

The reference for skills testing: digital skill sheets in the style of the NREMT
psychomotor examinations. An examiner reads the prompts, times the exercise and
scores each step on a phone, tablet or computer.

The feature is part of the Training module. The step-by-step user guide is
[docs/training/09-skills-testing.md](./training/09-skills-testing.md).

This page began as the requirements specification written in February 2026. The
parts of that specification that were never built, or were built differently, were
removed on 2026-12-23; section numbers were kept so links to them still work.

---

## 1. Skill Sheet Templates

A template (`SkillTemplate`, table `skill_templates`) is the reusable definition of
a test. Its sections and steps are stored in one JSON column, `sections`, not in
tables of their own.

### 1.1 Template Fields

| Field                                                            | Description                                                                                                            |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `name`, `description`, `category`, `tags`                        | What the sheet is and how it is filed                                                                                  |
| `status`                                                         | `draft`, `published` or `archived`. Only a published sheet can be tested on                                            |
| `visibility`                                                     | `all_members`, `officers_only` or `assigned_only`                                                                      |
| `version`                                                        | Goes up when the sheet is edited. A test keeps its own frozen copy (§17.1), so an edit never changes an earlier result |
| `time_limit_seconds`                                             | Optional limit for the whole test                                                                                      |
| `passing_percentage`                                             | Optional score needed to pass                                                                                          |
| `require_all_critical`                                           | On by default: every critical step must be passed                                                                      |
| `score_pass_fail_criteria`                                       | Whether pass/fail steps earn points (§1.5)                                                                             |
| `requirement_id`                                                 | The training requirement a pass completes (§14)                                                                        |
| `valid_for_months`                                               | How long a pass stays current                                                                                          |
| `result_disclosure`, `result_release`, `result_viewer_positions` | Who sees results, and when (§16)                                                                                       |

### 1.2 Sections

A section has a name, an optional description for the examiner, an order and its
list of steps.

### 1.3 Steps

Each step (a "criterion" in the code) has a label, an optional description, an
order and one of five types:

| Type         | The examiner                                                                |
| ------------ | --------------------------------------------------------------------------- |
| `pass_fail`  | Marks it passed or failed                                                   |
| `score`      | Enters points, up to `max_score`; a critical one can need a `passing_score` |
| `checklist`  | Ticks each item in a list                                                   |
| `time_limit` | Records the time taken against `time_limit_seconds`                         |
| `statement`  | Reads the text aloud. Never judged or scored                                |

An examiner who could not observe a step can **waive** it with a reason. A waived
step leaves the point pool, so the candidate is neither credited nor penalised.

### 1.4 Critical Steps

A step marked required is critical. With `require_all_critical` on, failing any one
of them fails the test whatever the percentage.

### 1.5 What the Overall Percentage Is Actually Computed From (2026-08-09)

Not every step carries points, and the difference decides what a number like
"86%" means:

| Criterion type | Counts toward the percentage?                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `score`        | Yes — earns 0…`max_score`                                                                                            |
| `pass_fail`    | By its own scoring mode (below); a step with none follows the template's `score_pass_fail_criteria` (off by default) |
| `checklist`    | No                                                                                                                   |
| `time_limit`   | No                                                                                                                   |
| `statement`    | No — read aloud, marks itself, never scored                                                                          |

A judged step can carry its own **`score_mode`**: `none` (recorded, moves no
number), `points` (earns `max_score`, or 1, when passed) or `deduct` (takes
`deduction_points`, or 1, off the total when failed).

A template whose knowledge questions are written as `pass_fail` steps therefore
produced a percentage that ignored every one of them: a candidate could miss
half the questions on the sheet without the number moving. That is a defensible
way to build a sheet — the questions still appear on the scorecard, and a
critical one still fails the test outright — but it was invisible to anyone
reading the result.

Two things address it:

- **`SkillTemplate.score_pass_fail_criteria`** — a per-template opt-in. When
  on, a passed `pass_fail` step earns its points (its `max_score` if set,
  otherwise 1) and a failed one earns none. **Off by default**, and frozen into
  each test's `template_snapshot` at creation, so turning it on never re-scores
  a result taken under the old rule.
- **`build_score_breakdown()`** — returns the arithmetic (per-section point
  totals, the threshold applied, and any critical step that decided the
  outcome) on `SkillTestResponse.score_breakdown`. The scorecard renders it
  directly rather than recomputing client-side, and flags any section that
  contributed nothing to the percentage.

`calculate_test_result()` is a thin wrapper over `build_score_breakdown()`, so
there is exactly one implementation of these rules.

Checklist and time-limit criteria stay out of the point pool deliberately: a
checklist is partially completable and would need its own earned-fraction rule,
and a time limit is a gate on the evolution rather than a measure of how well
it was performed. Both are better expressed as critical criteria.

### 1.6 When the Clock Starts (2026-08-09)

The test clock starts on the examiner's first real action — recording any
result, or moving between sections — because an examiner watching a candidate
will not reliably remember to press play on a skill whose time limit is itself
a pass/fail criterion.

Statements are excluded from that rule by default: they mark themselves as a
section renders, which is nobody's action, so merely opening a test whose first
section leads with a statement must not begin timing before the candidate is in
position.

But sheets differ on where the opening statement sits. Some are read as a brief
before the clock starts; others are read inside the time limit ("your time
starts now"). A statement criterion therefore carries **`starts_timer`**:

| `starts_timer`    | Examiner sees                                   | Effect                                    |
| ----------------- | ----------------------------------------------- | ----------------------------------------- |
| `false` (default) | The read-aloud box alone                        | Read off the clock; nothing starts timing |
| `true`            | A **"Start clock & read"** button under the box | The examiner's tap starts the clock       |

It is a button rather than an automatic start on render for the same reason
statements are excluded by default: whether a statement is read on the clock is
a property of the sheet, but _when_ it is read is not. An examiner opens a test
to have it ready and reads the prompt when the candidate is in position, which
may be minutes later — starting on render would time the wait.

Tapping it clears a manual pause, as pressing play does. An examiner who paused
the clock and then chose to read a timed prompt means to be timing again.

#### Scorecard tallies

The counts beside a section heading exclude two things that were previously
inflating them:

- **Statements**, which the scoring screen auto-marks passed — a section
  holding one statement and one real criterion read "2 passed".
- **Non-critical `score` steps**, which are stamped `passed: true` whatever
  number they earn (only critical steps can fail on points) — so a step scored
  0 of 1 was counted as a pass. Their contribution is the point total shown
  alongside the heading, and nothing else.

### 1.7 Template Management

- Creating, editing, publishing, duplicating and deleting a sheet needs
  `training.manage`.
- **Starter library**: a department can copy ready-made sheets into its own
  library (§8).
- **Duplicating** copies the source's result-visibility settings
  (`result_disclosure`, `result_release`, `result_viewer_positions`) as well.

---

## 2. Running a Test

The examiner picks a published sheet and a candidate; the examiner is the person
signed in. Marks save as they are made (§17.3). The clock can be paused (§1.6,
§17.2), each step and section can carry a note, and completing the test scores it
on the server (§13).

### 2.6 Post-Completion Review (Added 2026-02-28)

After the test is completed and scores are calculated, the examiner sees a **post-completion review screen** before the test is finalized:

- **Section-by-section review**: Each section displayed with all criteria, scores, and any examiner notes
- **Section notes**: Text field per section for the examiner to add feedback specific to that portion of the evaluation
- **Overall notes**: Final comments about the candidate's performance
- **Score summary**: Running total, percentage, pass/fail determination, and critical criteria status
- **Auto-stopped timer**: The clock automatically stops when the test is completed, preventing inflated elapsed times
- **Full detail view**: Completed tests show the complete section-by-section detail (replacing the previous summary-only view)

### 2.7 Practice Mode (Added 2026-02-28)

Tests can be administered in **practice mode** for training purposes without affecting official records:

- **Practice flag**: When creating a test, toggle "Practice Mode" on. Practice tests are clearly badged throughout the UI
- **Non-graded**: Practice test results do not count toward training compliance or certification requirements
- **Post-practice flow**: After completing a practice test, the candidate/examiner can:
  - **Email results**: Send the practice results summary to the candidate via email
  - **Discard results**: Delete the practice test record entirely
  - **Retake**: Start a new test with the same template and candidate
- **Visibility**: Practice tests appear in the test list with a "Practice" badge and can be filtered separately

### 2.8 Who Sees a Result

See §16. Disclosure is resolved test, then template, then organization.

### 2.9 Deleting a Test

Only a practice attempt can be deleted. A scored official result is voided and an
unscored evaluation is cancelled; see §15.

---

## 3. Data Model

| Table                | Holds                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skill_templates`    | The sheets; sections and steps in the `sections` JSON column                                                                                                                          |
| `skill_tests`        | One row per attempt: candidate, examiner, `status`, `result`, marks in `section_results`, the frozen sheet in `template_snapshot`, and who validated, released, returned or voided it |
| `skill_test_viewers` | Members named as allowed to read a result (§16.3)                                                                                                                                     |

Column types and keys are in [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md).

---

## 4. Integration with Training

A template linked to a `skills_evaluation` requirement completes that requirement
when the candidate passes and, for a test a member ran, an officer validates it.
§14 has the link and §19 the validation.

---

## 5. Screens

| Screen                     | Path                                                        |
| -------------------------- | ----------------------------------------------------------- |
| Templates and Test Records | `/training/skills-testing`                                  |
| Start a test               | `/training/skills-testing/test/new`                         |
| Score a test               | `/training/skills-testing/test/:testId/active`              |
| Result                     | `/training/skills-testing/test/:testId`                     |
| My own result              | `/training/my-skill-tests/:testId`, opened from My Training |

### 5.1 The Test Records tab, paging and export _(2026-10-05, SKT3-2)_

- `GET /training/skills-testing/tests` returns `{ items, total }` (it was a bare
  list), newest first (`created_at DESC, id DESC`), takes `limit` (default 50,
  max 200) and `offset`, and the new `search` (template, candidate or examiner
  name) and `date_from` / `date_to` parameters move the tab's filtering to the
  server. Officers page and count in SQL; for a non-officer the disclosure pass
  cannot run in SQL, so the narrowed rows are resolved first and then counted
  and sliced: `total` is what the reader may see, and disclosure is unchanged.
  `GET /templates` keeps its bare list but takes `limit` (default and cap 500)
  and `offset`, ordered by name, with member visibility applied before the limit.
- The date used by the list, the filters and the export is
  `COALESCE(completed_at, created_at)`, so an unfinished test is not hidden from
  every dated view and the CSV is exactly the rows the tab shows.
- `GET /tests/export/csv` returns **400** without both `date_from` and `date_to`,
  or with a window over **366 days**. The tab defaults to the last twelve months;
  **Export** sends that range and the tab's filters and is disabled, with the
  reason, when there is no range or it exceeds a year. The **Needs Validation**
  deep link opens undated so the queue matches the tile's count.
- **Templates tab cards.** Officers (`training.manage`) always see **Needs
  Validation**, zero included, beside **Pass Rate**; it links to Test Records
  filtered to the queue. Members see the four cards as before (the API reports 0
  pending to them). There is no separate "Summary" tab. My Results and My Skill
  Tests page too.

---

## 6. Permissions & Roles

**Examining is open to every member**, and the officer's authority sits at a second step:
**validating** the result against the candidate's account (§19).

| Action                                                                         | Gate                                 | Why                                                                                                                                  |
| ------------------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Create / edit / publish / duplicate / delete a **template**                    | `training.manage`                    | Authoring the standard is an officer act                                                                                             |
| Run a **practice** test on a peer or yourself                                  | Authenticated member                 | A drill is not an evaluation. Template visibility still applies, so an `officers_only` sheet is not exposed (§15.1)                  |
| Start, score and complete an **official** test                                 | Authenticated member                 | Departments routinely use senior members as evaluators. The result does not count until validated, so this is not an authority grant |
| **Validate** an official result (§19)                                          | `training.manage`                    | This is the step that makes a result count. Blocked when the officer is the candidate                                                |
| **Void** an official result (the rejection path)                               | `training.manage`                    | Keeps the submission and the reason it was refused                                                                                   |
| **Release** a withheld result                                                  | `training.manage`                    | §16.2                                                                                                                                |
| Grant / list / revoke a **named viewer**                                       | `training.manage`                    | §16.3                                                                                                                                |
| **Cancel** an unscored evaluation                                              | Authenticated member                 | Closing out an abandoned session is not a scoring decision                                                                           |
| **Delete** a test record                                                       | `training.manage`                    | Practice only — official results are voided, never deleted (§15)                                                                     |
| **Discard** a practice attempt                                                 | Authenticated member                 | Candidate, examiner or officer                                                                                                       |
| Look up a **candidate** by name (`GET /candidates`)                            | `training.view` or `training.manage` | A lookup, not a listing (§20). A position with no training access has no business searching test candidates                          |
| Read **your own** results (`/training/my-skill-tests/:testId`)                 | Authenticated member                 | The API already scopes non-officers to tests they are party to, so the route needs no permission of its own (§18)                    |
| Read a result you are a **named viewer** of, or hold a listed **position** for | Authenticated member                 | Bounded by §16.3, and never above the candidate's own tier (§16.4)                                                                   |

> **The route guards match.** `/training/skills-testing`, `.../test/new`,
> `.../test/:testId` and `.../test/:testId/active` are now
> `<ProtectedRoute>` with no `requiredPermission`. Per-record read access is
> enforced by the API, so a member reaching a test they are not party to gets a
> **`404` from the API** rather than a route they should not have been able to
> open. Template authoring routes still carry `requiredPermission="training.manage"`.

---

## 7. Offline & PWA Considerations

<!-- video: 15-skills-11-no-signal.mp4 -->
<!-- /video -->

An evaluation can be started, scored and completed with no connection
_(2026-10-06)_. The steps wait on the device and are sent in order when the signal
returns; the server does the scoring. A step the server refuses is kept with its
reason, a save made against an older version fails with a conflict rather than
overwriting, and signing out warns about evaluations that have not been sent. A
sheet has to have been opened on the device before it can be used offline.

The design and the decisions behind it are in
[SKILLS_TESTING_OFFLINE_PLAN.md](./SKILLS_TESTING_OFFLINE_PLAN.md).

---

## 8. Starter Skill Sheets

`backend/app/data/skill_sheet_library.py` holds the starter sheets. An officer
copies one in from the Templates tab (`GET /library`, `POST /library/{slug}/import`)
and edits it to match local practice:

- Patient Assessment / Management — Medical
- Bleeding Control and Shock Management
- SCBA Donning — Timed Evolution
- 24' Extension Ladder — Two-Firefighter Raise
- 1¾" Handline — Advance and Flow
- Pump Operations — Draft and Relay Supply
- Emergency Vehicle Operations — Driving Course
- Primary Search — Limited Visibility
- Hazmat — Level A Suit Donning and Doffing
- Company Officer — Incident Size-Up and Initial IAP

They are written in the style of the published examinations. They are not NREMT
documents.

---

## 9. API Endpoints

The router is mounted at **`/api/v1/training/skills-testing`**:

| Method   | Path                                 | Gate                                | Notes                                                                                                                                                                                                                                                                            |
| -------- | ------------------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/templates`                         | Auth                                | List                                                                                                                                                                                                                                                                             |
| `POST`   | `/templates`                         | `training.manage`                   | Create. Accepts the disclosure override (§16.1); `null` means _inherit_                                                                                                                                                                                                          |
| `GET`    | `/templates/{template_id}`           | Auth                                | Detail; for a non-officer, 404 unless `all_members`, or `assigned_only` with a test naming them as candidate (`_member_may_see_template`, 2026-12-12). The list applies the same rule in SQL. Create and update refuse a `visibility` outside `SkillTemplateVisibility` with 422 |
| `PUT`    | `/templates/{template_id}`           | `training.manage`                   | Update. Send `null` — not an omitted field — to clear an override back to inherit                                                                                                                                                                                                |
| `DELETE` | `/templates/{template_id}`           | `training.manage`                   |                                                                                                                                                                                                                                                                                  |
| `POST`   | `/templates/{template_id}/publish`   | `training.manage`                   |                                                                                                                                                                                                                                                                                  |
| `POST`   | `/templates/{template_id}/duplicate` | `training.manage`                   |                                                                                                                                                                                                                                                                                  |
| `GET`    | `/library`                           | `training.manage`                   | Starter sheets (§8)                                                                                                                                                                                                                                                              |
| `POST`   | `/library/{slug}/import`             | `training.manage`                   | Copy one into the department's templates                                                                                                                                                                                                                                         |
| `GET`    | `/candidates`                        | `training.view` / `training.manage` | **Name lookup** for the start-test picker. `q` **required**, min 2 chars, capped at 15 results (§20)                                                                                                                                                                             |
| `GET`    | `/tests`                             | Auth                                | List; filter by `candidate_id`, `template_id`, status, `include_practice`, **`pending_validation`** (§19)                                                                                                                                                                        |
| `POST`   | `/tests`                             | Auth                                | Create. **Official is now open to any member** (§19); the attempt-limit guard moved to validation (§14.5, §19.3)                                                                                                                                                                 |
| `GET`    | `/tests/{test_id}`                   | Auth                                | Detail; redacted per §16                                                                                                                                                                                                                                                         |
| `PUT`    | `/tests/{test_id}`                   | Auth                                | Update / autosave. Accepts `expected_version`; stale → **`409`** (§17.4). Refuses `elapsed_seconds` on a completed test                                                                                                                                                          |
| `POST`   | `/tests/{test_id}/complete`          | Auth                                | Scores. An **officer's** completion validates in the same step; a member's leaves the result pending (§19)                                                                                                                                                                       |
| `DELETE` | `/tests/{test_id}`                   | `training.manage`                   | **Practice only** — refuses official tests (§15)                                                                                                                                                                                                                                 |
| `DELETE` | `/tests/{test_id}/discard`           | Auth                                | Practice discard — candidate, examiner or officer                                                                                                                                                                                                                                |
| `POST`   | `/tests/{test_id}/validate`          | `training.manage`                   | **Accept a member-run result against the candidate's record** (§19). Idempotent                                                                                                                                                                                                  |
| `POST`   | `/tests/{test_id}/release`           | `training.manage`                   | Release a withheld result (§16.2). Idempotent                                                                                                                                                                                                                                    |
| `GET`    | `/tests/{test_id}/viewers`           | `training.manage`                   | Named viewers (§16.3)                                                                                                                                                                                                                                                            |
| `POST`   | `/tests/{test_id}/viewers`           | `training.manage`                   | Add a named viewer                                                                                                                                                                                                                                                               |
| `DELETE` | `/tests/{test_id}/viewers/{user_id}` | `training.manage`                   | Remove one                                                                                                                                                                                                                                                                       |
| `POST`   | `/tests/{test_id}/cancel`            | Auth                                | Close out an **unscored** evaluation (§15)                                                                                                                                                                                                                                       |
| `POST`   | `/tests/{test_id}/void`              | `training.manage`                   | Withdraw a **scored official** result; requires a reason; reverts the pipeline (§15). Also the **rejection** path for §19                                                                                                                                                        |
| `POST`   | `/tests/{test_id}/email-results`     | Auth                                | Disclosure resolved **for the recipient** (§16.5)                                                                                                                                                                                                                                |
| `POST`   | `/tests/bulk-validate`               | `training.manage`                   | Validate several results at once                                                                                                                                                                                                                                                 |
| `POST`   | `/tests/{test_id}/return`            | `training.manage`                   | Send a submission back to its examiner with a reason                                                                                                                                                                                                                             |
| `GET`    | `/tests/export/csv`                  | See §5.1                            | CSV of the Test Records list                                                                                                                                                                                                                                                     |
| `GET`    | `/summary`                           | Auth                                | Dashboard aggregates; excludes voided **and unvalidated** results. Carries `pending_validation` (§19.4). `pass_rate` / `average_score` are `null` when there is nothing to measure, and the Templates tab renders `null` as "—" rather than 0% (2026-09-29, W28-3)               |

> A refusal to read a withheld or out-of-scope test is always **`404`**, never
> `403` (§16.4).

## 15. Result Lifecycle: Void, Cancel, Delete _(2026-08-08)_

Three different things can happen to a test that should not stand as a normal
result, and they are deliberately three different verbs rather than one
"delete".

| Verb       | Endpoint                  | Applies to                                     | Effect                                                                                                                                                                                                          |
| ---------- | ------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Delete** | `DELETE /tests/{id}`      | **Practice only**                              | Row removed. Refused for official tests.                                                                                                                                                                        |
| **Void**   | `POST /tests/{id}/void`   | Completed **official** tests                   | Row kept, with a **required reason** and its author. Dropped from totals, pass rate and average score. Releases any pipeline requirement the pass had credited. The member sees the reason on their own result. |
| **Cancel** | `POST /tests/{id}/cancel` | **Unscored** evaluations abandoned mid-session | Partial results kept, test closed out.                                                                                                                                                                          |

Why they are distinct: an unscored test has no result to withdraw and nothing to
release from the pipeline, so cancelling is not voiding; and a scored evaluation
is a record of what an examiner observed, so it is withdrawn rather than erased.
`cancelled` had been a dead status since the feature shipped — the filter option
and the badge rendered it, but nothing ever set it.

The records tab offers exactly one of the three per row: **delete** for practice,
**void** for scored, **cancel** for unscored.

**Void releases the pipeline.** `revert_test_pass_from_pipeline` is the mirror of
`apply_test_pass_to_pipeline` (§14.4): a requirement completed by a pass that is
later voided returns to incomplete, with the same downstream recalculation.

### 15.1 Practice Attempts Are the Member's Own Notes

- **Any member may run a practice test on a peer** — no `training.manage`.
  Since 2026-08-08 the same is true of **official** tests (§6, §19); what
  distinguishes them is that an official result needs an officer's validation
  before it counts, whereas a practice attempt never counts at all. Practice
  creation follows the same visibility rule as reading a template, since the
  test response carries the full template body and would otherwise leak an
  `officers_only` sheet.
- **Discardable by the candidate, the examiner, or an officer.** Previously only
  the examiner could, which is why a member could never clear their own record.
- **Retained one year**, via a `practice_skill_tests` retention class registered
  with the records-retention service. Official results share the table and are
  excluded by a row filter.
- **Exempt from the release gate** (§16.2). They are the candidate's own drill
  notes, not the department's evaluation record to hold back.

---

## 16. Result Disclosure _(2026-08-08)_

Completing a test used to make the whole scorecard visible to the candidate at
once, including every criterion note. That is right for a routine drill and wrong
for a promotional evaluation — and examiner notes are often candid working notes
for the training file ("hesitant, needed two prompts") rather than feedback
drafted for the member to read.

Disclosure is now **three independent axes**, each resolved **test → template →
organization**, so a department sets a norm and a single skill, or a single test,
can depart from it.

### 16.1 What — `result_disclosure`

| Value    | The candidate sees                                        |
| -------- | --------------------------------------------------------- |
| `full`   | Every mark, every point, every written note. **Default.** |
| `scores` | Every mark and point. **All written commentary removed.** |
| `none`   | Nothing — the result does not appear at all.              |

### 16.2 When — `result_release`

| Value           | Behaviour                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `on_completion` | Visible as soon as the test is completed. **Default.**                                                                               |
| `on_release`    | The finished result stays invisible until an officer releases it, so a chief can review it — or deliver a failure in person — first. |

This mirrors the shift-report review workflow, which already gates trainee
visibility the same way.

`POST /tests/{id}/release` releases one. It is **idempotent**, and refuses tests
whose results are never shown (`result_disclosure: none`), so the UI offers it on
any unreleased official result rather than making an officer work out which mode
a given template inherits before they can act.

### 16.3 Who

- **The candidate.**
- **Anyone named on the test** — `skill_test_viewers`, e.g. a preceptor or an
  FTO. Managed via `GET/POST/DELETE /tests/{id}/viewers`.
- **Holders of listed corporate positions** — `result_viewer_positions`,
  mirroring `InventoryItem.restricted_to_positions`.

> **Named viewers have a UI as of 2026-08-08.** `TestViewersPanel` on the test
> screen (officer-facing, `training.manage`) grants and revokes sight of a
> **single** test's result.
>
> Named **per test** rather than per template, deliberately: the relationship is
> to the person tested, not to the skill. A trainee's FTO changes, and a
> standing template-wide grant would quietly follow the skill onto every other
> candidate's results.
>
> The candidate and the examiner are **excluded from the picker** — the
> candidate already sees the result as policy allows and the API rejects
> granting to them, and the examiner always sees what they themselves recorded,
> so a grant would be a no-op the officer could not tell had done nothing. The
> panel states outright that a grantee sees the result at the candidate's
> disclosure level and never more, rather than implying it hands out full
> access.

### 16.4 Two Rules the Implementation Holds To

1. **A viewer never sees more than the candidate.** Sharing a result has no
   reading under which the observer sees more of it than its subject, so named
   viewers and position holders get the _candidate's_ tier, not the officer's.
2. **Withheld reads as absent, never as forbidden.** Every refusal is a `404`,
   never a `403` — a 403 on a withheld result announces "you were evaluated and
   may not know how it went." A withheld test is dropped from the list entirely,
   since an entry that cannot be opened only invites the member to ask why.

### 16.5 Where Redaction Lives

Redaction is applied in `_build_test_response` — the single point every read
funnels through — rather than at each endpoint. A new endpoint that forgets to
redact is a leak, and this way there is nothing to forget. It **rebuilds**
section results rather than editing them, so the ORM's loaded JSON is never
mutated (see Pitfall #12 in `CLAUDE.md`), and it drops the per-section review
note entirely: that one is stored as a pseudo-criterion, so clearing the obvious
`notes` keys alone would leak it.

**Emailing results obeys the same policy**, resolved for the _recipient_ rather
than for the officer sending it. Otherwise "email results" is a one-click bypass
of the department's decision to withhold or redact them.

### 16.6 Configuration

| Level                  | Where                                                      | Fields                                                           |
| ---------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------- |
| Organization (default) | Training configuration editor → **Skills-Test Results**    | `skills_result_disclosure`, `skills_result_release`              |
| Template               | **Template builder → Result Disclosure** _(UI 2026-08-08)_ | `result_disclosure`, `result_release`, `result_viewer_positions` |
| Test                   | Per test — `TestViewersPanel` for the named grants (§16.3) | same three, plus `skill_test_viewers`                            |

Unset at a level means "inherit". Defaults are `full` / `on_completion` — exactly
what members saw before this shipped — so the change is additive and nobody
silently loses sight of a result they can currently read.

The "when" question is hidden in the editor when disclosure is `none`, since
there is then nothing to time. The member's empty state reads honestly: a
withheld result is omitted from the list entirely, so "no results" no longer
reliably means "none taken" — the copy says results the department does not share
will not appear, without asserting that one is being withheld, which usually it
is not.

#### The per-template editor _(2026-08-08)_

The template builder exposes the override the API has accepted since disclosure
shipped. Three behaviors are worth knowing:

- **Every field defaults to "Inherit", and the inherit option names what it
  resolves to** — "Inherit — Scores only (pass/fail and points, no written
  notes)" — read from the department's training configuration. An officer can
  tell what leaving a template alone actually does without opening another page.
  When the configuration cannot be read, the option falls back to the **platform
  default** rather than rendering a blank promise.
- **"Inherit" sends `null`, not an omitted field.** The backend's
  `exclude_unset` drops an undefined field, so clearing an override back to
  inherit would otherwise silently keep the old value. `SkillTemplateCreate`
  types these three as `T | null | undefined` for the same reason — `null` is a
  meaningful value here, not merely an absent one.
- **Positions come from the roles API.** `Role` is an alias of `Position` in the
  model layer (`Role = Position`, `user_roles = user_positions`), so a role's
  `slug` is exactly what the backend checks against a member's positions. The
  picker is **omitted entirely** when an organization has no positions to offer,
  rather than showing an empty box.

---

## 17. Scorecard Integrity _(2026-08-08)_

<!-- video: 15-skills-10-snapshot.mp4 -->
<!-- /video -->

### 17.1 Every Test Freezes Its Template

<!-- video: 15g-snapshot-vertical.mp4 -->

> **Short:** [Editing a Skill Sheet Used to Rewrite Old Scorecards](https://www.youtube.com/shorts/DpHysY1pI-Q)

<!-- /video -->

Criterion identity is **positional** (`criterion-{section}-{index}`), and
updating a template rewrites `skill_templates.sections` **in place on the one
row**. The version counter incremented but no prior version was kept, so every
completed test read its structure from the _live_ template. The consequences were
silent and severe:

- Inserting a criterion **shifted recorded pass/fail marks onto their
  neighbours**.
- Deleting one **dropped its recorded result off the scorecard** while leaving it
  in the stored JSON.
- Raising `passing_percentage` could **turn a recorded pass into a fail**.

Each test now carries a **`template_snapshot`** — structure plus scoring rules,
deep-copied so it cannot alias the template's own JSON — written at creation and
used for scoring, for the API response, and for the emailed scorecard. Rows
predating the column fall back to the live template.

The migration backfills from the current template. The structure those tests were
actually scored against was overwritten in place and is unrecoverable, so the
current template is the best available value **and is already what they
display** — the backfill changes nothing visible; it freezes them against future
edits.

> A useful side effect: the client now holds the full test structure locally,
> which is most of what offline support would need to cache.

### 17.2 The Examiner's Stopwatch Is Trusted

<!-- video: 15f-seven-hours-vertical.mp4 -->

> **Short:** [Why Your Old Test Says Seven Hours](https://www.youtube.com/shorts/MExA8X3G_co)

<!-- /video -->

`complete_test` unconditionally overwrote `elapsed_seconds` with
`completed_at - started_at`, throwing away the timer reading the client had just
saved. `started_at` is stamped **once**, when the test first goes `in_progress`,
so a test begun at 09:00 and finished after lunch recorded seven hours — and
**time limits are pass/fail criteria here**.

Wall clock is now only a fallback for tests completed _without_ a measured value,
via `resolve_elapsed_seconds`, which keeps a measured `0` rather than treating it
as absent. Reopening an in-progress test restores the on-screen timer from
`elapsed_seconds` instead of restarting the evaluation at 00:00.

### 17.3 Autosave

<!-- video: 15e-autosave-vertical.mp4 -->

> **Short:** [Stop Losing Scoring When Your Phone Locks](https://www.youtube.com/shorts/Tx0RFHr7UcE)

<!-- /video -->

The active test screen persisted only on an explicit **Save** or on entering
review — on a screen used one-handed outdoors. A locked phone or a killed tab
lost every criterion scored since the examiner last thought to press Save.

Scoring is now autosaved, silently and only while the evaluation is live, through
the shared `useAutoSave` hook. Full offline queueing is deliberately **not**
attempted here; see §7.

### 17.4 Optimistic Concurrency

`skill_tests` carried no version and no ETag, so two examiners on one test — or
an officer editing the scorecard while a phone held unsaved criteria — lost one
side's work, and **the losing side got a success response**.

Tests now carry an **integer version counter**, bumped on every mutation.
`PUT /tests/{id}` refuses a stale `expected_version` with **`409`**. Clients that
send no `expected_version` keep the old behaviour, so this is additive.

> An integer rather than `updated_at`: MySQL `DATETIME` has no fractional seconds
> by default, so two writes in the same second compare equal and the conflict
> would go undetected — autosave plus a manual **Save** is exactly that case.

On conflict the test screen **suspends autosave and says so**, rather than
retrying a doomed write every 30 seconds while the examiner believes their
scoring is still being saved.

### 17.5 Passing Points Is a Critical-Criteria Field

`passing_score` is read by the scorer **only when `criterion.required` is set**.
The field nonetheless rendered for every numeric-score criterion, with a
"(critical only)" hint doing the explaining — so it asked for a number the scorer
then ignored. It is now shown only on **critical** criteria.

Validation moved with it. The "passing score cannot exceed max score" check ran
for any score criterion, so a value left behind from before a criterion was
un-marked critical would block saving over a field the editor no longer shows —
an error with no reachable cause.

The stored value is deliberately **kept, not cleared**, when Critical is
unchecked. Clearing would look tidier, but the threshold defaults to `0` when
absent, so an accidental toggle off and back on would silently leave the
criterion passing at any score. Inert data is the safer of the two.

---

## 18. Member-Facing Results _(2026-08-08)_

<!-- video: 15-skills-09-member.mp4 -->
<!-- /video -->

Every skills-testing route was gated on `training.manage`, so a result lived on
the examiner's device and had to be read over their shoulder. A practice attempt
in particular was a dead end for the person taking it.

- **My Training → Skills Tests** lists the member's own official and practice
  results.
- **`/training/my-skill-tests/:testId`** is a read-only detail page. The route is
  **auth-only by design**: the API already scopes non-officers to tests they are
  party to, so it cannot expose anyone else's scorecard. The list is fetched by
  `candidate_id` — without it, an officer opening the page would see the whole
  organization here.
- Voided results show the member the reason.
- Withheld results (§16) are simply absent.
- **Results awaiting an officer's sign-off** are listed as **awaiting
  validation**, with the outcome withheld (§19.1). Nobody has yet decided that
  the result stands, so showing a pass or a fail would assert something no
  officer has agreed to.

---

## 19. Officer Validation _(2026-08-08)_

Opening the examiner role to every member (§6) needed the authority it used to
carry to land somewhere. It lands here.

### 19.1 What a submission is, before it is a record

An **official** test that has been completed but not validated is a
**submission, not a record**. Concretely, until `validated_at` is set:

- It **credits no pipeline requirement**, even on a pass.
- It **spends no attempt** against the requirement's `max_attempts` cap.
- It is **excluded from `GET /summary`** — the department's pass rate and
  average score do not move.
- The candidate **sees it listed as awaiting validation, with the outcome
  withheld**. Nobody has yet decided that it stands, so showing a pass or a
  fail would be asserting something no officer has agreed to.

### 19.2 Who validates, and who cannot

`POST /tests/{test_id}/validate` requires `training.manage`.

**An officer completing a test validates it in the same step.** They are the
authority the second step exists to obtain, so the existing officer workflow is
unchanged and no queue of self-approvals appears. `validated_at` is `NULL` only
while a **peer-run** test awaits review.

**Separation of duties holds at both ends** (CS-8):

- A member cannot examine themselves on an official test — the examiner-side
  check.
- An **officer cannot validate a test they are the candidate in**. Without
  this, an officer could have a peer "examine" them and then sign off their own
  pass — the same certification fraud, one hop removed.

Both refusals are `400` via `SeparationOfDutiesError`.

### 19.3 Rejection, and where the attempt cap is spent

There is no "reject" endpoint. Rejection is **`POST /tests/{test_id}/void`**,
which keeps the submission and the reason it was refused rather than deleting
an evaluation someone sat for.

The `max_attempts` cap is **spent at validation, not at completion**, and is
therefore enforced there. A submission that is never validated never costs the
candidate a chance.

### 19.4 Edge cases

| Situation                                       | Behavior                                                                                                                                                                                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validating an already-validated test            | **Idempotent** — returns the result unchanged, no second audit trail                                                                                                                                                        |
| Validating a **practice** attempt               | `400` — practice is never recorded, so there is nothing to validate                                                                                                                                                         |
| Validating a **voided** test                    | `400`                                                                                                                                                                                                                       |
| Validating an **incomplete / in-progress** test | `400` — only a completed test has a result to validate                                                                                                                                                                      |
| Validating a test you are the **candidate** in  | `400` — separation of duties (§19.2)                                                                                                                                                                                        |
| The validating officer later **leaves**         | `validated_by` is `ON DELETE SET NULL`. A validated result must not revert to pending because the officer who signed it departed                                                                                            |
| Results that predate this feature               | **Backfilled as validated by their examiner.** Under the old rules only officers could run official tests, so each already carries the sign-off. Without the backfill the whole history would re-appear in the review queue |

### 19.5 Data and API surface

| Surface                       | Field / value                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `skill_tests.validated_at`    | `DATETIME`, nullable                                                                                       |
| `skill_tests.validated_by`    | `VARCHAR(36)` → `users.id`, **`ON DELETE SET NULL`**, nullable                                             |
| Index                         | `idx_skill_test_org_validation` (`organization_id`, `is_practice`, `validated_at`) — the review-queue scan |
| Migration                     | `20260808_0001`; no-ops where `create_all()` already materialized the columns                              |
| `SkillTestResponse`           | `validated_at`, `validated_by`, `validated_by_name`, `pending_validation`                                  |
| `SkillTestListResponse`       | `validated_at`, `pending_validation`                                                                       |
| `SkillTestingSummaryResponse` | `pending_validation` (count; `0` for readers who cannot validate)                                          |
| List filter                   | `GET /tests?pending_validation=true` — the officer review queue                                            |

`pending_validation` is **derived** — a completed, official, non-voided test
with no sign-off — and is sent so the UI does not have to re-derive the rule
from three separate fields.

---

## 20. Candidate Lookup _(2026-08-08)_

`GET /training/skills-testing/candidates?q=<fragment>` returns
`[{ id, name }]` and nothing else.

### 20.1 Why it exists

Examining is open to every member (§6), so every member needs to name the
person they are testing. `GET /users` requires `users.view`, which the baseline
member position does not carry, and widening that permission was the wrong
trade — it opens the full member admin payload, contact details included. This
endpoint carries **only an id and a display name**, so it exposes none of what
the member admin payload governs behind organization visibility settings.

### 20.2 A lookup, not a listing

| Guard               | Value / behavior                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `q` required        | There is no request that returns the roster. A caller can **confirm a name they already know**, not enumerate the department               |
| Minimum length      | `CANDIDATE_SEARCH_MIN_CHARS` = **2**                                                                                                       |
| Whitespace-only `q` | Refused with `422` **before** the query runs — it clears `min_length` but the `LIKE` would match everything                                |
| `LIKE` wildcards    | `\`, `%` and `_` are escaped. A bare `%` would otherwise match every row and turn the search-only rule back into a listing                 |
| Result cap          | `CANDIDATE_SEARCH_MAX_RESULTS` = **15**, and it **truncates silently** — so a short fragment is a worse way to harvest names than it looks |
| Permission          | `training.view` **or** `training.manage` — not bare authentication                                                                         |
| Org scope           | `organization_id` = caller's org, `status = ACTIVE`, `deleted_at IS NULL`                                                                  |

Matching is on the **full display name** (`first_name + ' ' + last_name`)
rather than the two columns separately, so `"john s"` finds John Smith; a
first-name-only or surname-only search still matches because the fragment can
sit anywhere.

### 20.3 Client behavior

The picker searches server-side with a debounce instead of filtering a cached
roster, and holds the selected candidate **separately** from the result list so
the choice survives the results being replaced. A member's **practice** run
defaults to themselves, built from the signed-in user — it costs no request and
works without a roster to find your own name in.

---

## 21. Officer Actions on the Result Page _(2026-08-08)_

Accept, release and void were previously reachable only from the admin list, so
an officer who opened a scorecard to judge it had to navigate back to a row and
act on a record they could no longer see. All three now also sit on the result
page itself (`SkillTestOfficerActions`), gated on `training.manage` and on the
test not being practice — the three endpoints all require that permission, so a
member examiner would otherwise be shown buttons that `403`.

### 21.1 The panel states the consequence, not the mechanism

Every one of these actions changes what the person tested experiences, and the
rules governing that are inherited three levels deep (test → template →
department). An officer cannot be expected to hold that chain in their head, so
each button carries a sentence naming _this candidate_ and _this outcome_ —
whether they are notified, and whether they will read the notes or only the
scores.

That copy is driven by **`effective_result_disclosure` / `effective_result_release`**
on `SkillTestResponse`: the policy resolved by `resolve_disclosure_policy` and
sent down, rather than reimplemented in TypeScript where it would drift. The
pre-existing `result_disclosure` / `result_release` fields carry only the test's
own overrides — usually `NULL` — and are **not** what a UI should read to
describe behavior. `_build_test_response` takes `org_config` so the resolution
covers the department default too.

### 21.2 Release is offered only where it is a real step

Under `on_completion` the result is already as visible as it will ever be, and a
Release button would imply the member is waiting on something. The panel
therefore shows it only for `on_release` + not yet released + disclosure not
`none`, and disables it while the result is still pending validation — there is
no decided outcome to release. (The admin list keeps its looser rule; the
endpoint is idempotent and refuses never-shown results, so offering it there
saves working out which mode a template inherits.)

### 21.3 A voided result renders as a result

`ActiveSkillTestPage` previously routed only `status === 'completed'` to the
read-only view, so a **voided** test fell through to the live evaluation screen:
editable criteria and a "Complete Test" button for a record the API refuses
every write on. Voided now lands in the same read-only branch, with the outcome
stated as withdrawn — the marks stay on display, since the scorecard is the
evidence of what was withdrawn, but they must not read as a standing pass.

---

## 22. Candidate Notification _(2026-08-08)_

An in-app notification (`NotificationCategory.TRAINING`, linking to
`/training/my-skill-tests/{id}`) is sent to the candidate when a result becomes
**theirs to read** — which is not the same event as an officer clicking
something.

`notify_candidate_result_available` is gated on
`candidate_result_view` — the same `resolve_result_view` the read endpoints use,
with the reader fixed as the candidate — rather than on the calling endpoint:

| Transition                                          | Notified                                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `POST /complete` by an officer (auto-validates)     | Yes, under `on_completion`                                                                                          |
| `POST /validate` under `on_completion`              | Yes                                                                                                                 |
| `POST /validate` under `on_release`                 | **No** — it counts, but is not yet readable                                                                         |
| `POST /release`                                     | Yes                                                                                                                 |
| Either, where disclosure resolves to `none`         | **No** — the notification would disclose by implication                                                             |
| `POST /complete` by a member (leaves it pending)    | **No** — no decided outcome exists                                                                                  |
| `POST /void` on a result the candidate could see    | Yes, with the reason (`notify_candidate_result_voided`)                                                             |
| `POST /void` on a result they could never see       | **No**                                                                                                              |
| `POST /void` on a **never-validated** official test | **No** _(2026-08-13)_ — an unvalidated result was only a placeholder, so its withdrawal and reason stay undisclosed |
| Anything on a practice attempt                      | **No**                                                                                                              |

The message names the tier it is granting: at `scores` it states that examiner
notes are **not** included, so nobody goes looking for commentary that
`redact_test_for_view` already stripped.

**Best-effort by construction.** Every failure is caught and logged: the result
stands either way, and a notification outage must not fail the validation or
release that produced it. Delivery rides `NotificationsService.log_notification`,
so web push to the member's registered devices comes along with no further work.

---

## 11. Shift Report Skill Scoring Integration _(2026-04-07)_

In addition to formal psychomotor evaluations, skills can be observed and scored during regular shift duty via **Shift Completion Reports**:

- Officers assign a **1-5 score** (Unsatisfactory → Exemplary, or your department's own names) to each observed skill when filing shift reports
- If the observed skill name matches a `SkillEvaluation` record, the score creates/updates a `SkillCheckoff` record, feeding the trainee's competency score history
- The **Skill Linkage Status** feature in Scheduling Settings shows green (linked) or amber (unlinked) indicators for each apparatus-type skill
- This provides continuous skill assessment data between formal evaluations, building a richer competency profile

**Key difference from formal Skills Testing:** Shift report skill observations are lightweight (one score per skill, no sections or critical criteria) and happen during regular duty. Formal Skills Testing uses full skill sheet templates with sections, steps, critical criteria, pass/fail thresholds, and timed evaluations.

**See also:** [Shift Completion Reports](../docs/training/02-training.md#shift-completion-reports) | [Skills Testing Training Guide](../docs/training/09-skills-testing.md)

---

## 13. Scoring Algorithm (Extracted & Unit-Tested) _(2026-04-30)_

The pass/fail scoring logic was extracted verbatim out of the HTTP endpoint
into a pure function so it can be unit-tested in isolation:

```python
calculate_test_result(test, template) -> tuple[float | None, str]
```

- **Location:** `backend/app/services/skills_testing_service.py`
- **Returns:** `(overall_score, "pass" | "fail")`
- **Pure:** reads only `test.section_results` and the `template` definition; takes
  no DB session (model imports are `TYPE_CHECKING`-only).
- **Caller:** `app/api/v1/endpoints/skills_testing.py` now imports and calls it
  (`overall_score, test_result = calculate_test_result(test, template)`).
- **Tests:** `backend/tests/test_skills_testing_scoring.py`.

### Algorithm

| Step                        | Rule                                                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| No section results          | If `test.section_results` is empty → return `(None, "fail")`                                                                       |
| Overall score (point-based) | If any criterion of `type == "score"` with `max_score > 0` exists: `overall_score = round(sum(earned) / sum(max_score) × 100, 1)`  |
| Overall score (fallback)    | Otherwise average the per-section `section_score` percentages; `None` if there are none                                            |
| Section matching            | A section result matches a template section by `section_id == "section-{idx}"` **or** by `section_name`                            |
| Criterion matching          | A criterion result matches by `criterion_id == "criterion-{s}-{c}"` **or** by `criterion_label`                                    |
| Passing percentage          | If `template.passing_percentage` is set and `overall_score` is not `None`, requires `overall_score >= passing_percentage`          |
| Critical criteria           | If `template.require_all_critical`, every **required** non-`statement` criterion must have a matching result with `passed == True` |
| Statement criteria          | `type == "statement"` criteria are informational and **always pass**                                                               |
| Missing required section    | A required section with no matching result **fails** the critical check                                                            |
| Final result                | `"pass"` only when passing-percentage **AND** critical checks both hold; otherwise `"fail"`                                        |

---

## 14. Training Pipeline Requirement Link _(2026-07-14)_

Skills testing now hooks directly into the training-program pipeline so that
passing a skill test can automatically complete the requirement it satisfies on
a candidate's active program enrollment(s). This replaces the older
`required_skills` JSON lookup described in §4.1 with a concrete foreign-key link.

### 14.1 Schema

A nullable `requirement_id` column (FK → `training_requirements`,
`ON DELETE SET NULL`, indexed) was added to **both** `skill_templates` and
`skill_tests`.

- Migration: `20260714_0001_add_requirement_link_to_skills_testing`
  (indexes `idx_skill_template_requirement`, `idx_skill_test_requirement`).
- Both columns are nullable — a template or test need not be tied to any
  pipeline requirement.

### 14.2 Hybrid Link Model

The link uses a **template-default / per-test-override** model:

- A **template** carries a _default_ `requirement_id` (the requirement it
  normally satisfies).
- Each **test** inherits that requirement at creation time, but the create-test
  request may override it with an explicit `requirement_id` in the body.
- `POST /api/v1/training/skills-testing/tests` sets the test's requirement from
  the explicit body value when provided, otherwise falls back to the template's
  default.

`requirement_id` on a template or test is validated to be a real
`TrainingRequirement` in the caller's organization (via
`_validate_requirement_link`); an unknown ID is rejected.

### 14.3 Endpoints

- `POST /api/v1/training/skills-testing/templates` and
  `PUT /api/v1/training/skills-testing/templates/{id}` accept and validate
  `requirement_id`.
- `POST /api/v1/training/skills-testing/tests` resolves the test's requirement
  (explicit body value, else inherited template default).
- Template list/detail responses and test responses now include
  `requirement_id`.

### 14.4 Pipeline Completion on Pass

`POST /api/v1/training/skills-testing/tests/{id}/complete` marks the linked
requirement complete when **all** of the following hold:

1. The computed result is **PASS**,
2. the test is **not** a practice test (`is_practice == False`), and
3. the test has a non-null `requirement_id`.

When satisfied, completion routes through the training-program progress updater
(`apply_test_pass_to_pipeline`), marking the requirement **COMPLETE** on the
candidate's active enrollment(s). Because it goes through the standard progress
updater, downstream effects run automatically: percentage recalculation,
requirement/phase completion, program-level rollup, and phase advancement.

A **failing** test (or a practice test, or a test with no `requirement_id`) has
**no** effect on the pipeline.

### 14.5 Attempt Limits _(2026-08-08)_

A `TrainingRequirement` may cap attempts (`max_attempts`). Until now only the
officer-entered **knowledge-test** path enforced that cap, so a candidate limited
to two attempts could be given a third skills evaluation and have the pass
credited to the pipeline.

`assert_attempts_remaining` now guards **both ends**:

- **On create** (`POST /tests`), so an examiner is refused _before_ running an
  evaluation that could not count — the expensive failure is the one discovered
  after the drill.
- **On complete** (`POST /tests/{id}/complete`), because several tests can be
  started before any is submitted, so the create-time check alone is not
  sufficient.

What counts as an attempt:

| Case                                                          | Consumes an attempt? | Why                                  |
| ------------------------------------------------------------- | -------------------- | ------------------------------------ |
| Completed, official, **validated**, not voided — pass or fail | **Yes**              | A failed attempt is an attempt       |
| Completed, official, **awaiting validation** (§19)            | No                   | It is a submission, not yet a record |
| Voided (`POST /tests/{id}/void`)                              | No                   | The department withdrew it           |
| Practice (`is_practice`)                                      | No                   | Never recorded, never credited       |
| Started but not completed                                     | No                   | Nothing was evaluated                |

> **Where the cap is spent moved (2026-08-08).** Opening the examiner role to
> every member (§6) means completion is no longer the moment a result counts.
> The cap is therefore **spent at validation** and enforced there, alongside the
> pipeline credit — a submission that is never validated never costs the
> candidate a chance. The create-time check remains, so an examiner is still
> refused before running an evaluation that could not count.

A requirement already **completed, verified or waived** is exempt, matching the
knowledge-test path — otherwise recertification testing against a satisfied
requirement would be impossible.

---
