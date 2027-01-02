# Skills Testing

> The full reference is [docs/training/09-skills-testing.md](https://github.com/thegspiro/the-logbook/blob/main/docs/training/09-skills-testing.md) (user guide) and [docs/SKILLS_TESTING_FEATURE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/SKILLS_TESTING_FEATURE.md) (specification).

Skills Testing replaces paper skill sheets for hands-on evaluations — NREMT
psychomotor stations, NFPA evolutions, or the department's own checks. An
examiner scores each step on a phone, tablet or computer; The Logbook keeps the
clock, flags critical steps and works out the pass or fail. Every result keeps
the examiner, the candidate, the marks and the time.

It is part of the [Training module](Module-Training#skills-testing), so it is
available whenever Training is enabled for the department.

---

## One of two practical-skills systems

A department records practical skills **either** as Skills Testing (the
default) **or** as sign-offs on shift completion reports. The choice is made
under **Training Administration → Settings & Data → Practical Skills**.

- Under **Shift report sign-offs**, the Skills Testing screens are hidden from
  Training Administration, the navigation and My Training, and the server
  refuses to open a new test. A test already under way can still be finished.
- Switching deletes nothing. Members keep their past results on My Training,
  and switching back shows them again.

## Where to find it

<!-- video: 16-training-08-test-records.mp4 -->
<!-- /video -->

| Who                 | Where                                                                                                                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every member        | **Training → Skills Testing** (`/training/skills-testing`): **Available Tests** and **My Results** (a finished or voided result opens `/training/my-skill-tests/:testId`; one still running resumes) |
| Every member        | **My Training → Skills Tests**, each result opening read-only at `/training/my-skill-tests/:testId`                                                                                                  |
| Training officers   | **Training Administration → Evaluations → Skills Test Templates** (the skill sheets plus the summary cards)                                                                                          |
| Training officers   | **Training Administration → Evaluations → Skills Test Records** (every official test, the validation queue and the export)                                                                           |
| Visibility settings | **Training Administration → Settings & Data → Member Visibility → Skills-Test Results** (department default for what members see of a result)                                                        |

Training Administration is `/training/admin`, which requires `training.manage`.

## Permissions

"Officer" below means a member whose position holds `training.manage`.

| Action                                                      | Who                                                                         |
| ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| Create, edit, publish, duplicate or archive a template      | `training.manage`                                                           |
| Browse and import the built-in skill sheet library          | `training.manage`                                                           |
| Start, score and complete a test — **official or practice** | Any signed-in member (they become the examiner)                             |
| Look up a candidate by name                                 | `training.view` **or** `training.manage`                                    |
| Validate (accept), send back, void or release a result      | `training.manage`                                                           |
| Add or remove a named viewer on a test                      | `training.manage`                                                           |
| Email results, export test records to CSV                   | `training.manage`                                                           |
| Cancel an unfinished test                                   | `training.manage`, or the test's examiner until an officer has validated it |
| Delete a **practice** run                                   | The candidate, the examiner or an officer                                   |
| Delete an **official** result                               | Nobody — it is voided instead                                               |
| Set the department's disclosure defaults                    | `training.manage` or `training.configure`                                   |

A member starts a test only on a sheet they can see, and on an **Assigned
Members Only** sheet, below officer, only with themselves as the candidate.

A member who opens a test they are not party to gets **"not found"**, not
"forbidden": telling someone a record exists that they may not read is itself
a disclosure.

---

## Building a skill sheet

<!-- video: 15-skills-01-sheet.mp4 -->
<!-- /video -->

<!-- video: 8co-who-sees-a-sheet-vertical.mp4 -->

> **Short:** [Who Can See a Skill Sheet](https://www.youtube.com/shorts/tzF83YCLDNw)

<!-- /video -->

<!-- video: 8dk-skill-sheet-builder-problems-vertical.mp4 -->

> **Short:** [When the Skill Sheet Won't Save](https://www.youtube.com/shorts/A6Ef1QHf_eI)

<!-- /video -->

**Training Administration → Evaluations → Skills Test Templates → New Template** (or
**Add from library** to copy a ready-made starter sheet).

1. **Template settings** — name, category, visibility (**All Members**,
   **Officers Only** or **Assigned Members Only** — a member sees an
   assigned-only sheet once a skills test on it names them as the candidate,
   and below officer may start a test on it only with themselves as the
   candidate; before 2026-12-12 it behaved as **Officers Only**), description,
   optional **Global Time Limit (minutes)**, **Passing Percentage (%)**, optional
   **Valid for (months)** (1–120), tags, and two scoring switches:
   - **Require all critical criteria to pass** — any failed critical step fails
     the test whatever the score.
   - **Count Pass/Fail steps toward the overall percentage** — off on a new
     template; when on, each Pass / Fail step is worth points (1 unless set).
2. **Sections and steps** — **Add Section**, then **Add Criterion** inside it.
   Each step has a type: **Pass / Fail**, **Numeric Score** (needs **Max
   Points**; this is how you weight a step), **Timed Task** (its own time
   limit), **Checklist**, or **Statement** (text read aloud, never scored).
3. **If this step is failed** (Pass / Fail, Checklist, Timed Task) — _Recorded
   only_, _Worth points — earned by passing_, or _Deducts points — taken off if
   failed_. This decides what a failure **costs**; **Critical** decides whether
   it **ends the test**. A step can cost points without being critical.
4. **Critical** — tick for steps that must pass. A critical Numeric Score step
   also gets **Passing Points**, which cannot exceed Max Points.
5. **Linked Training Requirement (optional)** — a training-program requirement
   that passing this sheet completes.
   Up and down arrows beside each section and step change their order.
6. **Save Draft**, then **Publish**. Publishing needs at least one section with
   at least one step.

**Editing a published template** is allowed (**Save Changes**) and raises its version on every
save. Every test keeps a frozen copy of the sheet it was created against, so an
edit never moves a recorded mark or turns a recorded pass into a fail.
**Archive** stops a sheet being offered for new tests without deleting it;
archived templates cannot be edited or brought back. **Duplicate** makes a draft copy, its
name trimmed so " (Copy)" fits the 255-character column; the button is
disabled while a copy is being made _(2026-12-01)_.

**View is read-only** _(2026-12-08, #5016)_. The **View** (eye) icon on a
template row opens a page with the settings (**Category**, **Visibility**,
**Passing Percentage**, **Time Limit**, **Critical Failure Policy**, **Valid
For**, the linked requirement, tags) and every section's steps as text, with
**Print** and **Edit Template**. The **Edit** (pencil) icon opens the builder.
Before, both opened the builder.

**A problem is marked where it is** _(2026-11-23, #4609)_. Every open problem
is flagged on its control and listed in **Fix these and save again**
("Section 1, Criterion 2: …"); a collapsed section holding one opens. A new
template is created only once nothing is flagged. **Save Draft** on an
existing template saves each setting it can (_"Template saved, except
template name"_; the refused setting keeps its stored value), but sends the
sheet only when no section or step is flagged, because the update replaces the
sheet whole. Rules the API does not enforce — a checklist step with no items,
a statement with no text, a deduction with nothing to come off — still hold
the sheet back on save as well as on publish. **Publish** waits until nothing
is flagged. A 422 on `sections.N.criteria.M.*` is shown on the sheet as a
whole. Cancel and leaving ask before discarding. Officer guide:
[When the builder finds a problem](https://github.com/thegspiro/the-logbook/blob/main/docs/training/09-skills-testing.md#when-the-builder-finds-a-problem-2026-11-23).

## Running a test

<!-- video: 15-skills-02-running.mp4 -->
<!-- /video -->

<!-- video: 15i-any-member-examines-vertical.mp4 -->

> **Short:** [You Don't Have to Be an Officer to Run a Skills Test](https://www.youtube.com/shorts/_clTlVuDNsU)

<!-- /video -->

1. Start from **Training → Skills Testing → Available Tests** (tap a sheet), or
   from **Skills Test Records → Start Test**.
2. Choose the sheet and the **Test Mode** — **Official Evaluation** or
   **Practice Run**. Officers start on Official; other members start on
   Practice.
3. **Select Candidates** by typing at least two characters of a name. The
   lookup returns names only, at most 15 matches, active members only. Several
   candidates create one test each.
4. Officers can point an official test at a different requirement under
   **Counts Toward Requirement**.
5. **Begin Evaluation** opens the scoring screen with you as examiner.

While a test is in progress:

- **It saves itself.** If someone else saved the same test after you opened
  it, your save is refused and autosave stops rather than overwrite them —
  choose **Reload current results**.
- **It works without signal** for a test opened on the device while it had
  signal. Scoring is kept on the device and sent on reconnect; a refused
  submission stays on the device until you choose to discard it. **Sign Out**
  warns before deleting unsent evaluations; an idle-timeout sign-out cannot ask.
- **The clock records what the examiner measured**, starting on the first real
  action. A resumed test is marked **Timing not verified** on its scorecard.

### Separation of duties

<!-- video: 15j-not-your-own-vertical.mp4 -->

> **Short:** [You Can't Sign Off Your Own Skills Test](https://www.youtube.com/shorts/_UAe4DAh7oY)

<!-- /video -->

The examiner and the candidate on an **official** test must be different
people, and nobody — officers included — can score, complete, validate, void
or send back an official test in which they are the candidate. Practice runs
are exempt. Since 2026-12-13 the screens leave those actions out on an
officer's own result: the result page's **Officer actions** says another
training officer has to decide it, and its **Skills Test Records** row reads
**Another officer decides this one**, with no validate or void icon and no bulk
checkbox. **Release** is still offered.

## Pass or fail

<!-- video: 15k-deduct-not-fail-vertical.mp4 -->

> **Short:** [A Lost Point Is Not a Failed Test](https://www.youtube.com/shorts/geQ8D1dvX8Q)

<!-- /video -->

On **Finish & Review**, every step needs a result; a non-critical step can be
recorded **Not observed** with a reason. **Submit Test** locks the marks.
After that only notes can be added through the API; a save that changes a mark
is refused with "A completed test's marks cannot be changed…" _(2026-11-30)_.

Results are matched to steps by position, not by name, so two steps (or two
sections) may share a label and each is graded on its own mark _(2026-11-30;
before, the second read the first one's mark)_.

The candidate **passes** when both hold:

1. The percentage (points earned ÷ points available) is at or above the
   **Passing Percentage**.
2. If **Require all critical criteria to pass** is ticked, every critical step
   passed.

If nothing on the sheet carries points, the test has no percentage and the
result rests on the critical steps alone. That is also why a candidate can
**fail at 100%**: full marks on every scored step, but a missed critical Pass /
Fail step. The scorecard names the step that decided it.

## Officer validation

<!-- video: 15-skills-03-validate.mp4 -->
<!-- /video -->

Because any member can examine, an official result from a member without
`training.manage` is a **submission, not a record** until an officer validates
it. Until then it completes no requirement, spends no attempt, is left out of
the pass rate and average score, and shows the candidate **Awaiting
validation** with the outcome withheld. A test an officer completes is
validated in the same step.

To work the queue: **Skills Test Records**, status filter **Needs Validation**
(or the **Needs Validation** card on Skills Test Templates). On a result,
**Officer actions** offers:

- **Accept result** — the result counts. Several rows can be accepted together.
- **Send back to examiner** — reopens an unvalidated submission with every mark
  intact (reason of at least 10 characters). The candidate is not told. Since
  2026-12-01 it also withdraws any earlier release, so the corrected result
  waits for a release under "on release".
- **Void result** — the rejection path (see below). The candidate's list and
  result page read **Voided** and they get an in-app notice _(2026-12-22)_, without
  the reason, the officer's name or the outcome. The void dialogs say so.

## Practice mode

<!-- video: 15-skills-08-practice.mp4 -->
<!-- /video -->

<!-- video: 15h-practice-vertical.mp4 -->

> **Short:** [Any Member Can Run a Practice Test](https://www.youtube.com/shorts/lmqelwZpWag)

<!-- /video -->

A practice run never touches records, compliance or statistics, never uses an
attempt and never needs validation. Any member may run one on themselves or a
peer; the candidate sees it on My Training and can discard it. Practice runs
are deleted automatically after **one year** by default (the
`practice_skill_tests` retention class). A sheet marked **Officers Only** stays
officers-only in practice too.

## Who sees a result

<!-- video: 15-skills-05-visibility.mp4 -->
<!-- /video -->

<!-- video: 15c-deliver-in-person-vertical.mp4 -->

> **Short:** [Deliver a Failure in Person](https://www.youtube.com/shorts/t-5O3hC2lXQ)

<!-- /video -->

<!-- video: 15d-scores-only-vertical.mp4 -->

> **Short:** [Your Notes Aren't Always for the Candidate](https://www.youtube.com/shorts/zZbLVdKv-Xc)

<!-- /video -->

Three separate questions, resolved test → template → department default:

| Question             | Choices                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| What the member sees | **Full results** (default), **Scores only** (no written notes), or **Nothing**                  |
| When they see it     | **As soon as the examiner submits** (default), or **Only after an officer releases the result** |
| Who else can see it  | Named viewers on one official test (a preceptor or FTO), or positions ticked on the template    |

- The department default is set under **Training Administration → Settings &
  Data → Member Visibility → Skills-Test Results**; a template's **Result Disclosure** group
  overrides it (each dropdown starts on **Inherit**, and names what it inherits).
- A viewer never sees more than the candidate does.
- A withheld result is **absent** from the member's list rather than shown as
  forbidden, so an empty list does not prove no test was taken.
- Release a held result with the release icon in Skills Test Records, or
  **Release to candidate** on the result once it is accepted. The icon is not
  offered on a result still awaiting acceptance, and is disabled while its
  release is sent _(2026-12-01)_. Releasing a result the candidate could
  already read sends no second notice _(2026-12-08, CS8-1)_.
- Emailing and printing a result follow the same rules for the reader.

## Void, cancel, delete

<!-- video: 15-skills-07-withdraw.mp4 -->
<!-- /video -->

<!-- video: 15b-void-cancel-delete-vertical.mp4 -->

> **Short:** [Void, Cancel, Delete: Which One?](https://www.youtube.com/shorts/IFChB5OvPqQ)

<!-- /video -->

| Action                    | For                                          | Effect                                                                                                               |
| ------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Void result**           | A completed **official** result              | Kept, with the reason (10+ characters) and officer; leaves the totals; gives back any requirement the pass completed |
| **Cancel**                | A test abandoned part-way, never scored      | Closed out with partial marks kept; no result, no attempt used; reason optional                                      |
| **Delete** / **Discard**  | A **practice** run                           | Removed                                                                                                              |
| **Send back to examiner** | An unvalidated submission needing correction | Reopened for the examiner                                                                                            |

## Attempt limits

If the linked requirement sets a maximum number of attempts, it is checked when
a test is created **and** when the result is accepted. An attempt is spent at
**validation**: voided results, practice runs, unvalidated submissions and
unfinished tests never use one. A requirement already completed, verified or
waived has no limit, so recertification testing is unaffected.

## Printing

- **Blank skill sheet** — the print icon on a template's row: the sheet as a
  paper form with marking boxes, for places with no signal.
- **Completed scorecard** — **Print** on a finished result. It is trimmed to
  the reader's disclosure level before it leaves the server; a result awaiting
  validation cannot be printed. Practice runs print marked **Practice attempt —
  not an official record**.

Both open in a new tab, so a pop-up blocker can stop them silently.

## How it connects to compliance

- An **official, validated pass** from a linked sheet completes that
  requirement on the candidate's **active program enrollment**.
- **Valid for (months)** puts the skill on the member's **Upcoming Expirations
  & Due Dates** list on My Training about six months before it lapses.
- A skills test **does not create a training record or add hours**. Department
  requirements graded in the Compliance Matrix read training records, so a
  pass does not on its own satisfy one — see
  [Training Compliance Calculations](Training-Compliance-Calculations).

## Gotchas

- **"Template must be published before it can be used for testing"** — publish
  it first.
- **A member ran a test and nothing shows on the candidate's record** —
  expected until an officer validates it.
- **Pass Rate / Avg Score show "—"** — no validated official test yet; both
  count validated results only and lag a review queue.
- **Export is greyed out** — it needs a date range of a year or less (366 days).
- **Date range uses the department's days** _(2026-11-30)_ — the filter and the
  export count a test on the date in the department's time zone, as the list
  shows it, not on its UTC date.
- **Passing Points disappeared** — it only shows on critical Numeric Score
  steps; unticking Critical keeps the stored value.
- **A test started offline** is refused on reconnect if the sheet was edited in
  the meantime; the scoring stays on the device.
- **A red notice with Try again** _(2026-12-01)_ — the list (records, the
  review queue, templates, Available Tests, My Results) failed to load; it is
  not empty. Before, the queue read "Nothing waiting on you" and the templates
  tab "No templates found". _(2026-12-08)_ Start Skill Test's template list,
  the member's own result and opening a test do the same; before, they read
  "No published templates found" or that the result "isn't one of yours".
- **A test for a member who has left** — refused, practice included, for anyone
  whose account is not active or probationary (CS7-11, 2026-12-22).

More: [Troubleshooting](Troubleshooting#skills-testing-module-issues).

---

## For developers

- **API prefix:** `/api/v1/training/skills-testing`, gated on the `training`
  module. Templates: `/templates` (CRUD; `DELETE` archives), `/templates/{id}/publish`,
  `/templates/{id}/duplicate`, `/library`, `/library/{slug}/import`. Tests:
  `/tests`, `/tests/{id}`, `/complete`, `/validate`, `/tests/bulk-validate`,
  `/release`, `/return`, `/void`, `/cancel`, `/discard`, `/viewers`,
  `/email-results`, `/tests/export/csv`. Also `/candidates` and `/summary`.
- **Models:** `SkillTemplate`, `SkillTest`, `SkillTestViewer` and the
  `ResultDisclosure` / `ResultRelease` enums in `app/models/skills_testing.py`.
- **Service:** `app/services/skills_testing_service.py` (`calculate_test_result`
  is the pure scoring function). The practical-skills method is read by
  `get_practical_skills_method` in `training_module_config_service.py`.
- **Frontend:** routes in `frontend/src/modules/training/routes.tsx` behind
  `SkillsTestingRoute`; the offline queue is `frontend/src/utils/skillsTestOffline.ts`.

## Related

- [Training](Module-Training) — the parent module, including its skills-testing permission matrix
- [Training Compliance Calculations](Training-Compliance-Calculations)
- [Compliance](Module-Compliance)
- [Role System](Role-System)
- [Troubleshooting](Troubleshooting#skills-testing-module-issues)
