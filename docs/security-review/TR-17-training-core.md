# Security Review 17 — Training Core

**Prefix:** `TR` · **Iteration:** 17 · **Reviewed:** 2026-10-19 (pass 9),
2026-10-24 (pass 10), 2026-10-26 (pass 11), 2026-10-29 (pass 12), 2026-11-02
(pass 13), 2026-11-08 (pass 14), 2026-11-21 (pass 15), 2026-11-25 (pass 16),
2026-11-29 (pass 17), 2026-12-03 (pass 18), 2026-12-05 (pass 19), 2026-12-12
(pass 20), 2026-12-24 (pass 21) · **PR:** see `PROGRESS.md`'s **Open PR** row

**Backend:** `api/v1/endpoints/training.py`,
`api/v1/endpoints/training_programs.py`,
`api/v1/endpoints/training_sessions.py`,
`api/v1/endpoints/knowledge_tests.py` (added in pass 12 — see that pass's
scope-correction note; closes the gap `docs/KNOWN_LIMITATIONS.md`'s "Training
— Online Knowledge Tests Have No Owning Feature" entry flagged),
`api/v1/endpoints/shift_evaluation_templates.py`,
`api/v1/endpoints/shift_evaluations.py` (both added in pass 13 — see that
pass's scope-correction note; EC-14 pass 14 explicitly disclaimed ownership
of this surface and left it for whichever row claimed it),
`api/public/shift_evaluations.py` (added pass 15 — the preceptor-link
no-login surface; see pass 15's own scope note),
`services/training_service.py`, `services/training_program_service.py`,
`services/training_session_service.py`, `services/training_compliance.py`,
`services/training_requirement_removal.py`, `services/training_course_names.py`,
`services/cert_alert_service.py`, `services/shift_evaluation_service.py`
(pass 13), `services/shift_evaluation_template_service.py` (pass 13),
`services/requirement_override_service.py` (pass 14 — new, serves only
`training.py`'s three override routes),
`services/shift_evaluation_link_service.py` (added pass 15 — preceptor links),
`services/training_course_links.py` (added pass 15 — Course Links + undo),
`services/requirement_seat.py` (added pass 17 — credited-seat business rule,
serves only `training.py`'s three requirement write routes),
`mcp/tools/training.py`,
`models/training.py`, `models/knowledge_test.py` (pass 12),
`models/shift_evaluation.py` (pass 13),
`models/training_course_link.py` (added pass 15),
`schemas/training.py` (in scope since pass 5 — missing from this header
through pass 19; added here as a correction, not a scope change),
`schemas/training_program.py`, `schemas/knowledge_test.py` (pass 12),
`schemas/shift_evaluation.py` (pass 13),
**absorbed pass 20, load-bearing for `training.py`'s course-qualification
gate and already spot-checked sound by Scheduling's own pass 20 as "Training's
own declared scope (Feature 17/18)":** `services/qualification_service.py`,
`services/department_qualification_service.py`,
`services/qualification_import_service.py`,
`api/v1/endpoints/qualifications.py`, `api/v1/endpoints/member_qualifications.py`,
`models/qualification.py`, `schemas/department_qualification.py`,
`schemas/member_qualification.py`
**Frontend:** `modules/training`, and the pipeline/program pages under
`src/pages/` and `src/components/training/` (spot-checked, not read
line-by-line, in pass 11), including the knowledge-test pages
(`MyKnowledgeTestsPage.tsx`, `KnowledgeTestAttemptPage.tsx`,
`KnowledgeTestsTab.tsx`, `knowledgeTestService.ts`) added in pass 12, and the
shift-evaluation pages/components added in pass 13
(`pages/training/ShiftEvaluationSettingsPanel.tsx`,
`pages/scheduling/ShiftEvaluation*.tsx`,
`components/training/ShiftEvaluation*.tsx`,
`components/training/EvaluationRequirementFields.tsx`,
`utils/shiftEvaluations.ts`, `utils/shiftEvaluationTemplates.ts`)
**Migrations:** `a0195b397bf3` (pass 11, `program_enrollments.
completion_reason`), `7c2e9a41b6d3` (2026-10-05, the three knowledge-tests
tables — reviewed for the first time in pass 12), `3d0b6b6be048` (pass 13,
shift evaluation templates), `5781476f2012` (pass 13, shift evaluations),
`e059227da2c0` (pass 13, the three shift-evaluation requirement types),
`89cfef37cca8` (pass 14, session-attendance requirements), `9446e373c7a3`
(pass 14, Chief requirement overrides), `400ce5009f5e` (pass 14, outside-shift
evaluations), `bd8fc0c4a941` (pass 14, training-record match keys and backfill),
`103bffdb9528` (pass 17, `training_requirements.credited_seat`)

---

## Owner decision applied (2026-10-05) — certification name matching

`docs/KNOWN_LIMITATIONS.md` → "Training — Credit From Event Attendance"
flagged that `certification_record_matches` credited a CERTIFICATION
requirement from any record whose course name contained the requirement's
name. The owner chose to keep that match for legacy records only. The
matcher now applies it to a record completed on or before the requirement's
new `name_match_until` column (undated records by `created_at`); migration
`60aaf273de27` sets it to the day it runs on every existing requirement, and
requirements created since carry none. Because every grader calls the one
matcher, the matrix, `compute_org_compliance_pct`, the annual report, the
profile card, My Training and the competency matrix change together.
**Reported figures move** for members whose only credit for a certification
was a course-name substring on a record completed after the upgrade.

The bounded record load (`graded_records_clause`, TR4-2 below) needs no
change and stays exact: a certification still selects the member's whole
completed history (or everything since a freshness cutoff), because the
registry-code, course and type matches carry no date bound; the cut-off only
narrows what the grader accepts from that superset.
`tests/test_certification_name_match_cutoff.py` covers the matcher and every
grader; `tests/test_graded_records_bounded_load.py` still compares bounded and
unbounded grading figure for figure.

## Pass 3 (2026-09-04) — Codex follow-up: 1 fix, 1 flagged, 1 corrected claim

**PR:** [#2217](https://github.com/thegspiro/the-logbook/pull/2217) merged
at its stale first-draft state before this correction could be pushed to
it (CLAUDE.md pitfall #24 — the same race that hit #2213; see
`PROGRESS.md`'s Log for detail). The fix carried forward through four more
recovery branches/PRs of the identical shape, three of which again raced an
in-progress Codex review and had to move on in turn:
[#2218](https://github.com/thegspiro/the-logbook/pull/2218) (rounds 1-3,
premature merge) → [#2220](https://github.com/thegspiro/the-logbook/pull/2220)
(round 4, premature merge) → [#2221](https://github.com/thegspiro/the-logbook/pull/2221)
(round 5, premature merge) → **[#2222](https://github.com/thegspiro/the-logbook/pull/2222)**
(rounds 6-9, `claude/security-review-training-core-tr3-round6`), which
**merged cleanly** — the first merge in this pass not to race an
in-progress review, closing out the TR3-1 finding after nine rounds total.
See `PROGRESS.md`'s Log for each recovery's detail.
**Scoped since pass 2's merge:** `0b8b5bd4` (PR #1981).

> **Correction (Codex review of this PR).** The first draft of this section
> claimed "no findings, no code changes" and described two things as
> "already reviewed"/"clean" that were not quite either. Codex raised three
> comments; all three real. One is a genuine bug in this feature's own code
> (fixed below); the other two are corrections to this draft's own claims,
> not new code defects. The section below is the corrected one.

Diffed the seven declared files (six pass-1 files plus `training_compliance.py`,
already declared) against the pass-2 merge commit, plus a fresh grep for any
other file instantiating `TrainingService` or importing the training models —
one found, `app/mcp/tools/training.py`, reviewed below as a scope addition
(the same class of gap Codex caught in the Events pass immediately before
this one: a feature-specific MCP tool file added after the last pass and
never swept in).

**Of the seven, two changed:** `services/training_service.py` (+329/-91)
and `services/training_compliance.py` (+27/-14). `training.py`,
`training_programs.py`, `training_sessions.py`, `training_program_service.py`,
and `training_session_service.py` are byte-identical to pass 2 — confirmed
via `git diff --stat`, not assumed. No new migration touches any table this
feature owns (checked `alembic/versions/` by content, not filename — several
new migrations matched a bare `training` grep only inside the word
"cons**training**" or by restoring `training.*` permission strings across
seeded positions, which is the Permissions & roles feature's own domain, not
this one's).

**Two adjacent files this feature also declares carry another feature's
already-reviewed fix, not new surface of this one's:** `models/training.py`
(+109/-4) and `types/training.ts` (+32/-9) are both misleadingly-named shared
files. The former's entire diff is `Shift`/`ShiftTemplate`/
`ShiftTemplateEquipmentCheck` — Scheduling's models, already reviewed in
`SCH-15-scheduling.md` pass 3 (the `equipment_check_template_ids` feature).
The latter's entire diff is `ComplianceProfile*`/`ComplianceConfig*` type
widenings citing `CMP2-2`/`CMP2-3`/`CMP2-4` — the Compliance feature's own
security-review fixes (Pitfall #1 explicit-null-vs-omitted correctness for
its config forms). `training_compliance.py`'s own change
(`compute_org_compliance_pct`) is likewise cited as **CMP2-3** in its own
comment — read directly to confirm the fix is what it claims: `if profile.
required_requirement_ids is not None:` now correctly treats an explicitly
empty list as "zero requirements," and the threshold-override reads were
un-nested from that same conditional so they apply whenever the profile
matched, independent of whether it also overrides the requirement list.
Correct, matches the CMP2-3 description, not a re-finding.

> **Correction (Codex): `schemas/training.py`'s SSRF-hardening change was
> not, in fact, already reviewed.** The first draft claimed this — a
> `field_validator` on `ExternalProviderConfig`'s four endpoint fields,
> using `relative_endpoint` — belonged to and was covered by feature 18
> ("training extended"). Codex checked the dates: the validator landed
> September 2, after Training Extended's own pass 2 (August 29), and
> feature 18's pass 3 has not run yet — so nothing had actually reviewed it,
> and feature 18's own declared file list doesn't name `schemas/training.py`
> at all, which could have let it fall through that future pass too.
> Reviewed it directly here instead of continuing to defer it:
> `relative_endpoint` (`app/utils/ssrf_transport.py`) rejects any value that
> isn't a bare path starting with a single `/` (no scheme, no netloc, no
> `//` protocol-relative trick, no fragment) — correct for its purpose. More
> importantly, the actual outbound call sites in
> `external_training_service.py` (`join_endpoint(provider.api_base_url,
records_endpoint)`, four call sites) already run every configured endpoint
> through this exact same `relative_endpoint` check at request time,
> independent of whether the schema validates it at save time — confirmed by
> reading `join_endpoint`'s own body. So this schema-level addition is
> defense-in-depth (an early, clean 400 instead of a 500 deep in an outbound
> call), not the closing of a live gap: the SSRF vector was already closed
> at the point that actually matters. Not a finding against this feature,
> and — now that it has actually been read — not an open item to hand to
> feature 18 either.

**`training_service.py`'s diff is squarely this feature's own: an N+1
performance rework, org/tenant isolation preserved throughout.**
`check_requirement_progress` gained optional `requirement`/
`completed_records` parameters so a caller checking many requirements for
one member (`get_requirements_progress_for`, new) can preload the member's
completed records **once** and have every requirement's check filter that
same in-memory set, instead of each requirement issuing its own query.
Read every branch (HOURS, CERTIFICATION, SHIFTS, CALLS, and the
skills/checklist fallback) to confirm the in-memory path filters
identically to the SQL path it replaces (training_type, required_courses,
frequency window via `_windowed()`/`_all_completed()`):

- The preload itself (`get_requirements_progress_for`) is the only place
  `TrainingRecord` rows are fetched for this path, and it filters
  `user_id`, `organization_id`, and `status == COMPLETED` before anything
  downstream ever sees a row — every requirement's in-memory filtering
  inherits this scoping; there is no path where a preloaded row could
  belong to another org or another member.
- `get_all_requirements_progress` (TR-12's original fix site) no longer
  does its own `User` lookup at all — that responsibility moved to
  `get_applicable_requirements`, which already carries an org-scoped
  `User` query (`User.id == ... , User.organization_id == ...`, confirmed
  at its current location). `generate_training_report`'s tier-exemption
  block (TR-12's other fix site, using the locally-aliased `_User`, which
  is why a bare `select(User)` grep alone would have missed it — checked
  both spellings) still carries its own org filter, unchanged.
- Only columns the checks actually read are preloaded
  (`_PROGRESS_RECORD_COLUMNS`, a fixed tuple — never notes, attachments, or
  anything PHI-adjacent beyond what these checks already handled), loaded
  as plain rows rather than ORM instances specifically to avoid colliding
  with a fully-loaded copy of the same row already in the session.
  `_preload_window` bounds the date range read to the union of what the
  page's own requirements can use, returning `None` (no bound — read
  everything) only when a requirement type that inherently ignores the
  window is present (certification, or biannual hours' expired-cert
  override) — matches `check_requirement_progress`'s own per-requirement
  window logic exactly, so the preload can't under-fetch what a later
  per-requirement check needs.
- No new client-supplied FK, no new unauthenticated route, no schema
  change. `training.py` (the endpoint file) is untouched, so
  `get_training_dashboard_summary` (TR2-4, flagged, unbounded per-request
  scan) is not this refactor's target and remains exactly as flagged —
  confirmed, not assumed, since the file has zero diff.

### Scope addition — `app/mcp/tools/training.py` (following the EV-16 lesson)

Not part of any prior pass's declared scope; predates this diff (unchanged
in it) but was never swept into a security-review pass. Read in full (170
L, 4 tools): `list_expiring_certifications` and `list_member_training_records`
are both directly org/member-scoped and paginated with a real `total` count
(the former org-wide with a bounded `days_ahead` clamped to 1–730 days, the
latter through `require_member` — the same shared, already-reviewed
org-scoped-or-`ValueError` helper the Events MCP tools use). `get_member_
training_summary` and `get_member_requirements_progress` both resolve the
target member through `require_member` before calling into
`TrainingService`. Tenant isolation is correct on all four; no cross-org
or cross-member read is reachable.

> **Correction (Codex): `get_member_requirements_progress` is not fully
> bounded, and the first draft should not have called it clean.** `limit`
> only bounds the number of _returned_ progress rows. Two unbounded reads
> still happen underneath on every call: `get_applicable_requirements`
> itself has no page bound (mitigated only by the pass-2 finding that
> configuration data — requirements — is naturally small per org, tens not
> thousands); and if the requested page happens to include a CERTIFICATION-
> type requirement (or a BIANNUAL-hours one), `_preload_window` returns
> `None`, so `get_requirements_progress_for` preloads the member's _entire_
> completed-training history rather than a date-bounded slice. Neither is
> new: both are the same characteristic `check_requirement_progress` always
> had per-requirement (a certification check has always ignored the
> frequency window, by design — a cert is valid until it expires, not per
> period), just newly reachable through this MCP tool, which had never been
> reviewed before this pass. **Flagged, not fixed** — same disposition as
> TR2-4, for the same reason: bounding a certification check's window
> without breaking its correctness is a service-level redesign
> (`training_compliance.py`'s date-window logic would need to change what
> "ignoring the window" means for this class of call), not a safe drive-by
> change. Mirrored into `docs/KNOWN_LIMITATIONS.md`.

## Findings (pass 3)

### TR3-1 — LOW/MED (correctness) — `RequirementProgress.days_until_due` was never populated — ✅ FIXED

**Reported by Codex on this PR; confirmed.** All three `RequirementProgress(...)`
construction sites in `check_requirement_progress` set `due_date=requirement.
due_date` but never `days_until_due`, so the field always serialized as its
schema default, `None` — regardless of whether the requirement actually had
a due date. This is pre-existing (none of the three sites is part of this
pass's own diff) and was never caught before because nothing consuming
`RequirementProgress` had an explicit, checkable contract naming the field
until this pass's own `app/mcp/tools/training.py` scope addition — its
`get_member_requirements_progress` docstring promises "days until due
(negative when overdue)" verbatim, which this pass should have verified
rather than taken on faith when declaring that tool "clean."

**Where:** `app/services/training_service.py` — `check_requirement_progress`,
all three `return RequirementProgress(...)` sites.

**Impact:** LOW/MED. Not a tenant-isolation or auth defect — every consumer
of this field (the training UI's own due-date badges, this pass's MCP tool)
simply received a silently-wrong `null` where a real day count belonged, in
both the ordinary and the negative-when-overdue case. An MCP-driven
automation deciding whether to escalate an overdue requirement based on
`days_until_due` being negative would never fire.

**Fix (round 1, incomplete):** computed `days_until_due = (requirement.
due_date - today).days if requirement.due_date else None` once near the top
of the method and passed it to all three construction sites. Verified against
an explicit `due_date` — missed that most requirements don't have one.

**Round 2 — Codex caught the round-1 fix still broken for the common case.**
A `calendar_period` requirement (the default `due_date_type`, covering every
annual/quarterly/monthly requirement) carries no `due_date` of its own — its
deadline is the _end of its evaluation window_, which `_get_date_window()`
already returns as `end_date` and which `evaluate_requirement_detail()`
already uses as exactly this fallback (`effective_due_date = req.due_date if
req.due_date else (end_date if end_date else None)`). Computing solely from
`requirement.due_date` therefore left `days_until_due` (and `due_date`) null
for every calendar-period requirement — the case this fix exists for — and
only worked for the rare requirement with an explicit fixed date. Fixed by
computing `effective_due_date = requirement.due_date or end_date` right after
`_get_date_window()` (before the recency-cutoff logic below it can overwrite
`end_date`), and using `effective_due_date` for both the `due_date` and
`days_until_due` fields at all three construction sites — mirroring
`evaluate_requirement_detail()`'s own fallback rather than duplicating a
divergent one. The `BIANNUAL` cert-expiration override that
`evaluate_requirement_detail()` layers on top of that fallback was left alone:
out of scope for this finding, and unchanged from pre-existing behavior.

**Guard tests:** `test_training_compliance_integration.py::
TestHoursRequirementCompliance::test_days_until_due_is_populated` and
`::test_days_until_due_is_negative_when_overdue` — insert a requirement with
an explicit `due_date` 10 days out / 5 days past, assert the returned
`RequirementProgress.days_until_due` is `10` / `-5` respectively.
`::test_days_until_due_falls_back_to_the_period_window_end` — insert an
ordinary `calendar_period` annual requirement with no explicit `due_date`,
assert `RequirementProgress.due_date`/`days_until_due` resolve to the
window's Dec 31 end date rather than `None` — this is the test that would
have caught round 1's gap.

**Round 3 — Codex caught round 2's own fallback broken for `rolling`
requirements.** `effective_due_date = requirement.due_date or end_date`
is correct for `calendar_period` (`end_date` really is the period's
deadline) but wrong for `due_date_type="rolling"`: `_get_date_window()`
always returns `today` as `end_date` for a rolling requirement — it is a
trailing evaluation window (`today - rolling_period_months` to `today`),
not a deadline — so round 2 reported `due_date=today` /
`days_until_due=0` for every rolling requirement regardless of when it
was last completed. A rolling deadline is genuinely defined as _last
applicable completion + the configured interval_, which has no
relationship to the evaluation window at all. Fixed by adding a third
branch (`explicit due_date` → `rolling` anchor → `calendar_period` window
fallback, in that order) that resolves the rolling case via a new
`_rolling_due_date()` helper: the latest completed record matching the
requirement's `training_type` (mirroring the filter every other branch of
`check_requirement_progress` already applies), plus
`rolling_period_months`, via the preloaded `completed_records` when given
or a `MAX(completion_date)` query otherwise. Returns `None` — not `today`
— when the member has no applicable completion yet, since there is no
anchor to compute a deadline from and reporting "due today" for an
untouched requirement would be actively misleading.

While fixing this, found and fixed the same latent bug in the sibling
function `evaluate_requirement_detail()` (the `/my-training` endpoint's
own detailed-breakdown path) — it uses the identical `req.due_date or
end_date` fallback this pass's round 2 had copied, and reading it closely
after Codex's finding confirmed it has carried the exact same rolling-mode
flaw since it was introduced (pass 1, PR #1851), independent of anything
in this pass's diff. Not reported by Codex on this PR (out of this PR's
declared diff, and evaluate_requirement_detail's own days_until_due logic
predates this pass entirely) — found by inspection while fixing the
sibling copy of the same pattern, and fixed in the same commit per
CLAUDE.md's "no acceptable pre-existing errors" rule rather than left for
a future pass to rediscover. Uses the same anchor logic, adapted to work
in-memory against the already-fetched `member_records` list (this
function takes no `db` session) instead of a query.

**Guard tests (round 3):**
`test_training_compliance_integration.py::TestHoursRequirementCompliance::
test_days_until_due_for_rolling_requirement_anchors_on_last_completion` and
`::test_days_until_due_for_rolling_requirement_with_no_completion_is_none`
for `check_requirement_progress`;
`test_training_compliance.py::TestEvaluateRequirementDetailFields::
test_days_until_due_for_rolling_requirement_anchors_on_last_completion` and
`::test_days_until_due_for_rolling_requirement_with_no_completion_is_none`
for `evaluate_requirement_detail`. All four confirmed failing (reproducing
`due_date=today`/`days_until_due=0`) against the round-2 code before the
round-3 fix, via `git stash` on just `training_service.py`.

**Round 4 — Codex found three more gaps in round 3's own rolling-anchor
fix**, all real:

1. **No `certification_period` branch at all.** The fallback chain
   (`explicit due_date` → `rolling` anchor → `calendar_period` window end)
   never checked for `due_date_type="certification_period"`, so a
   certification-period requirement fell through to the window-end
   fallback: `None` for a BIANNUAL-frequency cert requirement (no window
   at all) or the calendar year end for any other frequency — neither of
   which is the certificate's actual expiration date. A
   certification-period requirement never resets on a schedule; it comes
   due when the currently-held certificate itself expires. Fixed with a
   new `_certification_due_date()` helper: the latest matching completed
   record's own `expiration_date` (mirroring `check_requirement_progress`'s
   own CERTIFICATION branch — latest matching completion, by completion
   date, then read that record's expiration), `None` when the member holds
   no matching certification.
2. **Rolling/certification anchor matching used a bare `training_type`
   check, over- and under-matching in opposite directions.** When
   `training_type` was unset (common for a course-specific requirement
   restricted by `required_courses` instead), the round-3 filter matched
   _any_ completed record of any type — Codex's example: an overdue
   course-specific requirement gets a future deadline anchored on an
   unrelated recent record. Swapping in `certification_record_matches`
   wholesale (the obvious fix, and Codex's own suggested reference) turned
   out to be wrong in the opposite direction for non-CERTIFICATION types:
   its OR-of-criteria semantics report _no_ match at all for a requirement
   that legitimately restricts nothing (e.g. "24 hours of any training
   every 24 months," a valid, common rolling HOURS configuration) — a
   round-1-draft regression caught only by this pass's own tests before
   it shipped. Fixed with a new `_anchor_matches()` static method that
   dispatches on requirement type and mirrors each type's own crediting
   filter exactly: `certification_record_matches` for CERTIFICATION;
   `required_courses` membership for COURSES; `training_type` AND
   `required_courses` (each optional) for HOURS; `training_type` only for
   SHIFTS/CALLS; `training_type` or name-substring for the
   skills/checklist fallback. Used by both `check_requirement_progress`
   (via a new shared `_anchor_records()`) and
   `evaluate_requirement_detail()`, replacing round 3's ad-hoc filters in
   both.
3. **The batch/preload path's window bound excludes the very completions
   an overdue anchor needs.** `get_requirements_progress_for` preloads
   `completed_records` once via `_preload_window`, bounded to the union of
   every requirement's own evaluation window — for an ordinary rolling
   requirement, that window is `today - rolling_period_months` to `today`.
   An _overdue_ rolling requirement's anchor is, by definition, older than
   that window, so the preload silently excluded it and the batch/API/MCP
   path reported `None` instead of a correctly negative
   `days_until_due` — while the same requirement, checked standalone
   (`completed_records=None`, an unbounded query), reported correctly.
   Fixed by extending `_preload_window`'s existing unbounded-window
   exemption (already applied to CERTIFICATION and BIANNUAL-hours, for the
   identical reason) to any requirement using a rolling or
   certification-period due date.

**Guard tests (round 4):** `test_training_compliance_integration.py::
TestCertificationCompliance::test_certification_period_due_date_is_the_certs_own_expiration`
and `::test_rolling_anchor_does_not_match_an_unrelated_record` (finding 2,
inserts a real FK-satisfying course + an unrelated newer record via raw SQL
to prove the anchor picks the right one) for `check_requirement_progress`;
`TestMultipleRequirements::test_rolling_due_date_survives_the_batch_preload_window`
(finding 3) for `get_all_requirements_progress`; and the
`test_training_compliance.py::TestEvaluateRequirementDetailFields` mirrors
of findings 1 and 2 for `evaluate_requirement_detail`. All five confirmed
failing against the round-3 code before this fix.

**Round 5 — Codex found two more gaps, both introduced by round 4 itself**,
this time on the new PR (#2220, opened after round 4 merged prematurely —
see `PROGRESS.md`'s Log):

1. **P1 (the more severe): the legacy BIANNUAL override in
   `evaluate_requirement_detail()` unconditionally overwrote round 4's
   correctly-anchored certification-period due date.** That block (added
   long before due_date_type awareness existed) selects the newest
   expiration across _any_ completed record passing a bare `training_type`
   check — not `_anchor_matches` — whenever `freq == BIANNUAL`, with no
   awareness that a certification-period (or rolling) anchor might already
   have computed the correct value earlier in the same function. Concrete
   scenario: an EMT certification due in 30 days, with an unrelated
   certification expiring next year also on file and no `training_type`
   set on the requirement (so the override's filter is a no-op) — the
   override picked the later, unrelated date, silently replacing the real
   deadline. Downstream, `generate_compliance_forecast`'s 90-day at-risk
   list would never surface the actually-overdue-soon EMT renewal. Fixed
   by skipping the legacy override whenever `rolling_months` or
   `due_date_type == "certification_period"` already computed
   `effective_due_date` via the new anchor logic — the override's original
   scope (a BIANNUAL requirement with no due-date-type awareness at all)
   is unaffected. `check_requirement_progress`'s own BIANNUAL handling was
   checked and does _not_ have this bug: it only reads the already-computed
   `effective_due_date` for its early-return's `due_date=` field rather
   than reassigning it.
2. **P2: `_anchor_records` (and `evaluate_requirement_detail`'s parallel
   in-memory filter) dropped every record with `completion_date is None`
   before a certification-period anchor could ever see it**, even though
   `TrainingRecord.completion_date` is nullable and every other
   certification-matching site in this file (four of them) deliberately
   still considers such a record via a `r.completion_date or date.min`
   sort-key fallback rather than excluding it. A completed certification
   with a known `expiration_date` but an unrecorded completion date (e.g.
   a grandfathered/imported record) was silently marked compliant while
   reporting `due_date=None`/`days_until_due=None`. Fixed by removing the
   `completion_date is not None` filter from `_anchor_records` (it now
   returns every record `_anchor_matches`, regardless of completion date)
   and having each caller apply the correct convention itself:
   `_rolling_due_date` still filters `None` internally — a rolling anchor
   genuinely cannot add an interval to an unknown date — while
   `_certification_due_date` and `evaluate_requirement_detail`'s own
   certification-period branch use `r.completion_date or date.min` as the
   sort key, matching the other four sites exactly.

**Guard tests (round 5):**
`test_training_compliance.py::TestEvaluateRequirementDetailFields::
test_biannual_certification_period_keeps_the_matched_certs_expiration`
(P1) and `::test_certification_period_anchor_includes_unknown_completion_date`
(P2) for `evaluate_requirement_detail`;
`test_training_compliance_integration.py::TestCertificationCompliance::
test_certification_period_anchor_includes_unknown_completion_date` (P2) for
`check_requirement_progress` — `check_requirement_progress` needed no P1
test since it doesn't have that bug (see above). All three confirmed
failing against the round-4 code before this fix, via `git stash` on just
`training_service.py`.

**Round 6 — Codex found two more gaps in round 5's own fixes**, on the
next PR (#2221, opened after round 5 merged prematurely — see
`PROGRESS.md`'s Log):

1. **A stale `due_date` left over from a prior `fixed_date` configuration
   defeated the rolling/certification-period anchor.** `RequirementModal.
tsx` seeds its `due_date` form field from the existing row and only
   edits or clears it on the `fixed_date` screen (confirmed by reading the
   component: line 77 seeds state, lines 181-183 submit `due_date`
   whenever it's still truthy alongside whatever `due_date_type` was
   actually selected). An officer switching an existing fixed-date
   requirement to Cert Period therefore leaves the old `due_date` in the
   payload. Every round since round 1 gave `req.due_date`/`requirement.
due_date` top priority unconditionally, so this stale value would
   silently defeat round 4's certification-period anchor (and round 3's
   rolling anchor, sharing the identical root cause though not raised by
   Codex against it directly) — the exact inverse failure mode of P1
   (round 5 fixed the BIANNUAL override clobbering a _correct_ anchor;
   this is a stale explicit date clobbering it instead). Fixed by only
   honoring the explicit `due_date` when the requirement's `due_date_type`
   is _not_ `rolling`/`certification_period` (an `anchored_type` flag in
   both functions) — `calendar_period` keeps its existing, deliberately
   tested precedent of an explicit-date override
   (`test_days_until_due_calculated`) unchanged, since Codex's finding and
   the frontend behavior it traced are specific to switching _out of_
   `fixed_date`, not that combination.
2. **A certification anchor could publish a due date for a record the
   compliance calculation itself rejects as unverifiable.** When a
   requirement sets `recency_days`, `is_recent_enough()` requires a known
   `completion_date` to check a record's freshness — a record with
   `completion_date is None` fails it and is excluded from the actual
   compliance result (`check_requirement_progress`'s own CERTIFICATION
   branch applies `apply_recency` for exactly this). Round 5's P2 fix,
   however, let `_anchor_records` admit that same record for the _due
   date_ calculation regardless, since it deliberately stopped filtering
   on `completion_date` at all. Result: `is_complete=False` (correctly
   unmet) alongside a future `due_date`/`days_until_due` computed from the
   very record the compliance check excluded — a contradiction on the
   same response object. `evaluate_requirement_detail()` needed no
   equivalent fix: its `completed` list already has `apply_recency`
   applied once, upstream of everything including the anchor block, so it
   never received an unverifiable record in the first place. Fixed by
   threading `today` into `_anchor_records` and filtering with the same
   `is_recent_enough()` predicate the compliance calculation uses —
   inert when `recency_days` is unset (matching the round-5 P2 fix's
   behavior for the common case), and correctly exclusionary only when a
   freshness window is actually configured.

**Guard tests (round 6):** `test_training_compliance.py::
TestEvaluateRequirementDetailFields::test_rolling_ignores_a_stale_fixed_due_date`
and `::test_certification_period_ignores_a_stale_fixed_due_date` (finding

1. for `evaluate_requirement_detail`;
   `test_training_compliance_integration.py::TestHoursRequirementCompliance::
test_rolling_ignores_a_stale_fixed_due_date`,
   `TestCertificationCompliance::test_certification_period_ignores_a_stale_fixed_due_date`
   (finding 1), and `::test_certification_period_anchor_excludes_unverifiable_completion_when_recency_required`
   (finding 2) for `check_requirement_progress`. All five confirmed failing
   against the round-5 code before this fix, via `git stash` on just
   `training_service.py`.

**Round 7 — Codex found round 6's own fix drew the line in the wrong
place**, pushed as a further commit onto the same still-open PR (#2222) —
no premature merge this time:

Round 6 excluded `rolling`/`certification_period` from honoring a stale
`due_date`, reasoning that `calendar_period` was unaffected because an
explicit override there was "an established, deliberate override" per
`test_days_until_due_calculated`. Codex pointed out that reasoning doesn't
hold: `RequirementModal.tsx`'s stale-value behavior (seeds `due_date` from
the existing row, only clears/edits it on the `fixed_date` screen) applies
identically when switching to `calendar_period` — there is no UI path that
lets an officer deliberately set both a period configuration _and_ an
override date at once, so a `calendar_period` row carrying a `due_date` is
just as likely to be the same stale leftover, not a real feature. The
existing test had been asserting the bug's shape as if it were a
requirement, and round 6 preserved it as a carve-out for exactly that
reason.

Fixed by replacing the round-6 `anchored_type` (rolling/certification_period)
exclusion with an inclusion list: an explicit `due_date` now wins only when
`due_date_type` is `None` (a legacy row from before the field existed) or
`fixed_date` — never `calendar_period`, `rolling`, or `certification_period`,
all three of which compute their own deadline. This required updating (not
just adding to) two round-1/2 tests in `test_training_compliance_integration.py`
(`test_days_until_due_is_populated`, `test_days_until_due_is_negative_when_overdue`)
that relied on the default `due_date_type="calendar_period"` while asserting
an explicit `due_date` wins — both now pass `due_date_type="fixed_date"`
explicitly, which is what they were actually testing all along. The unit-test
equivalents in `test_training_compliance.py` were unaffected: `_make_requirement`
defaults `due_date_type` to `None`, which the new rule still honors.

**Guard tests (round 7):**
`test_training_compliance.py::TestEvaluateRequirementDetailFields::
test_calendar_period_ignores_a_stale_fixed_due_date` for
`evaluate_requirement_detail`;
`test_training_compliance_integration.py::TestHoursRequirementCompliance::
test_calendar_period_ignores_a_stale_fixed_due_date` for
`check_requirement_progress`. Both confirmed failing against the round-6
code before this fix.

**Round 8 — Codex found rounds 6-7 only masked the symptom, not the root
cause**, pushed as a further commit onto the same still-open PR (#2222):

Rounds 6-7 made `check_requirement_progress`/`evaluate_requirement_detail`
ignore a stale `due_date` for every type but `fixed_date` — but the stale
value itself was still sitting in the database, unpersisted-corrected. Codex
found two other active paths read `requirement.due_date` directly, bypassing
both calculators entirely: the requirements dashboard widget
(`api/v1/endpoints/training.py:330`, rendered by
`frontend/.../widgets/training/index.tsx`) and the requirement detail page
(`frontend/src/pages/TrainingRequirementsPage.tsx`). An officer would see
the calculated (correct) due date on the progress screens and the raw
(stale) one on the dashboard and detail page simultaneously — the
calculators were never going to be a complete fix on their own, because the
bug is in what gets _written_, not just what gets _read_.

Fixed at the actual root: `create_requirement`/`update_requirement`
(`api/v1/endpoints/training.py`) now null out `due_date` whenever the
resulting `due_date_type` isn't `fixed_date` (or unset, for a legacy row) —
regardless of what the client sent, so `RequirementModal.tsx`'s stale-value
behavior can never reach the database in the first place, and every reader
(the two calculators, the two raw-read paths Codex found, any future one)
sees a consistent, correct value with no further per-site patching needed.
`update_requirement` normalizes even when the update payload doesn't
mention `due_date_type` or `due_date` at all, cleaning up a row that
already carries a stale value from before this fix existed the next time
it's touched. The calculators' rounds 6-7 defensive logic is left in place
as harmless, correct defense-in-depth for any row not yet touched since.

**Guard tests (round 8):** new file
`test_training_requirement_due_date_write_normalization.py` — four
`update_requirement` cases (switching away from `fixed_date` to `rolling`
or `calendar_period` clears a stale `due_date`; a genuine `fixed_date`
update keeps its own `due_date`; touching an already-stale row with an
unrelated field change cleans it up) and one `create_requirement` case
(a non-`fixed_date` create ignores a client-sent `due_date`). Four of the
five confirmed failing without the endpoint fix (the "genuine fixed_date
update" case correctly still passed, since it's unaffected).

**Round 9 — Codex found round 8's write-path fix doesn't reach a row
nobody edits**, pushed as a further commit onto the same still-open PR
(#2222):

Round 8's normalization runs on `create`/`update`, which stops _new_
staleness but does nothing for a `calendar_period`/`rolling`/
`certification_period` row that already carries a stale `due_date` and is
never edited again. Until an officer happens to touch it, the same two raw
reads (the dashboard widget, the requirement detail page) keep showing the
pre-fix value — exactly the CLAUDE.md pitfall #20 pattern applied to a
plain column instead of a JSON one: _a write-path fix alone never reaches
a row nobody revisits; it needs a migration to settle the rows already
there._

Fixed with `20260904_0530_bbdaca0844df_backfill_stale_due_date_non_fixed.py`:
a single `UPDATE training_requirements SET due_date = NULL WHERE due_date
IS NOT NULL AND due_date_type IN (...)` for the three non-`fixed_date`
types, guarded on the table's existence (per CLAUDE.md pitfall #26 — even
though `training_requirements` is migration-created, not `create_all`-only,
matching the same defensive check the precedent migration
(`20260903_1300_e3a9c1d5b7f2`, the `email_service` settle) uses).
`downgrade()` is deliberately a no-op: the cleared values were never valid
for these three types (there's no UI path to set both a period/anchor
config and a deliberate override date at once), so there's nothing correct
to restore.

**Guard tests (round 9):** new file
`test_backfill_stale_training_due_date_migration.py` — a real-database
integration test (`db_session`, not a mocked bind) proving the actual
UPDATE statement, including its expanding `IN`-list bindparam, clears
`calendar_period`/`rolling`/`certification_period` rows while leaving
`fixed_date` and legacy (`due_date_type IS NULL`) rows untouched; plus the
standard mocked-bind unit test for the table-missing guard, in the manner
of the `email_service` migration's own test.

### TR3-2 — LOW (abuse resistance) — `get_member_requirements_progress`'s pagination bounds the response, not the scan behind it — ✅ ACCEPTED (owner, 2026-10-05: the ceiling is one member's history)

**Reported by Codex on this PR; confirmed.** See the "Scope addition"
correction above for the mechanism. `limit`/`offset` on the MCP tool
genuinely bound the number of `RequirementProgress` rows returned, but not
the work done to produce them: `get_applicable_requirements` has no page
bound of its own (mitigated by requirements being naturally few per org),
and a page containing a CERTIFICATION or BIANNUAL-hours requirement causes
`_preload_window` to return `None`, preloading the member's entire
completed-training history rather than a bounded slice.

**Not fixed.** Both characteristics are pre-existing in `TrainingService`
(the certification case is deliberate — a cert doesn't expire per period,
so its check has always looked at everything), newly reachable only because
this pass swept `app/mcp/tools/training.py` into scope for the first time.
Bounding the certification case without changing its correctness needs a
service-level redesign of `training_compliance.py`'s date-window logic —
the same class of fix TR2-4 already flagged for `get_training_dashboard_
summary`, and not a safe drive-by alongside this pass's other work.
Mirrored into `docs/KNOWN_LIMITATIONS.md`.

**Impact:** LOW. Per-member, not org-wide — the ceiling on a single call's
work is one member's own training history, not the whole department's, and
every caller is an authenticated MCP principal.

**No regression in any pass-1/pass-2 fix.** Rotation row 17 → see
`PROGRESS.md`.

## Completion gate (pass 3)

| Check                                             | Result                                            |
| ------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | 0 violations                                      |
| `black --check app/ tests/ alembic/`              | clean                                             |
| `isort --check-only app/ tests/ alembic/`         | clean                                             |
| `python3 scripts/validate_migrations.py --strict` | single head, 414 revisions (no schema change)     |
| `pytest tests/ -k "training"`                     | 844 passed, 1 skipped (pre-existing)              |
| `pytest tests/` (full backend suite)              | 10556 passed, 21 skipped (pre-existing), 0 failed |
| `tsc --noEmit`                                    | 0 errors                                          |
| `eslint .`                                        | 0 errors                                          |

---

---

## Scope

This is the training module's first pass through the security-review
rotation, and the largest feature reviewed so far. Module-audit iteration 18
covered the whole training module (8 endpoint files, ~8,100 L, 154 endpoints)
at a mix of full-read and invariant-level depth, followed by 4 app-review
Tier B passes (2026-08-06 through 2026-08-09). The rotation splits that one
module-audit unit into two security-review passes — **this iteration is
"training core"**: `training.py`, `training_programs.py`,
`training_sessions.py`, and their three backing services. `training_
submissions.py`, `training_enhancements.py`, `training_waivers.py`,
`external_training.py`, and the never-yet-audited `course_cohorts.py`/
`course_syllabus.py` are feature 18, "training extended," out of scope here.

**Read in full, not sampled:** all six files listed above. Split across
three parallel reads given the combined size (~11,000 L): `training.py` +
`training_service.py` + `training_compliance.py`; `training_programs.py` +
`training_program_service.py` (the latter grew 36% since the module audit —
treated as largely a first thorough read, since the audit's own caveat says
this file was reviewed "for invariants, not line-by-line" at the smaller
size); `training_sessions.py` + `training_session_service.py`.

## Route inventory

- **`training.py`**: 36/36 routes authenticated. No `.view`-gating-a-write
  found. Per-member PHI routes (`/stats/user/{id}`, `/compliance-summary/{id}`,
  `/reports/user/{id}`, `/requirements/progress/{id}`, `/category-hours/{id}`)
  all still gate via `_require_self_or_training_officer`; `GET /records`
  still self-scopes non-officers to `user_id == current_user.id`.
- **`training_programs.py`**: every route authenticated; every mutating
  route requires `training.manage` except two deliberately member-scoped
  paths (`PATCH /progress/{id}`, `POST /enrollments/{id}/withdraw`), both
  `get_current_user`-gated with ownership/officer checks pushed into the
  service (`acting_user_id` + `can_manage`) — correct design, not a
  permission-inversion.
- **`training_sessions.py`**: 9/9 routes authenticated. Two are deliberately
  `get_current_user`-only, read-only, and documented as such
  (`GET /by-event/{event_id}`, `GET /calendar`); every mutating route
  requires `events.manage` or the narrower `events.reopen_attendance` (split
  from `events.manage` so the person who finalized can't unilaterally
  reopen — mirrors the same split in the events module); `GET
/approve/{token}` requires `training.manage` (attendee PII in the
  response).

No unauthenticated route found in any of the three files.

## Verified good ✅

- **TR-1, TR-2, TR-7 (write + read side), TR-9/TR-10, TR-4 all re-verified
  still hold** in `training.py`/`training_service.py`. TR-3/TR-6/TR-8 live
  in files outside this iteration's scope (`external_training.py`,
  `training_enhancement_service.py`) and were not re-chased.
- **Programs-service tenant isolation re-verified "XC-3 clean"** at the
  36%-larger size: every by-id program/phase/milestone/requirement-link/
  enrollment/progress operation traces to an org-scoped fetch, including the
  progress row lock (`with_for_update(of=RequirementProgress)`).
  `enroll_member` still validates both the program and the target user's org
  membership before enrolling.
- **The idempotent credit ledger is intact.** `apply_requirement_credit`/
  `revoke_requirement_credit` route through `RequirementProgressCredit`,
  guarded by a real unique constraint (`uq_progress_credit_source` on
  `(progress_id, source_type, source_id)`) with an `IntegrityError` fallback
  as the concurrency backstop — the claimed "no double-credit on re-sync/
  re-approve" mechanism, confirmed under the larger file.
- **The training-sessions "dangling FK batch" is resolved, not just still
  dangling — the carried-forward flag is stale.** The module-audit and
  app-review docs list `category_id`/`program_id`/`phase_id`/
  `requirement_id`/`instructor_id` on session-create as unvalidated,
  batched for "a future FK-hardening pass," on the premise that none is
  projected back so there's no live leak. Re-verified in the current code:
  all five are now validated in-org via `TrainingSessionService.
_validate_linkage_ids` (an `is_in_org` call per field), called from
  `create_training_session`, `create_recurring_training_session`, and
  `update_session_linkage`. They are echoed back in
  `TrainingSessionResponse` as bare UUIDs, but grepped app-wide for any
  join/enrichment that would resolve them to a name across orgs — none
  exists, so the "not a leak" half of the premise also still holds. Two
  adjacent items in the same batch, in the same generation call chain, are
  also already fixed: `course_cohort_service.py`'s ad-hoc class creation
  validates `instructor_id`/`location_id`/`category_id`/`requirement_id`/
  `phase_id` in-org, and `event_service.create_recurring_event` validates
  `location_id`/`template_id`. Recommend closing this batch item in
  `docs/module-audit/training.md` and `docs/app-review/training.md` rather
  than carrying it forward again.
- **The multi-table generation transaction** (Events, TrainingSessions,
  EventRSVPs, ProgramEnrollments — actually implemented in
  `course_cohort_service.py`'s `create_cohort`, called from the session-core
  scope via `TrainingSessionService.create_training_session(commit=False)`)
  threads one `organization_id` through every write with no per-table
  re-derivation — no cross-table org-mismatch path found, closing the
  module-audit's own coverage-note concern about this exact transaction's
  "wide blast radius for an org-scoping miss."
- **`EventRSVP` overrides in the training-approval flow are backstopped,
  not a live gap.** `_finalize_training_records`/`submit_training_approval`
  look up an RSVP by `event_id` (org-trusted) **and** client-supplied
  `attendee.user_id` with no explicit `organization_id` filter on that
  query. Traced why this doesn't matter: an RSVP row for a given event can
  only exist for a user already validated in-org at RSVP-creation time
  (self-service RSVP forces `user_id=current_user.id`; manager-added
  attendees are org-validated) — so no cross-org RSVP row could ever exist
  for this query to match, regardless of the `user_id` a caller supplies.
  Verified good, not fixed (nothing to fix).
- **Recurring/generation caps still bounded**: session recurrence delegates
  to `EventService.create_recurring_event`'s 365-occurrence cap; the
  separate cohort-syllabus generation path has its own 200-class cap
  (`MAX_GENERATED_CLASSES`). No unbounded generation path found.
- **RSVP capacity locking** (used by session sign-up via `Event`/`EventRSVP`)
  confirmed correct at both halves of Pitfall #27 in `event_service.py` —
  re-verified as part of the events review two iterations ago, unchanged
  here.
- **No SQL injection / no LIKE surface** in any of the six files — zero
  `.like()`/`.ilike()` calls.
- **JSON-column mutation discipline holds** — every JSON-column write
  found (`progress_notes`, checklist state, custom fields) uses
  `copy.deepcopy` + reassignment; no in-place mutation without reassignment.
- **Update payloads correctly distinguish omitted from explicit-null** —
  every update method checked uses `model_dump(exclude_unset=True)`.
- **`/training/expiring-certifications`'s member-name enrichment lookup**
  now filters `organization_id` too. `user_ids` are drawn from
  `TrainingRecord` rows already filtered to this org, so this wasn't
  independently exploitable — added for consistency with every other
  enrichment query in the module rather than to close a live gap.
- **`TrainingProgramUpdate.target_roles`** (a `List[UUID]`) is stored
  without org validation, inconsistent with the `assert_all_in_org`
  convention elsewhere in the file — but the code explicitly documents
  `target_position`/`target_roles` as advisory-only, non-gating display
  data, not a security boundary. Verified the claim (nothing reads these
  fields to make an authorization decision); not a finding.

## Findings

### TR-11 — MEDIUM (XC-1) — Program JSON import stored a client-supplied `category_ids` array unvalidated — ✅ FIXED

**What:** `POST /training/programs/import` ingests an arbitrary
user-uploaded JSON body with no Pydantic schema (`payload: dict`).
`_resolve_or_create_requirement`, which the import walks for every
requirement it needs to create, wrote `req_data.get("category_ids")`
straight onto a new `TrainingRequirement` with no in-org check — unlike
every other requirement-creation path in this same file
(`create_training_requirement`, `update_training_requirement`,
`build_program`, `import_registry_requirements`), all of which validate
`category_ids`/`required_courses`/linked-requirement ids via
`assert_all_in_org` before storing. `app/utils/org_scoping.py`'s own
docstring names `category_ids` as the canonical example of the class this
helper exists to close.

**Where:** `app/services/training_program_service.py` —
`_resolve_or_create_requirement` (was line 5150), called from
`import_program_from_json` (called by `POST /programs/import`,
`training.manage`).

**Failure scenario:** a `training.manage` user crafts (or is handed) an
import file whose requirement carries another organization's
`TrainingCategory` id. The requirement is created with that foreign id in
its `category_ids` array — a persisted, dangling cross-tenant reference
that `training_compliance.py`'s evaluator later matches training records
against.

**Impact:** MEDIUM — matches the severity class of TR-6/TR-7 (the same
unvalidated-category-FK shape, already fixed on every other write path in
this module), though this specific route requires deliberate insider action
by an authenticated `training.manage` user of the caller's own org, not an
externally reachable exploit.

**Fix:** `_resolve_or_create_requirement` now validates `category_ids` via
`assert_all_in_org(..., TrainingCategory, ...)` before constructing the new
`TrainingRequirement`, mirroring `_validate_required_courses`'s pattern
exactly. Also fixed an adjacent latent-500: `POST /programs/import` had no
`except ValueError` handler at all, so this new check's rejection (and the
pre-existing `structure_type` enum-validation `ValueError` two lines above
it, which had the identical gap) would have propagated as an unhandled 500
rather than a clean 400 — added the standard wrapper. Guard tests:
`test_training_program_import_scoping.py` (3 tests: rejects a foreign
category, accepts an in-org one, skips validation when none supplied).

### TR-12 — LOW/MEDIUM (XC-3) — Two `User` lookups in `training_service.py` were not org-scoped — ✅ FIXED

**What:** `get_all_requirements_progress` and `generate_training_report`'s
tier-exemption block both fetched a `User` row by `user_id` alone
(`select(User).where(User.id == str(user_id))`), unlike the equivalent
lookup in `get_compliance_summary` in the same module, which already filters
`organization_id`. Both are reachable from routes gated
`_require_self_or_training_officer` (`/requirements/progress/{user_id}`,
`/reports/user/{user_id}`) — that helper checks self-id-match-or-
`training.manage`, not org membership, so a `training.manage` officer in
one org could pass a foreign org's `user_id`.

**Where:** `app/services/training_service.py` — `get_all_requirements_progress`
(was line 944) and `generate_training_report`'s tier-exemption block (was
line 195).

**Failure scenario:** a training officer in Org A calls
`GET /training/requirements/progress/{foreign_user_id}` (or
`/reports/user/{foreign_user_id}`) with a user id from Org B. Before the
fix: the `User` row is fetched cross-org (an existence oracle — a
differing response shape between "found, foreign" and "not found" — though
the downstream `TrainingRecord`/`TrainingRequirement` queries were already
correctly org-scoped, so no foreign completions/certifications were
returned), and in `generate_training_report`, the foreign user's
`membership_type` is mixed into the _caller's org's_ tier-exemption
resolution — an org-isolation violation in the compliance logic itself,
even though tier ids are org-specific strings unlikely to collide in
practice.

**Impact:** LOW/MEDIUM — no PHI/record disclosure (downstream queries were
already correctly scoped), but a real cross-org existence oracle and a
genuine org-boundary violation in the tier-exemption computation.

**Fix:** both lookups now add `organization_id == str(organization_id)` to
their `where()`, matching every other `User` lookup in this module. Guard
tests: `test_training_service_user_scoping.py` (behavioral test for
`get_all_requirements_progress`, asserting `stmt.whereclause` — not the
whole compiled statement, which always projects `organization_id` for a
bare `select(User)` regardless of filtering, the exact hollow-assertion
trap CLAUDE.md's pitfall doc warns about; source-inspection test for
`generate_training_report`, since behaviorally mocking the full report
method is fragile and obscures the one invariant being guarded).

### TR-13 — LOW/MEDIUM (XC-1) — `course_id` was never org-validated on any of its three write paths — ✅ FIXED

**What:** unlike `user_id` (TR-2) and `category_id` (TR-7) on the same
endpoints, a client-supplied `course_id` was stored unchecked on
`POST /training/records` (`create_record`), `POST /training/records/bulk`
(`create_records_bulk`), and `POST /training/import/confirm`
(`confirm_historical_import`, both the already-"matched" `course_id` a row
carries and a `map_existing` mapping's `existing_course_id` — both
client-supplied on the confirm request itself, since the whole `rows`/
`course_mappings` payload round-trips through the client between parse and
confirm, so a server-computed match at parse time is not trustworthy by
the time confirm receives it back).

**Where:** `app/api/v1/endpoints/training.py` — `create_record` (was line
601), `create_records_bulk` (was line 848), `confirm_historical_import`
(was lines 2363/2374).

**Failure scenario:** `create_record`/`create_records_bulk` already ran an
org-scoped course lookup, but only to auto-calculate `expiration_date` —
if the course wasn't found in-org, the calc was silently skipped rather
than the request rejected, and the raw `course_id` was still stored.
`confirm_historical_import` had no course lookup on the `map_existing`
path at all. In all three cases the resulting `TrainingRecord.course_id`
is a dangling reference to another org's course.

**Impact:** LOW/MEDIUM — no current read-leak (`TrainingRecordResponse`
only returns the raw `course_id` UUID, never a joined course name/code the
way the actual TR-7 leak worked), but the identical missing-validation
shape as TR-2/TR-7 on the exact same functions, and any future consumer
that joins on `course_id` without its own org filter would reopen a
TR-7-class leak.

**Fix:** all three paths now validate `course_id` in-org before storing —
`create_record`/`create_records_bulk` reject with a clean error (404 /
per-row error, respectively) instead of silently skipping the auto-calc;
`confirm_historical_import` batches a single org-scoped `IN` query across
every candidate `course_id` in the request (both `matched_course_id` and
`map_existing` mappings) before the row loop, rather than one query per
row, and rejects any row whose resolved `course_id` isn't in that set
(server-generated ids from the `create_new` action are exempt — they're
always in-org since they were just created for this request). Guard tests:
`test_training_records_course_scoping.py` (3 tests, one per write path).

## Corrections to prior write-ups

- **`docs/module-audit/training.md` / `docs/app-review/training.md`**: the
  session-create "dangling FK batch" (category/program/phase/requirement/
  instructor) is resolved (see Verified good above) — recommend updating
  both docs to close this item rather than carrying it into a future
  FK-hardening pass, since the fix (`_validate_linkage_ids`) is already in
  place and confirmed by this iteration.

## Flagged, not fixed

- **Enum validation gap in bulk/historical-import paths.**
  `BulkTrainingRecordEntry.training_type`/`.status` and
  `HistoricalImportConfirmRequest.default_status`/`.default_training_type`
  and `CourseMappingEntry.new_training_type` have no `@field_validator`,
  unlike the single-record `TrainingRecordCreate`/`Update` (the TR-2-era
  fix). Both are DB-level `Enum` columns, so a bad value still reaches the
  DB layer rather than 422ing at the Pydantic boundary — but both bulk
  paths wrap each row's insert in its own try/except (`create_records_bulk`:
  `db.flush()` per row; `confirm_historical_import`: `db.begin_nested()`
  per row), so a bad value fails only that one row with a sanitized message,
  not the whole request. Not fixed here: adding request-level `@field_
validator`s to a `List[...]` field changes the failure mode from
  per-row-partial-success to whole-request-rejection (Pydantic validates
  before the endpoint runs at all) — a behavior change needing a product
  call on whether that's the right trade-off for a bulk-import UX, not a
  drive-by fix. Mirrored into `docs/KNOWN_LIMITATIONS.md`.
- **`enroll_member`'s duplicate-active-enrollment guard is a race.**
  `training_program_service.py`'s `enroll_member` does a plain SELECT
  (check for an existing ACTIVE enrollment) then INSERT, with no unique
  constraint or row lock backing it — two concurrent enroll calls for the
  same (user, program) could both pass the check and create two ACTIVE
  enrollments. Data-integrity, not tenant-isolation or an abuse vector;
  closing it properly needs a DB migration (a partial unique index on
  `(user_id, program_id)` where `status = 'active'`, or equivalent), which
  Step 4 of this rotation's own process reserves for a flagged item rather
  than a drive-by fix. Mirrored into `docs/KNOWN_LIMITATIONS.md`.

## Schema & migration notes

No schema changes this iteration. No `SET NULL` nullability issues found.

## Guard tests added

- `test_training_program_import_scoping.py` — 3 tests (TR-11).
- `test_training_service_user_scoping.py` — 3 tests (TR-12, plus the
  `/expiring-certifications` defense-in-depth enrichment scoping).
- `test_training_records_course_scoping.py` — 3 tests (TR-13).

## Completion gate (pass 1)

| Check                                                     | Result                                                           |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (changed files)             | ✅ 0 violations                                                  |
| `black --check app/ tests/ alembic/` (changed files)      | ✅ clean                                                         |
| `isort --check-only app/ tests/ alembic/` (changed files) | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`         | ✅ single head                                                   |
| `pytest tests/ -k "training"`                             | ✅ 792 passed, 1 skipped (pre-existing optional-dependency skip) |
| `pytest tests/` (full backend suite)                      | ✅ 8663 passed, 22 skipped (pre-existing Docker/no-MySQL skips)  |
| `tsc --noEmit` / `eslint .`                               | n/a — no frontend file changed this iteration                    |

---

## Pass 2 (2026-08-29)

**Prefix:** `TR2` · **PR:** [#1981](https://github.com/thegspiro/the-logbook/pull/1981)

**Scope check:** compared the current tree against `a9b232db` (the pass-1
merge commit for PR #1851) across all six pass-1 files. Five are byte-for-byte
unchanged; `training_program_service.py` gained exactly one unrelated
7-line change — an org-scope fix to `bulk_enroll_members`'s batch `User`
lookup for prerequisite-failure error strings, landed by the **feature 18**
("training extended") pass as part of **TRX-1** (`docs/security-review/
TRX-18-training-extended.md`), not by this feature. No file grew meaningfully
in this feature's own scope, so this pass is re-verification plus a fresh
sweep of checklist dimensions pass 1 covered more lightly (data exposure,
abuse resistance), not a first-read of grown files.

### Re-verification of pass-1 fixes and claims

- **TR-11, TR-12, TR-13 — all three confirmed present and unchanged** in the
  current code: `_resolve_or_create_requirement`'s `assert_all_in_org` call
  (`training_program_service.py:5141`), the `organization_id` filters on both
  `User` lookups in `training_service.py` (`get_all_requirements_progress`
  line 951, `generate_training_report`'s tier-exemption block line 198), and
  the `course_id` org-validation on all three write paths in `training.py`
  (lines 599, 847, 2403 — comments mark the checks) all read exactly as pass 1
  left them.
- **Route auth coverage re-enumerated independently** (AST walk, not a
  re-read of pass 1's prose): 36 routes in `training.py`, 46 in
  `training_programs.py` (pass 1 didn't give an exact count for this file),
  9 in `training_sessions.py` — 91 total, every one carrying `Depends(get_db)`
  plus either `get_current_user` or `require_permission(...)`. No route
  without an auth dependency. The five self-scoped PHI routes
  (`/stats/user/{id}`, `/compliance-summary/{id}`, `/reports/user/{id}`,
  `/requirements/progress/{id}`, `/category-hours/{id}`) all still call
  `_require_self_or_training_officer` in the handler body (5 call sites
  grepped, matching the 5 routes).
- **Baseline-grant check (Pitfall #23):** `DEFAULT_POSITIONS["member"]`
  carries `TRAINING_VIEW` only — `training.manage`/`training.view_all` are
  not seeded to the baseline position. No broadly-seeded grant opens a write
  route.
- **KNOWN_LIMITATIONS.md mirrors re-checked:** both pass-1 flagged items
  (bulk/historical-import enum validation gap; `enroll_member`'s
  duplicate-active-enrollment race) are present and still accurately
  describe the current code — neither has been fixed or has regressed
  further.
- **CSV surface re-checked:** `training.py`'s only `csv` usage is
  `csv.DictReader` (import parsing, two sites) — no `csv.writer`/
  `SafeCsvWriter` concern in this feature's scope; `export_program` emits
  JSON, not CSV.
- **`# noqa: E712`/`E711` sites re-examined, not a finding:** 12 sites across
  `training.py`/`training_sessions.py` plus 2 in `training_program_service.py`
  still carry these suppressions (the app-review pass-3 sweep only touched
  _services_, not these). Checked `backend/.flake8`: `E712`/`E711` are
  globally ignored project-wide ("required by SQLAlchemy filters"), so these
  `# noqa` comments are inert, not a live suppression of a real flake8
  finding — not the CLAUDE.md Pitfall #10 violation it first looked like.

### Findings (pass 2)

#### TR2-1 — LOW/MED (data exposure) — Two per-member training endpoints missing from `UNCACHEABLE_PREFIXES` — ✅ FIXED

**What:** `GET /training/competency-matrix` and `GET /training/dashboard-summary`
both return per-member `member_name` fields alongside compliance/competency
status — the identical shape to `/training/compliance-matrix`, which the
frontend cache already excludes — but neither was in
`frontend/src/utils/apiCache.ts`'s `UNCACHEABLE_PREFIXES` list. Both are
`training.manage`-gated GETs, so an officer's browser could hold another
member's name + compliance/competency status in its 90-second stale-cache
window past the point a permission change or record update should have
invalidated it — a smaller version of the same data-exposure class
`UNCACHEABLE_PREFIXES` exists to close for every other named PII response in
the module (`/training/compliance-matrix`, `/training/certifications/expiring`,
etc.).

**Where:** `frontend/src/utils/apiCache.ts` — `UNCACHEABLE_PREFIXES` array
(both endpoints backed by `app/api/v1/endpoints/training.py`'s
`get_competency_matrix`, which delegates to `CompetencyMatrixService.
get_competency_matrix` — see its docstring's `members: [{"name": ...}]`
shape — and `get_training_dashboard_summary`, whose own docstring states
"Member names are only returned from this `training.manage` endpoint").

**Failure scenario:** a training officer opens the (currently backend-only,
not yet wired to any frontend page — confirmed via `grep -rn
"competency-matrix" frontend/src`) competency heat map, or the training
dashboard's at-risk widget. The response — including every listed member's
name — sits in the in-memory cache for up to 90 seconds. A second read within
that window (including one issued after the officer's `training.manage`
grant was revoked, if the revocation itself doesn't force a page reload)
serves the stale cached payload rather than a fresh, permission-rechecked
one — the exact risk the HIPAA Section 164.312 comment atop the constant
exists to prevent.

**Impact:** LOW/MED. Same-org only (not cross-tenant), requires
`training.manage` to reach either endpoint in the first place, and
`competency-matrix` has no current frontend caller — but `dashboard-summary`
does (`trainingServices.ts`), and the pattern is identical to entries already
judged worth excluding elsewhere in the same file.

**Fix:** added both paths to `UNCACHEABLE_PREFIXES`, matching the existing
`/training/compliance-matrix` entry's comment style. Guard test: a new
`it()` in `apiCache.test.ts` (`'returns false for the org-wide per-member
training heat maps and dashboard'`) asserting `isCacheable(...)` is `false`
for `/training/competency-matrix`, `/training/compliance-matrix` (existing
behavior, pinned), and `/training/dashboard-summary`.

#### TR2-2 — LOW (abuse resistance) — `GET /training/records` has no pagination — ✅ FIXED 2026-10-05 (`skip`/`limit` capped at 500 with `X-Total-Count`; `trainingService.getRecords` walks the pages, so per-member screens still see the whole history)

See `docs/KNOWN_LIMITATIONS.md` → "Training — `GET /training/records` Has No
Pagination". `list_records` (`training.py`) returns every matching
`TrainingRecord` row for the org with no `skip`/`limit`, unlike the rest of
the codebase's per-record list endpoints (`events.py`'s `list_events` takes
`skip`/`limit` with a hard cap of 500). The query is correctly org- and
self-scoped (no isolation defect), so this is an abuse-resistance /
resource-bounding gap, not a data leak: a `training.manage` officer (or a
long-tenured member reading their own history) can trigger a single
unbounded read that only grows across a department's lifetime.

**Not fixed:** `trainingServices.ts`'s `listRecords()` returns a bare array
consumed by `MyTrainingPage` and admin record tables as the complete set,
with no pagination UI. A backend-only cap would silently truncate a large
org's data rather than degrade gracefully — needs a paired frontend change,
which is a product/UX decision outside this pass's fix criteria.

#### TR2-3 — LOW/MED (data exposure) — Training-session approval roster missing from `UNCACHEABLE_PREFIXES` — ✅ FIXED

**What:** caught by Codex's review of this PR, in the same data-exposure sweep
TR2-1 covers. `GET /training/sessions/approve/{token}` (`training_sessions.py`)
returns a `TrainingApprovalResponse` whose `attendees` array carries
`AttendeeApprovalData.user_name`/`.user_email` per attendee — the same
member-PII shape as TR2-1's two endpoints — but no `/training/sessions/`
prefix was in `UNCACHEABLE_PREFIXES`, so `trainingService.getApprovalData()`
served it through the same cached global axios client.

**Where:** `frontend/src/utils/apiCache.ts` — `UNCACHEABLE_PREFIXES` array
(endpoint: `app/api/v1/endpoints/training_sessions.py`'s
`@router.get("/approve/{token}")`, schema:
`app/schemas/training_session.py`'s `TrainingApprovalResponse`/
`AttendeeApprovalData`).

**Failure scenario:** identical to TR2-1 — an officer opens an approval link,
the attendee roster (names + emails) sits in the in-memory cache for up to 90
seconds, including past a point where the underlying session/approval state
changed.

**Impact:** LOW/MED — same-org only, requires holding a valid approval token
to reach the endpoint at all, but the same PII-in-cache class as TR2-1.

**Fix:** added `/training/sessions/approve/` to `UNCACHEABLE_PREFIXES`. Guard
test: `apiCache.test.ts` → `'returns false for the training-session approval
roster'`.

#### TR2-4 — LOW (abuse resistance) — `get_training_dashboard_summary` is an unbounded per-request scan, now uncached — ✅ FIXED (2026-10-05), certification residual open

Also raised by Codex, against the TR2-1 fix itself. `get_training_dashboard_summary`
(`training.py`) loads every active `User` in the org, every active
`TrainingRequirement`, and every `TrainingRecord` belonging to those users
with no date bound or row limit, then evaluates each member's applicable
requirements in Python. Before TR2-1, the response's 30s-fresh/90s-stale
cache window absorbed repeated dashboard mounts within that window; TR2-1
correctly removes that cache (the response carries per-member names, so
caching it is the HIPAA-shaped problem TR2-1/TR2-3 close), which means every
mount or manual refresh now re-runs this unbounded scan against the live
database.

See `docs/KNOWN_LIMITATIONS.md` → "Training — Compliance Grading Still
Reads Full History for Certifications and One-Time Requirements" (the
residual, after the fix below). Not fixed in pass 2: the query needs a
date-window-aware bound (e.g. limiting `TrainingRecord` rows to what each
requirement's own lookback/recertification window actually needs, matching
`training_compliance.py`'s `get_requirement_date_window` logic) or a move to
set-based/aggregate evaluation instead of loading every row into Python —
either is a service-level query redesign entangled with the correctness of
`evaluate_member_requirement`'s per-requirement date logic, not a safe
drive-by change alongside a cache-exclusion security fix. Mirrors the same
abuse-resistance class as TR2-2 (unbounded per-request read that grows with
department history), and the fix removing this endpoint's cache-based
mitigation makes it more pressing than TR2-2, not less.

**Fixed (2026-10-05), on the owner's decision ("bound the records loaded via
each requirement's date window — same results"):** fixed together with TR4-2.
See the fix note there.

### Verified good ✅ (pass 2, not previously stated this way)

- **`list_courses`/`list_categories`/`list_requirements`/`get_training_programs`
  are not part of the TR2-2 abuse-resistance gap.** These list configuration
  data (courses, categories, requirements, programs) that is naturally
  bounded by department size (tens, not tens-of-thousands, of rows) — the
  absence of pagination on these is not equivalent to the `TrainingRecord`
  case, which grows per-member per-training-event indefinitely.
- **`create_records_bulk` is already abuse-bounded** — `BulkTrainingRecordCreate.
records` is `Field(..., min_length=1, max_length=500)` in `schemas/
training.py`, so the one write path that could otherwise fan out an
  unbounded insert is capped.

## Completion gate (pass 2)

| Check                                                      | Result                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                              | ✅ 0 violations (no Python files changed this pass)                      |
| `black --check app/ tests/ alembic/`                       | ✅ 1326 files unchanged                                                  |
| `isort --check-only app/ tests/ alembic/`                  | ✅ clean (`isort==8.0.1`, CI's pin, installed for this run)              |
| `python3 scripts/validate_migrations.py --strict`          | ✅ 389 revisions, single head `e5f6a7b8c9d0`                             |
| `pytest tests/ -q -k "training"`                           | ✅ 821 passed, 1 skipped (pre-existing optional-dependency skip)         |
| `pytest tests/ -q` (full backend suite)                    | ✅ 9200 passed, 22 skipped (pre-existing Docker/no-MySQL/optional skips) |
| `cd frontend && npx tsc --noEmit`                          | ✅ 0 errors                                                              |
| `cd frontend && npx eslint .`                              | ✅ 0 errors, 10 pre-existing warnings (none in touched files)            |
| `cd frontend && npx vitest run src/utils/apiCache.test.ts` | ✅ 85 passed (4 new assertions total: TR2-1 + TR2-3)                     |

---

## Pass 4 (2026-09-10) — 1 fix (3 rounds), 3 flagged; re-verification + review of the compliance-matrix redesign

> **Correction (Codex review of PR #2455).** This section's first draft
> claimed "0 fixes, 0 new flags" and described the matrix and the dashboard
> percentage as sharing "one definition" with no remaining drift. Both
> claims were wrong. Codex found a genuine, still-live cross-screen
> disagreement the draft's own review missed, plus a second, distinct
> abuse-resistance gap in the same endpoint TR2-4 does not cover. The
> section below is the corrected one; see TR4-1/TR4-2/TR4-3 for the three
> findings this correction adds.

**Scope check:** diffed the seven declared files against `0d1f92c41` (the
pass-3/round-6 merge, PR #2222). Five are byte-for-byte unchanged:
`training_programs.py`, `training_sessions.py`, `training_service.py`,
`training_program_service.py`, `training_session_service.py`. Two changed:
`training.py` (+187/-11, confined to `get_compliance_matrix` and its response
models) and `training_compliance.py` (+207/-49). Both changes are one
feature — "Redesign the compliance matrix as a triage queue" and its two
Codex-review follow-ups (not a security-review PR; a regular feature branch,
merged 2026-09-05/06) — not organic growth across the rest of the file.
Also checked: `models/training.py`'s only diff since pass 3 is Scheduling's
shift-signup change (unrelated, same pattern pass 3 already noted for this
file); the training-configure migration's only diff is a comment correcting
a stale Pitfall #26 claim, no behavior change; `app/mcp/tools/training.py`
and every other call site instantiating `TrainingService`/
`TrainingProgramService`/`TrainingSessionService` app-wide — no new file
found, no scope addition needed this pass.

**Re-verification of pass 1-3 fixes:** TR-11, TR-12, TR-13 all confirmed
present at their pass-2-cited line numbers, unaffected by this pass's diff
(both changed files touch only `get_compliance_matrix`/its evaluator helper;
`create_record`, `create_records_bulk`, `confirm_historical_import`,
`get_all_requirements_progress`, `generate_training_report`,
`_resolve_or_create_requirement` are all outside the diff). TR3-1's
due-date-normalization fix (`create_requirement`/`update_requirement`,
`training.py` lines 1288/1341) is likewise outside the diff and unchanged.
All five flagged-not-fixed items (TR2-2, TR2-4, TR3-2, the bulk/historical-
import enum-validation gap, `enroll_member`'s duplicate-active-enrollment
race) sit in code this pass's diff never touches, and their
`docs/KNOWN_LIMITATIONS.md` mirrors still describe the current code
accurately — none has been fixed or has regressed further.

### Review of the compliance-matrix redesign (new since pass 3)

`get_compliance_matrix` was rebuilt from a plain met/not-met grid into a
triage view backed by a new `RequirementEvaluation` dataclass
(`training_compliance.py`'s `evaluate_member_requirement_detail`, wrapped by
the pre-existing `evaluate_member_requirement` so its four other call sites
and their test suite are unaffected) and a new `classify_standing` helper
lifted out of `_evaluate_member_compliance` so the matrix and the dashboard
percentage (`compute_org_compliance_pct`) share one definition of
compliant/at-risk/non-compliant. This is exactly the discipline CLAUDE.md's
Pitfall #29 (written from an earlier incident on this same screen) asks
for, and the commit messages cite that lineage directly. Read the full diff
of both changed files, not just the description:

- **Org/tenant scoping unaffected.** `get_compliance_matrix`'s `members`,
  `requirements`, and `records` queries are the same three org-scoped
  queries pass 1 reviewed (`organization_id` filter on all three, plus a
  `user_id.in_(...)` restricted to the already-org-scoped `members` list on
  the records query) — untouched by this diff; only the per-cell response
  shape changed.
- **Permission gate unchanged** — `require_permission("training.manage")`,
  matching TR2-1's finding that this endpoint carries per-member PII and
  needs it.
- **Two real, pre-existing bugs fixed as part of this redesign, not
  introduced by it:** `_find_matching_profile` was reading a `role_id`
  attribute `Position` does not have (it has `id`) — every role-scoped
  compliance profile silently matched nobody and fell back to org-wide
  grading since the code predating this refactor; and
  `compute_org_compliance_pct` (the dashboard-percentage function) read
  `member.positions` without eager-loading it, which raises
  `MissingGreenlet` on an `AsyncSession` for every member but the caller —
  i.e., on every real request from an org using compliance profiles at all.
  Both are load-bearing for the profile-matching feature these same commits
  extended into the matrix, and both are fixed at the same two call sites
  (`get_compliance_matrix` gained the identical `selectinload(User.positions)`
  eager-load `compute_org_compliance_pct` needed).
- **The "empty denominator" pattern Pitfall #29 warns about is present but
  deliberate and consistent, not a regression.** `classify_standing`
  returns `("compliant", 100.0)` when `total_count <= 0`
  (`training_compliance.py:717`) — this exactly preserves
  `_evaluate_member_compliance`'s pre-existing `if not member_reqs: return
"compliant", 100.0` guard (present before this refactor; confirmed via
  `git show 0d1f92c41:.../training_compliance.py`), now shared by both the
  matrix and the dashboard percentage instead of being duplicated. The new
  frontend model (`complianceMatrixModel.ts`) applies the _same_ member-level
  convention (`pct: total === 0 ? 100 : ...` in `evaluateMember`) but
  deliberately diverges for the **per-requirement** rollup
  (`rollUpRequirements`'s `pct: total === 0 ? null : ...`), with a comment
  citing the exact "empty denominator is not success" reasoning — a
  requirement nobody is graded against reads "not applicable" rather than a
  misleading "100% met" in green. Two different conventions for two
  different questions ("has this member met everything asked of them" vs.
  "is this requirement actually being satisfied"), applied consistently
  across both new files. Not a finding.
- **No new client-supplied FK, no new route, no schema change, no banned
  frontend pattern** (`window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`) in `ComplianceMatrixTab.tsx` or
  `complianceMatrixModel.ts`.
- **Abuse resistance — wrong the first time this section was written.** The
  first draft called `get_compliance_matrix`'s unpaginated scan "bounded by
  department size, not by member training history," reusing pass 2's
  reasoning for a _different_ endpoint's _configuration-data_ queries
  (courses/categories/requirements). That reasoning does not transfer: this
  endpoint's own `TrainingRecord` query (`training.py:2789-2796`) has no
  date or row bound and grows with the org's complete training history, the
  same shape TR2-4 already names for the sibling dashboard-summary endpoint
  — a distinct, separately-callable scan TR2-4 does not cover. See TR4-2.
- **The "share one definition" claim was also wrong.** `classify_standing`
  unifies the compliant/at-risk/non-compliant _threshold_ logic, but not
  _which requirements count_ — `get_compliance_matrix` excludes a
  requirement scoped to a `required_membership_types` list the member
  doesn't belong to, per-member, inside its own loop; `compute_org_
compliance_pct` did not apply that same exclusion to the requirement list
  it hands to `_evaluate_member_compliance`. See TR4-1 (fixed) and TR4-3
  (the third, still-diverging endpoint, flagged).

## Findings (pass 4)

### TR4-1 — LOW/MED (data correctness, Pitfall #29) — `compute_org_compliance_pct` graded a member against a requirement scoped to another membership type — ✅ FIXED

**Reported by Codex on PR #2455; confirmed.** `get_compliance_matrix`
excludes a requirement from a member's denominator whenever
`req.required_membership_types` is set and the member's own
`membership_type` isn't in it (`training.py:2863-2867`, unchanged since
before this rotation). `compute_org_compliance_pct` — which feeds the
dashboard percentage the matrix links from — passed its profile-selected
`member_reqs` straight to `_evaluate_member_compliance` with no equivalent
filter, so a membership-scoped requirement the matrix correctly hides from
a member could still be evaluated (and, having no applicable records,
typically reported `not_started`) against that same member on the
dashboard.

**Where:** `app/services/training_compliance.py` —
`compute_org_compliance_pct`'s per-member loop, before the call to
`_evaluate_member_compliance`.

**Failure scenario:** an org configures a requirement restricted to
`required_membership_types=["reserve"]`. An `active`-type member is shown
100% on the compliance matrix for that requirement's absence from their row
(correct — it was never asked of them) while the dashboard's org-wide
compliance percentage counts them as failing it — the exact "two screens
disagreeing about the same member" shape Pitfall #29 exists to name. This
predates the compliance-matrix redesign entirely (`compute_org_compliance_
pct`'s member loop was untouched by that diff — confirmed via `git diff
0d1f92c41 HEAD`) and was never caught by pass 1-3, which reviewed the
matrix and the dashboard percentage's threshold/profile logic but not
whether their requirement _selection_ actually agreed.

**Impact:** LOW/MED. Not a tenant-isolation or auth defect, and not a
crash — a same-org, membership-type-scoped correctness gap that
understates a department's real compliance percentage whenever any
requirement is membership-restricted, which the "Verified good" precedent
this same file's CMP2-3 fix established as a real, previously-exploited
configuration shape.

**Fix:** filters `member_reqs` by the same `required_membership_types`
check as `get_compliance_matrix`, applied after profile-narrowing (matching
the matrix's own ordering) and before the compliance evaluation call.
Guard tests: `tests/test_compute_org_compliance_pct_profile_overrides.py::
TestMembershipTypeExclusion` (2 tests — a requirement restricted to another
membership type is excluded; one restricted to the member's own type still
counts, so the fix cannot pass by excluding everything). The first test
confirmed failing (`0.0` instead of `100.0`) against the pre-fix code via
`git stash` on `training_compliance.py` alone.

> **Round 2 — a second Codex review of this same PR caught the first
> draft of this fix reintroducing the class of bug it was meant to close.**
> The initial fix checked only `required_membership_types`, ignoring
> `applies_to_all` — but `TrainingService.get_applicable_requirements` (the
> member-facing `/my-training` path, `training_service.py:1471-1477`) gives
> `applies_to_all` precedence over `required_membership_types` whenever
> both are set. Both fields are independent, unvalidated columns on the
> same row (no schema cross-field validator clears one when the other
> changes), so a requirement created as "applies to all" and later scoped
> down without also clearing `applies_to_all` is a reachable state, not a
> hypothetical one — `RequirementModal.tsx` only exposes the membership-
> type checklist while "Applies to All" is unchecked and clears the list
> when it's re-checked, but nothing stops a raw API write (an import, a
> script) from setting both. Excluding such a requirement from a member's
> denominator (the first draft's behavior) directly contradicts what
> `/my-training` tells that same member applies to them — a fresh
> cross-screen disagreement in the opposite direction, opened by this
> pass's own fix, inside the pass whose entire point is closing that class.
>
> Worse: `get_compliance_matrix`'s own **pre-existing** filter has the
> identical gap (it never considered `applies_to_all` either), so simply
> matching the matrix — this fix's original approach — was matching a
> filter that was itself already wrong. Fixed both call sites together:
> `compute_org_compliance_pct` and `get_compliance_matrix` each now check
> `applies_to_all` first, falling through to the `required_membership_types`
> check only when it's false — matching `get_applicable_requirements`'s
> precedence exactly. Discovering this also surfaced that this pass's own
> first-draft guard tests, and the pre-existing `test_compliance_matrix_
endpoint.py::TestApplicableRequirementDenominator::test_inapplicable_
requirement_is_out_of_the_percentage` test from an earlier pass, all
> exercised a membership-scoped requirement via a fixture that hardcoded
> `applies_to_all=True` regardless of whether a membership-type list was
> given — data no real UI flow produces, since the modal only allows
> setting the list with the checkbox unchecked. Fixed the fixtures in both
> test files to set `applies_to_all=False` when a membership-type list is
> supplied (matching real UI-created data), and added a new guard test at
> each call site with `applies_to_all=True` forced alongside a non-matching
> membership-type list, proving the requirement still counts. Both new
> tests confirmed failing against the round-1 fix.

> **Round 3 — a third Codex review found the round-2 fix left a third,
> untouched call site disagreeing with the two it fixed.**
> `get_compliance_summary` (`training.py`, the `/training/compliance-
summary/{id}` profile-card endpoint) has its own applicability filter
> that checks `required_membership_types` **before** `applies_to_all` — the
> wrong order, unaffected by round 2 since that round only touched
> `get_compliance_matrix` and `compute_org_compliance_pct`. Investigating
> this surfaced a **second, independent bug in the same block**, not
> reported by Codex but caught by inspection while fixing the reported one
> (CLAUDE.md's "no acceptable pre-existing errors" rule): the function's
> `if req.applies_to_all: ... elif req.required_roles and ...:` chain never
> re-checked a membership-type _match_ as its own inclusion path, so a
> requirement scoped **only** by `required_membership_types`
> (`applies_to_all=False`, no `required_roles` — the ordinary shape of a
> membership-scoped requirement) was silently excluded from this endpoint
> for every member, matching or not. Grepping the rest of the file for the
> same shape found two more independent reimplementations, both missing
> `applies_to_all` entirely: `get_training_dashboard_summary`'s per-member
> `applicable` filter (used by the "Department Compliance" card; TR4-3
> already flags this endpoint's separate profile/threshold gap, but this is
> a different bug in the same function) and `get_member_period_status`'s
> own `applicable` filter (the month-at-a-glance member-status endpoint).
> Five independent reimplementations of one applicability rule, three of
> them wrong in one direction or another, is exactly how this class of
> cross-screen disagreement keeps recurring.
>
> Fixed by extracting `requirement_applies_to_member(req, membership_type,
role_ids=None)` into `training_compliance.py` — the exact precedence
> chain `TrainingService.get_applicable_requirements` already established
> (`applies_to_all` → `required_membership_types` → `required_roles`) — and
> switching all five call sites (`get_compliance_matrix`,
> `compute_org_compliance_pct`, `get_compliance_summary`,
> `get_training_dashboard_summary`, `get_member_period_status`) to call it
> instead of hand-rolling the check. Guard tests: a new
> `TestRequirementAppliesToMember` in `test_training_compliance.py` (7
> cases against the helper directly, including the applies_to_all-wins-
> over-stale-list case and the membership-scoped-with-no-role-fallback
> case that reproduces `get_compliance_summary`'s second bug). Fixing
> `get_member_period_status` required updating its own test file's mock
> requirement builder (`test_member_period_status.py`'s `_req()`), which —
> like the round-1 fixture bug — built a bare `SimpleNamespace` missing
> `applies_to_all`/`required_roles` entirely; 2 of its 4 tests failed with
> `AttributeError` until fixed, confirming the helper's stricter contract
> rather than a false positive.

### TR4-2 — LOW (abuse resistance) — `get_compliance_matrix` has its own unbounded record scan, distinct from TR2-4 — ✅ FIXED (2026-10-05), certification residual open

**Reported by Codex on PR #2455; confirmed.** `get_compliance_matrix`
loads every active member, requirement, and `TrainingRecord` for the org
with no date or row bound (`training.py:2789-2796`) — the identical shape
TR2-4 already flags for `get_training_dashboard_summary`, but a separately
callable endpoint sharing no code path with it. Bounding TR2-4's endpoint
would leave this one exactly as unbounded as before.

**Not fixed:** same reasoning as TR2-4 — needs the query itself bounded to
what each requirement's date window actually uses, or a set-based/aggregate
redesign entangled with `evaluate_member_requirement_detail`'s per-
requirement window correctness, not a safe drive-by alongside this pass's
own doc-only diff. Mirrored into `docs/KNOWN_LIMITATIONS.md` as its own
entry (not folded into TR2-4's, since fixing TR2-4 would not fix this).

**Impact:** LOW — same-org, `training.manage`-gated, and bounded by
department size on the member/requirement axes even though the record axis
is not; same abuse-resistance class as TR2-2/TR2-4/TR3-2.

**Fixed (2026-10-05), with TR2-4, on the owner's decision:** both endpoints
now load records through `load_graded_records`
(`training_compliance.py`). So do the other department-wide graders found
loading every record into the shared grader: `compute_org_compliance_tally`,
`get_member_period_status`, the annual/monthly compliance report and the
profile card's `get_compliance_summary`. The load is bounded by
`graded_records_clause`, which follows `_grade_member_requirement` branch by
branch. Each requirement takes its window from `completion_window`, which is
the frequency window narrowed by `recency_days` and resolved on the grader's
own per-requirement as-of date. `TrainingService._preload_window` now uses
the same helper. A caller's own extra reads (the dashboard's
expiring/recent/year lists, the roster's period, the report's certificate
count) are OR'd in. Records are ordered by id, so ties resolve the same way
in any subset.

Results are identical, not approximately equal.
`tests/test_graded_records_bounded_load.py` grades an eight-year fixture
bounded and unbounded. It covers every requirement type, frequency and
due-date type, plus profiles, waivers, grandfathering, NULL-date,
future-dated and non-completed records. It asserts that every caller's
output matches and that every member × requirement cell matches on seven
evaluation dates under both `include_current_month` settings. It also
asserts that the windowed load excludes out-of-window and unread-status
rows. Mutating a bound by one day, dropping the as-of shift, bounding
certifications by their window or dropping the IN_PROGRESS read each fails
it.

**Residual (still unbounded):** certification requirements without
`recency_days`, which load the member's whole COMPLETED history. The
name/registry-code substring match is case-folded by Python and cannot be
reproduced exactly by a collation-dependent SQL `LIKE`, so bounding it is
an owner decision, not a drive-by. Also unbounded: one-time requirements
without `recency_days`, which have no window, and the fallback types'
IN_PROGRESS read. Recorded in `docs/KNOWN_LIMITATIONS.md` → "Training —
Compliance Grading Still Reads Full History for Certifications and One-Time
Requirements".

### TR4-3 — LOW/MED (Pitfall #29) — Three endpoints, three different definitions of "compliant" — ✅ FIXED (2026-10-05)

**Reported by Codex on PR #2455; confirmed.** `get_compliance_matrix` and
`compute_org_compliance_pct` (after TR4-1's fix) now agree on both which
requirements count and how the threshold is applied. `get_training_
dashboard_summary` — which backs the "Department Compliance" card that
links directly into the matrix — is a third, independent implementation
that ignores compliance profiles and configured thresholds entirely: every
membership-applicable requirement counts, and 100% of them must be met,
with no percentage tier and no at-risk state (`training.py:168-193`,
`if not unmet: compliant += 1`). An org running any compliance profile with
a narrowed requirement list, a non-100% compliant threshold, or an at-risk
tier will see this card disagree with both the matrix and the dashboard
percentage.

**Not fixed:** this is pre-existing (outside this pass's diff entirely) and
larger than a drive-by — it is a product decision about which of three
currently-different definitions the summary card should adopt, not a bug
with one obviously-correct fix. Mirrored into `docs/KNOWN_LIMITATIONS.md`.

**Impact:** LOW/MED — same-org, `training.manage`-gated; a correctness/
trust gap (a chief-facing summary card that can read differently from the
detail screen it links to) rather than a security boundary.

**Fixed (2026-10-05), on the owner's decision:** the card now uses the same
definition as the matrix. `ComplianceGrading` (`training_compliance.py`) is
the one resolution of a member's requirement set — profile match,
`required_requirement_ids`, threshold overrides, then
`requirement_applies_to_user` — and its `classify` applies
`classify_standing` with the member's thresholds. `get_compliance_matrix`,
`compute_org_compliance_tally` and `get_training_dashboard_summary` all go
through it, so the card's compliant count and percentage equal
`compute_org_compliance_pct`'s, and members TR4-4 calls not applicable are
excluded. The card's intervention list keeps its "any open item" rule (it
backs the matrix's `status=noncompliant` deep link, which filters on open
items), and `requirements_at_risk` now counts only members whose profile
selects the requirement, matching the matrix's by-requirement axis. Card
numbers change for orgs using compliance profiles or non-100% thresholds.
Guard test: `tests/test_compliance_matrix_endpoint.py::
TestDashboardCardAgreesWithMatrix`.

### TR4-4 — LOW (Pitfall #29 corollary) — A member with zero applicable requirements counts as "compliant," inflating the org percentage — ✅ FIXED (2026-10-05)

**Reported by Codex on PR #2455; confirmed, and pre-existing.**
`classify_standing` returns `("compliant", 100.0)` whenever `total_count
<= 0` — this exactly preserves `_evaluate_member_compliance`'s guard from
before this rotation's own compliance-matrix redesign (`if not member_reqs:
return "compliant", 100.0`; confirmed via `git show 0d1f92c41:.../
training_compliance.py`) and is deliberately, consistently applied by both
`get_compliance_matrix` and `compute_org_compliance_pct` — not a
regression, and not the inconsistency TR4-1 fixed. TR4-1's own new
membership-type exclusion makes this reachable in one more way than
before (a member matching none of an org's membership-scoped
requirements now also gets an empty `member_reqs`, not only the
pre-existing profile `required_requirement_ids=[]` case), and Codex's
point stands independent of TR4-1: counting "nothing was asked of this
member" as a compliant hit inflates `compute_org_compliance_pct`'s
numerator without excluding the member from its denominator (`len(members)`
still counts them), which reads as real compliance on a chief-facing
percentage that isn't measuring anything for that member at all — the
same "a denominator of nothing rendered as success" shape CLAUDE.md's
Pitfall #29 corollary names.

**Not fixed:** this is the same zero-denominator convention this file
already established and deliberately tests as correct for the profile
case (`TestEmptyRequiredRequirementIds::test_explicit_empty_list_means_
nothing_required`, asserting `100.0`, predates this pass). Changing it
now would mean redefining `compute_org_compliance_pct`'s population (does
a member with nothing applicable count in `len(members)` at all, or
should the percentage exclude them and report a separate "N/A" count?) —
a product decision spanning every existing caller of `classify_standing`,
not a drive-by alongside TR4-1's narrower membership-type fix. Notably,
the frontend's own `complianceMatrixModel.ts` already treats this
distinction as real: `evaluateMember`'s member-level `pct` matches this
same "compliant when total is 0" convention, but `rollUpRequirements`'s
per-requirement `pct` deliberately returns `null` ("not applicable")
instead — proving the two conventions coexist by design elsewhere in this
codebase, which is precedent for _how_ to fix this, not evidence that the
member-level side is already correct. Mirrored into
`docs/KNOWN_LIMITATIONS.md`.

**Fixed (2026-10-05), on the owner's decision:** a member nothing grades is
excluded from the denominator of every compliance percentage and shown as
not applicable. `classify_standing` returns `("not_applicable", None)` for an
empty tally (`STANDING_NOT_APPLICABLE`), and every caller follows it:
`compute_org_compliance_pct` now counts only graded members on both sides
(via `compute_org_compliance_tally`, and returns `None` when requirements
exist but none applies to anyone), the compliance matrix row carries
`standing: "not_applicable"` with a null `completion_pct`, the dashboard
summary card, the member-status roster, the profile-card summary, the annual
report (members and executive summary), the compliance-status report and the
compliance forecast all report the member as not applicable rather than
100%. The frontend `Standing` gains `NOT_APPLICABLE`, rendered muted, and
`complianceMatrixModel.evaluateMember` follows `rollUpRequirements`'s null
precedent. `TestEmptyRequiredRequirementIds::test_explicit_empty_list_means_
nothing_required` now asserts the new decision. Department percentages move
for any org with such members: they were counted as compliant, so the
figure falls (or, where every member is graded, is unchanged).

**Impact:** LOW — same-org, `training.manage`-gated; inflates a reported
percentage rather than exposing data or bypassing a control.

## Completion gate (pass 4)

| Check                                               | Result                                               |
| --------------------------------------------------- | ---------------------------------------------------- |
| `flake8` (all 6 changed files)                      | ✅ 0 violations (round 2 fixed one F841)             |
| `black --check` (same files)                        | ✅ clean                                             |
| `isort --check-only` (same files)                   | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict`   | ✅ 441 revisions, single head (no schema change)     |
| `pytest tests/ -q -k "training or compliance"`      | ✅ 1130 passed, 1 skipped (pre-existing)             |
| `pytest tests/ -q` (full backend suite)             | ✅ 12077 passed, 21 skipped (pre-existing), 0 failed |
| `cd frontend && npm run typecheck` / `npm run lint` | n/a — no frontend file touched this pass             |

Changed files: `backend/app/services/training_compliance.py`,
`backend/app/api/v1/endpoints/training.py`,
`backend/tests/test_compute_org_compliance_pct_profile_overrides.py`,
`backend/tests/test_compliance_matrix_endpoint.py`,
`backend/tests/test_training_compliance.py`,
`backend/tests/test_member_period_status.py`.

---

## Pass 5 (2026-09-15) — 0 fixes, 0 new findings; delta was one out-of-scope shared file

**Prefix:** `TR5` · **PR:** [#TBD](#)

**Scope check:** diffed all eight declared files (three endpoints, three
services, `training_compliance.py`, `app/mcp/tools/training.py`) against
`569348ef2` (the pass-4 merge commit, PR #2455) via `git diff --stat`. Seven
of eight are byte-for-byte unchanged. The eighth, `backend/app/schemas/
training.py`, has a real +23/-0 diff — but tracing it (`git log
569348ef2..HEAD -- backend/app/schemas/training.py`) attributes the entire
change to a single commit, `security(training-extended): TRX-18 pass 4 — 0
code fixes, 1 doc correction (#2460)`: a `field_validator` on
`ExternalTrainingProviderResponse.config` that redacts
`additional_headers` values before they're ever serialized to the response
(a credential-exposure fix for `external_training.py`'s provider-config
screen). `ExternalTrainingProviderResponse`/`ExternalTrainingProvider` are
feature 18 ("training extended")'s own models/schema, already reviewed and
fixed under that feature's own security-review pass — not new surface of
this feature, and not re-reported here. **Net: zero in-scope code delta
since pass 4.**

Also checked, per the pass-3/pass-4 precedent of sweeping for newly-added
call sites: `grep -rl "TrainingService(\|TrainingProgramService(\|
TrainingSessionService("` across `backend/app` — the only callers are the
three endpoint files already in scope, `app/mcp/tools/training.py` (already
swept in at pass 3), and four feature-18/feature-19/scheduling files
(`external_training.py`, `training_enhancements.py`, `course_cohort_
service.py`, `scheduled_tasks.py`, `shift_completion_service.py`,
`skills_testing_service.py`, `training_submission_service.py`) that were
already accounted for as other features' territory in earlier passes. No
new migration touches any table this feature owns (`git log
569348ef2..HEAD -- backend/alembic/versions/` cross-referenced against a
content grep for the six training-core table names — nothing new).

### Re-verification of all standing fixes

All confirmed present and unchanged, by direct inspection of current line
numbers rather than assumed from prior passes' prose:

- **TR-11** — `_resolve_or_create_requirement`'s `assert_all_in_org` call on
  `category_ids` (`training_program_service.py:5141`).
- **TR-12** — both `User` lookups filter `organization_id`
  (`training_service.py`, `get_all_requirements_progress` and
  `generate_training_report`'s tier-exemption block).
- **TR-13** — `course_id` validated in-org on all three write paths
  (`training.py`, `create_record`/`create_records_bulk`/
  `confirm_historical_import`, all three still carry their `# XC-1` comment
  markers).
- **TR2-1 / TR2-3** — `/training/competency-matrix`, `/training/dashboard-
summary`, `/training/sessions/approve/` all still present in
  `frontend/src/utils/apiCache.ts`'s `UNCACHEABLE_PREFIXES`.
- **TR3-1 (all 9 rounds)** — `create_requirement`/`update_requirement`
  still null out a stale `due_date` for any `due_date_type` other than
  `fixed_date`/unset (`training.py`, confirmed at the current line numbers);
  the backfill migration is still the sole revision touching
  `training_requirements.due_date`.
- **TR4-1 (all 3 rounds)** — `requirement_applies_to_member()` in
  `training_compliance.py` is still the single shared implementation, and
  all five call sites (`get_compliance_matrix`, `compute_org_compliance_pct`,
  `get_compliance_summary`, `get_training_dashboard_summary`,
  `get_member_period_status`) still call it rather than hand-rolling the
  check.

### Re-verification of all standing flags

Re-read the current code at each cited location; every flag still
accurately describes the code as it stands today, none has been fixed,
none has regressed further, and none is stale:

- **TR2-2** — `list_records` (`training.py:540`) still takes no
  `skip`/`limit`.
- **TR2-4** — `get_training_dashboard_summary` (`training.py:101`) still
  loads every active user/requirement/record for the org with no date or
  row bound.
- **TR3-2** — `app/mcp/tools/training.py`'s `get_member_requirements_
progress` still only bounds the returned page, not the underlying
  `get_applicable_requirements`/`_preload_window` scan.
- **TR4-2** — `get_compliance_matrix` (`training.py:2738`) still has its
  own separate unbounded record scan.
- **TR4-3** — `get_training_dashboard_summary` still ignores compliance
  profiles/thresholds entirely (`if not unmet: compliant += 1`), disagreeing
  with the matrix/percentage pair.
- **TR4-4** — `classify_standing`'s `total_count <= 0` → `("compliant",
100.0)` convention is unchanged.
- **Enum-validation gap** (bulk/historical-import) — `BulkTrainingRecordEntry.
training_type`/`.status`, `HistoricalImportConfirmRequest.default_status`/
  `.default_training_type`, `CourseMappingEntry.new_training_type` still
  carry no `@field_validator`, and the per-row error-boundary wrapping
  (`db.flush()` per row in `create_records_bulk`, `db.begin_nested()` per
  row in `confirm_historical_import`) is unchanged.
- **`enroll_member`'s duplicate-active-enrollment race** —
  `training_program_service.py:2105` still runs a plain `SELECT` for an
  existing ACTIVE enrollment followed by an unlocked `INSERT`, with no
  unique constraint or `with_for_update()` backing it (confirmed by reading
  the full method body, not just the two lines pass 1 quoted).

All eight `docs/KNOWN_LIMITATIONS.md` mirrors for these still describe the
current code accurately; no edits needed.

### Fresh sweep against CLAUDE.md pitfalls (no findings)

- **#2 (SET NULL nullability):** no schema change this pass; re-confirmed
  no `ondelete="SET NULL"` column in this feature's scope.
- **#9 (unbounded in-memory caches):** grepped for module-level
  dict/set/list assignments across all eight files — every hit is a
  function-local accumulator inside a request handler or service method
  (e.g. `training.py`'s `by_user`, `email_to_user`, `course_map`), not
  process-lifetime state. No module-level cache found.
- **#14 (org-scoping):** route-by-route re-enumeration (below) found no
  new by-id query, no new client-supplied FK, and no permission-gate that
  substitutes for an org-scoped fetch — same as pass 2's finding, now
  re-run against the current tree rather than assumed unchanged.
- **#15 (SafeCsvWriter):** the only `csv` usage in scope is `csv.DictReader`
  (import parsing, `training.py:2013` and `:3246`) — reading, not writing.
  No `csv.writer` call anywhere in the eight files.
- **#27 (capacity/concurrency locking):** re-read the three `with_for_update()`
  sites in `training_session_service.py` (`reopen_training_session`'s
  session-row lock, its pending-approval lock, and `submit_training_approval`'s
  token lock) — these serialize the finalize/reopen/approve race, which is
  correct and unchanged; not the same shape as the `enroll_member` race
  above, which remains unlocked and stays flagged. `training_program_
service.py`'s `RequirementProgress` row lock
  (`.with_for_update(of=RequirementProgress)`, pass-1-verified) is likewise
  unchanged.
- **#29 (single source of truth for compliance):** this is exactly what
  TR4-1/TR4-3/TR4-4 already cover; no new re-derivation found outside the
  five call sites `requirement_applies_to_member()` already unifies.
- **#30b (integration marker on DB-touching tests):** every guard test file
  this feature has added across all five passes was re-checked:
  `test_training_program_import_scoping.py`,
  `test_training_service_user_scoping.py`, and
  `test_training_records_course_scoping.py` use a hand-rolled mock session
  (`AsyncMock`/`MagicMock`, no `db_session` fixture) and correctly carry no
  marker; `test_training_compliance_integration.py`,
  `test_compute_org_compliance_pct_profile_overrides.py`,
  `test_compliance_matrix_endpoint.py`,
  `test_training_requirement_due_date_write_normalization.py`, and
  `test_backfill_stale_training_due_date_migration.py` all use the real
  `db_session` fixture and all carry `pytestmark = [pytest.mark.integration]`
  at module level. No mismatch found.

### Route inventory (re-enumerated, not re-read from prior prose)

Programmatic AST-adjacent walk (regex over `@router.<verb>(...)` decorators
paired with each handler's `Depends(...)` parameters) over all three
endpoint files, cross-checked by hand for the two multi-line-decorator
routes the regex under-matched (`POST /training/sessions/recurring` and
`GET /training-programs/programs/{program_id}/enrollments`, both confirmed
correctly gated on manual inspection — `Depends(require_permission(...))`
split across lines, not a missing dependency):

| File                   | Routes | Auth-gated | Permission-gated (write or PHI read)  |
| ---------------------- | -----: | ---------: | ------------------------------------- |
| `training.py`          |     36 |      36/36 | all mutating + all officer-only reads |
| `training_programs.py` |     46 |      46/46 | all mutating routes                   |
| `training_sessions.py` |      9 |        9/9 | all mutating routes                   |

91 routes total, matching pass 2's independently-derived count exactly — no
route added, removed, or renamed since. No unauthenticated route found. The
two deliberately member-scoped mutation routes in `training_programs.py`
(`PATCH /progress/{id}`, `POST /enrollments/{id}/withdraw`) still push
ownership/officer checks into the service layer rather than the route
decorator, matching pass 1's documented design (not a permission
inversion).

### Verdict

No new findings. This is a re-verification pass: the feature's own code
had zero net change since pass 4 (the one real diff in a declared file
belongs to and was already reviewed by feature 18's own pass), every prior
fix still holds at inspection, every standing flag still accurately
describes the code, and a fresh sweep against the CLAUDE.md pitfalls this
rotation specifically checks (`#2`, `#9`, `#14`, `#15`, `#27`, `#29`,
`#30b`) turned up nothing new.

## Completion gate (pass 5)

| Check                                               | Result                                               |
| --------------------------------------------------- | ---------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                       | ✅ 0 violations (no files touched this pass)         |
| `black --check app/ tests/ alembic/`                | ✅ 1595 files unchanged                              |
| `isort --check-only app/ tests/ alembic/`           | ✅ clean (`isort==9.0.1`, CI's pin)                  |
| `python3 scripts/validate_migrations.py --strict`   | ✅ 444 revisions, single head `6ab7d903fae5`         |
| `pytest tests/ -q -k "training or compliance"`      | ✅ 1135 passed, 1 skipped (pre-existing)             |
| `pytest tests/ -q` (full backend suite)             | ✅ 12577 passed, 21 skipped (pre-existing), 0 failed |
| `cd frontend && npm run typecheck` / `npm run lint` | n/a — no frontend file touched this pass             |

No files changed by this pass other than this findings doc and
`docs/security-review/PROGRESS.md`.

## Pass 6 (2026-09-17) — 0 fixed, 0 new findings, true zero-delta re-verification against pass 5

**Prefix:** `TR6` · **PR:** [#2635](https://github.com/thegspiro/the-logbook/pull/2635)

**Scoped since pass 5's merge:** `6b9bcb5` (PR #2575). Diffed all nine
declared files — three endpoints (`training.py`, `training_programs.py`,
`training_sessions.py`), three services (`training_service.py`,
`training_program_service.py`, `training_session_service.py`),
`training_compliance.py`, `schemas/training.py` (pass 5's scope addition),
and `app/mcp/tools/training.py` — via `git diff --stat 6b9bcb5..origin/main`.
**All nine are byte-for-byte unchanged** — the diff is empty, unlike pass 5
where one file (`schemas/training.py`) carried an out-of-scope credential-
redaction change. Zero net code delta since pass 4.

No new migration exists at all since pass 5's merge (`git log --oneline
6b9bcb5..origin/main -- backend/alembic/versions/` returns nothing), so the
content-grep for the six training-core table names had nothing to check.

**Call-site sweep unchanged:** `grep -rl "TrainingService(\|
TrainingProgramService(\|TrainingSessionService("` across `backend/app`
returns the same set as pass 5 — the three in-scope endpoint files, `app/mcp/
tools/training.py` (already swept), and the same six other-feature files
(`external_training_service.py`, `training_submission_service.py`,
`course_cohort_service.py`, `scheduled_tasks.py`,
`shift_completion_service.py`, `skills_testing_service.py`), plus
`training_submissions.py` (an endpoint file, not previously named
individually but present since before pass 4 and unchanged since pass 5 —
its one call, `TrainingProgramService(db)` at line 329, is Feature
18/19 territory, not this feature's). No new call site.

### Re-verification of all standing fixes and flags

Not re-derived from prior prose — confirmed by the empty file diff above:
since none of the nine declared files changed a single byte since pass 5,
every fix and flag pass 5 verified at its cited line number (TR-11, TR-12,
TR-13, TR2-1/TR2-3, TR3-1, TR4-1, TR2-2, TR2-4, TR3-2, TR4-2, TR4-3, TR4-4,
the bulk/historical-import enum-validation gap, and `enroll_member`'s
duplicate-active-enrollment race) is unchanged today. All eight
`docs/KNOWN_LIMITATIONS.md` mirrors still describe the current code
accurately; no edits needed.

### Verdict

No new findings. True zero-delta re-verification: this feature's declared
surface had no code change of any kind since pass 5, no new migration
touches its tables, and no new call site was added. Every prior fix and
flag was re-confirmed unchanged at its existing citation.

## Completion gate (pass 6)

| Check                                             | Result                                               |
| ------------------------------------------------- | ---------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations (no files touched this pass)         |
| `black --check app/ tests/ alembic/`              | ✅ 1599 files unchanged                              |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict` | ✅ 444 revisions, single head `6ab7d903fae5`         |
| `pytest tests/ -q -k "training or compliance"`    | ✅ 1139 passed, 1 skipped (pre-existing)             |
| `pytest tests/ -q` (full backend suite)           | ✅ 12632 passed, 21 skipped (pre-existing), 0 failed |
| `cd frontend && npm run typecheck`                | ✅ clean — no errors                                 |
| `cd frontend && npm run lint`                     | ✅ clean — 0 warnings                                |

No files changed by this pass other than this findings doc and
`docs/security-review/PROGRESS.md`.

## Resolved after pass 6 (2026-10-05)

- **Enum-validation gap (bulk/historical-import).** Owner decision: keep
  per-row failure, validated in the endpoint with a clear per-row message.
  - `create_records_bulk` checks each row's `training_type` and `status`
    with `validate_enum_value` before building the record. A bad value
    fails that row as `Row N: Invalid training_type 'x'. Valid values: …`,
    and a valid value is stored in its canonical lowercase form.
  - Each row's insert now runs in its own `begin_nested()` savepoint, so a
    rejected flush fails that row only. Previously a rejected flush left the
    session needing a rollback, and every later row and the final commit
    failed with it.
  - In `confirm_historical_import`, a `create_new` mapping whose
    `new_training_type` is not a training type creates no course, and its
    rows fail with that message instead of the whole confirm failing on the
    course flush.
  - The request-level `default_training_type` and `default_status` get
    `@field_validator`s, because every row falls back to them and a bad one
    could only fail the whole import.
  - A row's CSV type column still falls back to the default when it is not a
    training type (the parser also reads a free-text `category` column), but
    case and spacing are forgiven first. "Certification" is now kept rather
    than becoming the default. The hardcoded type set is replaced by the
    `TrainingType` enum.
  - Tests: `tests/test_training_import_enum_rows.py`.

- **TR2-4 / TR4-2 (unbounded compliance record scans).** Owner decision:
  bound the records loaded via each requirement's date window, with
  identical results. `load_graded_records` / `graded_records_clause`
  (`training_compliance.py`) now feed every department-wide grader.
  Certifications without `recency_days`, one-time requirements without it,
  and the fallback types' IN_PROGRESS read stay unbounded because exact
  equivalence needs them. See the fix note under TR4-2. Tests:
  `tests/test_graded_records_bounded_load.py`.

## New surface (2026-10-06) — online knowledge tests

Built on the owner's decision to replace officer-entered knowledge-test scores
with a test engine (`app/api/v1/endpoints/knowledge_tests.py`,
`app/models/knowledge_test.py`). Recorded here so the next pass of this review
starts from what the design relies on:

- **Answer secrecy.** `QuestionDelivered` has no answer field; answers and
  explanations are serialized only by `_attempt_response` after submission, to
  the member only when the attempt's `show_correct_answers` (frozen at start)
  allows it, and always to `training.manage`. `GET /{test_id}` returns the
  bank only to `training.manage`. Guarded by
  `tests/test_knowledge_tests.py::TestSitting::test_answers_are_never_delivered_before_submission`.
- **Scoring integrity.** The score is computed server-side from stored answers
  against the attempt's own `questions_snapshot`; answers are validated
  against the paper (question and option ids, one option for single-answer
  questions). Multiple-answer questions score on an exact set match.
- **Tenancy (pitfall #14).** Every test, question and attempt read filters
  `organization_id` or resolves through an org-scoped parent; the linked
  requirement is validated as the caller's own and of type `knowledge_test`
  (XC-1). An attempt is readable by its member or `training.manage`, and
  writable (answers, submit) only by its member.
- **Attempt cap.** Starting an attempt serializes on the requirement row
  (`lock_attempt_capacity`) and counts attempts on the member's progress notes,
  the same allowance officer-entered scores draw on; crediting goes through
  `update_requirement_progress`, which enforces the cap again.
- **Not yet reviewed:** whether an officer taking a test linked to their own
  requirement needs any separation-of-duties rule (an auto-graded test has no
  human grader to collude with, so none was added).

## Pass 7 (2026-10-06) — 0 fixed, 1 flagged (MEDIUM); real delta, not a zero-delta pass

**Prefix:** `TR7` · **PR:** recorded in `PROGRESS.md`. Watchdog pickup: the
dedicated `/loop 30m /security-review` session had no open PR or branch for
this feature at the time of this run.

**Scoped since pass 6's merge:** `df0c1dc1` (PR #2635). **Head:** current
`main`. Unlike every pass since pass 2, this window is **not** a zero-delta
re-verification: `git diff --stat df0c1dc1..origin/main` across all nine
declared files shows real feature work — **3,371 insertions / 1,023
deletions**, 36 commits. All nine files changed:

| File                          | Lines changed |
| ----------------------------- | ------------- |
| `training.py`                 | 655           |
| `training_programs.py`        | 52            |
| `training_sessions.py`        | 157           |
| `training_service.py`         | 332           |
| `training_program_service.py` | 169           |
| `training_session_service.py` | 2,028         |
| `training_compliance.py`      | 851           |
| `schemas/training.py`         | 143           |
| `mcp/tools/training.py`       | 7             |

Most of this delta is normal feature development that happened to land
between rotation passes, not drift since the last review — 21 of the 36
commits already fall inside SEC-00 pass 7's swept window (baseline
`1bf12e3d`, head `532340e3`, 2026-10-04) and its 13 cross-cutting classes
(CSV export, LIKE escaping, `BaseHTTPMiddleware`, JSON shallow-copy,
org-scoping ratchet, capacity locking, route auth coverage, raw exception
text, …) are confirmed clean through that point. The remaining **15**
commits (84efdf036 … 9817b8eaa, listed by `git log 532340e3..origin/main --
<scope files>`) postdate that sweep and were read directly against the full
checklist below, alongside every commit's effect on the standing TR findings.

### What changed, and what it fixed (re-verified, not re-litigated)

Nearly all of it is already recorded as **FIXED** in-place in this file's
earlier pass sections (editors updated the original TR2-2/TR2-4/TR3-2/
TR4-2/TR4-3/TR4-4 entries with their 2026-10-05 fix dates as the commits
landed, rather than waiting for a numbered pass) or in the "Owner decision
applied" note at the top of this file (certification name-match legacy
cut-off). This pass re-read the actual code for each and confirms every one
still holds at its current citation:

- **TR2-2** (pagination) — `list_records` (`training.py:622`, was `:540`)
  takes `skip`/`limit` capped at `MAX_TRAINING_RECORDS_PAGE = 500` and
  returns `X-Total-Count`; ordered by `completion_date DESC, id` so pages
  stay disjoint under ties. Confirmed.
- **TR2-4 / TR4-2** (unbounded compliance scans) — `get_training_dashboard_
summary`, `get_compliance_matrix` and `get_member_period_status` all now
  load records through `load_graded_records`/`graded_records_clause`
  (`training_compliance.py:809-920`), which is proven an _exact_ superset of
  what `_grade_member_requirement` reads, branch by branch, in its own
  docstring. Read this derivation in full; it is correct — every typed
  branch's window is covered, the ONE_TIME/CERTIFICATION/fallback
  unbounded cases are called out explicitly as still unbounded (by
  necessity, for exactness), and `_merge_spans` coalesces overlapping
  per-requirement windows into one SQL predicate rather than one per
  requirement. Confirmed.
- **TR4-3 / TR4-4** (dashboard-vs-matrix disagreement; zero-requirement
  members counted as compliant) — `ComplianceGrading`/`MemberGrading`
  (`training_compliance.py:1283-1358`) are now the one resolution path for
  profile narrowing, threshold overrides and applicability, called from
  `get_training_dashboard_summary`, `get_compliance_matrix`,
  `compute_org_compliance_tally` and `get_member_period_status` alike.
  `classify_standing` returns `STANDING_NOT_APPLICABLE` with `pct=None` for
  an empty tally instead of `("compliant", 100.0)`, and `tally_standing`
  centralizes the catch-up exclusion. Confirmed by direct read, not by
  trusting the docstrings: traced all four call sites.
- **TR3-2** (unbounded per-member scan) — still accepted as an owner
  decision per the 2026-10-05 note at its citation; unchanged by this
  window.
- **Enum-validation gap** (bulk/historical import) — `create_records_bulk`
  (`training.py:872`, validation at `:954-964`) and `confirm_historical_import`
  (`training.py:2585+`) validate `training_type`/`status` per row with
  `validate_enum_value`, inside a `db.begin_nested()` savepoint so one bad
  row no longer poisons the whole transaction. `HistoricalImportConfirmRequest
.default_training_type`/`.default_status` get request-level
  `@field_validator`s (schemas/training.py:277-285) since every row falls
  back to them. Confirmed.
- **`enroll_member`'s duplicate-active-enrollment race** (flagged open since
  pass 1) — **now genuinely fixed, but only on one of its two code paths.**
  See TR7-1 below: the fix landed in `TrainingProgramService.enroll_member`
  (`training_program_service.py:2137`, reachable via `POST /training/
programs/enrollments`) with `lock_organization_scope` +
  `.with_for_update()`, and is covered by `tests/test_program_enrollment_
race.py` (two real connections) plus the AST-source check in
  `test_capacity_locking.py`. The sibling endpoint in `training.py` was not
  touched by that fix and still has the exact same race — this is a new
  finding, not a re-confirmation, because every prior pass's citation was
  to the service method only and none noticed the second implementation.
- Cross-feature fixes that also touch `training_compliance.py` and are
  owned by other rotation entries, re-verified here only because they live
  in one of our nine files: **CMP4-5** (`required_roles` matched against
  `User.rank`, not position ids — `training_compliance.py:1092-1133`) and
  **CMP4-2** (`required_positions` now read via `member_position_slugs` /
  `requirement_applies_to_user`, `:1156-1177`), both documented in
  `docs/security-review/CMP-20-compliance.md`. Read in full; both match
  their own docstrings' claims and are consistent with how
  `training_service.get_applicable_requirements` resolves the same
  members (`training_service.py:1647-1649` calls the identical
  `requirement_applies_to_user`).

### New functionality this window, reviewed fresh (not a re-verification)

Two substantial features landed in this window with no prior review record,
read against all seven checklist dimensions:

- **Grandfathering / "new members only" requirement edits**
  (`new_member_cutoff_date`, `existing_member_deadline`,
  `applies_to_joined_before`, `RequirementChangeScope`,
  `TrainingService.split_requirement_for_new_members`, `training.py`'s
  `update_requirement` (`:1520`) splitting branch at `:1576-1620`).
  **Verified good**: the split takes `.with_for_update()` on the original
  row before branching (`training.py:1543-1554`), so two concurrent splits
  of the same requirement serialize — the loser sees
  `requirement.applies_to_joined_before is not None` (set by the winner)
  and is refused with a clear message rather than creating a second,
  contradictory "new standard" copy. The copy is built by deep-copying the
  mapper's column attributes (`copy.deepcopy`, `training_service.py:469-
475`), which is the correct pattern for a JSON-bearing column
  (`required_courses`, `category_ids`, …) per CLAUDE.md Pitfall #12 — a
  shallow `dict()`/attribute copy would have shared the original's JSON
  list objects between two now-independent rows. Both the split and every
  ordinary grandfathering-field edit on `update_requirement` audit-log a
  before/after snapshot (`_audit_grandfathering`), which is proportionate:
  this is a change that can move a whole roster in or out of compliance at
  once. Permission is `training.manage` throughout, unchanged by the
  split branch. `tests/test_requirement_grandfathering.py` sweeps for any
  caller of `requirement_applies_to_member`/`_to_user` that doesn't pass a
  join date.
- **Training-session attach/approval endpoints on Training events**
  (`POST /training/sessions/by-event/{event_id}`, `GET /training/sessions/
by-event/{event_id}/approval`, plus the credit-reversal machinery in
  `training_session_service.py`: `void_event_records`, `void_event_credit`,
  `rename_event_records`, `reverse_event_pipeline_credit`,
  `_prior_credit_user_ids`). **Verified good**: every query in this family
  filters `organization_id` explicitly (including the "legacy" pre-
  `source_event_id` record lookup, which is additionally narrowed to
  members an approval's own roster actually credited — `only_user_ids`/
  `legacy_user_ids`, never "any record with a matching title" for an
  arbitrary member); the event/session/approval rows are locked with
  `.with_for_update()` in the same order every writer uses (event → session
  → approvals → RSVPs), matching Pitfall #27; and `get_event_training_
approval`'s approval token is included in the response only when the
  caller holds `training.manage` (`include_token=user_has_permission(...,
"training.manage")`, `training_sessions.py:305`), even though the summary
  itself is visible to `events.manage` too. `submit_training_approval`'s
  permission was tightened from `events.manage` to `training.manage`
  (`training_sessions.py:509-514`) — a narrowing, not a regression —
  matching the roster-view permission behind it (`get_training_approval`,
  `:478-483`, same permission). The approval-submission path
  (`training_session_service.py:2001+`) explicitly checks that every
  submitted attendee is on the approval's own stored roster and that the
  roster is submitted in full (XC-1 noted in its own comment,
  `:2087-2108`), closing the exact gap CLAUDE.md Pitfall #14c warns about
  for a client-supplied id list.
- **New external caller**: `event_service.py` (Events feature, not this
  one) now calls `TrainingSessionService` directly from seven sites
  (`lock_for_event_finalize`, `record_event_attendance`, `void_event_
credit`, `reopen_for_event`, …) as part of "Finalize Attendance completes
  training credit" / "take training credit back when its attendance goes".
  This is by design — those methods take `organization_id` explicitly and
  are reviewed above — but it is a genuinely new call site outside the
  three files `grep -rl "TrainingService(\|TrainingProgramService(\|
TrainingSessionService("` previously found, so it is recorded here per
  this pass's instructions. The call-site set is otherwise unchanged from
  pass 6: the three endpoint files, `mcp/tools/training.py`,
  `training_submissions.py` (Feature 18/19 territory, untouched), and the
  same six other-feature services (`course_cohort_service.py`,
  `external_training_service.py`, `scheduled_tasks.py`,
  `shift_completion_service.py`, `skills_testing_service.py`,
  `training_submission_service.py`). `backend/app/docs/TRAINING_MODULE.md`
  also matches the grep but is documentation prose, not a call site.

### Findings

#### TR7-1 — MEDIUM (abuse resistance / data integrity, Pitfall #27) — `POST /training/enrollments` still has the duplicate-active-enrollment race the rest of the codebase just fixed, and creates a structurally incomplete enrollment — OPEN, FLAGGED

**Where:** `backend/app/api/v1/endpoints/training.py:2107-2186`
(`enroll_member_in_program`, mounted at `POST /api/v1/training/enrollments`
via `training.router`'s `/training` prefix — `api/v1/api.py:178-181`).

**What it is:** this function duplicates, by hand, the exact logic that
`TrainingProgramService.enroll_member` (`training_program_service.py:2137`,
reachable via the _different_ `POST /api/v1/training/programs/enrollments`
route on `training_programs.router`) was just fixed to do correctly in
commit `012f3da49` ("one active enrollment per member and program;
generalize the org lock"). That commit added `lock_organization_scope(...,
PROGRAM_ENROLLMENT)` + `.with_for_update()` to the service method's
existing-enrollment check. It did not touch `training.py`'s own copy of the
same check, at `training.py:2146-2153`:

```python
existing = await db.execute(
    select(ProgramEnrollment).where(
        ProgramEnrollment.user_id == str(user_id),
        ProgramEnrollment.program_id == str(program_id),
        ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
    )
)
if existing.scalar_one_or_none():
    raise HTTPException(status_code=400, detail=...)
...
db.add(enrollment)
await db.commit()
```

No lock, no `.with_for_update()`, and no unique constraint on
`program_enrollments` backs it up (confirmed: the model carries no unique
index on `(user_id, program_id, status)` or similar — `models/
training.py:1687+`). Two concurrent `POST /training/enrollments` calls for
the same `(user_id, program_id)` both read "no active enrollment", both
pass, and both commit — two ACTIVE `ProgramEnrollment` rows for one member
in one program, the identical failure mode `012f3da49`'s commit message
describes for the sibling endpoint, reproducible the same way
`test_program_enrollment_race.py` reproduces it for the service method (two
real DB connections racing the same read-then-insert).

**It is also incomplete independent of the race.** Unlike
`TrainingProgramService.enroll_member`, this endpoint never creates
`RequirementProgress` rows for the program's requirements, never determines
a starting phase for a phase-structured program, never schedules a
recert deadline, and never sends the enrollment notification. A _single_,
non-concurrent call to this endpoint still produces an enrollment with zero
`RequirementProgress` tracking rows — which several downstream readers
(`get_enrollment_progress`, phase-completion checks in
`training_program_service.py`) were not written expecting. This review did
not trace every downstream consumer of an enrollment with no progress rows
to confirm how each one degrades (cleanly reporting zero progress, vs.
reading an empty requirement set as vacuously complete) — that is exactly
the kind of behavior question this pass's own rules say to flag rather than
guess at.

**Exposure, concretely:** `POST /training/enrollments` requires
`training.manage` (a permission training officers broadly hold), takes
`user_id`/`program_id` as query parameters, and is a live, documented route
— `grep` of the frontend (`frontend/src/services/trainingServices.ts:894`)
confirms the app's own `enrollMember()` call goes to `/training/programs/
enrollments` (the fixed path) instead, and no frontend file calls `/training/
enrollments` for this purpose, so there is no in-app user flow that hits the
broken path today. It remains reachable by any direct API client — a
script, an integration, or (per this codebase's own MCP surface pattern) a
future MCP tool — with no guard test catching either defect:
`test_capacity_locking.py`'s guard for this class asserts only the _source_
of `TrainingProgramService.enroll_member` takes the lock; it does not know
the `training.py` duplicate exists.

**Not fixed here.** Two different correct fixes are available — delegate
`enroll_member_in_program` to `TrainingProgramService.enroll_member`
(changes the response shape from a flat `{enrollment_id, member_name, ...}`
dict to the full `ProgramEnrollmentResponse`, and changes the audit event
emitted) or add the same lock in place while leaving the response shape
alone (closes the race but leaves the endpoint's missing `RequirementProgress
`/phase/recert/notification behavior as a separate, undiagnosed correctness
gap) — and choosing between them, or removing the apparently-dead duplicate
route outright, is a product decision this pass's own rules reserve for the
owner rather than a drive-by fix. Mirrored into `docs/KNOWN_LIMITATIONS.md`.

### Verified good ✅ (pass 7 additions)

- **`graded_records_clause`'s exactness claim holds.** Read its full
  derivation against `_grade_member_requirement`'s actual branches rather
  than trusting the docstring; every typed branch's window-selection logic
  matches, and the deliberately-unbounded cases (ONE_TIME with no freshness
  cutoff, CERTIFICATION's full-history match, fallback types' IN_PROGRESS
  read) are each justified by a concrete reason the superset can't be
  narrowed further without changing what gets graded.
- **The grandfathering split is race-safe and JSON-copy-safe.** Row lock on
  the original prevents a double split; `copy.deepcopy` on the mapper's
  column attributes avoids Pitfall #12's shared-reference bug for the new
  copy's `required_courses`/`category_ids`.
- **The training-session credit-reversal family (`void_event_records`,
  `void_event_credit`, `rename_event_records`) is org-scoped and lock-
  ordered throughout**, including its "legacy pre-source-link record" path,
  which is narrowed to members an approval's roster actually credited
  rather than matching by course name and date alone.
- **`submit_training_approval`'s roster check closes an XC-1c gap
  explicitly**: every submitted attendee must be on the approval's own
  stored roster, and the full roster must be submitted (not a subset),
  checked before any write.
- **`json_array_contains` (the JSON_CONTAINS fix, commit `04bee94d5`) is
  parameterized, not interpolated** — `func.json_contains(column,
literal(json.dumps(str(value).strip()))) == 1` in `app/utils/
json_ids.py:57-71` — confirmed by direct read, not by the commit
  message's own description.
- **No new route is missing an auth dependency.** Enumerated every
  `@router.*` in all three endpoint files (28 in `training.py`, 13 in
  `training_programs.py`, 8 in `training_sessions.py`) by signature, not by
  spot check; every one carries `Depends(get_current_user)` or a
  `require_permission(...)`/`require_all_permissions(...)` dependency.

## Schema & migration notes

No migration in this window touches training-core tables directly (the one
migration in the 36-commit range, `3b7918cce37c`, adds `organization_locks`
— reviewed under TR7-1's context above as the mechanism
`TrainingProgramService.enroll_member` now takes; it is not a training-core
table and is edited in place per its own commit message because it exists
only on the unmerged branch that introduced it). `shift_credited` is a new
NOT-NULL column on `training_requirements`; its schema validator
(`schemas/training.py:139-146`) correctly refuses an explicit `null` rather
than letting one reach the NOT NULL constraint at flush time.

## Guard tests added

None this pass. TR7-1 is flagged, not fixed, so no guard test is owed for
it yet — the owner's chosen fix should land with one, the same way
`012f3da49`'s fix of the sibling endpoint was covered by
`test_program_enrollment_race.py`.

## Completion gate (pass 7)

| Check                                                 | Result                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                                                        |
| `black --check app/ tests/ alembic/`                  | ✅ 1953 files unchanged                                                                |
| `isort --check-only app/ tests/ alembic/`             | ✅ clean                                                                               |
| `python3 scripts/validate_migrations.py --strict`     | ✅ 527 revisions, single head `15802f3df5c4`                                           |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 245 routes, 0 errors, 0 warnings                                                    |
| `pytest tests/ -q -k "training or compliance"`        | ✅ 1475 passed, 1 skipped (pre-existing `pywebpush` skip) — see environment note below |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors (aliased 7.0.2 compiler)                                                   |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings                                                                |

**Environment note, not a code finding:** the first run of the pytest
subset above failed 59 tests with `Unknown column 'events.
recurrence_exceptions' in 'SELECT'` and ten similar errors across
`events`, `event_rsvps`, `shift_completion_reports` and
`training_module_configs`. `alembic current`/`validate_migrations.py` both
showed the chain fully applied at head, so this was not a missing
migration: each of those columns was added to its SQLAlchemy model months
ago (`events.recurrence_exceptions`, back in March) with no
`add_column` migration, by design — `main.py`'s own `_add_missing_model_
columns` docstring says `create_all(checkfirst=True)` only creates missing
_tables_, and a column added to a model since is meant to be picked up by
that startup repair function on the app's next boot, not by Alembic. This
sandbox's dev database had been migrated but never booted through the
actual app, so it never got that repair pass. Running
`_add_missing_model_columns(engine)` once (not a code change — the
function already exists and is exactly what a normal app startup runs)
added the twelve missing columns and the suite went green. None of the
twelve belongs to this feature's nine declared files, and none is a
training-core schema gap — `training_module_configs`'s six are **shift-
report integration columns owned by Feature 18/19** (training extended /
shift reports), not reviewed here. Recorded here rather than silently
worked around, per this pass's own "never report a gate you did not run"
rule, and because a from-scratch sandbox hitting this is a sign the repair
path is exercised rarely enough to be worth knowing about.

## Fixed outside a pass (2026-10-07) — provider credentials in failure tracebacks

**Severity:** LOW (latent; no current code path carries a credential into an
exception message). **Fixed in the same change.**

Target Solutions authenticates with `key` and `secret` query parameters. The
httpx request log line and Sentry events were already redacted
(`app/core/logging.py`), and the service's own error messages never carry the
URL. The gap was the traceback: `sync_training_records` and `test_connection`
logged failures with `logger.exception`, which writes every chained exception's
message verbatim. httpx's `raise_for_status()` message contains the full request
URL, query string included, so any future call of it on a credentialed URL —
or any exception that quoted the URL — would have put the key and secret in the
application log. Production sinks run `diagnose=False`, so local variables were
never at risk; the message text was.

- **Fix:** both handlers log through `_log_failure`, which writes the traceback
  through `redact_url_secrets`, the redaction the httpx log filter uses.
- **Verified against the old code:** a test capturing every loguru and
  standard-library log line across eight failure modes (timeout, connection
  failure, 5xx, a redirect, an HTML page and a plain-text error echoing the
  credentials, 401, and an unexpected crash quoting the URL) fails on three of
  them before the fix and passes on all eight after.
- **Checked and sound:** credentials are encrypted at rest; responses never
  include them; the edit form starts blank and sends them only when retyped;
  a base URL carrying a key, secret or token is rejected; HTTPS is enforced at
  save and per request; quoted provider responses are scrubbed of the key and
  secret.
- **Tests:** `TestNoLogLineCarriesTheCredentials` in
  `tests/test_external_training_target_solutions.py`.

## Pass 8 (2026-10-16) — 0 new findings, 0 fixed; TR7-1 re-verified still OPEN, the gap now wider

**Prefix:** `TR8` (none assigned — no new finding this pass). **Scoped since
pass 7's merge.** This conversation's git checkout is a **shallow clone**
(`git rev-parse --is-shallow-repository` → `true`, 47 grafted boundaries), so
neither `df0c1dc1` nor `012f3da49`, the two commit hashes pass 7's own text
cites, are reachable objects here — confirmed with `git cat-file -e`, not
assumed. The earliest commit reachable from `HEAD` predates pass 7
(`9a1198e7`, 2026-10-04), so the window is not truncated at the start, but a
hash-pinned diff against pass 7's own cited baseline is not reproducible in
this checkout. Used `b5bb513e` ("docs(security-review): record PR #2986 in
the Open PR row," 2026-10-07) instead — confirmed by content
(`git show b5bb513e:docs/security-review/TR-17-training-core.md` already
contains this file's "Pass 7 (2026-10-06)" section in full, while its parent
does not) rather than by trusting the commit message alone — and diffed from
there to `HEAD`:

```
git diff --stat b5bb513e..HEAD -- <the nine declared files>
 backend/app/api/v1/endpoints/training.py          | 328 ++++++++--
 backend/app/api/v1/endpoints/training_programs.py | 177 ++++--
 backend/app/api/v1/endpoints/training_sessions.py |  33 +-
 backend/app/mcp/tools/training.py                 |   3 +-
 backend/app/schemas/training.py                   | 125 +++-
 backend/app/services/training_compliance.py       | 198 +++-
 backend/app/services/training_program_service.py  | 739 +++++++++++++++-------
 backend/app/services/training_service.py          |  94 ++-
 backend/app/services/training_session_service.py  |  99 +--
 9 files changed, 1343 insertions(+), 453 deletions(-)
```

38 commits touch these files in that range (`git log --oneline
b5bb513e..HEAD -- <the nine files>`). Read every one, not sampled — the
commit messages are detailed enough (this repo writes commit bodies as
design notes) that most needed only confirming the message matches the
diff, but every file's net diff was also read directly end to end.

### What changed, grouped by disposition

**Already-fixed XC-1/XC-3 sweeps (landed outside a formal pass, re-verified
correct by direct read):**

- `15ceda02` ("validate client-supplied foreign keys are in-org (XC-1)") —
  `TrainingCourse.category_ids`/`prerequisites`, `TrainingCategory.
parent_category_id` (explicit null still clears it), `TrainingRequirement.
category_ids`, a bulk-record row's `category_id`, `TrainingSessionService`'s
  `location_id`, and (outside our nine files, read anyway since it shares the
  commit) `CompetencyMatrix.role_id`/`skill_evaluation_id` and the module
  config's `manual_entry_apparatus_ids` (checked against _either_
  `Apparatus` or `BasicApparatus`, matching what the picker actually serves).
  Every site refuses a foreign id with a 400 before anything is written;
  confirmed by reading `assert_all_in_org`/`assert_in_org` call sites
  directly, not by trusting the commit message.
- `7f815476` ("validate required_skills and target_roles are in-org (XC-1)")
  — closes the exact gap pass 3's "Verified good" section had explicitly
  excused (`TrainingProgramUpdate.target_roles` "advisory-only, non-gating
  display data, not a security boundary"). That claim is unchanged as a
  reason nothing reads the field to make an authorization decision, but the
  field is now validated in-org anyway, on `create_training_program`,
  `build_program` and `update_training_program`. `required_skills` (skill
  ids a `SKILLS_EVALUATION` requirement is graded against) is validated on
  both `training.py`'s and `training_program_service.py`'s requirement
  create/update paths. Not a correction to pass 3 — the claim that nothing
  gates on `target_roles` is re-verified still true — just tightened.
- `6edf8f35` ("scope the program-requirement PATCH to the program in the
  path") — a genuine XC-3 fix: `PATCH /training/programs/programs/{program_id}
/requirements/{id}` used to load the link by org only, commit the edit
  (recomputing every enrollment's progress for an `is_required` change), and
  only afterward 400 if the link's actual `program_id` didn't match the path
  — so a wrong `program_id` left the edit and the recompute in place behind
  an error response. `update_program_requirement` now takes `program_id` and
  filters the lookup on it before anything is read or written, mirroring
  `remove_requirement_from_program`'s existing shape. Confirmed by reading
  both the old and new `WHERE` clauses.
- `93f3043d` ("accept prerequisite programs and concurrent enrollment on
  program create, build and update") — new `prerequisite_program_ids` write
  paths validate in-org via `assert_all_in_org`, refuse self-reference,
  and walk the org's whole prerequisite graph (one query; "a department has
  tens of programs, not thousands," confirmed plausible for this scale) to
  refuse a cycle. Deleting a program strips it from every other program's
  `prerequisite_program_ids` so it can't leave an uncompletable gate.
  Verified by reading `_validate_prerequisite_programs` and the delete-path
  cleanup directly — correct.
- `624f4566` ("My Training: split current needs from full history") adds
  `GET /my-training/records` in `training_module_config.py` (outside the
  nine declared files, read because it's new training-module surface
  reachable from a URL under `/training/`). Self-scoped correctly
  (`TrainingRecord.user_id == str(current_user.id)` **and** `organization_id
== str(current_user.organization_id)`, `Depends(get_current_user)`, no
  permission needed because it's the caller's own data), `page_size` capped
  at 100, and its free-text `search` filter uses this repo's own
  `like_pattern()` + `escape=LIKE_ESCAPE_CHAR` helper (Pitfall #25) rather
  than a bare `.ilike()` — the first and only new LIKE call site introduced
  in this window, and it's done correctly.

**Correctness-only fixes with no security dimension** (read each diff to
confirm, not inferred from the commit message): `ca9fde87` (tolerate a
non-enum ledger status), `f60f4d83`/`856307be` (prerequisite-check query
skip; cohort roster sync honors the shared prerequisite rule instead of
silently bypassing it), `c97277a4` (a dropped `required_call_types` field),
`135d85b9` (three seeded requirement templates switched from HOURS to
COURSES so an unrelated CE hour can't satisfy a HIPAA/BBP/Hazmat
requirement), `7e4b9f84` (an update comparison that treated `NULL` and `[]`
as different, defeating the new-members-only split's no-op guard), `4b4bf168`
(wires three previously-write-only columns: `custom_deadline_days`,
`program_specific_description`, `notification_message` — Pitfall #19's
exact shape, now closed for this trio), `52f05fad`/`624f4566` (rolling-hours
window and My Training UI rework), `afd68744` (CMP2-1 member compliance
emails — shares a new `training_compliance.grade_org_members`, read directly:
org-scoped member/requirement queries, reuses the same `ComplianceGrading`/
`tally_standing` machinery as `compute_org_compliance_tally`, so it can't
disagree with the dashboard the way pitfall #29 describes), `7b422750`
(removed four dead "notify the mentor" blocks — `ProgramEnrollment` has no
`mentor_id` column, so they always read `None` via `getattr` and did
nothing), and a long run of mechanical mypy-driven null-safety fixes
(`d1d72a3c`, `0d4d7c5a`, `265a26be`, `51c77a9c`, `a0c75d07`, `69d88b7f`,
`c1b56a4b`) — each read directly; every behavior change called out in its
own commit message (a NULL progress percentage, a NULL approval status, a
NULL sort order, etc.) is a defensive narrowing, not a new code path.

**New feature with its own security review, read in full:** `02376871`
("Let officers void or edit a member's training record, and tell the
member"). Migration `26ca07c56d0f` adds three nullable columns to
`training_records` (Pitfall #2/#26-compliant — every step checks first and
is a no-op on a re-run or a `create_all`-built table) and widens two email
enums. `void_record`/`update_record` both resolve the target record through
`TrainingRecord.id == ... , TrainingRecord.organization_id ==
current_user.organization_id` before any read or write (XC-3 clean); a void
now requires a non-empty reason (`min_length=1`) and is irreversible by
design (`update_record` 400s if `voided_at is not None`). The new
`app/services/training_record_notices.py` (read in full, 352 L) re-resolves
the record, member and officer **by id and `organization_id`** inside its own
background-task session rather than trusting the request-scoped objects
handed to it, uses `html.escape()` on every value interpolated into an HTML
email variable, and strips newlines from the subject line
(`_subject_safe`) — closing a header-injection vector a course name or a
void reason could otherwise open. Skips sending if the record's user is the
acting officer (no self-notification) or the member has no email/is
inactive. No new finding.

### Correction to a prior pass's own claim

Pass 7's "Verified good" section stated: _"No new route is missing an auth
dependency. Enumerated every `@router.*` in all three endpoint files (28 in
`training.py`, 13 in `training_programs.py`, 8 in `training_sessions.py`) by
signature, not by spot check."_ Those counts are wrong, and were already
wrong **at pass 7's own baseline** — not a regression introduced since. Checked
directly: `git show b5bb513e:backend/app/api/v1/endpoints/training_programs.py
| grep -c "^@router\."` returns **46**, not 13; `training.py` returns **35**,
not 28; `training_sessions.py` returns **11**, not 8 — all three confirmed
unchanged between `b5bb513e` and `HEAD`, so pass 7's own code was never at 28/
13/8 either. The conclusion ("every one carries an auth dependency") still
holds — re-verified in this pass with an automated script that parses every
`@router.*` decorator plus its function signature across all three files and
flags any whose `Depends(...)` set lacks `get_current_user`, `require_permission`
or `require_all_permissions`: **92 routes total (35 + 46 + 11), 0 flagged.**
But pass 7's claim to have done this "by signature, not by spot check" against
the true route count cannot be verified after the fact, and the 2-3x
undercount is large enough that "spot check" is the more likely description
of what actually happened. Recorded here as a correction per this rotation's
own standard (pass 3 did the same for a wrong "already reviewed" claim), not
as a new vulnerability — this pass's own fresh, automated enumeration is the
thing to trust, not pass 7's count.

### TR7-1 — re-verified: still OPEN/FLAGGED, and the gap widened

Re-read `training.py`'s `enroll_member_in_program` at its current location
(now **`training.py:2232-2324`**, was `:2107-2186` at pass 7 — moved by
intervening additions, not edited) against `training_program_service.py`'s
`enroll_member` (now `:2391-2526`). Byte-for-byte the same defect pass 7
described: no `lock_organization_scope`/`.with_for_update()` around its
existing-ACTIVE-enrollment check (still a plain `select()` then
`db.add()`/`commit()`), no backing unique constraint on `program_enrollments`
(confirmed: `models/training.py`'s `ProgramEnrollment` class still declares
no `UniqueConstraint`/`Index` combining `user_id`/`program_id`/`status`,
checked directly rather than trusting the pass-7 citation), no
`RequirementProgress` row creation, no phase determination, no recert
scheduling, no enrollment notification.

**Checked `docs/KNOWN_LIMITATIONS.md` for an owner decision, per this pass's
instructions: none has been recorded.** The "Training —
`POST /training/enrollments` Duplicates, and Lags, the Fixed Enrollment Path
(2026-10-06)" entry is exactly as pass 7 left it, with no resolution note
appended by an owner in the interim. Carrying this forward as still
**OPEN, FLAGGED** — the three candidate fixes pass 7 named (delegate to the
service method, add the same lock in place, or remove the apparently-dead
duplicate route) remain a product decision this pass does not guess at.

**The gap is now wider than at pass 7, not merely unchanged.** `e3aee773`
("enforce prerequisites on single-member enrollment," 2026-10-14) added a
fourth capability to the fixed path only: `TrainingProgramService.
enroll_member` now refuses to enroll a member who has not completed a
program's prerequisite programs (`missing_prerequisites`, shared with the
enroll picker, bulk enrollment and — since `856307be` the same week — cohort
roster sync). `training.py`'s duplicate was not touched by that commit and
has no equivalent check, so a caller of `POST /training/enrollments` can now
also silently bypass a prerequisite gate that every other enrollment path in
the application enforces. This is not a new, separately-numbered finding —
it is the same root cause (a hand-maintained duplicate nothing keeps in sync
with the path the rest of the codebase fixes) producing a fourth symptom,
exactly as predicted by pass 7's own framing. Updated the
`docs/KNOWN_LIMITATIONS.md` entry to record this instead of leaving the
reader to discover it by diffing the two functions themselves.

**Exposure unchanged:** confirmed again that
`frontend/src/services/trainingServices.ts`'s `enrollMember()` still calls
only `/training/programs/enrollments` (the fixed path); no frontend file
calls `/training/enrollments`. Still reachable only by a direct API client
holding `training.manage`.

### Verified good ✅ (pass 8 additions)

- **The prerequisite-graph cycle check in `93f3043d` is correct**, including
  the one-query-for-the-whole-org-graph approach and the self-reference
  refusal checked before the org-membership check (so a self-referencing id
  never even reaches `assert_all_in_org`).
- **`training_record_notices.py`'s background-task re-fetch is a real
  isolation boundary, not just a style choice.** It re-queries the record,
  member and officer by id + `organization_id` inside its own DB session
  rather than closing over the request-scoped ORM objects, so a notice sent
  after the response returns reflects what was actually committed — and
  can't leak a value from an object that was mutated or rolled back on a
  concurrent request to the same record.
- **No upload path in this window skips malware scanning.** `ce50c5c6`
  ("store every upload through one scanned, org-first storage service")
  added `reject_if_malicious(...)` to both training CSV import endpoints
  (`parse_historical_import`, `import_training_csv`) ahead of parsing the
  file contents, even though the CSV itself is never written to disk —
  consistent with that change's stated policy that anything entering the
  platform is scanned regardless of whether it's persisted.
- **`GET /my-training/records`'s new LIKE site is escaped correctly** (see
  above) — the first LIKE call site training-core has gained since pass 3's
  "no SQL injection / no LIKE surface" finding, and it doesn't reopen that.
- **`grade_org_members` (CMP2-1) can't disagree with the dashboard.** Traced
  that it calls the identical `ComplianceGrading.from_config` /
  `evaluate_member_requirement_detail` / `tally_standing` chain
  `compute_org_compliance_tally` uses, rather than re-deriving thresholds or
  applicability — the exact discipline Pitfall #29 exists to enforce, applied
  correctly to a brand-new caller.

## Schema & migration notes (pass 8)

One migration touches a training-core table in this window:
`26ca07c56d0f` (`02376871`) adds `training_records.voided_at`/`voided_by`/
`void_reason`, all nullable (Pitfall #2 n/a — not a FK, no `SET NULL`), and
widens `email_templates.template_type`/`scheduled_emails.template_type` with
two new enum values. Guarded on table/column existence throughout (Pitfall
#26-compliant) and reversible (`downgrade()` drops the three columns and the
two template rows, narrowing the enums back). `4b4bf168`'s migration
(`5372d41aaf3e`, four nullable marker columns on `program_requirements` with
a backfill for already-completed rows) is read and correct but is not a
training-core table in this feature's narrower sense — `program_requirements`
is `training_programs.py`'s own domain and the migration is squarely inside
scope either way; recorded for completeness. No seeded-grant change, no JSON
column gains a new write path without a corresponding normalization (checked
`training_program_service.py`'s `prerequisite_program_ids` write path: always
assigned a fresh list via `list(prerequisite_ids) or None`, never mutated
in place).

## Guard tests added (pass 8)

None. No new finding this pass to guard; TR7-1 remains flagged, not fixed,
for the same reason pass 7 gave — the owner's eventual fix should land with
its own test, the way `012f3da49`'s sibling fix did.

## Completion gate (pass 8)

| Check                                                 | Result                                                    |
| ----------------------------------------------------- | --------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                           |
| `black --check app/ tests/ alembic/`                  | ✅ 2335 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/`             | ✅ clean                                                  |
| `python3 scripts/validate_migrations.py --strict`     | ✅ 601 revisions, single head `c903fc771081`              |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 270 routes, 0 errors, 0 warnings                       |
| `pytest tests/ -q -k "training or compliance"`        | ✅ 1866 passed, 1 skipped (pre-existing `pywebpush` skip) |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors — see environment note below                  |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings — see environment note below      |

**Environment note, not a code finding:** this sandbox's `frontend/
node_modules/` was missing most packages (`@tiptap/*` and others —
`node_modules/@tiptap` did not exist, despite being declared in
`package.json`), so the first `npm run typecheck` failed with four
`TS2307`/`TS7031`/`TS7006` errors in `src/components/ux/RichTextEditor.tsx`,
a file this pass never touched and training-core does not use. Ran `npm ci`
from the repo root (the lockfile-trusting install CLAUDE.md's own
"Two TypeScript installs" section prescribes for exactly this situation —
never `rm package-lock.json && npm install`), which added 673 packages with
no change to `package-lock.json` (`git status` clean before and after,
confirmed) and no change to `node_modules/typescript` vs.
`node_modules/typescript-native`'s split. Both `npm run typecheck` and
`npm run lint` then passed clean — **this sandbox's incomplete dependency
install, not training-core's code, was what the first run hit.**

---

## Pass 21 (2026-12-24) — 0 fixed, 1 new finding flagged (LOW); TR2-8 closed (owner decision 2026-12-15, built #5576, confirmed by direct read); knowledge-test surface rebuilt (18 question types, banks, scenarios, draw rules, retakes, manual review, evidence uploads); qualification withdraw/restore added; route count 152→166 across the nine declared/absorbed files

**Step 0.** Re-ran `gh api "repos/thegspiro/the-logbook/pulls?state=open&per_page=100"`
filtered to `claude/security-review-` fresh: zero results. PR #5796 (Feature
16, Events & requests, pass 21) confirmed `merged: true` via
`gh api .../pulls/5796`; its own files (`docs/KNOWN_LIMITATIONS.md`,
`docs/security-review/EV-16-events-requests.md`,
`docs/security-review/PROGRESS.md`) are docs-only, so per this file's own
rule there is nothing to record beyond clearing the Open PR row. Row 17
(Training core) confirmed the next `⬜` row on a freshly fetched
`origin/main` (`14d24022e`) and flipped to `🔄`.

### Window and method

Baseline `3bdfac0f` (PR #5207's merge, pass 20's own head) — confirmed an
ancestor of `origin/main` via `git merge-base --is-ancestor` — to `14d24022e`
(`origin/main` at the start of this iteration). `git diff --stat` restricted
to every file this feature declares: real delta in `training.py`
(+148/−38 lines, net), `knowledge_tests.py` (+2375/−? lines, a near-total
rewrite of the file's lower two-thirds), `member_qualifications.py` (+157/−?),
`training_programs.py` (audit-logging only), `shift_evaluations.py` (+9/−?),
`models/knowledge_test.py` (+532), `models/qualification.py` (+14),
`models/shift_evaluation.py` (+52), `models/training.py` (+282/−?),
`schemas/knowledge_test.py` (+936), `schemas/member_qualification.py`,
`schemas/shift_evaluation.py`, `schemas/training.py`, `schemas/training_program.py`,
`services/department_qualification_service.py`, `services/qualification_import_service.py`,
`services/qualification_service.py`, `services/requirement_seat.py`,
`mcp/tools/training.py`, `frontend/src/modules/training/routes.tsx` — **9
non-merge commits touch these files**
(`2214962a` `36b5ff90` `69bfd1e4` `9482de5a` `ab60b188` `b1d54a39` `c943a976`
`d6353356` `f1372bcc`), every one read in full against the actual file diff
rather than trusted from its commit message — three of the nine (`2214962a`,
`c943a976`, `d6353356`) are merge commits of batch branches whose own
`git show` prints a confusing whole-file reconstruction (a `git log`
oddity of this worktree's history, not a real whole-file rewrite); the
file-level `git diff --stat 3bdfac0f origin/main` above is the authority
used throughout this pass, not any single commit's own diff.
`training_programs.py`, `training_sessions.py`, `shift_evaluation_templates.py`,
`api/public/shift_evaluations.py`, `models/training_course_link.py` are
otherwise byte-identical to pass 20 except the four audit-logging additions
in `training_programs.py` (`create_program_phase`/`create_program_milestone`/
`enroll_member_in_program`/`bulk_enroll_members` now call `log_audit_event`)
— confirmed by `git diff --stat` on each path, not inferred.

**Findings, worked against all seven `CHECKLIST.md` dimensions:**

- **Authentication/authorization — clean, re-enumerated by AST.** A
  standalone script (`ast.walk` over every `@router.<verb>(...)` decorator
  across all nine files, checking both a `Depends(...)` default and a
  decorator-level `dependencies=[...]` kwarg) found **166 routes** total —
  157 across the seven primary files (up from 144 at pass 20: `training.py`
  +1, `knowledge_tests.py` +12, the other five unchanged) plus 9 across the
  two absorbed qualification files (up from 8 at pass 20:
  `member_qualifications.py` +1, `POST .../restore`). 164 of 166 carry a
  detected
  `get_current_user`/`require_permission`/`require_all_permissions`
  dependency; the two that do not are `api/public/shift_evaluations.py`'s
  `get_preceptor_evaluation`/`submit_preceptor_evaluation`, re-read in full
  this pass and unchanged since pass 15/19/20's confirmation (IP
  rate-limited before any DB work, fail-closed 404 on an unknown/revoked/
  expired/already-used token). `python3 scripts/check_route_permissions.py
--strict`: 369 routes repo-wide, 0 errors/0 warnings. `python3 scripts/
check_endpoint_permissions.py --strict`: 2,576 documented handlers, 0
  errors/0 warnings.
- **The new surface's own gates read correctly.** Every new knowledge-test
  write route (`create_knowledge_test`, `update_knowledge_test`,
  `add_question`/`replace_question`/`delete_question`, `add_scenario`/
  `replace_scenario`/`delete_scenario`, `create_retake_unlock`/
  `delete_retake_unlock`, `review_attempt`, `review_queue`) is
  `training.manage`-gated; the member-facing ones (`start_attempt`,
  `save_answers`, `upload_evidence`, `delete_evidence`, `submit_attempt`)
  are `get_current_user` plus an owner check inside `_load_attempt`
  (`owner_only=True`/`False`). `review_attempt` additionally refuses an
  officer grading their own attempt (403, `knowledge_tests.py:1695-1717`) —
  the self-grading analogue of TR2-8, present from this feature's first
  commit rather than found in review.
- **Tenant isolation (XC-3) — clean on every new query.** Every new
  by-id/by-attempt/by-test read in `knowledge_tests.py` filters
  `organization_id` on the row itself and on every joined table
  (`_requirements_by_test`, `_banks_by_test`, `review_queue`'s three-way
  join, `_get_evidence`, `list_retake_unlocks`); `_load_attempt` org-scopes
  both the attempt and the test it resolves. The qualification-withdrawal
  surface (`QualificationService.revoke`/`restore`/`recompute`,
  `member_qualifications.py`'s new `restore_member_qualification`) all take
  and filter `organization_id` the same way the surface absorbed at pass 20
  does.
- **Self-escalation (XC-1 family) — clean, re-checked given the new
  surfaces' own privilege.** `validate_requirements`/`validate_banks`/
  `validate_category` (new, `knowledge_tests.py`) each filter the
  client-supplied id to `organization_id` before it is linked, the same
  shape `_validate_requirement` held at pass 12. `_ImportCourses.load`
  (new, `training.py`'s historical-import rewrite) validates every row's
  `user_id` and every candidate `course_id` (both the parsed match and a
  `map_existing` mapping) against the org before either is used to resolve
  a row, mirroring the pre-rewrite `confirm_historical_import`'s own XC-1
  checks rather than dropping them in the refactor.
- **TR2-8 — CLOSED.** Pass 20 re-confirmed this open with the consequence
  widened by `grants_qualification`. This window's `f1372bcc`'s sibling
  commit (the "Build the audit trail..." batch, landed 2026-12-22 per
  `docs/KNOWN_LIMITATIONS.md`'s own "Built 2026-12-22 (#5576)" note) adds
  `_refuse_own_record` (`training.py:1331-1340`) and calls it from
  `create_record` (:1360), `create_records_bulk` (:1576, per-row), and
  `update_record` (:1754) — confirmed directly in the diff, not trusted
  from the changelog entry. The historical-import paths get the same guard:
  `parse_historical_import` flags the row rather than refusing the whole
  upload (:3630, so the officer sees it on the preview, matching
  `KNOWN_LIMITATIONS.md`'s "their rows stay pending" framing — actually
  enforced at `confirm_historical_import`, :4159 — the row-level block,
  not the preview, is what prevents the write), and `import_training_csv`
  refuses the row outright (:5201). `void_record` is **not** guarded —
  confirmed against both the diff and `KNOWN_LIMITATIONS.md`'s explicit
  "Voiding one's own record is still allowed," so this is the documented
  shape, not a gap. No test added by this pass (the feature shipped its own:
  `grep -rl _refuse_own_record\|OWN_TRAINING_RECORD_ERROR
backend/tests/test_training*.py` finds coverage already in place).
- **Evidence upload/download (new) — clean.** `upload_evidence` runs the
  file through `FileStorageService.prepare_upload` (magic-byte MIME check
  against an explicit `FileRules` allow-list per question's
  `accepted_kinds`, not the client's declared content-type), budgets bytes
  per-attempt and per-org under `lock_organization_scope` before storing
  (Pitfall #27's "lock the parent, then take a locking read" shape, applied
  to a byte budget rather than a seat count), and re-checks the attempt is
  still open and the specific answer still unlocked **after** the lock is
  taken, since the upload itself runs outside the row lock. `download_evidence`
  is owner-or-officer (`_load_attempt(..., owner_only=False)`), resolves the
  stored path through `file_storage.resolve` (no raw path from the client),
  and audits the read (`knowledge_test_evidence_downloaded`). `delete_evidence`
  refuses once the answer is locked and rolls the DB write back if the
  on-disk delete fails, so the answer can never point at a file that no
  longer exists.
- **Officer grading is bounded by the question's own points, not the
  request body.** `ReviewGrade.points_awarded` is `Field(ge=0, le=100)` —
  a shape bound, not the real one — but `apply_officer_grade`
  (`knowledge_test_grading.py:264-271`) raises `ValueError` (→ 400, via
  `_bad`) when `points_awarded` exceeds the question's own
  `points_possible`, so a question worth 2 points cannot be graded 100.
  `review_attempt` also refuses to re-grade a submitted attempt that has
  already passed or already been credited to a requirement
  (`knowledge_tests.py:1724-1729`) — a pass cannot be silently reversed, and
  a credited score cannot be double-applied.
- **The calculated-numeric formula engine (new, `app/utils/safe_formula.py`)
  cannot execute arbitrary code.** Read in full: `parse_formula` walks the
  `ast` tree and whitelists only `ast.Constant` (non-bool numeric),
  `ast.Name` (a declared variable or `pi`/`e`), the six arithmetic
  `BinOp`/`UnaryOp` kinds, and ten named pure-math functions with 1-4
  positional-only arguments — no attribute access, subscripts, string
  literals, comprehensions or calls to anything not in the whitelist.
  Evaluation bounds the exponent (`MAX_EXPONENT = 100`) and the result's
  magnitude (`1e15`), and the question-authoring schema
  (`CalculatedNumericConfig`) proves the formula evaluates at both ends of
  every variable's range and at its midpoint before accepting it — a
  malformed formula fails at authoring time (`training.manage` only),
  never at a member's attempt.
- **CSV / spreadsheet exports — n/a.** No new `csv.writer` use; the new
  CSV reading paths (`_read_csv_rows` in `training.py`, the qualification
  import's existing `csv.DictReader`) are readers, which Pitfall #15 and
  `CHECKLIST.md` §4 both exempt.
- **Idempotency (Pitfall #36 shape) extended to the qualification CSV
  import.** `QualificationImportService.import_csv` now takes a
  `preview_token` — a SHA-256 digest of exactly what the dry-run preview
  would write — and refuses (409, `ImportPreviewChanged`) a confirm whose
  rows would no longer match it, so a stale preview re-submitted after the
  underlying records changed cannot write something the officer was never
  shown. `grant_manual`'s new `card_expected` parameter re-asserts the same
  check on the locked row inside the write, closing the gap between the
  unlocked read that built the token and the locked write that uses it.
- **Injection/LIKE — clean, unchanged.** The absorbed surface's two LIKE
  sites (`department_qualification_service.py`'s `_holder_counts`/
  `_courses_certifying`) are unchanged from pass 20's confirmation —
  `like_pattern(..., prefix=True)` with `escape=LIKE_ESCAPE_CHAR` — and no
  new LIKE call was added anywhere in this window
  (`grep -n '\.ilike(\|\.like('` across every declared/absorbed file).
  `tests/test_like_escaping.py`: 3 passed.
- **Schema/migration integrity — clean on the new models.** Every new
  `ondelete="SET NULL"` column in `models/knowledge_test.py`
  (`KnowledgeQuestionBank.created_by`, `KnowledgeTestRetakeUnlock.
unlocked_by`/`used_by_attempt_id`, `KnowledgeTestAttempt.reviewed_by`) and
  `models/shift_evaluation.py` (`ShiftEvaluationVersion.changed_by`) is
  `nullable=True` on the same declaration — re-walked by AST across all six
  declared/absorbed model files, 0 violations.
- **JSON columns (Pitfall #20) — each new one has one canonical write-side
  shape.** `KnowledgeTestQuestion.config` is normalized once, at
  `QuestionWrite._check_answers` (the type's own `CONFIG_MODELS[qtype]`
  validates and `model_dump()`s it before it reaches the row); nothing
  downstream re-interprets a second shape. `KnowledgeTestAttempt.
question_results` is written only by `grade_attempt`/`apply_officer_grade`
  in `knowledge_test_grading.py`, never hand-built at a call site.

**Verdict: 1 new finding (LOW, flagged), TR2-8 closed, 0 other findings.**
This window's real delta is large (a near-complete knowledge-test rebuild)
but reads as already heavily self-reviewed: nine of the "found in review"
code comments in `qualification_service.py` alone, and the SEC/Pitfall
cross-references throughout `knowledge_tests.py`, predate this pass's own
reading of the code.

### TR21-1 — LOW (Pitfall #9 spirit) — `knowledge_test_evidence_reservations` rows are never swept

**What:** `KnowledgeTestEvidenceReservation` holds the bytes of an in-flight
evidence upload against the attempt's and the department's budgets
(`reserve_evidence_bytes`), and is deleted on both the success path (the
evidence row replaces it in the same commit, `knowledge_tests.py:1516`)
and the exception paths (`_release_reservation`). `_evidence_bytes` already
excludes a reservation older than `EVIDENCE_RESERVATION_TTL` (1 hour) from
every budget calculation, so a reservation orphaned by a crashed or killed
request (the process dying between `reserve_evidence_bytes`'s commit and
either outcome) stops counting against anyone's budget after an hour — but
the row itself is never deleted. Nothing in `app/services/scheduled_tasks.py`
sweeps this table.
**Where:** `backend/app/models/knowledge_test.py` (model), `backend/app/
api/v1/endpoints/knowledge_tests.py:222-253` (`reserve_evidence_bytes`/
`_release_reservation`); no sweep exists anywhere in `app/services/
scheduled_tasks.py`.
**Failure scenario:** a member's upload request is killed (client
disconnect, worker restart) after the reservation commits but before the
file finishes storing or the exception handler runs. The row is excluded
from every future budget check after one hour, so it causes no incorrect
413 — but it is never deleted, and the table grows by one row per crashed
upload forever. This is a dead-row accumulation, not a live attacker-facing
abuse path: nothing rate-limits how often a member can crash their own
upload, but the reservation's own TTL already stops it from being a budget
_bypass_ or _denial_, which is what Pitfall #9 is about.
**Impact:** unbounded, slow table growth with no functional consequence
(the excluded rows cost a few bytes each and a wider scan on
`_evidence_bytes`'s own query, which already filters `created_at > cutoff`
and so does not slow down as the dead rows accumulate). Low severity: a
maintenance debt, not a security hole.
**Fix:** not applied — adding a scheduled sweep is a new behavior (a
`scheduled_tasks.py` entry and its own test) rather than a one-line
correction, so it is flagged rather than implemented per this pass's own
rule against unverified behavior changes. The fix is a daily task deleting
`KnowledgeTestEvidenceReservation` rows with `created_at` older than the
TTL, the same shape `app/services/scheduled_tasks.py`'s other stale-row
sweeps already take.

<!-- FLAGGED: needs a scheduled-task addition, not a correctness fix. -->

## Schema & migration notes (pass 21)

Several migrations in this window touch a training-core or absorbed-surface
table, all read in full:

- `7c2e9a41b6d3`'s descendants add the knowledge-test library tables
  (`knowledge_question_banks`, `knowledge_test_bank_links`,
  `knowledge_test_requirement_links`, `knowledge_test_scenarios`,
  `knowledge_test_draw_rules`, `knowledge_test_attempt_requirements`,
  `knowledge_test_retake_unlocks`, `knowledge_test_evidence`,
  `knowledge_test_evidence_reservations`, `knowledge_topic_categories`) and
  drop `knowledge_tests.requirement_id`/`knowledge_test_attempts.
requirement_id` in favor of the new link tables — both single-link columns
  had no backfill need (every existing test/attempt's single link is
  representable as the first row of its replacement link table; the
  migration backfills the link tables from the dropped columns before
  dropping them, settling existing rows per Pitfall #35).
- A migration adds `member_qualifications.withdrawn_at`/`withdrawn_by`/
  `withdrawn_reason`, all nullable with no backfill needed (no existing row
  was withdrawn before the column existed).
- `shift_evaluation_versions` (new table, `models/shift_evaluation.py`) is
  purely additive.
- `validate_migrations.py --strict`: single head `abe8f723731a`, 964
  revisions (up from pass 20's 890 — most of the 74 between are other
  features' work in this window; the ones altering a training-core or
  absorbed table are the ones named above).

## Guard tests added (pass 21)

None new from this pass. Every real-delta commit shipped its own test
before this pass read it (the knowledge-test rebuild's own suite, the
qualification-withdrawal tests, `test_reimbursement_request_training.py`
for the cross-feature training-record link out of this feature's own
scope). TR21-1 is flagged rather than fixed, so it adds no guard test.

## Completion gate (pass 21)

| Check                                                                                                                             | Result                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                     | ✅ 0 violations                                                                                 |
| `black --check app/ tests/ alembic/`                                                                                              | ✅ clean (26.10.1, matches CI pin)                                                              |
| `isort --check-only app/ tests/ alembic/`                                                                                         | ✅ clean (9.0.2, matches CI pin)                                                                |
| `python3 scripts/validate_migrations.py --strict`                                                                                 | ✅ single head `abe8f723731a`, 964 revisions                                                    |
| `python3 scripts/generate_schema_docs.py --check`                                                                                 | ✅ up to date                                                                                   |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                 | ✅ 369 routes, 0 errors, 0 warnings                                                             |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                              | ✅ 2,576 documented handlers, 0 errors, 0 warnings                                              |
| `DB_NAME=intranet_test pytest tests/ -q -k "training or knowledge_test or shift_evaluation or requirement_seat or qualification"` | ✅ 4,102 passed, 1 pre-existing environment-only skip (`py_vapid`) — see environment note below |
| `cd frontend && npm run typecheck`                                                                                                | ✅ 0 errors                                                                                     |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                               | ✅ 0 errors, 6 warnings (pre-existing, unrelated files)                                         |

**Environment note, not a code finding:** the first scoped `pytest` run (11
failures, all in `tests/test_reimbursement_request_training.py`,
`Unknown column 'training_course_id'`) was this sandbox's `intranet_test`
database predating migration `abe8f723731a`
("reimbursement_request_training_link", landed 2026-12-24 11:30, this
window's current Alembic head) — `conftest.py`'s own
`_ensure_test_database` only adds missing _tables_ via
`create_all(checkfirst=True)`, never missing _columns_ on a table that
already existed, and documents exactly this failure mode with the fix:
`mysql -e 'DROP DATABASE intranet_test'`. Did that, re-ran, and the targeted
file passed 15/15; the full scoped run above is the clean re-run — **this
sandbox's stale schema, not training-core's code, was what the first run
hit**, matching pass 20's own unrelated environment note about a different
local-sandbox gap.

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended) — re-check `list_pull_requests`/`gh api` fresh rather than trusting
this note.

---

## Pass 20 (2026-12-12) — 0 fixed, 0 new findings; real delta (13 commits, all already-shipped correctness fixes), scope widened to absorb the department-qualification surface (first full first-party review — previously only spot-checked by Scheduling's own pass 20), route count unchanged, TR7-1/TR14-2 re-confirmed unchanged, TR2-8 re-confirmed open with a wider consequence noted

**Step 0.** `gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open -f
per_page=100` filtered to `claude/security-review-` returned zero results (22
open PRs total, none matching). PR #5187 (Feature 16, Events & requests, pass 20) was confirmed merged via `gh api .../pulls/5187` → `merged: true`,
`merged_at: 2026-12-12T22:04:00Z` — not trusted from `PROGRESS.md`'s own "Next
feature: 17" note, though that note agreed. A fresh `git fetch origin main`
landed this worktree's `HEAD` (`6fcfef091`) exactly on `origin/main`'s tip, the
merge commit of #5187. Row 17 (Training core) was confirmed the next `⬜` row
by reading the table on that commit and flipped to `🔄`.

### Window and method

Baseline `f0047a9ec` (PR #4971's merge, pass 19's own head) — confirmed an
ancestor of `origin/main` via `git merge-base --is-ancestor` — to `6fcfef091`
(`origin/main` at the start of this iteration). `git diff --stat` restricted
to every file this feature declares (all seven endpoint files, both public
routes, all four model files, all three schema files, `mcp/tools/training.py`,
`services/requirement_seat.py`, the frontend training module): **real delta**
in `training.py` (+148/−38), `knowledge_tests.py` (+125/−38),
`training_sessions.py` (+2/−2), `models/training.py` (+140), `models/
knowledge_test.py` (−6), `schemas/training.py` (+104/−?), `routes.tsx`
(+1/−1) — **13 non-merge commits**
(`git log --no-merges f0047a9ec..HEAD -- <declared files>`), every one read in
full rather than sampled. Every other declared file (`training_programs.py`,
`shift_evaluation_templates.py`, `shift_evaluations.py`,
`api/public/shift_evaluations.py`, `services/requirement_seat.py`,
`models/shift_evaluation.py`, `models/training_course_link.py`,
`schemas/training_program.py`'s own surface other than the one dead-code
commit below, `schemas/knowledge_test.py`, `schemas/shift_evaluation.py`,
`mcp/tools/training.py`) is byte-identical to pass 19's head, confirmed by a
zero-line `git diff --stat` on each path, not inferred from the commit
messages.

### Scope correction: the department-qualification surface is absorbed here

Feature 15 (Scheduling)'s own pass 20 read `app/services/qualification_service.py`
and the new `app/api/v1/endpoints/qualifications.py` "out of Scheduling's
declared scope but load-bearing for the trainer-card feature... both Training's
own declared scope (Feature 17/18)," spot-checked them for permission gating
and org-scoping, found them sound, and explicitly declined to claim them as a
Scheduling finding. That spot-check was the only review either file had had —
neither this file's own header nor `PROGRESS.md`'s row 17 names them, and
`training.py` (squarely in this feature's own declared scope) imports
`QUALIFICATIONS`, `QualificationService` and `department_qualification_labels`
directly from `qualification_service.py`, which makes the dependency
load-bearing rather than coincidental. Per this task's own instruction to give
such a file "a full first-party review rather than just trusting the
spot-check" when it belongs here, this pass read the whole surface line by
line, not sampled:

- `app/services/qualification_service.py` (1,313 L — the vocabulary, the
  qualifications a member holds, `grant`/`grant_manual`/`revoke`, and the
  training-record sync `settle`/`recompute`/`sync_from_training_record`)
- `app/services/department_qualification_service.py` (429 L — CRUD for a
  department's own qualifications, including the delete-time cross-check
  against holders/seats/courses/trainer-cards)
- `app/services/qualification_import_service.py` (300 L — the CSV import)
- `app/api/v1/endpoints/qualifications.py` (190 L — the department-catalogue
  CRUD, 4 routes)
- `app/api/v1/endpoints/member_qualifications.py` (360 L — a member's own
  qualification record, 4 routes, registered under `/users`)
- `app/models/qualification.py` (197 L — `MemberQualification`,
  `OrganizationQualification`)
- `app/schemas/department_qualification.py` (81 L, new) and
  `app/schemas/member_qualification.py` (77 L, +8 this window)

**Why this belongs here rather than Feature 07 (Users & organizations) or
Feature 15 (Scheduling), despite `member_qualifications.py`'s `/users` URL
prefix:** every qualification in the built-in vocabulary (EMT, Paramedic,
Driver/Operator, Firefighter I/II, the two trainer cards) is a training
credential, `training.py`'s own course-certification gate
(`_check_course_qualification`) is this feature's code, and the whole surface
is PHI-adjacent training/certification data in exactly the sense
`docs/module-audit/training.md`'s scope statement already claims. Absorbed
into this file's own header above, with a note on `schemas/training.py`'s
own long-standing (since pass 5) omission from that same header, corrected in
passing.

**Findings, worked against all seven `CHECKLIST.md` dimensions:**

- **Tenant isolation (XC-3) — clean.** Every by-id/by-code read in both
  services and both endpoint files filters `organization_id`:
  `department_qualification_service.py`'s `_get`/`_rows`/`_holder_counts`/
  `_seats_listing`/`_courses_certifying`/`_trainer_card_seats` all take and
  filter it; `member_qualifications.py`'s `_load_member` org-scopes the
  path's `user_id` before any write (closing the XC-3 shape by construction,
  not by convention); `qualification_service.py`'s `get_member_codes`/
  `get_member_code_windows`/`get_current_by_member`/`list_for_member`/
  `grant`/`grant_manual`/`revoke` all take `organization_id` as a required
  parameter and filter on it, never inferring it from the row found.
- **Self-escalation (XC-1 family, specific to this feature's domain) —
  clean, and reviewed with particular care given the credential is
  operational, not administrative.** A course certifying a _built-in_
  qualification (driver, officer, EMT, paramedic, firefighter — anything that
  clears a real shift seat) needs `members.manage` in addition to
  `training.manage` (`_check_course_qualification`, `training.py:985-1032`,
  checked only when the value changes so a routine hours correction is not
  refused); `training.manage` alone may point a course only at a qualification
  the department defined for itself, which confers no built-in seat
  (`is_built_in_seat` refuses an entry, stored or new, that borrows a
  built-in seat's value). The same split is enforced on the direct-entry path:
  `member_qualifications.py`'s `_require_write` lets `training.manage` write
  only a code `department_qualification_labels` says this department defined;
  every other code — built-in or simply undefined — is `members.manage`'s
  alone. **TR2-8's existing gap (no `assert_different_person` on
  `create_record`/`create_records_bulk`/`update_record`) still applies and now
  has a sharper consequence** — see the standing-items note below; not a new
  finding, since the `members.manage` gate was never meant to govern who may
  _record_ a completion, only who may decide _what a course certifies_.
- **Locking discipline (Pitfall #27's shape, applied to a one-row-per-member
  uniqueness constraint rather than a seat-capacity count) — clean, and
  unusually well-documented in the code itself.** Every write that could race
  another transaction for the same row is either a direct `with_for_update()`
  locking read before the write (`_locked_card`, `department_qualification_
service._get(..., for_update=True)`, `qualification_service._clear_stale_
stamps`'s locking read before its bulk `UPDATE`) or an `IntegrityError`
  retry against the unique constraint (`DepartmentQualificationService.create`'s
  three-attempt loop, `grant_manual`'s locked-gap-vs-locked-row ordering). Six
  distinct races are named and fixed in the code's own comments as "Found in
  review" — the definition-before-the-card lock order in `grant_manual`, the
  gap-lock-vs-row-lock ordering in the same function, the `settle`/`recompute`
  stamp-ordering fix in `556e75f72`, and the four further fixes in `677ba0a8f`/
  `c047012c2`/`31515a307` read in full below. None read as still-open on this
  pass's own reading of the current code.
- **Injection/CSV — n/a.** The one `csv` use in this surface
  (`qualification_import_service.py`) is a reader (`csv.DictReader`), which
  Pitfall #15 and `CHECKLIST.md` §4 both exempt; no bare `csv.writer`.
- **Schema/migration integrity — clean.** `OrganizationQualification.
created_by` is the only `ondelete="SET NULL"` column in either new model and is
  `nullable=True` (Pitfall #2); every other FK is `ondelete="CASCADE"`. Both
  tables carry their own unique constraints (`uq_member_qualification` on
  `(user_id, qualification_code)`, `uq_org_qualification_code` and
  `uq_org_qualification_name` on `(organization_id, code)`/`(organization_id,
name_key)`) that the application-level `IntegrityError` retries above exist
  to race against, not replace.
- **Audit logging — present** on every mutating route in both endpoint files
  (`department_qualification_created/updated/deleted`,
  `member_qualification_saved/removed`, `member_qualifications_imported`).

**Verdict: 0 findings.** This surface was already exceptionally
review-hardened before this pass reached it — the four same-day follow-up
commits below are the authors' own second, third and fourth passes over the
same code, each fixing a race or a semantic gap "found in review," and every
one of those fixes is present and correct in the code as it stands today.

### The 13 commits, read in full

**The department-qualification feature and its own four same-day follow-ups**
(all 2026-12-11, all already merged and already tested before this pass began):

- `8978232aa` ("feat(training): let a department define its own
  qualifications") — the feature itself: `qualifications.py`,
  `department_qualification_service.py`, the `OrganizationQualification`
  model and schema, and `training.py`'s `_check_course_qualification`.
- `31515a307` ("fix(training): close what the review of department
  qualifications left open") — refuses a department-defined seat value that
  collides with a built-in seat's name (`is_built_in_seat`); moves the
  built-in-qualification gate from `training.manage` to `members.manage` on
  both course-certification and member-entry paths.
- `c047012c2` ("fix(qualifications): a record keeps what it conferred; names
  cannot read as codes") — adds `granted_qualification`/`granted_by_course_id`
  (migration `bd1d36c26e86`, with a backfill of standing completions — read
  directly, settles existing rows rather than relying on a default); refuses
  an imported name that reads as a code.
- `677ba0a8f` ("fix(qualifications): four ways a record's stamp could say the
  wrong thing") — stops `updated_at` moving on a stamp-only write (so an
  unrelated course edit does not read as "this record was just edited" to the
  undo paths); fixes a relink-recompute gap; keeps a record's own cycle
  (`granted_expiration_months`, same migration) rather than the course's
  current one; stops a deleted-then-recreated code's completions granting the
  replacement.
- `556e75f72` ("Settle a course's existing completions when it starts
  certifying") — the fourth and final follow-up, read above under "Locking
  discipline." Confirmed present in `training.py:1126-1133`
  (`settle_course_change` call on `update_course`) and in
  `qualification_service.py:773-810`.

**Already-fixed, already-tested correctness fixes, confirmed by direct read
rather than trusted from their commit messages:**

- `cf7240819` (#5016, 2026-12-08, "read-only skills template view, linked
  knowledge-test credit and attempt cap") — `knowledge_tests.py`'s
  `_assert_attempts_remaining` no longer double-counts an online attempt
  against both the program-owned ledger and a linked department requirement's
  `progress_notes`. Re-derived the locking shape directly: `lock_attempt_
capacity` locks the parent `TrainingRequirement` row first (Pitfall #27's
  "lock the parent" half), then two further `with_for_update()` reads (the
  `RequirementProgress` rows and the `KnowledgeTestAttempt` rows) settle the
  count within that lock — no gap between the locking read and the decision.
  Test: `test_open_attempt_on_one_test_blocks_opening_sibling_test_at_cap`
  (and the suite run below).
- `a9c4580b8` ("check a requirement edit on the period boundaries it moves")
  — `schemas/training.py`'s new `moved_period_day_errors`/`_check_period_days`
  refuse a requirement period boundary moved onto a day its month does not
  have (June 31), checked against the _stored_ value so a pre-existing bad
  boundary an edit does not touch is not retroactively refused. Pure
  validation; no auth/tenancy surface.
- `36810ee21` ("Let a requirement set when it escalates to the chief") — adds
  `escalate_after_days` (nullable, `|| undefined`/null-clears correctly per
  Pitfall #1) to `TrainingRequirementBase`/`Update`. No new route; existing
  `update_requirement`/`create_requirement` permission gating unchanged.
- `207362709` (#5167) and `ff3dc81ac` (#5158) — dead-code removal
  (`KnowledgeQuestionType`, `ImportStatus`,
  `ExternalCategoryMappingCreate`/`ExternalUserMappingCreate`,
  `RequirementProgressCreate`, the skill-checkoff schemas,
  `RegistryRequirementImport`). Confirmed genuinely unused (no remaining
  reference in `app/` or `frontend/src/`) rather than trusted from the PR
  title; the full frontend/backend scoped test runs below (which exercise
  every surface that would have broken) stayed green.
- Six `== True`/`== False`/`# noqa: E712` sites across `training.py`
  converted to `.is_(True)`/`.is_(False)` (part of a repo-wide lint-debt
  sweep this window, not specific to training) — mechanical, no behavior
  change.

**Shared files touched only incidentally, out of this feature's own scope,
already reviewed by their own row:**

- `ef34d3798` ("A full volunteer signup sheet has a waiting list") and
  `a80959370` ("feat(scheduling): training seats for the driver and officer
  positions") each add a column to `models/training.py`
  (`ShiftWaitlistEntry`, `Shift.training_positions`) because `Shift` lives in
  that file, not because either feature is training-core's. Both already
  given a full review by their own rows this same lap (EV-16 pass 20's own
  "outreach signup waiting list" section; SCH-15 pass 20's own "trainer-card"
  section) — re-read here only far enough to confirm the Pitfall #2/#12 shape
  (both use CASCADE FKs, no nested JSON mutation), not re-reviewed as this
  feature's own finding.
- `6f69815a1` ("Add schema for monthly training emails") adds
  `TrainingUnmetSince` to `models/training.py` for the same reason. Already
  given a full review by `docs/app-review/training.md`'s own pass 9
  (2026-12-11) under Pitfalls #19/#29/#32/#36/#18, re-confirmed sound there;
  not re-reviewed as a security-review finding of this row, since app-review's
  pass 9 predates this security-review pass and already covers the same
  surface in more depth than a spot-check would add here.
- `4f07c3ede` (test-only, a frontend mock fixture change) touches no
  production code.

### Route re-enumeration (fresh AST walk, independent of `check_route_permissions.py`)

Walked every `@router.<verb>(...)`-decorated function across all seven
declared endpoint files with a standalone script (`ast.walk`, checking both
the function's own `Depends(...)` defaults and a decorator-level
`dependencies=[...]` kwarg, not `grep -c`): **144 routes**
(`training.py` 46, `training_programs.py` 48, `training_sessions.py` 13,
`knowledge_tests.py` 13, `shift_evaluation_templates.py` 8,
`shift_evaluations.py` 14, `api/public/shift_evaluations.py` 2) — unchanged
from pass 18/19. 142 of the 144 carry a detected `get_current_user`/
`require_permission`/`require_all_permissions` dependency; the two that do not
are `api/public/shift_evaluations.py`'s `get_preceptor_evaluation` and
`submit_preceptor_evaluation`, which are the feature's own intentionally
public, token-scoped surface (re-read in full this pass, unchanged from pass
15/19's confirmation: IP rate-limited before any DB work, fail-closed 404 on
an unknown/revoked/expired/already-used token, private-cache/no-referrer/
noindex headers preserved even on the error path via `_refuse`). `python3
scripts/check_route_permissions.py --strict`: 355 routes repo-wide (unchanged
from SEC-00 pass 22), 0 errors/0 warnings. `python3 scripts/check_endpoint_
permissions.py --strict`: 2,447 documented handlers, 0 errors/0 warnings.

### Re-verified standing items

- **TR7-1 — still resolved, unchanged.** No diff this window to
  `training_programs.py` (the sole remaining enrollment route), confirmed by
  its own zero-line `git diff --stat` above.
- **TR14-2, TR3-2, TR4-2 — unchanged (owner-accepted).** Zero diff this
  window on every file each cites.
- **TR2-8 — re-confirmed open, consequence now explicitly wider.** Still no
  `assert_different_person`-style guard on `create_record`/
  `create_records_bulk`/`update_record` (confirmed by grep across
  `training.py`, unchanged). What changed is what self-recording can now
  confer: before this window, an officer recording their own completed
  training could only self-credit hours/requirement progress; since
  `8978232aa`, a course can also certify a qualification, and completing one
  on oneself is granted through the same `_sync_qualifications` path any
  other member's completion uses — including a built-in qualification that
  clears a real shift seat (driver, officer, EMT, paramedic), though setting
  _which_ course certifies a built-in qualification still needs
  `members.manage`. Added a cross-reference addendum to
  `docs/KNOWN_LIMITATIONS.md`'s existing TR2-8 entry rather than opening a new
  finding id, since the underlying gap and the decision it calls for
  (whether self-recorded completion needs a second officer) are unchanged —
  only the stakes of leaving it unresolved have grown.

### Spot checks this pass (no new finding)

- **Pitfall #2 (SET NULL / nullable):** re-walked all six declared/absorbed
  model files by AST for `Column(...)`/`mapped_column(...)` calls carrying
  `ondelete="SET NULL"` and confirmed `nullable=True` on the same call — 0
  violations, including the two new absorbed-scope models
  (`qualification.py`'s `OrganizationQualification.created_by` is the only
  SET NULL column in either, and is nullable).
- **Pitfall #25 (LIKE escaping):** the absorbed surface's own LIKE use
  (`department_qualification_service.py`'s `_holder_counts`/
  `_courses_certifying`, matching the `dept_` prefix) uses
  `like_pattern(DEPARTMENT_CODE_PREFIX, prefix=True)` with
  `escape=LIKE_ESCAPE_CHAR`; the module's one other LIKE call
  (`training_compliance.py:1965`) is unchanged from every prior pass's
  confirmation.
- **Preceptor-link self-or-officer gate:** unchanged from pass 15/19's
  confirmation (re-read in full above under route re-enumeration).

## Schema & migration notes (pass 20)

Two migrations in this window touch a training-core table, both read in full
and both settle existing rows (CLAUDE.md Pitfall #35) rather than relying on
an implicit default:

- `bd1d36c26e86` (`c047012c2`) — adds `training_records.
granted_qualification`/`granted_by_course_id`/`granted_expiration_months`
  (all nullable) and backfills standing completions that already support a
  qualification, so an installation with history does not read every existing
  card as freshly earned the next time a course is touched.
- `20261209_0900_e4a7c2b9d1f3_monthly_training_emails.py` (`6f69815a1`) — out
  of this feature's own declared scope (it is `TrainingUnmetSince`'s
  migration, reviewed under app-review's own pass 9 above); noted here only
  because it alters `backend/app/models/training.py`, a file this row
  declares.

`validate_migrations.py --strict` confirms a single current head,
`82352ca576a9`, 890 revisions (up from pass 19's 862 — the 28 between include
both of the above plus 26 out-of-scope additions from other features' work in
this window, none altering a training-core table beyond the two named).

## Guard tests added (pass 20)

None new from this pass. Every real-delta commit already shipped its own
test before this pass read it (`test_department_qualifications.py` and its
siblings for the qualification surface; `test_open_attempt_on_one_test_
blocks_opening_sibling_test_at_cap` for the attempt-cap fix;
`test_requirement_escalation_limit.py` for the escalation field), and there is
no new finding to guard.

## Completion gate (pass 20)

| Check                                                                                                                                                                                              | Result                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                      | ✅ 0 violations                                                    |
| `black --check app/ tests/ alembic/` (ran as `python3 -m black`: a stray 26.5.1 shadowed the pinned 26.10.1 on `PATH`)                                                                             | ✅ clean, 3873 files unchanged                                     |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                          | ✅ clean (9.0.2, matches CI pin)                                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                  | ✅ single head `82352ca576a9`, 890 revisions                       |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                  | ✅ up to date                                                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                  | ✅ 355 routes, 0 errors, 0 warnings                                |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                               | ✅ 2,447 documented handlers, 0 errors, 0 warnings                 |
| `DB_NAME=intranet_test pytest tests/ -q -k "training or knowledge_test or shift_evaluation or requirement_seat"` (this worktree's shell already exported `DB_NAME=intranet_db`; passed explicitly) | ✅ 3,054 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `DB_NAME=intranet_test pytest tests/ -q -k "qualification"` (the absorbed surface's own suite)                                                                                                     | ✅ 381 passed, 1 pre-existing skip (`py_vapid`)                    |
| `npm ci` (worktree's `frontend/node_modules` missing)                                                                                                                                              | ✅ restored, 680 packages                                          |
| `cd frontend && npm run typecheck`                                                                                                                                                                 | ✅ 0 errors                                                        |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                | ✅ 0 errors, 0 warnings                                            |
| `npx vitest run` (`modules/training`, `components/training`, 4 training pages)                                                                                                                     | ✅ 650 passed (54 files)                                           |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended) — re-check `list_pull_requests`/`gh api` fresh rather than trusting
this note.

---

## Pass 19 (2026-12-05) — 0 fixed, 0 new findings; near-zero real delta (1 commit, an already-shipped notification-count correctness fix), route count unchanged, TR7-1/TR14-2/TR2-8 re-confirmed unchanged

**Filling in for the unreachable dedicated loop session.** The dedicated
`/loop 30m /security-review` session remains unreachable. A fresh
`gh api "repos/thegspiro/the-logbook/pulls?state=open&per_page=100"` query
for `claude/security-review-*` head branches returned zero results; PR
#4965 (Feature 16, Events & requests, pass 19) had already merged
(`531816b94`, confirmed `"state": "closed", "merged": true` via
`gh api repos/thegspiro/the-logbook/pulls/4965`). Row 17 (Training core)
was confirmed the next `⬜` row on a freshly pulled `main`
(`57957706d`, identical to `origin/main`).

### Window and method

Baseline `6df0bd0d1` (pass 18's merge, PR #4886) — confirmed an ancestor
of current `main` via `git merge-base --is-ancestor` — to `c467949ad`
(current `main`). `git log 6df0bd0d1..HEAD` restricted to every file this
feature declares (all seven endpoint files, all thirteen services,
`mcp/tools/training.py`, all four model files, all three schema files,
and `frontend/src/modules/training`): **one** non-merge commit,
`dfd7d4946` ("fix: six defects the November documentation pass
recorded"), and it touches only `training.py` within this feature's
scope — every other declared file (including both knowledge-tests files,
both shift-evaluation-template/shift-evaluation files,
`api/public/shift_evaluations.py`, every model/schema file, and the
frontend training module) carries **zero** diff, confirmed by
`git diff --stat` on each path rather than inferred from the commit's
overall file list. The other sixteen files that commit touches
(`apparatus_seat_call_service.py`, `apparatus_seat_request_notices.py`,
`message_delivery_service.py`, `reports_service.py`,
`utils/event_links.py`, docs/guides, and their tests) are Events,
Apparatus and Reports territory per `PROGRESS.md`'s own feature table and
were not re-reviewed here — the same out-of-scope split this feature's
pass 18 and Events' own pass 19 (`EV-16-events-requests.md`) both
recorded for the same commit from their respective sides.

**Route inventory, re-enumerated by AST (`ast.walk` over every
`@router.<verb>(...)`-decorated function, not `grep -c`), compared
against pass 18's count:**

| File                              | Routes (pass 18) | Routes (pass 19)   |
| --------------------------------- | ---------------- | ------------------ |
| `training.py`                     | 46               | **46**             |
| `training_programs.py`            | 48               | 48                 |
| `training_sessions.py`            | 13               | 13                 |
| `knowledge_tests.py`              | 13               | 13                 |
| `shift_evaluation_templates.py`   | 8                | 8                  |
| `shift_evaluations.py`            | 14               | 14                 |
| `api/public/shift_evaluations.py` | 2                | 2                  |
| **Total**                         | 142 + 2 public   | **142 + 2 public** |

A second AST pass checked every one of the 142 non-public routes'
function signature for `get_current_user`, `require_permission(...)` or
`require_all_permissions(...)` — all 142 carry one (0 routes with no
auth dependency found), matching every prior pass's confirmation. The two
public routes were re-read in full below rather than only diffed.

### Real delta, read in full

- **`training.py::create_records_bulk`'s chat-summary notification now
  counts completed records only** (`:1410-1411`, `:1550-1553`,
  `:1575-1586`). Before this fix the bulk-create summary posted to the
  org's chat integrations announced `f"{created} training record(s) were
added"` for **every** created row regardless of status — a batch of
  `scheduled`, `cancelled` or `failed` records was announced as if
  completed. It now tallies `completed` separately and only posts when
  `completed > 0`, with the message naming the completed count — the
  same rule pass 17's INT2-12 fix already applied to the single-record
  `create_record` path (a batch was the one place that rule had not yet
  reached, called out explicitly in pass 17 and in Events' own pass 19
  write-up of this same commit). Not a tenancy or auth change: the org id
  and the `background_tasks.add_task(notify_summary, org_id, ...)` call
  are unchanged, and `org_id` still comes from `current_user
.organization_id` two lines above the touched block. A notification-
  correctness fix in the Pitfall #19 family (a feature announcing
  something that did not happen), already shipped with its own test
  (`test_chat_announcements_integration.py`, read — asserts a batch of
  mixed-status records is announced with only the completed count, and
  that an all-non-completed batch posts nothing).

### Re-verified standing items

- **TR7-1 — still resolved, unchanged.** `docs/KNOWN_LIMITATIONS.md`'s
  "Training — `POST /training/enrollments` Duplicates..." entry's own
  "✅ Resolved" state (the duplicate route deleted 2026-11-04) is
  unaffected: `training.py`'s only change this window is inside
  `create_records_bulk`, a different function entirely, confirmed by
  `grep -n "enroll_member_in_program" app/api/v1/endpoints/training.py`
  returning nothing (the route stays removed) and by `training_programs.py`
  (the sole remaining enrollment route) carrying zero diff.
- **TR2-8 — cross-referenced, unchanged.** Re-checked directly rather
  than cited: `create_record`, `create_records_bulk`, `update_record` and
  the CSV/registry import paths in `training.py` still carry no
  `assert_different_person`-style self-check (confirmed by grep across
  the file — the only such guard in the module gates
  `requirement_override_service`'s override-revoke path, unrelated). The
  touched function (`create_records_bulk`) is literally the one TR2-8
  names, and this window's diff to it is the notification-count fix
  above, nothing touching the self-approval gap. Remains an owner
  decision in `KNOWN_LIMITATIONS.md`'s "Training — Decisions From App
  Review B18 Pass 6"; not re-opened here.
- **TR14-2, TR3-2, TR4-2 — unchanged (owner-accepted).** Zero diff this
  window on every file each cites (`training_sessions.py`,
  `training_compliance.py`'s session-attendance grader, and the
  certification/MCP pagination ceilings).

### Spot checks this pass (no new finding)

Beyond the diff, a handful of invariants were re-derived from the current
code rather than only cited from a prior pass's prose, as a check against
silent drift between passes:

- **Pitfall #2 (SET NULL / nullable):** every `Column(...,
ondelete="SET NULL")` in all four declared model files
  (`models/training.py`, `models/knowledge_test.py`,
  `models/shift_evaluation.py`, `models/training_course_link.py`) was
  checked by an AST walk of each `Column(...)` call for `nullable=True`
  inside the same call — 0 violations across all four files.
- **Pitfall #25 (LIKE escaping):** the module's one `.like()` call
  (`training_compliance.py:1965`, the registry-code certification match)
  uses `like_pattern(code_key, prefix=True)` with
  `escape=LIKE_ESCAPE_CHAR` — unchanged from every prior pass's
  confirmation.
- **Pitfall #15 (CSV export):** the module's only `csv` module use in
  the three files searched (`training.py`'s two `csv.DictReader(...)`
  import-parsing call sites) is a **reader**, which the checklist and
  Pitfall #15 both exempt; no bare `csv.writer` anywhere in this
  feature's declared files.
- **Preceptor-link self-or-officer gate** (`shift_evaluations.py`'s
  `_entry_for_link`, called by both `GET`/`POST /preceptor-links/{id}`):
  re-read in full — a caller who neither logged the outside shift nor
  holds `training.manage` gets the same 404 a missing entry would,
  so a member cannot learn which shifts other members logged. Unchanged
  from pass 15's original confirmation.

### Verdict

**Zero new findings.** The entire delta since pass 18 touching this
feature's declared scope is one already-tested notification-correctness
commit with no auth or tenancy surface — a mirror of pass 17's INT2-12
fix extended from the single-record to the bulk-create path. Every
standing item (TR7-1 resolved, TR2-8 cross-referenced/open owner
decision, TR14-2/TR3-2/TR4-2 owner-accepted) was re-verified against the
current code rather than carried forward on citation alone, and four
spot-checked invariants (SET NULL/nullable, LIKE escaping, CSV export,
preceptor-link self-or-officer gating) hold unchanged.

## Schema & migration notes (pass 19)

No migration in this window touches a training-core table —
`git log 6df0bd0d1..HEAD -- backend/alembic/versions/` shows three new
migrations (public-site fundraising goals, a Short Links module, and a
prospective-members pause/re-open flag), none of them training-core's.
`validate_migrations.py --strict` confirms a single current head,
`b6e2f8a4d1c7`, 862 revisions (up from pass 18's 857 — the five between
are the three above plus two more out-of-scope additions, none altering
a training table).

## Guard tests added (pass 19)

None new from this pass — the real delta's own commit already shipped
its test (`test_chat_announcements_integration.py`, read in full above)
and there is no new finding to guard.

## Completion gate (pass 19)

| Check                                                                                                                                                   | Result                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                                           | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                                                                                                                    | ✅ clean, 3706 files unchanged                   |
| `isort --check-only app/ tests/ alembic/`                                                                                                               | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                       | ✅ single head `b6e2f8a4d1c7`, 862 revisions     |
| `python3 scripts/check_endpoint_permissions.py --strict`                                                                                                | ✅ 2408 documented handlers, 0 errors/warnings   |
| `python3 scripts/check_route_permissions.py --strict` (run from repo root)                                                                              | ✅ 350 routes, 0 errors, 0 warnings              |
| `pytest tests/ -q -k "training or knowledge_test or shift_evaluation or requirement_seat or seat_hours"`                                                | ✅ 2775 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                                      | ✅ 0 errors                                      |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                     | ✅ 0 errors, 0 warnings                          |
| `npx vitest run` (`modules/training`, `components/training`, `TrainingAdminPage`, `TrainingProgramsPage`, `TrainingRequirementsPage`, `MyTrainingPage`) | ✅ 611 passed (51 files)                         |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended) — re-check `list_pull_requests`/`gh api` fresh rather than
trusting this note.

---

## Pass 18 (2026-12-03) — 0 fixed, 0 new findings; real delta (6 commits, all already-merged correctness/notification fixes), none a new security surface; route count unchanged, TR7-1/TR14-2/TR2-8 re-confirmed unchanged

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents`, no
other session running). A fresh `gh api .../pulls` (state=open) query for
`claude/security-review-*` head branches returned zero results; PR #4883
(Feature 16, Events & requests, pass 18) had just merged. Row 17 (Training
core) was the next `⬜` row on a freshly pulled `main`.

### Window and method

Baseline `4aec52b59` (pass 17's merge, PR #4779) — confirmed an ancestor of
current `main` via `git merge-base --is-ancestor` — to current `main`
(PR #4883's merge). Diffed this feature's declared files (the backend list
above, minus the knowledge-tests/shift-evaluation files which carried zero
diff) plus the frontend training module. 16 non-merge commits touch a
superset of the declared paths by glob, but most of that is Feature 18
(Training extended)'s own files — `training_waivers.py`,
`training_waiver_service.py`, `training_waiver_notices.py` (new),
`training_enhancements.py`, `training_enhancement_service.py`,
`training_submissions.py` — out of this feature's declared scope per
`PROGRESS.md` row 18, confirmed by re-reading that row's file list, not
re-reviewed here. `git diff --stat` restricted to this feature's own six
files: **training.py** (+4/−0), **cert_alert_service.py** (+5/−0),
**training_compliance.py** (+60/−3), **training_program_service.py**
(+39/−7), **training_service.py** (+10/−1) — 118 insertions / 11 deletions,
all already-merged work (none of it landed by this pass). `models/`,
`schemas/`, both knowledge-tests files, both shift-evaluation-template/
shift-evaluation files, `api/public/shift_evaluations.py` and the frontend
training module all carry **zero** diff this window (confirmed by
`git diff --stat` on each, not inferred).

`scheduled_tasks.py` also appears in the broad glob (+160/−11) but every
hunk inside it belongs to other features already reviewed or out of scope:
`youth_firesetter_retention` (Events/Reports territory), the
`resolve_check_templates` apparatus-type lookup fix (Equipment check &
shifts, Feature 14, already ✅), `attendance_waiver_decline_reminders`
(Feature 18's own attendance-waiver surface), and the leave-aware event-
reminder suppression plus `ask_dietary_restrictions` (both Events, Feature
16 — the just-merged pass 18 of that feature explicitly reviewed the new
`event_leave.py` module and confirmed it org-scoped). None of it is a
training-core route, service or model; nothing in this file's own six
declared files above calls into any of it.

**Route inventory, re-enumerated by `grep -c '^@router\.'` over every
declared endpoint file, compared against pass 17's count:**

| File                              | Routes (pass 17) | Routes (pass 18)   |
| --------------------------------- | ---------------- | ------------------ |
| `training.py`                     | 46               | **46**             |
| `training_programs.py`            | 48               | 48                 |
| `training_sessions.py`            | 13               | 13                 |
| `knowledge_tests.py`              | 13               | 13                 |
| `shift_evaluation_templates.py`   | 8                | 8                  |
| `shift_evaluations.py`            | 14               | 14                 |
| `api/public/shift_evaluations.py` | 2                | 2                  |
| **Total**                         | 142 + 2 public   | **142 + 2 public** |

No route gained or lost a decorator — the five touched files' diffs are a
dataclass field, a notification dedup, two grading helpers and three
`enroll_member` guard clauses, none of them a route. All 142 still resolve
to `get_current_user`, `require_permission(...)` or
`require_all_permissions(...)` by inheritance from pass 17's confirmation
(zero diff to any decorator line).

### Real delta, read in full

- **`excused` status field, threaded through `training.py`,
  `training_compliance.py` and `training_service.py`** (owner decision
  2026-12-01, already documented in `docs/KNOWN_LIMITATIONS.md`'s
  "Found by the December 1 – 2 Documentation Pass" section). A requirement
  whose every month or every held session was excused by a waiver or leave
  now grades `completed` with a new `excused=True` flag rather than reading
  as plain "Complete" — the compliance matrix, its CSV/PDF export and My
  Training's card all read the same flag (`training.py:3764`,
  `training_service.py:1025`), so the three screens cannot drift from each
  other the way Pitfall #29 warns about. `_excused_for_whole_period`
  (`training_compliance.py:1162-1174`, new) delegates to
  `training_waiver_service.fully_excused` — a pure function over an
  already-fetched `waivers: List[WaiverPeriod]` with no query of its own, so
  it carries no new tenancy surface; the list it is handed comes from the
  same org-scoped waiver fetch every other branch of `_grade_member_requirement`
  already uses (unchanged by this diff). Purely additive to the response
  shape (`RequirementStatusItem.excused: bool = False`) and to internal grading
  dataclasses — no new field is ever read from client input, so this is a
  presentation/data-integrity change with no auth or tenancy implication.
- **`cert_alert_service.py` — officers and cc emails deduplicated before
  sending** (`:415-418`, `:452`). A member holding both a training role and
  a compliance-officer role was logged an in-app notification and emailed
  twice for the same expiring certification; `list({str(o.id): o for o in
officers}.values())` and `list(dict.fromkeys(cc_emails))` collapse the
  duplicate before the send loop. A notification-correctness fix, not a
  tenancy or auth change — the officer list itself is unchanged, still built
  from the same org-scoped role queries pass 9 traced. Guarded by
  `test_cert_alert_service.py::test_an_officer_in_both_roles_is_notified_once`
  (read: constructs a user holding both roles, asserts exactly one in-app
  notification and one email).
- **`training_program_service.py::enroll_member`** gains two guard clauses
  ahead of the existing locked duplicate-enrollment check (TR7-1's fix,
  confirmed below unchanged): a program whose `active is not True` is
  refused ("This training program is no longer active."), and a user whose
  `deleted_at` is set or whose `status` is one of
  `(RETIRED, DROPPED_VOLUNTARY, DROPPED_INVOLUNTARY, ARCHIVED)` — deliberately
  excluding `SUSPENDED`/on-leave statuses, a named B18 pass 7 decision, so
  Pitfall #32's "probationary/on-leave is still current" rule is respected,
  not accidentally over-broadened — is refused ("This member is no longer
  with the department."). Both checks read from `user`, already fetched two
  lines above with `User.organization_id == str(organization_id)` in the
  `WHERE` (XC-1/XC-3 satisfied, unchanged from pass 8's original review), so
  neither guard introduces an unscoped lookup. The same `DEPARTED_STATUSES`
  tuple is also added to the enrollment-picker's eligible-member query
  (`:3219`), keeping the picker and the single-enrollment endpoint from
  disagreeing about who can be enrolled (again the Pitfall #29 family: one
  path refusing what the other still offers). Both guards read directly as
  `program.active is not True` — tested, not merely asserted —
  by `test_training_pipeline_deactivation_rules.py:730,751`
  (`test_enrolling_a_departed_member_is_refused`-shaped and
  `test_enrolling_in_an_inactive_program_is_refused`-shaped assertions, read
  in full).
- **Two `scalar_one_or_none()` → `MultipleResultsFound` import bugs
  fixed** (`:7129-7146`, `:7412-7425`). A department whose two training
  requirements share a name (no uniqueness constraint on
  `TrainingRequirement.name`) or whose import data holds the same
  `registry_code` twice previously 500'd mid-import on
  `scalar_one_or_none()`'s "more than one row" error; now an
  `.order_by(active.desc(), created_at, id).limit(1)` picks a deterministic
  existing match (preferring an active one), and the registry-code
  existence check is a plain `.limit(1)` existence probe. Neither is a
  tenancy change — both queries already filtered
  `TrainingRequirement.organization_id == str(organization_id)` before and
  after this fix, confirmed by reading the unchanged `WHERE` clauses
  surrounding the new `.order_by()`/`.limit()`.

### Re-verified standing items

- **TR7-1 — re-confirmed resolved, read fresh.** The two new guard clauses
  above sit strictly _before_ `lock_organization_scope(...)` and the
  `.with_for_update()` locking read at `enroll_member`'s existing lines
  2948-2959 (file line numbers as read this pass) — confirmed by reading the
  full function top to bottom, not by diffing only the changed hunks. The
  lock and the locking read are byte-identical to pass 14's fix and every
  pass since; the new guards are additional early returns, not a
  reordering, and cannot be bypassed to reach the insert without also
  passing the lock.
- **TR2-8 — cross-referenced, unchanged.** Zero diff this window on
  `create_record`, the bulk-create path, import or the record edit path
  (none of the five touched files is one of those). Still filed as an
  owner decision in `docs/KNOWN_LIMITATIONS.md`; not re-opened here.
- **TR14-2, TR3-2, TR4-2 — unchanged (owner-accepted).** No code in any
  cited path changed this window.

### Verified good ✅ (pass 18 addition)

- **The `excused` status is read-only derived state with no new query
  surface** — traced `fully_excused`'s call sites in both
  `training_compliance.py` and confirmed it takes an already-fetched waiver
  list, issuing no SELECT of its own.
- **`enroll_member`'s two new guards cannot be used to probe cross-org
  existence** — both branch on fields of a `User`/`TrainingProgram` row
  already resolved through an org-scoped query (confirmed by reading the
  unchanged fetch lines immediately above each new guard), so a foreign-org
  id still resolves to the pre-existing "not found" branch before either
  new check is reached.

## Schema & migration notes (pass 18)

No migration in this window touches a training-core table — every change
is to existing columns' service-layer handling, confirmed by
`git diff --stat 4aec52b59..HEAD -- backend/alembic/versions/` showing no
file whose content this feature's declared tables.

## Guard tests added (pass 18)

None new from this pass — the real delta's own commits already shipped
`test_training_pipeline_deactivation_rules.py` (the two enroll_member
guards) and extended `test_cert_alert_service.py` (the dedup fix), both
read in full above rather than trusted from the commit message.

## Completion gate (pass 18)

| Check                                                                                      | Result                                            |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                              | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/`                                                       | ✅ clean, 3673 files unchanged                    |
| `isort --check-only app/ tests/ alembic/`                                                  | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                                          | ✅ single head `f4a8c2e6b9d1`, 857 revisions      |
| `python3 scripts/check_route_permissions.py --strict` (run from repo root)                 | ✅ 348 routes, 0 errors, 0 warnings               |
| `pytest tests/ -q -k "training or knowledge_test or shift_evaluation or requirement_seat"` | ✅ 2765 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck`                                                                        | ✅ 0 errors                                       |
| `npm run lint` (`--max-warnings 10`)                                                       | ✅ 0 errors, 0 warnings                           |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended).

---

## Pass 17 (2026-11-29) — 0 fixed, 0 new findings; real delta (4 commits, all app-review correctness fixes plus one new feature), none a new security surface; TR7-1 re-confirmed resolved, TR14-2 re-confirmed accepted, TR2-8 cross-referenced

**Watchdog pickup.** No `claude/security-review-*` head was open
(`list_pull_requests`, state=open). PR #4778 (Feature 16, Events & requests,
pass 17) had already merged, confirmed via its `pull_request.closed`
webhook event with CI green on the final head SHA. Row 17 (Training core)
was the next `⬜`/`🔄` row against the feature table on current `main`. This
session's assigned branch, `claude/friendly-babbage-ngodrj`, had its remote
ref deleted by that merge (the recurring pattern this rotation documents
after every merge) and was restarted fresh from `origin/main` with a plain
push before this pass began.

### Window and method

Baseline `d9d89215` (pass 16's merge, PR #4691) — confirmed an ancestor of
current `main` via `git merge-base --is-ancestor` (full, non-shallow
history; no compare-API fallback needed this pass) — to `a6d14c9a` (current
`main`, PR #4778's merge). **4 non-merge commits** touch this feature's
26 declared files: `170f1693e9` (new — "count shift time in one seat
only"), `be66b5cd9c` (app-review B18 pass 6 — grading/stats correctness),
`d38a2467e3` (app-review B12 pass 6 — its training-side half, INT2-12), and
`57db7e2eec` (app-review B11 pass 6 — its training-side half, NOTIF2-8/
NOTIF2-10). `git diff --stat` across the 26 files: **5 touched**
(`training.py`, `models/training.py`, `cert_alert_service.py`,
`training_compliance.py`, `training_service.py`), 133 insertions / 43
deletions; the other 21 declared files — including both knowledge-tests
files, both shift-evaluation-template files, `shift_evaluations.py`,
`api/public/shift_evaluations.py` and `shift_evaluation_link_service.py` —
carry **zero** diff (`git diff --stat` on each confirmed empty, not
inferred from the 5-file list). One new migration
(`103bffdb9528_credited_seat_on_training_requirements.py`) and one new
service (`app/services/requirement_seat.py`) back the new feature below;
neither was previously declared, both read in full.

**Route inventory, re-enumerated by grep over every `@router.<verb>(` in
each declared endpoint file, not trusted from the diff:**

| File                              | Routes (pass 16) | Routes (pass 17)   | Auth-gated                        |
| --------------------------------- | ---------------- | ------------------ | --------------------------------- |
| `training.py`                     | 46               | **46**             | 46/46                             |
| `training_programs.py`            | 48               | 48                 | 48/48                             |
| `training_sessions.py`            | 13               | 13                 | 13/13                             |
| `knowledge_tests.py`              | 13               | 13                 | 13/13                             |
| `shift_evaluation_templates.py`   | 8                | 8                  | 8/8                               |
| `shift_evaluations.py`            | 14               | 14                 | 14/14                             |
| `api/public/shift_evaluations.py` | 2                | 2                  | n/a (public by design, see below) |
| **Total**                         | 142 + 2 public   | **142 + 2 public** | unchanged                         |

No route gained or lost a decorator this window — the 4 commits above touch
only handler bodies, a model column and two service functions. **No
difference to explain**, which is itself confirmed by re-reading every
decorator line (not merely diffing counts): every one of the 142 still
resolves to `get_current_user`, `require_permission(...)` or
`require_all_permissions(...)`.

`python3 scripts/check_route_permissions.py --strict` reports **345** total
app-wide routes (up from pass 16's 344) — that +1 belongs to an unrelated
feature elsewhere in the tree (the script checks the whole app, not this
feature alone); confirmed by the AST-adjacent count above showing zero net
change inside this feature's own files.

### Real delta, read in full

- **New: `TrainingRequirement.credited_seat`** (owner decisions, 2026-11-26)
  — a shift-credited HOURS or SHIFTS requirement may be limited to one seat
  ("24 hours a year as Driver/Operator"); `NULL` (the default, and every
  existing row after the migration) keeps counting every shift, so this is
  a pure narrowing of what already-passing members' hours count, never a
  widening.
  - **Migration `103bffdb9528`**: `training_requirements.credited_seat`,
    `String(100)`, `nullable=True`, added only if the table and column do
    not already exist (`create_all`-tolerant, Pitfall #26); existing rows
    get `NULL` and keep their prior grading exactly (checklist §7). Single
    head confirmed below.
  - **`app/services/requirement_seat.py`** (new, whole file, 61 lines): pure
    business-rule helper operating on an already-fetched, already-org-scoped
    `TrainingRequirement` ORM instance — it takes no id and issues no query,
    so it carries no tenancy surface of its own. `settle_credited_seat`
    refuses (`ValueError` → the endpoint's existing 400 handler, with
    `safe_error_detail`) a client-sent seat on a requirement type that
    cannot take one, and silently clears a stored seat an edit made
    ineligible — same shape as the existing `due_date` clearing logic two
    lines above each of its three call sites in `training.py`
    (`create_requirement:2093`, two `update_requirement` call sites at
    `2268` and `2307`). Called from three sites, none newly exposed: all
    three were already `training.manage`-gated before this change.
  - **`app/utils/shift_seats.py`** (new, whole file, 87 lines) — a shared
    derived-table helper (`member_seat_on_shift`) also consumed by
    `scheduling_service.py` (Feature 15, Scheduling, already ✅ and out of
    this pass's scope to re-review) and documented as serving three readers
    across features by design (its own docstring: Hours by Position, shift
    requirement grading, Shift Compliance). It carries **no org filter of
    its own** — callers must supply one via `*filters`. In this feature's
    one call site (`training_compliance.py:2049`, below) that contract is
    honoured: the subquery is outer-joined on `shift_id`/`user_id` against
    a `Shift` row already filtered to `Shift.organization_id == str(org_id)`
    two lines above, so a cross-org row cannot reach the join even though
    the helper itself does not enforce it. **Noted, not a finding**: a
    future caller of `member_seat_on_shift` that forgets to constrain its
    `*filters` or join through an org-scoped parent would have no org check
    to catch it — the contract lives in the docstring and in each caller's
    own query shape, not in the function. Worth a comment pointing future
    callers at this review if a third consumer is added; not changed here
    since it would be guessing at an interface no new caller has shown a
    need to broaden.
  - **`training_compliance.py:_require_shift_dates` (705-709,
    `training_compliance.py:2049-2097`)**: `load_credited_shift_dates` now
    tags each returned date with the seat held that shift
    (`SeatedDate`), carrying `None` for a shift with no seat recorded and
    for an external (another-agency) shift — exactly the owner-decided
    "these never count toward a seat" rule, confirmed in both branches of
    the function (the in-house `attendance` query joins `seats`; the
    `external` query never does). `_require_shift_dates` is the single
    chokepoint every requirement-grading reader goes through for shift
    dates (per its own docstring), so `dates_in_seat()` filtering there
    applies the seat limit uniformly rather than per-caller — the same
    "one definition" discipline Pitfall #29 asks for.
  - **`training.py`**: three call sites wrap `settle_credited_seat` in
    `try/except ValueError` → 400 with `safe_error_detail`
    (`create_requirement`, `update_requirement` ×2); the second
    `update_requirement` call site additionally `db.rollback()`s before
    raising, matching the pattern immediately above it in the same
    function. No new route, no new permission string — `training.manage`
    already gated `create_requirement`/`update_requirement` before this
    change.
  - **Frontend** (`RequirementModal.tsx`, +47/−0, with its own 63-line
    test file): sends `credited_seat` as `blankToNull(...)` when the type
    supports it, explicit `null` otherwise — on **every** save, not
    omitted — matching Pitfall #1's update-path corollary ("send every
    field the form owns on every save" / explicit `null` to clear, never
    an omitted key). A seat the department has since renamed or removed is
    still offered in the dropdown so opening an old requirement does not
    silently change what it counts. No `dangerouslySetInnerHTML`, no
    `window.confirm`/`alert`/`prompt`.
- **`cert_alert_service.py` (NOTIF2-8, NOTIF2-10 — app-review B11 pass 6,
  not re-litigated as new findings here, confirmed fixed)**: certificate
  expiry/expired alerts now filter the recipient to
  `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` (the Pitfall #32 hybrid, not a
  literal `== ACTIVE` — correctly includes probationary members, excludes
  everyone else) and `User.deleted_at.is_(None)`, at both call sites
  (`:370-376`, `:528-534`). Before this fix a departed or soft-deleted
  member's still-dated certification record could generate an in-app
  notification and an email addressed to an account nobody should be
  messaging — this is a genuine, now-closed gap in the "current member"
  invariant the checklist's authorization section asks for, caught by
  app-review rather than this rotation, and I re-verified it by reading
  both call sites directly rather than trusting the commit message. The
  `action_url` change (`/training/records?user_id=...` → the fixed
  `/training/my-training` path with no query string) is a correctness fix
  (the old link 404'd) with a privacy side-benefit: the member id no longer
  rides along in a URL a mail client or link-preview service might log.
- **`training.py:create_record` (INT2-12 — app-review B12 pass 6)**: the
  chat-integration notification on a new training record now fires only
  when `new_record.status == "completed"`, gated before the
  `background_tasks.add_task(...)` call rather than after. Previously a
  record created as `scheduled` (the default), or one that was
  `cancelled`/`failed`, posted a false "member completed this course"
  message to the org's chat integrations. Not itself a tenant-isolation or
  auth defect — the record, member and org were already correctly
  resolved before this fix — but a data-integrity/notification-correctness
  issue in the same family as Pitfall #19 (a feature announcing something
  that did not happen). Re-verified by reading the diff directly: the
  `db.get(User, ...)` lookup and the `notify_entity_created` call are
  unchanged other than being moved inside the new `if` guard.
- **`training_compliance.py` / `training_service.py` (app-review B18 pass
  6, TR2-10/TR2-11 fixed, TR2-5..TR2-9 flagged)**: a requirement period
  whose configured day a given month/year does not have (June 31, Feb 29
  outside a leap year) used to raise `ValueError` in the shared window
  helper — every grader goes through it, so one badly-configured
  requirement took every member's compliance figure in the department down
  with a 500, not just that requirement's. Now clamped
  (`_clamped_date`) to the month's actual last day. And a certification
  now reads "active" through its expiration day on the member stats card,
  matching the grader and every other screen (previously the card alone
  called it expired a day early — a cross-screen disagreement in the
  Pitfall #29 family, now closed). Neither is a tenant-isolation or
  auth-gate defect; both are grading-correctness fixes with their own new
  test (`test_training_pass6_integration.py`, read — asserts the clamp on
  both the Nov–Feb-crossing and same-year branches, and the `>=`/`<` stats
  boundary).

### Cross-referenced OPEN item (app-review, not duplicated here)

**TR2-8** — "An officer can create or edit their own completed training" —
app-review's pass 6 (`docs/app-review/training.md`) found that
`create_record`, bulk-create, import and the record edit path do not
refuse the acting officer's own record, while waivers, leave approval and
submission approval all refuse the self case. This is squarely checklist
dimension 2's "separation of duties: the approver cannot be the requester"
test, and genuinely open — not fixed here, and not re-implemented as a
duplicate finding. It is already filed as an owner decision in
`docs/KNOWN_LIMITATIONS.md` → "Training — Decisions From App Review B18
Pass 6" (TR2-8), the same cross-reference pattern pass 17 of Events used
for EV2-10 rather than duplicating app-review's own tracking.

### Re-verified standing items

- **TR7-1 — re-confirmed resolved, read fresh rather than trusted from
  pass 16's note.** `POST /training/enrollments` lives in
  `training_programs.py::enroll_member_in_program` (`training.py` has no
  enrollment-creation route at all, confirmed by grep across both files).
  Read `TrainingProgramService.enroll_member` in full
  (`training_program_service.py:2883-2973`): the client-supplied
  `user_id` is validated in-org before use (`:2904-2912`, XC-1), the
  duplicate-active-enrollment race is closed by
  `lock_organization_scope(...)` followed by a `.with_for_update()` locking
  read of any existing `ACTIVE` row for that member+program
  (`:2931-2942`, Pitfall #27's both halves — the serializing lock and the
  locking read, not merely the lock), and a missing-prerequisite check now
  runs on every enrollment path through this one function rather than
  being skippable via the single-member endpoint. Zero diff on this
  function in this window, so the fix pass 14 shipped and passes 15/16
  re-confirmed is unchanged.
- **TR14-2 — re-confirmed, still ACCEPTED (owner decision 2026-11-10).**
  Zero diff this window on every file the finding cites
  (`training_sessions.py`'s requirement-counting path,
  `training_compliance.py`'s session-attendance grader).
- **TR3-2, TR4-2 (certification-residual) — unchanged (owner-accepted
  pagination/scan ceilings).** No code in either cited path changed this
  window.

### Knowledge tests — re-read against "could this leak correct answers",

per this pass's explicit scope note (zero diff since pass 12, re-verified
by reading the code rather than trusting the prior verdict)

- `QuestionDelivered` (the schema a member sitting a test receives) has no
  field capable of carrying an answer at all — `QuestionAdmin`/
  `OptionAdmin` (which do) are a structurally separate pair of classes, and
  the schema module's own docstring states the split
  (`schemas/knowledge_test.py:7-10`).
- `get_knowledge_test` (`knowledge_tests.py:772-787`) is gated on
  `get_current_user` alone (any signed-in member) but branches internally:
  `_is_officer(current_user)` (→ `user_has_permission(user,
"training.manage")`) decides between `_detail()` (admin schema, answers
  included) and the member-facing `_test_responses(..., officer=False)` —
  confirmed by reading both branches, not assuming the permission check
  from the route's docstring.
- `_attempt_response` (`:404-453`) withholds `correct_option_ids`/
  `explanation`/`correct` from the delivered questions until **both**
  `submitted` is true **and** (`attempt.show_correct_answers` **or**
  `_is_officer(viewer)`) — so a member sitting an open attempt, or one who
  submitted a test the department configured not to reveal answers, never
  receives them. `_build_snapshot` (`:371-401`) does embed
  `correct_option_ids` in the server-side `questions_snapshot` at draw
  time, but that snapshot is read only inside `grade_snapshot`/
  `_attempt_response` on the server — never returned as-is to a client;
  `save_answers` and `get_attempt`/`submit_attempt` all route the same
  attempt through `_attempt_response`'s gate.
- `get_attempt`/`save_answers`/`submit_attempt` all load the attempt
  through `_load_attempt` (`:542-564`), which org-scopes by
  `KnowledgeTestAttempt.organization_id == str(user.organization_id)` and
  then requires `str(attempt.user_id) == str(user.id)` unless the caller
  is an officer and the route allows officers (`owner_only` parameter) —
  so one member cannot read or mutate another's attempt, and grading is
  computed server-side from `attempt.answers` (never a client-sent score).
- **No new finding.** This matches pass 12's original verdict; re-derived
  from the code this pass rather than cited from that pass's prose, per
  this session's brief.

### Public `shift_evaluations.py` path — re-read in full against the public-surface

checklist items, per this pass's explicit scope note (zero diff since pass
15, re-verified by reading the code rather than trusting the prior verdict)

- **Fails closed on a malformed token before any DB work**:
  `ShiftEvaluationLinkService.resolve` (`shift_evaluation_link_service.py:
318-345`) checks `_TOKEN_SHAPE.fullmatch(token)` (32-64 base64url chars)
  first and returns `None` (→ the route's 404) on a mismatch, before the
  `token_hash` lookup. The route itself (`api/public/shift_evaluations.py:
75-95`) checks `validate_ip_rate_limit` before calling into the service
  at all — rate limiting precedes the expensive work (checklist §6).
- **Org never comes from the client**: the only input is `token`
  (resolved via a `SHA-256` hash equality lookup, `resolve:325-327`); every
  downstream read (`get_entry`, `entry_requirements`, `entry_form`,
  `db.get(User, link.member_id)`, and inside `submit()`,
  `save_for_entry`) is scoped through `link.organization_id` — a value
  that comes from the row the token hash resolved to, never from the
  request. This is "resolves through an already-org-scoped parent"
  (checklist §3) by construction: there is no client-supplied org or
  member id anywhere on this surface for Pitfall #14 to apply to.
  `with_for_update()` is used on the lock-then-submit path
  (`submit(token, ..., lock=True)`), consistent with Pitfall #27.
- **One-time use is enforced at the database, not merely in application
  logic**: `submit()` resolves the link under its own row lock, sets
  `used_at` _before_ calling `save_for_entry`, and a second concurrent
  submission blocks on that lock and then finds `used_at` already set —
  `LinkAlreadyUsed` → 409, not a second evaluation (Pitfall #36). A refused
  submission (a `ValueError` from validation) rolls back, so a preceptor
  who mistypes an answer gets to retry on the same link rather than
  burning it.
- **Caching/leakage headers**: every response (success and every error
  path via `_refuse()`) carries `Cache-Control: no-store, private`,
  `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex` — `_refuse()`
  exists specifically because FastAPI drops headers set on the injected
  `Response` once an `HTTPException` is raised, so the 404/409/400 paths
  re-assert them rather than silently losing them on exactly the
  responses where it would matter most (a 404 for a dead/guessed token is
  the one you least want cached or indexed).
- **No new finding.** This matches pass 15's original verdict and pass
  16's zero-diff re-confirmation; re-derived from the code this pass
  rather than cited from either pass's prose, per this session's brief.

### Verdict

**Zero new findings.** The real delta is a correctly-built new feature
(shift-seat-limited credit, org-scoping and input-validation confirmed
throughout, `create_all`-tolerant migration, nullable-by-default and
non-widening for existing rows) plus three app-review correctness fixes
already shipped with their own tests, one of which (TR2-8) is a genuine
checklist-dimension-2 finding already tracked by app-review and
cross-referenced rather than duplicated. The two public/sensitive surfaces
this pass was asked to give extra scrutiny — `api/public/shift_evaluations.py`
and `knowledge_tests.py`'s answer-leak surface — were each re-read fresh
end to end rather than taken on trust from prior passes' prose, and both
remain sound for the mechanisms cited above.

## Schema & migration notes (pass 17)

One migration touches this feature's tables: `103bffdb9528`
(`training_requirements.credited_seat`, new nullable column,
`create_all`-tolerant, no backfill needed since `NULL` preserves every
existing requirement's prior grading exactly). `validate_migrations.py
--strict` confirms a single current head, `7c3e9a51b2d4`, 847 revisions
(three ahead of pass 16's 844: `7c3a91e5b2d4` public-site-settings —
out of scope — `103bffdb9528` above, and `7c3e9a51b2d4`
outreach-feedback-reminder — out of scope). No existing column was
altered or tightened; no `ondelete` added; no seeded-grant change.

## Guard tests added (pass 17)

None new from this pass — no new finding to guard. The one new feature
(credited-seat grading) already shipped with `test_requirement_credited_
seat.py` (406 lines) and `test_seat_hours.py` (127 lines), both read and
both included in the scoped test run below; the three correctness fixes
shipped with their own tests in `test_training_pass6_integration.py`
(read in full above).

## Completion gate (pass 17)

| Check                                                                                                                                                                                                                                     | Result                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI's pin, 7.4.1)                                                                                                                                                                                           | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/` (CI's pin, 26.10.1)                                                                                                                                                                                  | ✅ 3588 files unchanged                                           |
| `isort --check-only app/ tests/ alembic/` (CI's pin, 9.0.2)                                                                                                                                                                               | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                         | ✅ 847 revisions, single head `7c3e9a51b2d4`                      |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                                     | ✅ 345 routes, 0 errors, 0 warnings                               |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                                                      | ✅ up to date                                                     |
| `pytest tests/ -q -k "training or compliance or knowledge_test or shift_evaluation or requirement_override or session_attendance or course_link or program_milestone or evaluated_calls or double_credit or seat_hours or credited_seat"` | ✅ 3468 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| Standing guard suites (org-scoping ratchet, capacity locking, LIKE escaping, CSV sweep, migration `create_all` tolerance, account-status gates, log-call shape, baseline member grants)                                                   | ✅ 188 passed                                                     |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                        | ✅ 0 errors                                                       |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                                                       | ✅ 0 errors, 0 warnings                                           |
| `npx vitest run` (`modules/training`, `components/training`, `TrainingAdminPage`, `TrainingProgramsPage`, `TrainingRequirementsPage`, `MyTrainingPage`, `MemberTrainingHistoryPage.expiry`, `SubmitTrainingPage.editDraft`)               | ✅ 614 passed (53 files)                                          |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended) — re-check `list_pull_requests` fresh rather than trusting this
note.

---

## Pass 16 (2026-11-25) — 0 fixed, 0 new findings; real delta (31 commits), all of it grading-correctness fixes and one retirement, none a new security surface

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents`, "No
reachable agents"). A fresh `list_pull_requests` (state=open) found no
`claude/security-review-*` head open; row 17 (Training core) was the next
`⬜` row against the feature table on current `main`. Branch
`claude/security-review-training-core-p16` — the leftover remote
`-p13` (pass 15's note: mis-numbered, never opened as a PR) is still neither
open nor usable, so `-p16` is the correct next suffix (Pitfall #24).

### Window and method

Baseline `b31b8dea` (pass 15's merge) — confirmed an ancestor of current
`main` (`git merge-base --is-ancestor`) — to `d9d89215` (current `main`,
PR #4691's merge). 31 non-merge commits touch this feature's declared files
or their immediate backing services with a real diff; diffstat across the
twelve files `git diff --numstat` names: **1,334 insertions / 907 deletions**.
`training_programs.py`, `knowledge_tests.py`, `shift_evaluation_templates.py`
and `api/public/shift_evaluations.py` carry **zero** diff in this window
(`api/public/shift_evaluations.py`'s +4/-0 is a one-line docstring cross-
reference, read and confirmed non-functional).

**Route inventory, re-enumerated by AST-adjacent regex over every
`@router.<verb>(` and its full signature, not trusted from the diff:**

| File                            | Routes (pass 15) | Routes (pass 16) | Auth-gated  |
| ------------------------------- | ---------------- | ---------------- | ----------- |
| `training.py`                   | 45               | **46**           | 46/46       |
| `training_programs.py`          | 48               | 48               | 48/48       |
| `training_sessions.py`          | 13               | 13               | 13/13       |
| `knowledge_tests.py`            | 13               | 13               | 13/13       |
| `shift_evaluation_templates.py` | 8                | 8                | 8/8         |
| `shift_evaluations.py`          | 14               | 14               | 14/14       |
| **Total**                       | 141              | **142**          | **142/142** |

Net +1 in `training.py` is +2/−1, confirmed by diffing only the
`@router.` lines: added `GET /double-credit` and
`POST /double-credit/{flag_id}/keep-both`; removed `GET /competency-matrix`
(the retirement below). Every one of the 142 carries a `Depends(...)`
resolving to `get_current_user`, `require_permission(...)` or
`require_all_permissions(...)` — confirmed on every decorator, not sampled.

### Real delta, read in full

- **`GET /double-credit`, `POST /double-credit/{flag_id}/keep-both`
  (new, `training.py`).** Both `training.manage`-gated. The new service,
  `training_credit_duplicates.py` (whole file, 268 lines): `flag_duplicate_credit`
  queries candidates with `TrainingRecord.organization_id == organization_id`
  before inserting a flag, so a flag's `event_record_id`/`other_record_id`
  are structurally guaranteed same-org as the flag itself — the invariant
  the two by-id gets in `keep_both_double_credit`
  (`training.py:887-889`, `db.get(TrainingRecord, ...)` with no explicit org
  filter) rely on. This is "resolves through an already-org-scoped parent"
  (checklist §3): `keep_both()` org-scopes the flag id first
  (`training_credit_duplicates.py:252-259`, also `with_for_update()`), and
  only then is the flag's own FKs dereferenced. `list_open_flags` joins
  `User` and filters `User.organization_id == organization_id` as well as
  the flag's own org, so a flag somehow pointing cross-org (never possible
  given the invariant above) still could not surface a foreign member's
  name. The unique pair constraint plus the "already resolved, do nothing"
  branch in `keep_both()` makes a repeat call a no-op (pitfall #36).
  Migration `66f64aabdda2`: new table only, both `CASCADE` FKs
  `nullable=False` (correct — they are never optional), the one `SET NULL`
  FK (`resolved_by`) is `nullable=True` (pitfall #2), `create_all`-tolerant
  (pitfall #26).
- **`GET /training/competency-matrix` retired** (commit `530d6cf19`,
  `CompetencyMatrixService` deleted, 590 lines). Re-confirmed by direct
  read: the route no longer exists in `training.py`, the service module
  cannot be imported (`test_competency_matrix_endpoint_retired.py`), and
  every doc cross-reference (`docs/README.md`, `docs/TROUBLESHOOTING.md`,
  `docs/UPGRADING.md`, the wiki) already states the retirement and points
  callers at `/training/compliance-matrix` instead. A pure reduction in
  attack surface; not a finding.
- **`training_approval_reminders.py` (new file, whole-file read).** Daily
  scheduled task (`scheduled_tasks.py`'s `run_training_approval_reminders`,
  one call per org via `_for_each_org`). Its own query filters
  `TrainingApproval.organization_id`, `TrainingSession.organization_id` and
  `Event.organization_id` all to the iterated org. Idempotent by
  construction (pitfall #36, cited in its own docstring): `_claim()` is a
  conditional `UPDATE ... WHERE reminder_sent_at IS NULL [OR ...] ` committed
  _before_ the email send, so a second run or a crash mid-send cannot double-
  send. `_training_officers` filters role, org and
  `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` — the pitfall #32 hybrid, not a
  literal `== ACTIVE`. The one `logger.error` call in `_send` passes every
  value as a separate positional argument (pitfall #33), and logs the
  approval id, not any free text. The template
  (`email_templates_training_approval.py`) puts every variable through the
  default escaping path (`RAW_HTML_VARIABLES` is empty), so the course/event
  names an officer typed render escaped in the HTML body.
- **Migration `07abf8e6553b`** (`rolling_requirement_last_met`, new table
  backing the "tell a rolling-requirement lapse again after a member
  meets and re-lapses it" fix) and **`9c41e7b2d5a3`** (anonymised
  instructors read "Former member" retroactively, batched 500-row reads with
  a keyset cursor, no column/constraint change) — both `create_all`-tolerant,
  no backfill risk (new empty table / data-only rewrite), reversibility
  stated accurately in each docstring. **`7d6769fca85c`** (stamp a stable id
  on every stored training-attachment entry, same batching) likewise.
  **`5845dae0c277`**/**`bfb747c095c3`** are the usual enum-widen-for-a-new-
  email-template-type shape, idempotent and existing-row-safe.
- **Grading/compliance arithmetic** (`training_compliance.py` +350/−73,
  `training_session_service.py` +201/−16, `training_program_service.py`
  +134/−5, `training_course_links.py` +122/−31, `training_service.py`
  +143/−640 net, mostly the competency-matrix deletion): every new `select()`
  added in this window was found and individually confirmed org-scoped —
  `load_held_sessions`'s new `awaiting_sign_off` subquery
  (`training_compliance.py:1030-1045`) filters
  `pending.organization_id == str(org_id)`; `_earlier_approved_user_ids`
  (`training_session_service.py`) filters
  `TrainingApproval.organization_id`; the `RequirementProgress` re-select in
  `training_program_service.py`'s new reopen path re-fetches an id
  `_get_org_scoped_progress` already verified in-org two lines above, for
  eager-loading only. `training_course_links.py`'s new `with_for_update()` +
  re-check-before-update in `link()` is a concurrency correctness fix
  (closing the same two-links-racing-past-each-other's read class pitfall
  #27 describes), not a new tenancy surface — `organization_id` was and
  remains in every clause. None of this arithmetic is itself security-
  relevant (no new permission, no new client-supplied id); it is corrected
  per-screen grading behaviour, each piece already shipped with its own
  guard test (`test_requirement_credit_locking.py`-adjacent suites, all in
  the scoped run below). Not re-derived line-by-line: the specific numeric
  grading rules (monthly-pace weighting, biannual-lapse override) beyond
  confirming each has a new unit test exercising it — this is business
  correctness the compliance feature's own tests own, not a security
  dimension.
- **`training_sessions.py` draft-visibility widening** (+22/−9):
  `get_training_session_by_event` and `list_training_sessions_calendar` now
  use the shared `app/api/draft_visibility.py` (owner decision 2026-11-23:
  `events.manage` sees every draft, `training.manage` sees Training-type
  drafts, nobody else). Both call sites AND the new clause onto a query
  already filtered to `current_user.organization_id` —
  `event_visible_clause()`/`can_see_draft_of_type()` gate on permission only
  and carry no org logic of their own, so there is nothing for them to leak
  across org lines. This is the training-side half of a cross-feature
  change; the events-side half is Feature 16's to re-verify.
- **Frontend.** New component `pages/training/DoubleCreditPanel.tsx`
  (whole file): uses `useConfirm()` for "keep both" and `PromptDialog` for
  the void reason — no `window.confirm`/`alert`/`prompt` (pitfall #16); no
  `dangerouslySetInnerHTML`; every value renders as JSX text (auto-escaped).
  Sweep of this window's training-core-adjacent frontend diff for
  `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, a bare
  `toHaveBeenCalledWith()`, banned locale-method/`date-fns` imports, and
  `localStorage.setItem`: no hits.

### Re-verified standing items

- **TR7-1 — still resolved, not merely superseded** (re-confirmed again this
  pass, same method as pass 15: no `/enrollments` POST in `training.py`'s
  current route list, `enroll_member`'s locking/creation behavior read
  line-by-line and unchanged in this window's zero-diff on that function).
- **TR14-2 — unchanged, still ACCEPTED** (owner decision 2026-11-10); zero
  diff on every file it touches in this window.

### Verdict

**Zero new findings.** The real delta is dominated by grading-correctness
fixes (each already shipped with its own guard test, several explicitly
"review finding" or "owner decision" in their commit message) and one
attack-surface _reduction_ (the competency-matrix retirement). The two new
routes and the one new scheduled task are each built to the checklist's
standard before this pass read them: org-scoped throughout, idempotent
where repetition is possible, and with no new client-supplied FK stored
without validation.

## Schema & migration notes (pass 16)

Five migrations in the window touch this feature's tables, all described
above: `66f64aabdda2` (double-credit flags, new table), `07abf8e6553b`
(rolling-requirement last-met, new table), `9c41e7b2d5a3` (former-member
instructor names, data-only), `7d6769fca85c` (attachment entry ids,
data-only), `5845dae0c277`/`bfb747c095c3` (enum widenings for new email
template types). All five are `create_all`-tolerant; the two new tables'
`SET NULL` FKs are `nullable=True`; none alters or tightens an existing
column. `validate_migrations.py --strict` confirms a single current head
(`e9cf8ab7e4e4`, 844 revisions).

## Guard tests added (pass 16)

None — no new finding to guard. Verification relied on the guard tests the
reviewed commits already shipped with (`test_competency_matrix_endpoint_retired.py`,
and the scoped suite below), plus this pass's own route re-enumeration and
per-query org-scope reads.

## Completion gate (pass 16)

| Check                                                                                                                                                                                                      | Result                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI's pin)                                                                                                                                                                   | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/` (CI's pin)                                                                                                                                                            | ✅ 3541 files unchanged                                           |
| `isort --check-only app/ tests/ alembic/` (CI's pin)                                                                                                                                                       | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                          | ✅ 844 revisions, single head `e9cf8ab7e4e4`                      |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                      | ✅ 344 routes, 0 errors, 0 warnings                               |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                       | ✅ up to date                                                     |
| `pytest tests/ -q -k "training or compliance or knowledge_test or shift_evaluation or requirement_override or session_attendance or course_link or program_milestone or evaluated_calls or double_credit"` | ✅ 3427 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| Standing guard suites (org-scoping ratchet, capacity locking, LIKE escaping, CSV sweep, migration `create_all` tolerance, account-status gates, log-call shape, baseline member grants)                    | ✅ 188 passed                                                     |
| `cd frontend && npm run typecheck`                                                                                                                                                                         | ✅ 0 errors                                                       |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                        | ✅ 0 errors, 0 warnings                                           |
| `npx vitest run` (this feature's pages — `training/`, `TrainingAdminPage`, `TrainingProgramsPage`, `TrainingRequirementsPage`)                                                                             | ✅ 392 passed (38 files)                                          |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended) — re-check `list_pull_requests` fresh rather than trusting this
note.

---

## Pass 15 (2026-11-21) — 0 fixed, 0 new findings; large real delta (48 commits, three new surfaces), all of it already fixed and tested before this pass read it

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable. A fresh
`list_pull_requests` (state=open, 20 PRs) found none with a
`claude/security-review-*` head. Row 17 was confirmed the next `⬜` row
directly against the feature table. Branch `claude/security-review-
training-core-p15` — `-p14` already has a merged PR (#4151) and the leftover
remote branch `-p13` (tip `c19d19e19`, actually pass 11's content under a
mis-numbered name, never opened as a PR) is neither open nor usable, so
`-p15` is the correct next suffix (Pitfall #24).

### Window and method

Baseline `51e6e1b5` (pass 14's merge, PR #4151) — confirmed a genuine
ancestor of current `main` (`git merge-base --is-ancestor` succeeds) — to
`b31b8dea` (current `main`, PR #4475's merge). That is 883 non-merge commits
repo-wide; **48** touch this feature's declared files or its three scope
additions below with a real diff. Diffstat across the twelve files `git log`
names: **4,043 insertions / 599 deletions**. 49 migrations land in the window
repo-wide; of those, the ones touching training/shift-evaluation tables are
individually identified in **Schema & migration notes** below, and
`validate_migrations.py --strict` confirms a single current head.

**Route inventory, re-enumerated by AST (regex over `@router.<verb>(` paired
with each handler's full signature, not pass 14's count), across all six
endpoint files:**

| File                            | Routes (pass 14) | Routes (pass 15) | Auth-gated  |
| ------------------------------- | ---------------- | ---------------- | ----------- |
| `training.py`                   | 39               | **45**           | 45/45       |
| `training_programs.py`          | 47               | **48**           | 48/48       |
| `training_sessions.py`          | 12               | **13**           | 13/13       |
| `knowledge_tests.py`            | 13               | 13               | 13/13       |
| `shift_evaluation_templates.py` | 8                | 8                | 8/8         |
| `shift_evaluations.py`          | 10               | **14**           | 14/14       |
| **Total**                       | 129              | **141**          | **141/141** |

+12 net routes: `training.py` gains 6 (the five `/course-links*` routes —
list, link, link-suggested, history, undo — plus one from a more exact
recount of a multi-line decorator pass 14's regex undercounted); `training_
programs.py` gains 1 (`/milestone-options`); `training_sessions.py` gains 1
(a more exact recount of a multi-line decorator, not a new route — the
route set is otherwise unchanged); `shift_evaluations.py` gains 4 (the four
`/preceptor-links/...` routes). Every one of the 141 has a `Depends(...)`
carrying either `get_current_user` or `require_permission(...)`/
`require_all_permissions(...)` in its signature — confirmed
programmatically (AST-adjacent regex walk over every decorator and its full
multi-line signature), not sampled. No route is missing an auth dependency.

**Coverage — read in full, not sampled:** the complete diffs of
`training.py` (+589/−?), `training_programs.py` (+125), `training_sessions.py`
(+109), `schemas/training.py` (+154), `requirement_override_service.py`
(+30), `training_compliance.py` (+742, specifically audited for new
unscoped `select()`s — none found, every new query filters
`organization_id`), `training_program_service.py` (+667), `training_
service.py` (+203), `training_session_service.py` (+727), the new `api/
public/shift_evaluations.py` (121 lines, whole file), the new `services/
shift_evaluation_link_service.py` (whole file, 459 lines), the new
`services/training_course_links.py` (whole file, 451 lines), the new
`models/training_course_link.py` and the preceptor-link additions to
`models/shift_evaluation.py`, and every migration touching a training/
shift-evaluation table. **Not re-derived line-by-line:** the ~1,064-line
diff to `shift_evaluation_service.py`'s grading/crediting arithmetic beyond
the specific hunks named below (the credit-locking fix, the `_is_viewer`
redaction, the frozen-requirements read, the new `evaluated_calls` branch) —
that is grading logic with no new query, permission or tenancy surface of
its own, each already shipped with its own guard tests, and this pass
confirmed those tests pass rather than re-deriving the arithmetic.

### Scope additions: the no-login preceptor-evaluation surface

The largest new thing in the window is a **public, unauthenticated** route
pair added for a shift evaluation nobody who has an account here can fill
out: `GET /api/public/v1/shift-evaluations/{token}` and
`POST .../{token}/submit` (`api/public/shift_evaluations.py`,
`services/shift_evaluation_link_service.py`, migration `533f8aba187e`).
Reviewed to the same depth as a declared file precisely because it is the
highest-risk new surface in the window and nothing else in this rotation is
going to look at it until Feature 03 (Public surface & webhooks) comes back
around:

- **Token handling.** `secrets.token_urlsafe(32)` (256 bits). Stored only as
  `token_hash` (SHA-256, `UniqueConstraint`) for lookup; `token` itself is
  `EncryptedText`, kept only so the authenticated owner can re-show the same
  link. The public routes resolve by hash equality through an indexed unique
  column — not a timing-safe comparison, but irrelevant at this entropy and
  behind IP rate limiting. A malformed token (`_TOKEN_SHAPE` regex) is
  rejected before any query.
- **Every unusable state reads identically (404).** Unknown, revoked,
  expired, the shift gone, the evaluation no longer called for, or the
  linked member no longer a current account (`member.is_active`, the
  Pitfall #32 hybrid, not a literal status check) — `resolve()` returns
  `None` for all of them, so a guessed token learns nothing about which
  failure mode it hit. Only "already submitted" is distinguished (409), by
  design, so a preceptor who resubmits is told their answer arrived.
- **The body cannot name whose record it writes.** `PreceptorEvaluationSubmit`
  carries no `member_id`/`organization_id`/`template_id` — only
  `header_values`, `statistics`, `responses`, `closing_comments` and
  `preceptor_name`, every one bounded (`max_length` on every dict/string).
  `submit()` resolves the member, org, scope and template entirely from the
  token (`resolved.entry.user_id`, `link.organization_id`, `link.scope_key`),
  so the docstring's claim — "the token, never the request body, decides
  whose record is written" — is exactly what the code does.
- **Single use under a row lock.** `resolve(token, lock=True)` takes
  `with_for_update()` before `submit()` writes `used_at`; a second
  concurrent submission waits on the lock and then finds the link already
  used (Pitfall #36). A refused submission (a validation error) rolls back,
  so the link stays open for a correction — verified by reading `submit()`'s
  exception handling, not assumed from the docstring.
  `create()` separately locks the shift-hours row before revoking the prior
  open link and inserting the new one, closing the same double-tap race
  Pitfall #27 describes.
- **No answers leak through the "blank form".** `public_view()` builds
  `PublicShiftEvaluationView` by hand from `organization_name`, `member_name`,
  the shift's date/times, `form.unit_label` and `form.template` only — it
  never forwards `form.evaluation`, so a draft a training officer already
  started (if one exists) contributes nothing past its template _structure_
  (field definitions, not answers) to what the preceptor sees. Confirmed by
  reading `entry_form`/`_form`'s full return shape, not by trusting the
  module docstring's claim.
- **Every response is private-by-default.** `no-store`, `Referrer-Policy:
no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive` on every
  response, including every error path (`_refuse()` re-attaches the headers
  because FastAPI drops a `Response`-set header once an `HTTPException` is
  raised instead — read and confirmed, not assumed).
- **Audit event carries ids only.** `shift_evaluation_submitted` logs
  `organization_id`, `evaluation_id`, `external_shift_id`, `member_id`,
  `via: preceptor_link` — no answer content, no preceptor name.
- **The authenticated management side (`/preceptor-links/{entry_id}` GET/
  POST/.../send/DELETE, `shift_evaluations.py`) gates correctly.**
  `_entry_for_link` resolves the outside-shift entry org-scoped
  (`get_entry`) and then requires the caller to be either the member who
  logged it or `training.manage` — anyone else gets the same 404 a missing
  entry gives, so a member cannot use this to learn which shifts another
  member logged. Preceptor emails are rate-limited at 10/hour per caller
  (`check_rate_limit`, pre-existing shared infra) so a department's name
  cannot be used to spam an arbitrary address.
- **Migration `533f8aba187e`** is `create_all`-tolerant (checks for
  `external_shift_hours` before creating `shift_evaluation_links`), every
  `SET NULL` FK (`created_by`, `evaluation_id`) is `nullable=True`, the new
  `shift_evaluation_link_days` column on `training_module_configs` has a
  `server_default` so existing rows read the documented default (Pitfall
  #35, row 1 handled), and the enum widen for the new email-template type
  reads live nullability rather than assuming it.

No finding here. This is the kind of feature the checklist exists to catch
early, and it was already built defensively before this review read it.

### Other new surfaces, verified rather than re-flagged

- **Course Links + undo (`services/training_course_links.py`,
  `models/training_course_link.py`, migration `0d54dd90d6ba`,
  `training.py`'s five `/course-links*` routes).** All five routes are
  `training.manage`-gated. `link()`/`unlink()` both resolve their course/
  link by id **and** `organization_id` before writing; `unlink()` additionally
  takes `with_for_update()` on the link row and is a no-op on an
  already-undone link (`ValueError`, not a silent double-apply). The
  `course_link_history` endpoint's name-lookup for `linked_by`/`undone_by`
  filters `User.organization_id == current_user.organization_id` alongside
  the `id.in_(...)`, so it cannot resolve a foreign user's name even if a
  stale row ever carried one. `TrainingCourseLinkRecord.record_id` is
  `ondelete="CASCADE"` (a deleted record has nothing to restore);
  `TrainingCourseLink.course_id`/`linked_by`/`undone_by` are `SET NULL` and
  correctly `nullable=True`.
- **Separation of duties on Chief overrides (`abdd1927e`, already landed
  before this pass).** `RequirementOverrideService.grant` now refuses
  `user_id == granted_by` — a Chief can no longer grant themselves a
  session-attendance override, closing exactly the self-approval gap
  checklist item 2 names. Re-read the current method body to confirm the
  check sits before the org-membership check, so a Chief naming themselves
  gets the dedicated refusal message rather than falling through.
- **Former-member refusal on write paths (`d7637cde0`, already landed).**
  `assert_current_members` (`app/utils/org_scoping.py`) now gates the
  training-session lead-instructor field on create and recurring-create
  (`training_sessions.py`), using `User.is_active` — the Pitfall #32 hybrid
  (active or probationary), never a literal `== ACTIVE`. A record that
  already names someone who has since left is left alone on edit; only a
  newly-chosen former member is refused.
- **Attachment-field write refusal (`c8e1a32c4`, already landed).**
  `TrainingRecordCreate`/`Update` and the submission-schema equivalents now
  422 on any `attachments` value in the request body (null and `[]`
  included) via a `field_validator` that always raises — closing a gap where
  a client could set a bare file name with no `file_path`, orphaning the
  real upload and letting a submission satisfy a required-evidence setting
  with a name nobody uploaded. Companion migration `0c22a95b94b8` settles
  every pre-existing bare-string entry into the one canonical dict shape
  (Pitfall #20), tested against rows (Pitfall #35), exactly reversible.
- **Credit-locking fix (`58af63de5`, already landed).** `apply_requirement_
credit`/`revoke_requirement_credit` (`training_program_service.py`) now
  take the progress row `FOR UPDATE` with `populate_existing=True`, and the
  ledger lookup is a locking read too — closing the exact read-then-write
  race Pitfall #27 describes (two evaluations crediting the same requirement
  at once previously lost one side's credit). Three behavioral tests mutate
  the row from outside the session mid-test and were seen failing against
  the pre-fix code.
- **`evaluated_calls` requirement type (`4b4825aa1`, already landed).** A
  new type credited from a submitted shift evaluation's own `calls`
  statistic, kept distinct from `CALLS` (credited from shift reports) so a
  call on an evaluated shift is not counted twice. Every reader that grades
  `CALLS` against `required_calls` checks the type first, so the shared
  column cannot be misread across types. Migration `9d044fc1d81b` widens the
  native ENUM, `create_all`-tolerant, downgrade maps the new type back to
  `checklist`.
- **Member-visible evaluation redaction (`323fefe90`, already landed, dated
  before this pass's own window but re-verified as still in effect).** The
  `_is_viewer` mechanism in `shift_evaluation_service.py` zeroes
  `average_rating`/`rated_count`/`low_rating_count` and withholds the saved
  answers whenever the viewer is the evaluated member — re-read `_roster`
  and `_form` directly rather than trusting the commit message; the
  mechanism is exactly as described and the public preceptor path (which
  never passes a `viewer_id`) is unaffected by it either way, since
  `public_view()` never asks `_form` for anything beyond the blank template.
- **Frozen shift-evaluation requirements at shift-end (`611204dcf8d1`,
  already landed).** `shifts.evaluation_requirements` (nullable `JSON`,
  `create_all`-tolerant) stores each crew member's requirement set on first
  read after the shift ends, so a later settings change cannot orphan an
  evaluation already on file. The write path reassigns a **new** dict
  literal (`{**stored, ...}`) rather than mutating `stored` in place —
  correctly cites Pitfall #12 in its own comment, and was read to confirm
  the comment matches the code.
- **`program_milestones.py` gains new call sites, not new org-scoping
  logic.** `training_programs.py`'s `get_training_program`,
  `get_enrollment_progress`, and the new `/milestone-options` /
  `_milestone_payload` helper all call `load_milestones`/
  `load_milestones_by_id`, neither of which filters `organization_id`
  itself — by design, matching the checklist's "resolves through an
  already-org-scoped parent" allowance. Verified each call site actually
  supplies an org-validated id: `get_training_program` and
  `get_enrollment_progress` both resolve their `program`/`enrollment`
  through `organization_id`-filtered service calls _before_ loading
  milestones from the resulting id, and `_milestone_payload` is only ever
  called with a `milestone_id` this same request's org-scoped create/update
  call just produced — never with a client-supplied id reachable on its
  own. No finding; this is the parent-resolution shape done correctly, not
  a new instance of the bare-by-id query the ratchet test watches for.

### Re-verified standing items

- **TR14-2 — unchanged, still ACCEPTED (owner decision 2026-11-10).** The
  `events.manage`-gated session-attendance linkage is now also reachable
  through the training-event form (`training_details.attendance_
requirement_ids` on event create/edit, since 2026-11-11/15 per `docs/
KNOWN_LIMITATIONS.md`), still behind `events.manage`, still audited the
  same way, and a caller admitted to the event edit only as a training
  manager is refused `training_details` (403) — the widening did not move
  who decides. No code or disposition change needed.
- **The `enroll_member` concurrency/structural-completeness gap this
  document's own history once carried is resolved, not merely superseded.**
  TR7-1's duplicate route is deleted (confirmed again: no `/enrollments` POST
  in `training.py`'s current route list). Separately, and worth stating
  explicitly since `docs/KNOWN_LIMITATIONS.md`'s historical narrative still
  reads as open at its last-dated paragraph: `TrainingProgramService.
enroll_member` (the kept path) was read line-by-line this pass and
  already carries `lock_organization_scope(...)` followed by a `.with_for_
update()` locking read before its duplicate-active-enrollment check, and
  already creates `RequirementProgress` rows, a starting phase, a recert
  deadline and the enrollment notification in the same call. Nothing to fix;
  the KNOWN_LIMITATIONS entry's own "✅ Resolved" banner already says so, and
  this pass just confirms the code matches it.

### Verdict

**Zero new findings.** This is the largest real delta this feature has had
in one pass (48 commits, 4,043 insertions, three new backend files, one new
public endpoint file, five new migrations touching this feature's tables),
and every security-relevant change in it had already been built with its
own guard tests by the commits that introduced it — several explicitly
labelled "review finding" or "owner decision" in their own messages,
meaning other review/fix passes (ad hoc, not this rotation) had already
caught what a security pass would look for. This pass's job was to verify
those claims against the current code rather than take them on faith, which
is what the route re-enumeration, the full reads of the new public surface,
and the targeted checks on org-scoping, locking and redaction above did.
Nothing found disagrees with what the commit messages and `docs/
KNOWN_LIMITATIONS.md` already say.

## Schema & migration notes (pass 15)

Five migrations in the window touch this feature's tables, all already
described above: `533f8aba187e` (preceptor links), `9d044fc1d81b`
(`evaluated_calls`), `611204dcf8d1` (frozen shift-evaluation requirements),
`0d54dd90d6ba` (Course Links), `0c22a95b94b8` (settle bare-string
attachments). All five are `create_all`-tolerant, every `SET NULL` FK is
`nullable=True`, every new required column has a `server_default` or starts
on an empty table, and `validate_migrations.py --strict` confirms a single
current head. No fix was needed. (A handful of other migrations in the
883-commit window edit these same files' `down_revision` only, to re-point
them after an unrelated Alembic-head merge elsewhere in the tree — not a
content change to any training-domain migration.)

## Guard tests added (pass 15)

None — no new finding to guard. The pass's own verification relied on the
guard tests the commits above already shipped with
(`test_shift_evaluation_links.py`, `test_requirement_credit_locking.py`,
`test_current_member_guards.py`, `test_training_attachment_writes.py`,
`test_training_attachment_shape_migration.py`,
`test_evaluated_calls_migration.py`, `test_evaluated_calls_requirement.py`,
`test_training_course_links.py`, `test_shift_evaluation_review_fixes.py`),
all included in the scoped test run below.

## Completion gate (pass 15)

| Check                                                                                                                                                                                     | Result                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.5.0, and re-run at CI's 7.4.1-adjacent pin)                                                                                                              | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/` (26.10.1, the CI pin)                                                                                                                                | ✅ 3318 files unchanged                                           |
| `isort --check-only app/ tests/ alembic/` (9.0.2, the CI pin)                                                                                                                             | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                         | ✅ 793 revisions, single head `56377b666eb3`                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                         | ✅ 328 routes, 0 errors, 0 warnings                               |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                         | ✅ up to date                                                     |
| `pytest tests/ -q -k "training or compliance or knowledge_test or shift_evaluation or requirement_override or session_attendance or course_link or program_milestone or evaluated_calls"` | ✅ 3224 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| Standing guard suites (capacity locking, org-scoping ratchet, LIKE escaping, CSV sweep, `create_all` tolerance, account-status gates, log-call shape, baseline member grants)             | ✅ 184 passed                                                     |
| `npm run typecheck`                                                                                                                                                                       | ✅ 0 errors                                                       |
| `npm run lint` (`--max-warnings 10`)                                                                                                                                                      | ✅ 0 errors, 0 warnings                                           |
| `npx vitest run` (this feature's pages/components/modules — 88 files)                                                                                                                     | ✅ 959 passed                                                     |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended) — re-check `list_pull_requests` fresh rather than trusting this
note.

---

## Pass 14 (2026-11-08) — 1 fixed, 1 flagged (both LOW); TR7-1 closed by owner decision; real delta (14 commits, four new surfaces)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session was
unreachable again. PR #4119 (Feature 16, Events & requests, pass 14) had
already merged (`51e6e1b5`, current `main`). A fresh `list_pull_requests`
(state=open, 23 PRs) found none with a `claude/security-review-*` head. Row 17
was the next `⬜`. Branch `claude/security-review-training-core-p14`. The
`-p13` name already exists on the remote, so this branch does not reuse it
(Pitfall #24).

### Window and method

Baseline `740e7118` (pass 13's commit) to `51e6e1b5`. That is 378 non-merge
commits repo-wide, and 14 of them touch this feature's declared files with a
real diff (`git log --no-merges 740e7118..HEAD -- <declared files>`). All 129
routes in the six endpoint files were listed again by AST (decorator `router.*`
plus each handler's `Depends(...)` defaults), not taken from pass 13's count:
`training.py` 39, `training_programs.py` 47, `training_sessions.py` 12,
`knowledge_tests.py` 13, `shift_evaluation_templates.py` 8,
`shift_evaluations.py` 10. Every route has an auth dependency. Of the 39
routes that use `get_current_user` alone, 36 were traced in earlier passes
(each re-authorizes in its body or returns only the caller's own rows) and are
unchanged here apart from the supervisor addition in item 4. The other three are
the new Chief-override routes below. `knowledge_tests.py` and `training_programs.py`
have no diff in the window.

**Coverage:** I read in full the diffs to `training.py`, `training_sessions.py`,
`shift_evaluations.py`, the new `requirement_override_service.py` (152 lines),
the `training_service.py` and `training_session_service.py` session-attendance
hunks, `load_held_sessions` in `training_compliance.py`, the outside-shift paths
in `shift_evaluation_service.py` (`get_entry`, `_requirements`' external branch,
`save_for_entry`/`_save`, `_entry_states`, `outstanding_entries`, `_users`), the
new `training_requirement_courses.py`, and migrations `89cfef37cca8`,
`9446e373c7a3`, `bd8fc0c4a941` and the unique-key part of `400ce5009f5e`. I did
**not** read line by line the rest of `training_compliance.py`'s ~490-line diff
(the grading arithmetic for `tally_session_attendance`, leave-month proration).
That is grading logic with no query, permission or tenancy surface beyond
`load_held_sessions`, and its own suites cover it (`test_session_attendance_requirement.py`,
`test_leave_month_rule.py`, `test_training_waiver_periods.py`).

### New surfaces, against the seven dimensions

**1. Chief requirement overrides (`ba4c5f7b`)**:
`GET/POST /training/requirements/{id}/overrides` and
`POST …/overrides/{override_id}/revoke`.

- _AuthN/AuthZ:_ the three routes use `get_current_user` and gate on
  `holds_chief_position(current_user)`, which checks the slugs of
  `current_user.positions` against `CHIEF_POSITION_SLUGS`. This is deliberately
  a position and not a permission string, so no wildcard reaches it. The routes
  are recorded with that reason in `tests/permissionless_route_baseline.txt`
  (lines 472–495). `current_user.positions` is already loaded for permission
  resolution (`dependencies.py:73-75`), so the check cannot raise
  MissingGreenlet. Reading the list also accepts `training.manage`, which is a
  stated product choice.
- _Tenancy:_ `get_requirement` and `revoke` filter on `organization_id`.
  `revoke` also requires `requirement_id` to match, so an override cannot be
  revoked through another requirement's path. `grant` refuses a `user_id` that
  fails `is_in_org` (XC-1). `names()` runs an unscoped
  `User.id.in_(...)`, but its ids come only from override rows that were
  already fetched org-scoped.
- _Exposure:_ `reason` is `EncryptedText`
  (`models/training.py:5096`). The audit events carry ids and dates and never
  the reason. `/overrides` is in `UNCACHEABLE_SUBSTRINGS`
  (`frontend/src/utils/apiCache.ts`).
- _Migration:_ `9446e373c7a3` adds `allows_chief_override` as NOT NULL with
  `server_default="0"`, so existing rows read false (Pitfall #35, row 1 handled).
  The new table starts empty. Both `SET NULL` FKs (`granted_by`, `revoked_by`)
  are `nullable=True`. The migration is `create_all`-tolerant.
- _Abuse resistance:_ the overlapping-dates refusal was a plain read followed by
  an insert. This is **TR14-1**, below, and it is now fixed.

**2. Session-attendance requirements (`b07e8e51`, `a81aaa88`)**:
`PUT /training/sessions/{id}/attendance-requirements`, plus
`attendance_requirement_ids` on create and recurring create.

- `_attendance_requirements_valid` requires every id to be a
  `SESSION_ATTENDANCE` requirement **in the caller's org**. It does this by
  set-equality against an org-filtered select, so one foreign id refuses the
  whole set (XC-1). `set_attendance_requirements` fetches the session
  org-scoped. The link table carries `organization_id` and a unique
  `(session_id, requirement_id)` key, and duplicate ids are de-duplicated before
  insert. The schema caps the list at `max_length=50`.
- `load_held_sessions` filters `organization_id` on both the link table and
  `TrainingSession`, and counts only finalized, non-cancelled sessions.
- Migration `89cfef37cca8`: the new column is nullable and the new table starts
  empty. The ENUM widen reads the live nullability and default. The downgrade
  maps the new type to `checklist` before it narrows the ENUM.
- Role fit is flagged separately as **TR14-2**.

**3. Outside-shift evaluations (`e810d2b7`, `3cb522ef`)**: four new
`/training/shift-evaluations/external/*` routes, all
`require_permission("training.manage")`.

- Static `/external/outstanding` is declared before `/external/{entry_id}`, and
  both come before `/{evaluation_id}`, so no route shadows another.
- `get_entry` filters `organization_id`. An evaluation is offered only while the
  entry is `COUNTED` and on an agency with `evaluate_shifts`, so a pending or
  rejected self-logged shift cannot earn credit (`_requirements`' external
  branch and `_entry_states` both apply this). `_save` still refuses
  `member_id == evaluator.id`, so a `training.manage` holder cannot enter an
  evaluation of their own outside shift. `400ce5009f5e` adds a unique key per
  `(external_shift_id, member_id, scope_key)`, and `_save`'s `IntegrityError`
  re-apply handles a double submit (Pitfall #36). `_users` is org-filtered.

**4. Supervisor crew reads (`e5fda67e`)**: `_require_self_or_training_officer`
and `GET /training/records` now also admit a _current_ supervisor, through
`MemberSupervisorService.is_current_supervisor(org, caller, member)`. That
service is org-scoped and date-bounded and was reviewed under SCH-15 pass 14.
This was an owner decision on 2026-11-01. The records list still confines a
non-officer to their own rows unless the supervisor check passes for that one
`user_id`.

**5. Match keys (`71a6fd75`, migration `bd8fc0c4a941`)**: keys are maintained by
ORM `set` listeners (`models/training.py:562-569`). I searched for bulk writers
that would bypass them (`update(TrainingRecord)`) and found three in
`external_course_mapping.py`. None of the three writes `course_name` or
`certification_number`. The backfill inlines a frozen copy of the normalizer
(Pitfall #20), batches its writes in groups of 1,000, and is tested against rows
(`test_training_match_key_migration.py`). `training_requirement_courses.py`
scopes its course lookup to the org.

### Findings

#### TR14-1: LOW (abuse resistance / data integrity, Pitfall #27): two simultaneous Chief overrides could both pass the overlap check. **FIXED**

**Where:** `backend/app/services/requirement_override_service.py`,
`RequirementOverrideService.grant` (overlap loop, previously a plain
`list_overrides` read followed by `db.add`).

**Scenario:** the Chief double-taps "Grant", or grants from two tabs, for the
same member with overlapping dates. Both transactions read "no live override
covers these dates", both insert, and the member now has two live overrides
over the same days. The service's own comment says why that is wrong: revoking
either one "would make revoking … look as though it did nothing", because the
other still makes the member read as met. No unique key can express "date
ranges overlap", so only a lock can enforce the rule.

**Fix:** `grant` now locks the requirement row (`SELECT … FOR UPDATE`, filtered
on org) before the overlap check. The check reads through
`list_overrides(…, for_update=True)`, which is a locking read, because under
REPEATABLE READ a plain SELECT after the lock would still answer from the
earlier snapshot. Non-grant callers of `list_overrides` behave as before, since
`for_update` defaults to False.

**Guard:** `tests/test_capacity_locking.py::TestChiefOverrideOverlapLocking`
has two tests. The first asserts the requirement lock is taken before the
overlap read. The second asserts the read is a locking one. Both **failed
against the unfixed code** and pass now (Pitfall #37). The existing
`tests/test_requirement_override.py` still passes, including its DB-backed
`test_overlapping_dates_are_refused`.

#### TR14-2: LOW (authorization / role fit): `events.manage` alone decides which sessions count toward a compliance requirement. **ACCEPTED (owner decision 2026-11-10)**

**Owner decision (2026-11-10):** the event creator keeps choosing which
sessions count, and linking after the fact stays allowed. No code change; the
audit entry is the control. Recorded in `docs/KNOWN_LIMITATIONS.md`.

**Where:** `backend/app/api/v1/endpoints/training_sessions.py:385-429`
(`set_session_attendance_requirements`, `require_permission("events.manage")`),
and `attendance_requirement_ids` on `POST /training/sessions` and
`/recurring`.

**Scenario:** a session-attendance requirement is created by a
`training.manage` holder ("attend 60% of drills"). An event organizer who holds
only `events.manage` can then do two things. They can link past, finalized
drills to it, which retroactively lowers every member's attended share. Or they
can unlink drills a member missed, which raises that member's share. Either
way, compliance standing moves on every screen without anyone who holds a
training grant acting. Each change is audited (`training_session_updated`,
`action: attendance_requirements_set`, with the id list).

**Why flagged, not fixed:** this follows the gate every other training-session
mutation uses (create, attach, finalize and linkage are all `events.manage`),
and the commit says linking finalized sessions on purpose is intended. Moving it
to `training.manage`, or requiring both grants, would change who can do what,
and that is a product decision. Mirrored to `docs/KNOWN_LIMITATIONS.md`.

### Re-verified standing items

- **TR7-1: CLOSED (owner decision 2026-11-01, built in `71a6fd75`).** The
  duplicate `POST /training/enrollments` handler is deleted. The AST route list
  above has no `/enrollments` POST in `training.py`.
  `training_programs.py:1468` (`enroll_member_in_program` →
  `TrainingProgramService.enroll_member`, locked and complete) is the only
  manual enrollment path. `tests/test_legacy_enrollment_route_removed.py` pins
  this. `docs/KNOWN_LIMITATIONS.md` already records the resolution, and
  `TestProgramEnrollmentLocking` still guards the remaining path.
- TR-4's `year` default and the certification-name cutoff are owner decisions.
  The cutoff is extended by `bd8fc0c4a941` to every fallback-graded type, which
  was itself an owner decision of 2026-11-01. Both are consistent with what is
  recorded.

### Verified good ✅ (pass 14 additions)

- **The override power cannot be reached through a role or a wildcard.** It is
  checked against position slugs, not `user_has_permission`, and the
  permissionless baseline records each route with its reason.
- **Client-supplied FK ids on the new surfaces are validated in-org.** Override
  `user_id` goes through `is_in_org`. Attendance `requirement_ids` must
  set-equal an org-filtered select that also checks the type. Outside-shift
  `entry_id` is resolved by `get_entry`, which filters org.
- **An outside shift earns evaluation credit only once it counts.** Both readers
  apply `status == COUNTED`, and self-evaluation is still refused.
- **The medical-adjacent free text is encrypted at rest and kept out of audit
  rows.** Override `reason` is `EncryptedText`. Audit `event_data` carries ids
  and dates only.

## Schema & migration notes (pass 14)

Four in-scope migrations in this window: `89cfef37cca8`, `9446e373c7a3`,
`400ce5009f5e` and `bd8fc0c4a941`. All are `create_all`-tolerant. Each one adds
nullable columns, a column with a server default, empty tables, or a unique key
over a column that is NULL on every existing row. The one backfill
(`bd8fc0c4a941`) is tested with rows present. No fix was needed.
`5438939506b9` (`compliance_configs.leave_month_rule`) belongs to Feature 20.

## Guard tests added (pass 14)

- `tests/test_capacity_locking.py::TestChiefOverrideOverlapLocking` (2 tests,
  TR14-1). Both were seen red before the fix.

## Completion gate (pass 14)

| Check                                                                                                                                                                    | Result                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1)                                                                                                                                    | ✅ 0 violations                                      |
| `python -m black --check app/ tests/ alembic/` (26.10.1, the CI pin)                                                                                                     | ✅ clean                                             |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                        | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                        | ✅ 749 revisions, single head `78f196079c95`         |
| `scripts/check_route_permissions.py --strict` (repo root)                                                                                                                | ✅ 305 routes, 0 errors, 0 warnings                  |
| `scripts/generate_schema_docs.py --check`                                                                                                                                | ✅ up to date                                        |
| `pytest tests/ -k "training or compliance or knowledge_test or shift_evaluation or requirement_override or session_attendance or capacity_locking or legacy_enrollment"` | ✅ 2798 passed, 1 environment-only skip (`py_vapid`) |
| Standing guard suites (org-scoping ratchet, LIKE escaping, CSV sweep, `create_all` tolerance, log-call shape, logging, baseline grants, migration chain)                 | ✅ 136 passed                                        |
| `npm run typecheck`                                                                                                                                                      | ✅ 0 errors                                          |
| `npm run lint` (`--max-warnings 10`)                                                                                                                                     | ✅ 0 errors, 0 warnings                              |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended).

---

## Pass 13 (2026-11-02) — 0 fixed, 0 new findings; scope gap closed (shift evaluations given first full pass), real delta (shift-evaluation credit hooks + a junior-member compliance-matching fix)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was confirmed unreachable
(`ListAgents` → "No reachable agents"). PR #3931 (Feature 16, Events &
requests, pass 13) had just merged (`cfce6ba25`) — confirmed via
`pull_request_read` (CI green on all three workflows, `mergeable_state:
clean`) and merged directly. A fresh `search/issues` query
(`is:pr is:open head:claude/security-review`) returned 0 results. Row 17
(Training core) was confirmed the next `⬜` on a freshly fetched `main`.

### Scope correction: the Shift Evaluations surface is now this feature's, reviewed for the first time

EC-14 (Equipment check & shifts) pass 14, landed just before this pass,
explicitly declined ownership of the new "Shift Evaluations" feature
(`shift_evaluation_templates`/`shift_evaluations` tables,
`api/v1/endpoints/shift_evaluation_templates.py`,
`api/v1/endpoints/shift_evaluations.py`,
`services/shift_evaluation_service.py`,
`services/shift_evaluation_template_service.py`,
`models/shift_evaluation.py`, `schemas/shift_evaluation.py`) beyond the
narrow touches landing inside its own two files, noting "most of its
surface is Training's/Scheduling's own models and tables" and leaving it
"for whichever rotation row eventually claims it." The surface is
registered under `/training/shift-evaluation-templates` and
`/training/shift-evaluations`, is gated by `training.configure`/
`training.manage`, and its entire reason for existing is crediting
`TrainingRequirement`/`RequirementProgress` rows this feature already owns
— so, following the same precedent pass 12 set for `knowledge_tests.py`,
this pass claims it and gives it a first full review against all seven
checklist dimensions (2,503 lines read in full: 217 + 226 + 1,052 + 285 +
291 + 432).

- **1. Authentication coverage.** 13 routes across the two new endpoint
  files, enumerated by `grep -c '^@router\.'` and confirmed by reading every
  signature. All 7 template/settings routes carry
  `Depends(require_permission("training.configure", "training.manage"))`.
  Of the 6 evaluation routes: `GET /mine` carries `Depends(get_current_user)`
  and returns only the caller's own evaluations (`list_for_member(current_user.id,
...)`); `GET /members/{member_id}` is `training.manage`-gated;
  `GET /shifts/{shift_id}`, `GET /shifts/{shift_id}/members/{member_id}/{scope_key}`
  and `PUT` on the same path carry `get_current_user` but are immediately
  re-authorized by `_shift_for_filing` → `_authorize_report_filing`
  (imported from `shift_completion.py`, already reviewed under EC-14: the
  shift's officer, or a `training.manage` holder — the same grant that may
  file the shift's own completion report); `GET /{evaluation_id}` carries
  `get_current_user` and does its own three-way check in the handler
  (training.manage, the evaluator, or the evaluated member once visible —
  see Authorization below). No route lacks an auth dependency. Both routers
  mount under the same `module_gate("training", "Training")` every other
  training route sits behind.
- **2. Authorization & role fit.** The permission split matches sensitivity:
  administering forms (which carry nothing sensitive by themselves — ratings
  and comments live only on filled-out evaluations) is `training.configure`
  or `training.manage`; filling one out is gated by being the shift's officer,
  not a bare permission string, so a volunteer cannot write an evaluation
  just by holding a broad grant. **Separation of duties, verified directly:**
  `ShiftEvaluationService.save()` raises `ValueError("You cannot evaluate
yourself")` before anything else runs when `member_id == evaluator.id`
  (`shift_evaluation_service.py:711-712`), guarded by
  `test_shift_evaluations.py::test_nobody_evaluates_themselves`. `GET
/{evaluation_id}` answers 404 (not 403) when none of the three conditions
  hold, "so a member must not learn that an evaluation exists before they may
  read it" (`shift_evaluations.py:222-225`) — the same not-found-vs-forbidden
  discipline the rest of the app uses for existence oracles. No
  `require_permission` OR-gate with more than the two training alternatives
  to enumerate, and both are already `training.manage`-equivalent in
  sensitivity.
- **3. Tenant isolation (XC-1/XC-3).** Every by-id read filters
  `organization_id` directly: `ShiftEvaluationService.get_shift`,
  `.get` (the evaluation), `ShiftEvaluationTemplateService.get_template`
  all take `organization_id` as a required parameter and filter on it in the
  `select()`, never a bare id lookup. `_find_requirement` (used by `form()`
  and `save()`) resolves the member/scope pair only from
  `requirements()`'s own org-scoped crew query — a path/body `member_id` that
  is not actually on the shift's crew raises `LookupError`
  (`test_a_member_nobody_asked_about_is_refused`), so it cannot be used to
  create or address an evaluation for an arbitrary user id. **XC-1:**
  `TrainingProgramService._validate_evaluation_template` (added this window,
  reviewed above as part of the training.py diff) refuses a
  `shift_evaluation_template_id` that is not `is_in_org` before it is stored
  on a program, on both create and update, and the template service's own
  `update_settings` does the equivalent in-org check before storing a general
  form id. `sync_credit`'s `RequirementProgress`/`TrainingRequirement`/
  `ProgramEnrollment`/`ProgramRequirement` join is filtered on
  `ProgramEnrollment.organization_id == str(organization_id)` **and**
  `ProgramEnrollment.user_id == evaluation.member_id` together — not a bare
  by-id join. Guarded directly by
  `test_shift_evaluations.py::test_another_departments_shift_is_not_found`,
  `test_another_departments_evaluation_is_not_found`, and (template side)
  `test_shift_evaluation_templates.py::test_another_department_cannot_reach_a_template`,
  `test_another_departments_template_is_refused`,
  `test_another_departments_template_is_refused_on_create`.
- **4. Injection & untrusted output.** No raw SQL, no `.like()`/`.ilike()`, no
  CSV export, no upload, no outbound URL. `ShiftEvaluationSave`'s header
  values, statistics and per-item responses are all re-validated server-side
  against the **snapshot the evaluation was actually filled out on**
  (`_settle_answers`), not the live template — a rating off the form's scale,
  a choice not among the header field's options, or a stray key the form does
  not ask for all raise or are silently dropped
  (`test_answers_the_form_does_not_ask_are_not_stored`,
  `test_a_rating_off_the_scale_is_refused`,
  `test_a_choice_must_be_one_of_its_options`). Every list/string length on the
  write side is bounded in the schema (`MAX_SCALE_LEVELS`, `MAX_SECTIONS`,
  `MAX_ITEMS_TOTAL` = 150, `MAX_COMMENT_LENGTH` = 2000, `MAX_STATISTIC_VALUE`
  = 1000, etc.) — a department cannot store an unbounded JSON blob through
  either the template editor or the evaluation form.
- **5. Data exposure.** Ratings and comments can name patients ("68 y/o
  syncope" is the module docstring's own example), so `responses` and
  `closing_comments` are `EncryptedJSON`/`EncryptedText` at rest
  (`models/shift_evaluation.py:245-250`) — confirmed by reading the column
  types directly, not the comment. The computed `average_rating`/
  `rated_count`/`low_rating_count` are plain columns, deliberately: they let
  statistics be read without decrypting every row, and they carry no patient
  detail. `visible_to_member` gates whether the evaluated member may see
  their own evaluation at all (immediately, or once the shift's report is
  approved, mirroring the shift report's own visibility rule) — a draft is
  never visible (`test_a_draft_is_never_seen`); `/training/shift-evaluations/`
  is already listed in `UNCACHEABLE_PREFIXES`
  (`frontend/src/utils/apiCache.ts:60`, with its own comment citing "a
  member's ratings and the officer's comments on them"). Every
  `HTTPException` in both endpoint files raises a fixed, static `detail`
  string or passes a `ValueError`/`LookupError` message through
  `safe_error_detail()` — no interpolated exception text, SQL, or path.
- **6. Abuse resistance.** Not public; every route requires authentication,
  and the two write paths additionally require being the shift's officer or
  `training.manage`. `save()`'s `IntegrityError` handler
  (`shift_evaluation_service.py:767-780`) is the Pitfall #36 shape done
  correctly: the unique constraint on `(shift_id, member_id, scope_key)`
  catches two officers racing to create the same evaluation, and the handler
  rolls back and re-applies the save to whichever row won rather than
  raising or duplicating — guarded by
  `test_saving_twice_keeps_one_evaluation`. `sync_credit` keys every ledger
  row on `(source_type=SHIFT_EVALUATION, source_id=evaluation.id)`, so
  re-running it (on every save, and from `sync_credit_for_shift_member`/
  `sync_credit_for_organization` after an unrelated report-review or
  settings change) restates rather than re-adds credit — guarded by
  `test_saving_again_does_not_count_twice`,
  `test_an_edit_restates_the_totals`, `test_an_edit_to_zero_takes_the_credit_back`.
  No unbounded list endpoint: `list_for_member`/`averages_by_form` are
  per-member, not org-wide, and `requirements()`'s crew/enrollment/template
  queries are all scoped to one shift's own (small) crew.
- **7. Schema & migration integrity.** All three migrations
  (`3d0b6b6be048`, `5781476f2012`, `e059227da2c0`) are `create_all`-tolerant
  (`_has_table`/`_column` checks before every `op.create_table`/
  `op.add_column`/`op.create_foreign_key`, Pitfall #26) and read in full.
  Every `ondelete="SET NULL"` column (`shift_evaluations.shift_id`/
  `.evaluator_id`/`.template_id`, `shift_evaluation_templates.created_by`/
  `.updated_by`, `training_programs.shift_evaluation_template_id`,
  `training_module_configs.general_shift_evaluation_template_id`) is
  `nullable=True` (Pitfall #2), confirmed column-by-column against the
  model, not assumed. `e059227da2c0`'s native-ENUM widen reads the live
  column's nullability/default before rewriting it (matching `6cf89b44dc08`'s
  established pattern) and its downgrade re-maps the three new requirement
  types to `checklist` before narrowing the ENUM back, so no row is left
  holding a value the narrowed type cannot represent. No JSON-column
  shallow-copy mutation: `update_template` builds fresh values for every JSON
  column from `body.column_values()` rather than mutating
  `template.scale`/`.sections` in place (Pitfall #12); `ShiftEvaluationSave`
  settles to one canonical shape (Pitfall #20) via `_settle_answers`, and the
  model docstring calls this out directly. `validate_migrations.py --strict`
  (below) confirms a single head with this window's three revisions chained
  correctly after the merge migration `f2c8d41a7e63` resolved the fork noted
  in its own filename.

**0 fixed, 0 new findings** on this surface — a first-principles review found
nothing to flag. Test coverage is unusually direct for the properties that
matter here: `test_nobody_evaluates_themselves`,
`test_a_member_nobody_asked_about_is_refused`, four separate
`test_another_departments_*`/`test_another_department_*` cross-tenant guards,
and `test_saving_twice_keeps_one_evaluation`/`test_saving_again_does_not_count_twice`
for the two race conditions a less careful implementation of this exact
feature shape would have been vulnerable to.

### Commits reviewed (training's originally-declared files)

Baseline `91b4048a6` (pass 12's commit, landed directly on `main` — this
feature's pass 12 PR had no separate merge commit to cite). Of 265 non-merge
commits repo-wide in the window (`git log --oneline 91b4048a6..HEAD`), 7
touch the originally-declared backend/frontend files with a real diff
(filtered from a longer `git log --name-only` list that also matched several
unrelated merge commits bringing `main` into feature branches):

- **`d4e4cabea`** (Credit program requirements from shift evaluations) —
  the backend half of the Shift Evaluations feature's landing inside
  `training.py`/`training_programs.py`/`models/training.py`/
  `schemas/training_program.py`/`services/training_program_service.py`/
  `services/training_compliance.py`: three new `RequirementType` values
  (`EVALUATED_SHIFTS`/`TRANSPORTS`/`REFUSALS`), two new numeric target
  columns, one new boolean flag, `TrainingProgram.shift_evaluation_template_id`
  (XC-1-validated by the new `_validate_evaluation_template`, reviewed
  above), and a new progress-credit source
  (`ProgressCreditSource.SHIFT_EVALUATION`). `update_requirement`'s mutable
  field set gains `required_transports`/`required_refusals`
  (`training_program_service.py:1033-1036`) so an update can actually change
  them. The one behavioral guard worth calling out directly:
  `mark_requirement_complete` (training's manual "mark done" path) now
  explicitly refuses an `EVALUATED_SHIFTS`/`TRANSPORTS`/`REFUSALS`
  requirement with "That requirement is credited by shift evaluations, not
  by training records" (`training_program_service.py:4656-4663`) — read in
  full, this closes off the obvious alternate route (an officer marking the
  requirement complete by hand) from ever bypassing the evaluation-sourced
  credit the rest of this pass verifies, rather than leaving it as an
  unguarded side door.
- **`c4c32153e`** (Offer the shift-evaluation requirement types in the
  requirement editors) — `RequirementModal.tsx`/`EvaluationRequirementFields.tsx`
  (new) add the three types to the admin editor's dropdown and the new
  shared numeric-target fields. Pure form UI: the numeric fields use
  `|| undefined` to coerce an empty box (Pitfall #1), the submit payload
  zeroes out the field for whichever type is not currently selected (so
  switching a requirement away from `transports` clears
  `required_transports` rather than leaving a stale target behind, the same
  discipline `required_call_types` already used), and client-side validation
  before submit mirrors (does not replace) the service's own target
  requirement. No new API call, no new permission.
- **`83b208201`** (Find a member's tier by membership status; let the junior
  chip match) — `training_compliance.py::_find_matching_profile` matched a
  compliance profile's `membership_types` against
  `member.membership_type` alone, which has no word for a junior member (the
  legacy column derives junior members to `"probationary"`). A profile's
  "junior" chip therefore never matched any junior member, silently grading
  them against whatever profile `role_ids`/no-filter fell through to instead.
  Fixed (in this commit, not by this pass) by also checking
  `canonical_member_status(member.member_status) == MemberStatus.JUNIOR`
  and widening the match to a set. Read in full: this is a grading-accuracy
  fix with no new query shape, no permission change, and no tenancy
  implication — both `member` and `profile` are already the caller's own
  org's rows by the time this function runs (`_find_matching_profile` is a
  pure in-memory match over already-fetched objects). Not a security finding,
  but worth recording per the "a screen reports what the backend decided"
  discipline (Pitfall #29) in case a later pass is tempted to re-derive this
  match independently elsewhere: it belongs here, in the one function every
  compliance reader already calls.
- **`7ed3f1a6f`** (roster members see their own cohort's class schedule) —
  touches `modules/training`-adjacent cohort pages, not the four
  backend files in this feature's core scope; the permission/tenancy
  substance of cohort access belongs to Feature 18 (Training extended, which
  owns `course_cohorts.py`), not re-derived here.
- **`2783073d9`/`523b1a0ea`** (Add shift evaluation templates/screen,
  backend/frontend) and **`96d2c47ee`** (the apparatus-label refactor EC-14
  pass 14 already reviewed for its touch inside `shift_completion_service.py`)
  — the commits that introduced the Shift Evaluations surface itself,
  reviewed first-principles above rather than as an incremental diff (there
  being no prior pass's baseline for this surface).
- A `training_service.py` diff (10 lines) replaces an inline
  `membership_type`-keyed tier lookup with the shared
  `MembershipTierService.tier_for_member(tiers, member)` — the same
  junior/status-aware resolution `83b208201` gives `training_compliance.py`,
  applied to the one other call site in this feature's scope that was still
  doing it by hand. `MembershipTierService` itself is a shared utility
  reviewed under Feature 07 (Users & organizations); this is a pure
  call-site substitution with no new query and no behavior change beyond the
  bug `83b208201` also fixes.

### Re-verified standing items

- **TR7-1 — unchanged, confirmed by the commit list above not touching
  `enroll_member_in_program`.** `git diff 91b4048a6..HEAD --
services/training_program_service.py | grep enroll_member_in_program`
  returns nothing. Both remaining defects (the unlocked read-then-write
  race on "existing active enrollment," and the function's incompleteness —
  no `RequirementProgress`/phase/recert creation) are open exactly as pass 12
  left them. **Disposition unchanged: OPEN, FLAGGED, not fixed here** — the
  owner-decision reasoning pass 7/12 gave still applies.
- TR-4's `year`-default semantics (owner-decision, acknowledged) — unchanged.
- The certification-name-match cutoff (owner decision, 2026-10-05) —
  unchanged; no commit in this window touches `training_course_names.py`.

### Verified good ✅ (pass 13 additions)

- **The Shift Evaluations surface holds up under a full first-principles
  review** — see the seven-dimension review above. No self-evaluation path,
  no cross-tenant by-id read, PHI-adjacent fields encrypted at rest, every
  JSON write settled to one canonical shape, every migration
  `create_all`-tolerant with correct `SET NULL`/`nullable` pairing.
- **The credit ledger is idempotent in both directions** (restates on an
  edit, zeroes out and revokes on a withdrawn rating) and is keyed so
  re-running it from three different call sites
  (`save`, `sync_credit_for_shift_member`, `sync_credit_for_organization`)
  never double-counts.
- **`mark_requirement_complete` correctly refuses the three new requirement
  types** rather than leaving the manual completion path as an unguarded
  bypass of evaluation-sourced credit.
- **The junior-member compliance-matching fix is a pure grading-accuracy
  correction** with no tenancy or exposure implication.

## Schema & migration notes (pass 13)

Three migrations this window, all reviewed above for the first time:
`3d0b6b6be048` (shift evaluation templates + the two FK columns),
`5781476f2012` (shift evaluations — a new table, no existing row to
settle), `e059227da2c0` (the three new requirement types + two target
columns + one boolean flag on `training_requirements`, plus the new
`shift_evaluation` credit source on `requirement_progress_credits`). All
three are `create_all`-tolerant and were merged cleanly past a since-resolved
three-way fork (`f2c8d41a7e63`). No fix needed.

## Guard tests added (pass 13)

None new from this pass — the Shift Evaluations feature's own commits
already shipped `test_shift_evaluations.py`, `test_shift_evaluation_credit.py`,
`test_shift_evaluation_templates.py`,
`test_shift_evaluation_template_schema.py` and
`test_shift_evaluation_requirement_schema.py` (74 test methods total,
enumerated above), which this pass verifies exercise the properties a
first-principles review would otherwise have had to ask for by hand.

## Completion gate (pass 13)

| Check                                                                                | Result                                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1)                                                | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/` (26.10.1)                                       | ✅ clean, 2833 files unchanged                    |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                    | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                                    | ✅ single head `38e0f552242d`, 696 revisions      |
| `python3.13 scripts/check_route_permissions.py --strict` (run from repo root)        | ✅ 289 routes, 0 errors, 0 warnings               |
| `python3.13 scripts/generate_schema_docs.py --check`                                 | ✅ up to date                                     |
| `pytest tests/ -q -k "training or compliance or knowledge_test or shift_evaluation"` | ✅ 2565 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck`                                                                  | ✅ 0 errors                                       |
| `npm run lint` (`--max-warnings 10`)                                                 | ✅ 0 errors, 0 warnings                           |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended).

---

## Pass 12 (2026-10-29) — 0 fixed, 0 new findings; scope gap closed (knowledge-tests given first full pass), TR7-1 corrected (one of its two defects already fixed, unnoticed by pass 11), real delta (6 of 210 commits)

**Watchdog pickup.** PR #3841 (Feature 16, Events & requests, pass 12) had
already merged (`63ecd45c`). No open PR's head branch starts with
`claude/security-review-` (`list_pull_requests`/`search_pull_requests`,
state=open, 0 results — the one open PR, #3839, is unrelated layout work on
branch `ccr-ba1682dc-g25b70`). Rotation row 17 (Training core) was confirmed
the next `⬜` by reading the rotation table directly on a freshly fetched
`main`.

### Scope correction: the knowledge-tests surface is now this feature's, reviewed for the first time

`docs/KNOWN_LIMITATIONS.md`'s "Training — Online Knowledge Tests Have No
Owning Feature In The Security Rotation" entry (filed 2026-10-06 by SKT-19
pass 7) flagged that `app/api/v1/endpoints/knowledge_tests.py`,
`app/models/knowledge_test.py` and `app/schemas/knowledge_test.py` (merged
2026-10-06, before either Training feature's pass 7 merged) were named in no
feature's declared scope and asked that Feature 17 add them and give them a
first full pass before this feature's next turn. This pass does that. The
three files are added to the header above; `services/knowledge_test_service.py`
does not exist — the grading/credit logic lives in the endpoint module
itself, confirmed by `grep -rln "knowledge_test\|KnowledgeTest"
backend/app/services/` finding no such file.

**Full review against all seven checklist dimensions, read in full (1,153 +
214 + 219 lines):**

- **1. Authentication coverage.** 13 routes, enumerated by `grep -c
'^@router\.'` (matches `grep -n "^@router\."` listing every decorator) —
  every one carries `Depends(get_current_user)` or
  `Depends(require_permission("training.manage"))`, confirmed by reading each
  signature (table below). Mounted at `/training/knowledge-tests` behind the
  same `module_gate("training", "Training")` every other training route sits
  behind (`api/v1/api.py:201-207`).
- **2. Authorization & role fit.** Every write to the question bank (create,
  update, delete a test; add/replace/delete a question) is `training.manage`
  — correctly matched to sensitivity, since the bank carries
  `correct_option_ids`. Self-scoped routes: `save_answers`/`submit_attempt`
  are `owner_only=True` in `_load_attempt` — an officer cannot submit or edit
  answers for a member's attempt, only read it; `list_attempts` narrows to
  the caller's own `user_id` unless `_is_officer`. No `require_permission`
  OR-gate (single permission string throughout, nothing to enumerate
  alternatives on).
- **3. Tenant isolation (XC-1/XC-3).** Every query filters
  `organization_id` or resolves through an org-scoped parent:
  `_get_test`/`_requirement`/`_load_attempt` all filter
  `== str(user.organization_id)` directly; `_get_question` additionally
  scopes to the already-org-resolved `test.id`; `_test_responses`'s
  requirement-name batch load filters
  `TrainingRequirement.organization_id == str(user.organization_id)`.
  `_validate_requirement` is XC-1 by name in its own docstring comment — a
  requirement linked to a test must belong to the caller's org **and** be
  `RequirementType.KNOWLEDGE_TEST`, closing the "a quiz satisfies an hours
  requirement" gap a bare existence check would leave open. No eager-loaded
  join pulls another org's row (no `selectinload`/`joinedload` anywhere in
  the file).
- **4. Injection & untrusted output.** No raw SQL, no `.like()`/`.ilike()`,
  no CSV export, no upload, no outbound URL. `AnswersUpdate._bounded`
  rejects malformed answer shapes (oversized ids, too many picks) before
  `save_answers` ever reaches `questions`; `save_answers` itself re-validates
  every submitted `(question_id, option_id)` pair against the frozen
  `questions_snapshot`, not the live bank, so an edited/deleted question
  cannot be answered retroactively and a client cannot submit an answer for
  a question it was never given.
- **5. Data exposure — this is the surface's central design goal, verified
  directly rather than taken on the docstring's word.** Traced every path
  that can reach a `correct_option_ids`:
  - `QuestionDelivered` (sent while an attempt is open) has no field that
    could carry one — confirmed by reading the schema, not the claim.
  - `_attempt_response` builds `review` (which does carry
    `correct_option_ids`) only `if submitted and (attempt.show_correct_answers
or _is_officer(viewer))` — read literally: before submission, `review` is
    always `None` regardless of role, so even an officer sees only the
    delivered questions on an open attempt (`questions=delivered`), not the
    bank's answers early. The question bank's own answers (`QuestionAdmin`,
    via `_detail`) are reachable only from `get_knowledge_test`/
    `create_knowledge_test`/`update_knowledge_test`/`add_question`/
    `replace_question`/`delete_question`, all `training.manage`-gated or
    (for the GET) explicitly `if _is_officer(current_user)`-branched.
  - Guarded by `tests/test_knowledge_tests.py::TestSitting::
test_answers_are_never_delivered_before_submission` (existing, re-read: it
    asserts the live property, not a mock).
  - `/training/knowledge-tests` is already in `UNCACHEABLE_PREFIXES`
    (`frontend/src/utils/apiCache.ts:83`, with its own comment citing both
    the answer keys and members' scores) — this predates the pass, not a
    gap found here.
  - `safe_error_detail()` is not used directly in this file, but every
    `HTTPException` here raises a fixed, static `detail` string (no
    interpolated exception text, no SQL, no path) — confirmed by reading
    every `raise HTTPException` call site; there is nothing for
    `safe_error_detail` to sanitize.
- **6. Abuse resistance.** `list_knowledge_tests`/`list_attempts` are capped
  at `LIST_MAX = 200`; `add_question` caps a bank at `MAX_QUESTIONS_PER_TEST
= 500`. The attempt cap (`_assert_attempts_remaining`) takes
  `lock_attempt_capacity` (the same requirement-row lock
  `skills_testing_service` uses) **before** counting spent attempts, closing
  the read-then-write race Pitfall #27 names — the lock is acquired, then the
  count is read inside the same locked transaction, then (on `start_attempt`)
  the new attempt is inserted, so two concurrent "start attempt" calls at the
  cap serialize rather than both squeezing through. `start_attempt` itself
  locks the test row (`for_update=True`) and the member's own open-attempt
  row before deciding whether to resume or start fresh, so a double-click
  cannot create two `IN_PROGRESS` attempts for the same member and test.
  `_load_attempt` locks the attempt row for every one of
  `get_attempt`/`save_answers`/`submit_attempt`, so a client racing its own
  submit against its own late answer-save serializes rather than losing a
  write.
- **7. Schema & migration integrity.** Migration `7c2e9a41b6d3` (2026-10-05,
  already in the repo, now reviewed for the first time under this feature):
  three new tables, each `create_all`-guarded with `_has_table()` before
  `op.create_table()` (Pitfall #26), both `requirement_id` columns
  (`knowledge_tests`, `knowledge_test_attempts`) are `ondelete="SET NULL"`
  **and** `nullable=True` (Pitfall #2), `downgrade()` drops all three with
  `DROP TABLE IF EXISTS` (idempotent). Matches the current models exactly —
  confirmed column-by-column, not assumed. No JSON-column shallow-copy
  mutation anywhere in the endpoint file (the JSON columns —
  `options`/`correct_option_ids`/`questions_snapshot`/`answers` — are always
  replaced with a freshly-built value, never read-mutate-reassigned in
  place). `update_knowledge_test` uses `apply_updates(..., skip={"id",
"organization_id", "created_by"})`, so an explicit `null` on an optional
  field clears it and a protected column cannot be overwritten — the correct
  pattern per Pitfall #1's update-path rule.

**One gap found in how this surface has been tested, not in the surface
itself: it was invisible to every prior pass's own completion-gate command.**
Every training-core pass's scoped test run has been `pytest tests/ -k
"training or compliance[...]"`. `tests/test_knowledge_tests.py` (14 tests,
`pytest.mark.integration`, exercises the live property above against a real
database) and `tests/test_training_knowledge_test_score.py` (4 tests, DB-mocked)
do not match that `-k` expression — confirmed by `pytest tests/
test_knowledge_tests.py -k "training or compliance" --collect-only -q`, which
deselects all 14. Every prior pass that reported "training or compliance"
green was, correctly, never running this surface's own guard tests — not a
false report, since the surface was out of scope until this pass, but a trap
for whoever widens the scope next without widening the `-k` filter too. This
pass's own completion gate below uses `-k "training or compliance or
knowledge_test"`, and that filter should be the one future training-core
passes copy.

### Commits reviewed (training's three original files)

Baseline `5d7fdf96` (PR #3754's merge, pass 11). Of 210 non-merge commits
repo-wide in the window, 6 touch the three originally-declared files (none
touch `knowledge_tests.py`/`knowledge_test.py`/`schemas/knowledge_test.py`,
which is why that surface needed its own first-principles review above
rather than a diff against a prior pass):

- **`4e6c1c81`** (member-class filter) — `GET /training/compliance-matrix`'s
  `MemberComplianceRow` gains an additive `member_class` field computed by
  the existing, shared `effective_member_class()` (`app/utils/membership.py`
  — not new logic, confirmed by reading its one other call site). No new
  query, no permission change (`get_compliance_matrix` is still
  `training.manage`-gated, confirmed at its signature), no new by-id surface.
  A pure response-field addition.
- **`4dde59aa`, `b48d63f2`, `327849d0`/`3ab6886d`** (repo-wide
  encryption-at-rest sweep) — `models/training.py`'s
  `TrainingWaiver.reason` and `ExternalUserMapping.external_email` move to
  `EncryptedText`; `XAPIStatement.actor_email` does too, and its now-useless
  `idx_xapi_actor` index is dropped. Confirmed by `grep -rn "actor_email"
backend/app/` that nothing filters/compares `XAPIStatement.actor_email`
  directly (the one live use, `training_enhancement_service.py:963`, matches
  an xAPI actor's email against `User.email_hash` via
  `email_fingerprints()`, not against this column) — so the dropped index
  introduces no broken search, and this feature's slice of the repo-wide
  migration needs no independent re-derivation beyond that check.
- **`1ff282b9`** (template-routed emails) — touches `training.py` only
  incidentally (cert-expiry email wording moved to render through
  `EmailTemplateService`); re-read the cert-alert sender's call site and
  confirmed it is still gated the same way and still escapes through the
  renderer — no tenancy or auth change in scope here, the substantive review
  of this cross-cutting change belongs to whichever feature owns
  `email_service.py`/`cert_alert_service.py`'s templates end to end.

### Route inventory — `knowledge_tests.py` (new to this feature's table)

| Method | Path                                 | Auth dependency                         | Permission             | Org-scoped                                                              | Notes                                                                     |
| ------ | ------------------------------------ | --------------------------------------- | ---------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| GET    | `/attempts/{attempt_id}`             | `get_current_user`                      | none (self or officer) | `_load_attempt` filters org                                             | owner or `training.manage`                                                |
| PUT    | `/attempts/{attempt_id}/answers`     | `get_current_user`                      | none (self only)       | `_load_attempt` filters org, `owner_only=True`                          | member only, refused once submitted/expired                               |
| POST   | `/attempts/{attempt_id}/submit`      | `get_current_user`                      | none (self only)       | `_load_attempt` filters org, `owner_only=True`                          | member only, idempotent                                                   |
| GET    | `` (list tests)                      | `get_current_user`                      | none (role-branched)   | `KnowledgeTest.organization_id` filter                                  | officer sees all statuses, member sees published only                     |
| POST   | `` (create test)                     | `require_permission("training.manage")` | `training.manage`      | stamped from `current_user.organization_id`                             | draft only                                                                |
| GET    | `/{test_id}`                         | `get_current_user`                      | none (role-branched)   | `_get_test` filters org                                                 | member sees published only (404 otherwise), no questions                  |
| PATCH  | `/{test_id}`                         | `require_permission("training.manage")` | `training.manage`      | `_get_test(..., for_update=True)`                                       | `apply_updates`; publish re-checks `_assert_publishable`                  |
| DELETE | `/{test_id}`                         | `require_permission("training.manage")` | `training.manage`      | `_get_test(..., for_update=True)`                                       | 409 if any attempt exists                                                 |
| POST   | `/{test_id}/questions`               | `require_permission("training.manage")` | `training.manage`      | via locked, org-resolved `test`                                         | caps bank at 500                                                          |
| PUT    | `/{test_id}/questions/{question_id}` | `require_permission("training.manage")` | `training.manage`      | `_get_question` scoped to org-resolved `test.id`/`organization_id`      | attempts in progress keep their snapshot                                  |
| DELETE | `/{test_id}/questions/{question_id}` | `require_permission("training.manage")` | `training.manage`      | as above                                                                | attempts in progress keep their snapshot                                  |
| POST   | `/{test_id}/attempts`                | `get_current_user`                      | none (any member)      | `_get_test(..., for_update=True)`                                       | published only; resumes an open, unexpired attempt instead of duplicating |
| GET    | `/{test_id}/attempts`                | `get_current_user`                      | none (role-branched)   | `_get_test` filters org + `KnowledgeTestAttempt.organization_id` filter | officer sees all, member sees own                                         |

### Re-verified standing items

- **TR7-1 — correction: one of its two defects is already fixed, and pass
  11 reviewed the fixing commit without noticing.** Re-read
  `enroll_member_in_program` (`training.py:2368-2480`) in full rather than
  trusting "zero diff" from either this pass's own 6-commit list or pass
  11's. It is unchanged **in this pass's window** (not among the 6 commits
  above), but it is **not** unchanged from pass 8's original citation: it now
  contains a prerequisite-enforcement block (`training.py:2403-2423`) that
  pass 8/9/10/11 all described as missing. Traced this to commit `94e3d2e0`
  ("Close the remaining pipeline gaps: empty required sets, inactive due
  dates, prerequisite checks on auto and legacy enrollment", 2026-10-23) —
  which pass 11's own "Commits reviewed" list **names** (grouped with
  `e411a100` under "inactive-aware completion") and reviews for its
  pipeline/phase-completion effects, but never mentions that the same commit
  also added `missing_prerequisites()`/`prerequisite_refusal()` to this exact
  function, and its message says so explicitly: "The legacy POST
  /training/enrollments now refuses a missing prerequisite with the same
  message as the other manual paths." Pass 11's "TR7-1 — still OPEN/FLAGGED,
  unchanged" verdict and its supporting claim ("neither function appears
  among the 9 in-scope commits above") are both wrong for the prerequisite
  half of the finding — `94e3d2e0` **is** among its 9 commits, and the fix is
  real and already live. **The other two defects TR7-1 named are confirmed
  still open by direct re-read of the current function:**
  - _The race:_ "Check for existing active enrollment" (`:2426-2436`) is
    still a plain `select()` with no `.with_for_update()`, checked, then
    `db.add(enrollment); await db.commit()` (`:2449-2450`) — no lock, and
    `ProgramEnrollment` still carries no unique constraint on
    `(user_id, program_id, status)` (confirmed: no `__table_args__`/`Index`/
    `UniqueConstraint` in its class body). Two concurrent calls still produce
    two ACTIVE rows.
  - _The incompleteness:_ the function still ends at `return {...}` with no
    `RequirementProgress` creation, no phase assignment, no recert deadline,
    no notification — confirmed by reading to the function's end
    (`:2473-2480`); `TrainingProgramService.enroll_member`
    (`training_program_service.py`, confirmed byte-identical to pass 11 by
    the 6-commit list above not naming it) remains the only path that does
    any of that.

  **Disposition unchanged: OPEN, FLAGGED, not fixed here.** The reasoning
  pass 7 gave for reserving the choice to the owner — delegate vs. add a bare
  lock vs. remove the route, each with different response-shape/audit-event/
  behavioral consequences — still applies to the two remaining defects, and
  closing one third of the finding does not change that calculus for the
  other two. `docs/KNOWN_LIMITATIONS.md`'s entry is corrected below to stop
  describing the prerequisite gap as open.

- TR-4's `year`-default semantics (owner-decision, acknowledged) — unchanged.
- `training_requirement_removal.py`'s reference-count list already includes
  `KnowledgeTest.requirement_id`/`KnowledgeTestAttempt.requirement_id`
  (confirmed at `training_requirement_removal.py:43-44`) — this was added
  when the knowledge-tests feature first merged, predating this pass, and is
  consistent with the already-reviewed `LocationService.remove_location`
  reasoning pass 10 verified for the rest of that list.

### Verified good ✅ (pass 12 additions)

- **Knowledge-tests' answer secrecy holds under direct trace, not just the
  module's own docstring claim** — see Data exposure above; no path, officer
  or member, reaches `correct_option_ids` before an attempt is submitted.
- **The attempt cap and the start-attempt dedup both lock before they read**,
  closing the Pitfall #27 shape in both directions (capacity check, and
  duplicate-open-attempt prevention).
- **The knowledge-tests migration is `create_all`-tolerant, both `SET NULL`
  columns are nullable, and the downgrade is idempotent** — read directly,
  not assumed from its docstring.
- **No new unbounded query, no CSV export, no `.like()`/`.ilike()` usage, no
  JSON-column shallow-copy mutation, no route missing an auth dependency** in
  `knowledge_tests.py`.
- **`member_class`'s addition to the compliance matrix is a pure, additive
  response field** with no new query shape and no permission change.
- **The repo-wide encryption sweep's slice of `models/training.py` introduces
  no broken search** — the one live reader of `XAPIStatement.actor_email`
  matches through `User.email_hash`, never through the column the index was
  dropped from.

## Schema & migration notes (pass 12)

No new migration in this window. Migration `7c2e9a41b6d3`
(`knowledge_tests`/`knowledge_test_questions`/`knowledge_test_attempts`,
2026-10-05) is reviewed above for the first time as part of closing the
scope gap — clean, no fix needed.

## Guard tests added (pass 12)

None new. No fixable finding this pass; the existing
`tests/test_knowledge_tests.py` and `tests/test_training_knowledge_test_score.py`
already guard every property this pass verified, and are now correctly
exercised by the completion gate's widened `-k` filter (see below) rather
than silently skipped.

## Completion gate (pass 12)

| Check                                                                               | Result                                            |
| ----------------------------------------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (pinned 7.4.1)                                        | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/` (pinned 26.10.1, via `/usr/local/bin/black`)   | ✅ clean (2743 files unchanged)                   |
| `isort --check-only app/ tests/ alembic/` (pinned 9.0.2)                            | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                                   | ✅ single head `f90b1124e6f4`, 678 revisions      |
| `python3 scripts/check_route_permissions.py --strict`                               | ✅ 280 routes, 0 errors, 0 warnings               |
| `python3 scripts/generate_schema_docs.py --check`                                   | ✅ up to date                                     |
| `pytest tests/ -q -k "training or compliance or knowledge_test"` (via `python3.13`) | ✅ 2428 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck`                                                                 | ✅ 0 errors                                       |
| `npm run lint`                                                                      | ✅ clean (`--max-warnings 10`, exit 0)            |

**Environment note, not a code finding:** this sandbox's `frontend/node_modules`
did not exist at the start of this pass (fresh worktree, no prior `npm ci`).
`npm run typecheck` failed with 33 `TS2307: Cannot find module
'react-hot-toast'` errors across unrelated files (scheduling and training
pages) before a plain `npm ci` from the repo root (no lockfile change —
`git status` on `package-lock.json` clean before and after) populated
`node_modules`; both `npm run typecheck` and `npm run lint` then passed
clean, matching pass 8's same note for the same underlying cause (an
uninitialized sandbox, not the code).

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended).

---

## Pass 11 (2026-10-26) — 0 fixed, 0 new findings; real delta (9 of 210 commits), TR7-1 re-confirmed unchanged

**Watchdog pickup.** PR #3748 (Feature 16, Events & requests, pass 11) had
already merged (`e8e0e075`). No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results), and the
dedicated loop session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not
reachable (`ListAgents`). Rotation row 17 (Training core) was confirmed the
next `⬜` by reading the rotation table directly on a freshly fetched `main`.

### Scope

Baseline `0676a090` (pass 10's own landing commit — training-core has no
merge-PR commit on `main`, it was squash-landed). Of 210 non-merge commits
repo-wide in the window, 9 touch this feature's declared files, all read in
full via `git show`. **Scope correction found and fixed while reviewing:**
this pass's own first diff pass used a file list copied from the backend
header above (endpoints + services only) and missed
`backend/app/models/training.py` and `backend/app/schemas/training_program.py`
— both squarely training-core's own models/schemas (`ProgramEnrollment`,
`TrainingProgram`, `TrainingProgramUpdate`), not the misleadingly-named
shared files pass 3 found at the same two paths. Re-ran the diff with both
added, which is what raised the count from 7 to 9 and surfaced the two
commits below. The backend header at the top of this file now includes
both.

### Commits reviewed

- **`e1f24b83`** (new action) — `POST /training/programs/enrollments/{id}/
complete`, `training.manage`-gated, completes an ACTIVE/ON_HOLD enrollment
  by hand with a required reason. Resolved through an org-scoped join
  (`ProgramEnrollment` ⋈ `TrainingProgram.organization_id ==
organization_id`) under `with_for_update`, then claimed by the same
  compare-and-set `_claim_completion` automatic completion already used
  (Pitfall #27) — two officers, or an officer and the rollup, cannot
  double-complete. Audited with the reason and the unmet-required count.
- **`57624c9c`** (completion reason) — new nullable
  `program_enrollments.completion_reason` column
  (`a0195b397bf3_program_enrollment_completion_reason.py`: idempotent,
  skips a missing table or existing column, `create_all`-tolerant per
  Pitfall #26, `down_revision` chains to pass 10's own merge revision,
  `downgrade()` drops the column). Written by the same conditional UPDATE
  that claims the completion (no separate write, no lost-race mislabel);
  cleared on every exit from COMPLETED (reopen, reset, recert reset,
  withdrawal). **Masked for members**: `_member_enrollment()` nulls it on
  `/enrollments/me` and the member-facing progress read
  (`can_view_officer_training_data`/`can_view_officer_data` gate,
  confirmed at both call sites) — it is an officer's note, not a message to
  the member. Confirmed every other route returning
  `ProgramEnrollmentResponse` unmasked (`enroll_member_in_program`,
  `advance_enrollment_phase`, `reset_enrollment_progress`,
  `reopen_enrollment`, `complete_enrollment`) is itself `training.manage`-
  gated, so no leak through those; `withdraw_enrollment` is the one
  pre-existing, already-reviewed member-scoped exception (pass 3's route
  inventory) and carries zero diff this window.
- **`e411a100`, `94e3d2e0`** (inactive-aware completion) — a deactivated
  requirement no longer counts toward pipeline/phase completion
  (`get_required_requirement_ids` now joins `TrainingRequirement.active.
is_(True)`; `link_counts_toward_completion` mirrors it for callers
  holding the links already), a deactivated prerequisite pipeline no
  longer blocks enrollment (`_counts_as_prerequisite`), and a phase/program
  whose required items are all inactive is correctly treated as **not**
  complete rather than vacuously passing (Pitfall #29 — `_has_required_links`
  distinguishes "nothing required" from "everything required is inactive").
  Deactivating a program from its edit form now withdraws in-progress
  enrollments the same way deleting it does (`_withdraw_in_progress_enrollments`,
  a refactor of the existing delete-path code, not new behavior there).
  `recalculate_enrollments_for_requirement` (new) re-rolls affected
  enrollments on an active-flag change, scoped by
  `TrainingProgram.organization_id == organization_id` in its own join —
  org-scoping confirmed by reading the query, not assumed. The new officer-
  notification email (`notify_officers_enrollment_skipped`, sent when
  probationary auto-enrollment skips a pipeline for a missing prerequisite)
  `html.escape`s every interpolated string before building the HTML body
  and collapses the subject line's whitespace (header-injection guard);
  recipients come through the already-reviewed `training_officers`/
  `recipients_for` resolver (Pitfall #18 — email, not SMS, for an
  operational notice); never raises, so a mail failure cannot undo the
  conversion it is reporting on.
- **`a1f8b83d`** (float-drift fix) — `meets_required_hours()` (new,
  `app/utils/hours.py`) replaces every raw `total_hours >= required`/
  `completed_value >= required_value` hours comparison in
  `training_compliance.py`/`training_service.py` with a tolerance of one
  part in a million of the target — correctness only (a `FLOAT` column's
  `SUM()` drift), no new query shape, no scoping change.
- **`f7e86b3e`** (credit-reversal fix) — `revoke_requirement_credit`'s phase
  restore now checks the recorded `phase_before_id` still exists in the
  enrollment's own (already org-resolved) program before restoring it,
  via a new `_phase_still_in_program` helper scoped by `program_id` —
  correctness only, no new by-id surface.
- **`59fd4508`** (app-review B18 fix, null-handling) — a new `RefusesNull`
  mixin (`app/schemas/base.py`) makes an update schema answer 422 for an
  explicit `null` on a field whose column is `NOT NULL` or whose response
  cannot hold `None`, instead of a 500 at flush or a silently-corrupted row
  on the next read — the mechanism is a plain `field_validator("*")`
  checking membership in a per-schema `null_refused` set, with no
  injection or scoping surface. Applied to `TrainingProgramUpdate` and two
  out-of-scope schemas (`training.py`, `training_enhancements.py` —
  feature 18's own files, not re-reviewed here). Pure validation
  hardening, already documented by the app-review rotation
  (`docs/app-review/training.md`); re-verified the claim rather than
  re-deriving it.
- **`0b18dc3f`** (app-review fix, business-rule bound) — caps
  `TrainingProgramUpdate`/`TrainingProgramCreate`'s `reminder_conditions.
days_before_deadline` at 30 days on the request side only (a new
  `ReminderLeadDays` constrained type in `schemas/reminder_limits.py`,
  shared with Events/Compliance's own reminder fields, out of scope here).
  A bound on an input value, not an authz/tenancy change; a stored value
  from before the cap still serializes on read, by design (no migration,
  nothing to backfill).
- **`ed2d07a4`** (frontend routing) — the Training Admin hub's Programs tab
  now lists existing programs instead of only the create wizard; the
  wizard moved to `&view=new` on the same route rather than a new path.
  `/training/programs/new`'s redirect target changed consistently across
  all three registries (`APPLICATION_PAGES.md`, `testingRegistry.ts`,
  `mobile-routes.ts`) — no new route, so this is not a Pitfall #30a case,
  but checked anyway. No permission change: still behind the hub's
  existing `training.manage` gate.

### Route inventory

`training.py` 37 (unchanged), `training_programs.py` **47** (+1: the new
`/enrollments/{id}/complete` route), `training_sessions.py` 11 (unchanged)
— confirmed via `grep -c '^@router\.'` on each file, cross-checked by an
AST-equivalent per-route-block scan confirming every one of the 47+37+11
blocks carries a `Depends(...)` in its signature (no bare route).
`check_route_permissions.py --strict` — 279 routes repo-wide, 0 errors, 0
warnings. The one new route is `training.manage`-gated (confirmed above).

### Re-verified standing items

- **TR7-1 — still OPEN/FLAGGED, unchanged.** `enroll_member_in_program`
  (`training_programs.py`) and `TrainingProgramService.enroll_member`
  (`training_program_service.py`) carry zero diff this window — neither
  function appears among the 9 in-scope commits above; the one `enroll_
member` hit in a `git diff` grep is a docstring cross-reference added
  elsewhere, not a change to the function itself (confirmed by line-level
  diff). The defect pass 8 found and widened still applies exactly as
  described there.
- TR-4's `year`-default semantics (owner-decision, acknowledged) —
  unchanged.
- `training_requirement_removal.py`, `training_course_names.py`,
  `cert_alert_service.py`, and `app/mcp/tools/training.py` (the pass-3
  scope addition) are all byte-identical to pass 10 — confirmed via the
  scoped `git diff --stat`, not assumed.

### Verified good ✅ (pass 11)

- The new manual-completion path reuses the existing row-locked
  compare-and-set completion claim rather than a parallel write path — no
  new double-completion surface.
- `completion_reason` is masked for members at both read sites that serve
  them, and every officer-only route returning the raw enrollment is
  itself permission-gated — no path found where a member receives it.
- The new migration is nullable, idempotent, and chains correctly onto the
  prior pass's own merge revision.
- No new unbounded query, no new CSV export, no new `.like()`/`.ilike()`
  usage, no new JSON-column shallow-copy mutation, no new unauthenticated
  route.
- The new outbound email escapes every interpolated value and never raises
  into the conversion flow it is reporting on.

## Schema & migration notes (pass 11)

One new migration, `a0195b397bf3` (`program_enrollments.completion_reason`,
nullable `TEXT`) — reviewed above under the `57624c9c` commit. Idempotent,
`create_all`-tolerant, single-parent chain onto pass 10's merge revision.

## Guard tests added (pass 11)

None new for this feature's security posture — all guard tests this window
(`test_training_pipeline_deactivation_rules.py`,
`test_training_enrollment_manual_completion.py`,
`test_hours_float_drift.py`, `test_progress_credit_ledger.py` extensions)
were added by the reviewed commits themselves for their own correctness
claims, not by this pass for a new finding.

## Completion gate (pass 11)

| Check                                                                            | Result                                              |
| -------------------------------------------------------------------------------- | --------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (pinned 7.4.1)                                     | ✅ 0 violations                                     |
| `black --check app/ tests/ alembic/` (pinned 26.10.1)                            | ✅ clean (2681 files unchanged)                     |
| `isort --check-only app/ tests/ alembic/` (pinned 9.0.2)                         | ✅ clean                                            |
| `python3 scripts/validate_migrations.py --strict`                                | ✅ single head `1ad0b594f3fb`, 658 revisions        |
| `python3 scripts/check_route_permissions.py --strict`                            | ✅ 279 routes, 0 errors, 0 warnings                 |
| `python3 scripts/generate_schema_docs.py --check`                                | ✅ up to date                                       |
| `pytest tests/ -q -k "training or compliance or hours_float or progress_credit"` | ✅ 2359 passed, 1 pre-existing skip (`pywebpush`)   |
| `npm run typecheck`                                                              | ✅ 0 errors                                         |
| `npm run lint`                                                                   | ✅ clean (`--max-warnings 10`, exit 0, zero output) |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended).

---

## Pass 10 (2026-10-24) — 0 fixed, 0 new findings; real delta (9 of 395 commits), TR7-1 re-confirmed unchanged, repo-wide Alembic fork found and merged

**Watchdog pickup.** PR #3625 (Feature 16, Events & requests, pass 10) had
already merged. No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results), and the
dedicated loop session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not
reachable (`ListAgents`). Rotation row 17 (Training core) was confirmed
the next `⬜` by reading the rotation table directly on a freshly fetched
`main`.

### Scope

Baseline `74dfaf58` (PR #3440's merge, pass 9). Of 395 non-merge commits
repo-wide in the window, 9 touch this feature's declared files (excluding
`653ace20`, whose only in-scope-path change is a comment-only docstring
update in `SkillsTestingRoute.tsx`/`practicalSkillsStore.ts` describing
server-side enforcement that lives in `skills_testing.py` — Feature 19's
scope, not this one's).

### Commits reviewed

- **`b10aead2`** (new routes) — `GET`/`PUT /training/certifications/
alert-settings`, both gated `training.manage`. `CertAlertService.
get_alert_settings`/`update_alert_settings` read/write
  `organization.settings.cert_alert_config` keyed off `current_user.
organization_id` only; the write path deep-copies the JSON column before
  mutating (Pitfall #12, with an explicit comment citing it) and writes
  only the three named switches, each coerced through `bool()` — no
  mass-assignment risk even though the dict originates from a
  `model_dump(exclude_unset=True)`.
- **`294d5a74`** (reactivate action) — `PATCH /training/programs/{id}`'s
  `active: true` is now how a deactivated program is restored, audited as
  `program_reactivated` after an org-scoped `get_program_by_id` read
  (XC-3: resolved in-org before the audit decision, not just behind the
  permission gate). `active: null` is now refused with a 400 instead of
  silently hiding the program. `GET /training/programs?include_inactive`
  has no permission check beyond the existing `get_current_user` the whole
  endpoint already carries — checked whether this widens exposure: it
  does not, since every member can already list every _active_ program on
  this same endpoint with no extra permission, so including inactive ones
  is the same sensitivity level the endpoint already serves, not a new
  class of data.
- **`0eefe3c5`** (deactivate-instead-of-delete) — `delete_requirement`'s
  new `remove_requirement()` (new module
  `training_requirement_removal.py`) deactivates a still-referenced
  requirement instead of cascading away progress/pipelines/tests/waivers,
  explicitly modeled on the already-reviewed `LocationService.
remove_location`. Its reference-count helper is deliberately unfiltered
  by org for the FK columns (the requirement was already org-resolved by
  the caller before this runs — same reasoning as `location_reference_
count`) and org-filtered for the two JSON-id-list columns, which carry
  no FK constraint. `delete_training_program` gained the equivalent
  deactivate-with-graduates path, same `organization_id`-scoped service
  call as before.
- **`f5447376`** (phase-delete progress fix) — `delete_phase` no longer
  wipes `RequirementProgress` for a requirement a sibling phase of the
  _same, already org-resolved_ program still links; an orphaned
  phase-owned requirement is cleaned up afterward. No new by-id surface.
- **`8511182b`** (historical import) — the parse and confirm steps both
  now refuse a `COMPLETED`-status row with a blank/missing completion
  date; the existing "not a member of this organization" row check is
  unchanged. Pure validation fix.
- **`a948beed`, `b0c40332`** (null-vs-404) — `GET /training/sessions/
by-event/{id}` and its `/approval` sibling now answer `200`/`null`
  instead of `404` for the ordinary "no session/approval yet" case. Each
  commit's own text confirms the org-scoped lookup is unchanged: an id
  naming another org's event got the same `404` before and gets the same
  `null` now, so no case distinction is newly exposed. `/approval`'s
  `include_token` gate (`training.manage`-only) is untouched.
- **`87ac8514`** (member-facing course name) — new read-only
  `training_course_names.py`: resolves a record's library course name at
  _read_ time for members only (`is_officer` branch keeps the stored
  name, since the edit form round-trips it). `library_course_names()`
  explicitly filters `TrainingCourse.organization_id == organization_id`
  and falls back to the record's own stored name for any id that doesn't
  resolve in-org — the module's own docstring names this as the XC-1
  guard against leaking a foreign course's name. Returns response copies,
  never mutates the loaded ORM rows.
- **`8a57d069`** (repo-wide Pitfall #32 sweep) — three `User.status ==
UserStatus.ACTIVE` sites in `training.py`/`training_compliance.py`
  became `.status.in_(ACTIVE_ACCOUNT_STATUSES)`; `organization_id`/
  `deleted_at`/`compliance_exempt` filters on each query are unchanged.
  Matches the established, test-enforced pattern.

### Repo-wide issue found and fixed: forked Alembic chain

Running this pass's own completion gate (`validate_migrations.py
--strict`) found `main`'s migration chain **forked** at two heads —
`6dce1364ff7e` ("NOT NULL on the 99 columns...", merged via PR #3612) and
`c561cf7730ce` ("directory account name pending", merged via PR #3613) —
both revising the same parent, `4250eb8b8378`, independently. Neither
touches a training-core file and this pass made no code change in this
feature, but an unresolvable `alembic upgrade head` fails the Migration
Chain CI job on every open and future PR, security-review included, and
no open PR already fixes it. Per CLAUDE.md's "no acceptable pre-existing
errors" and the Pitfall #24/#26 precedent for this exact situation (see
PROGRESS.md's log for PR #3437/#3546, which rejoined earlier forks the
same way), generated and committed a pure-join merge revision,
`7dba2d6d2dbb` (`alembic merge`, docstring explaining the fork per the
`merge heads` convention already used by `5128feb36dd2` and others — no
schema change, `downgrade()` is a no-op restoring the fork as those do).
Verified by running `alembic upgrade head` against a real, freshly
migrated database end to end (both branches then the merge, all three
steps logged success) and by `test_alembic_migrations.py`/
`test_migration_create_all_tables.py` (80 passed).

### Route inventory

`training.py` 37 (+2: the new alert-settings routes), `training_programs.
py` 46 (unchanged route count; `include_inactive` is a query param, not a
new route), `training_sessions.py` 11 (unchanged) — confirmed via
`grep -c '^@router\.'` on each file. `check_route_permissions.py --strict`
— 273 routes repo-wide, 0 errors, 0 warnings.

### Re-verified standing items

- **TR7-1 — still OPEN/FLAGGED, unchanged.** Zero diff on
  `enroll_member_in_program` (`training.py`) and `TrainingProgramService.
enroll_member` (`training_program_service.py`) this window (neither
  appears in the 9 in-scope commits above) — the defect pass 8 found and
  widened still applies exactly as described there.
- TR-4's `year`-default semantics (owner-decision, acknowledged) —
  unchanged.

### Verified good ✅ (pass 10)

- `GET /training/programs?include_inactive` checked explicitly for a
  permission gap and found none — see `294d5a74` above.
- `training_course_names.py`'s org-scoped fallback (`87ac8514`) is a model
  XC-1 guard, not merely absence of a bug.
- `remove_requirement`'s deliberately-unfiltered FK counts (`0eefe3c5`)
  traced safe on the same reasoning already accepted for
  `LocationService.remove_location`.
- No new unbounded query, no new CSV export, no new `.like()`/`.ilike()`
  usage, no new JSON-column shallow-copy mutation (the one new JSON write,
  `cert_alert_config`, deep-copies), no new unauthenticated route.

## Schema & migration notes (pass 10)

No training-core model/migration this window. The repo-wide Alembic fork
found and merged is recorded above, not as a training-core finding.

## Guard tests added (pass 10)

None new for this feature. The existing `test_alembic_migrations.py`/
`test_migration_create_all_tables.py` cover the merge revision.

## Completion gate (pass 10)

| Check                                                                | Result                                                               |
| -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (pinned 7.3.0)                         | ✅ 0 violations                                                      |
| `black --check app/ tests/ alembic/` (pinned 26.5.1)                 | ✅ clean (2595 files unchanged)                                      |
| `isort --check-only app/ tests/ alembic/` (pinned 9.0.1)             | ✅ clean                                                             |
| `python3 scripts/validate_migrations.py --strict`                    | ✅ single head `7dba2d6d2dbb` (after the merge above), 648 revisions |
| `python3 scripts/check_route_permissions.py --strict`                | ✅ 273 routes, 0 errors, 0 warnings                                  |
| `alembic upgrade head` against a real MariaDB                        | ✅ all steps applied, including the merge revision                   |
| `test_alembic_migrations.py` / `test_migration_create_all_tables.py` | ✅ 80 passed                                                         |
| `pytest tests/ -q -k "training or compliance"`                       | ✅ 2024 passed, 1 pre-existing skip (`pywebpush`)                    |
| `npm run typecheck`                                                  | ✅ 0 errors                                                          |
| `npm run lint`                                                       | ✅ clean (exit 0)                                                    |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended).

---

## Pass 9 (2026-10-19) — 0 fixed, 0 new findings; near-zero delta, TR7-1 re-confirmed unchanged

**Prefix:** `TR9` (none assigned — no new finding this pass). Watchdog
pickup: the dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable (`ListAgents`, 0
results), and no open PR's head branch starts with
`claude/security-review-training` or `claude/security-review-tr-17`
(`search_pull_requests`, 0 results). Rotation row 17 (Training core) was
the next pending feature after row 16 (Events & requests, PR #3438) merged.

**Scoped since pass 8's merge** (`5b711066`, PR #3298) **to current `main`**
(`8da1eb88`):

```
git diff --stat 5b711066..8da1eb88 -- <the nine declared files>
 backend/app/services/training_session_service.py | 5 +++++
 1 file changed, 5 insertions(+)
```

One commit in range, `67e7bf74` ("Fix training and event create forms that
failed or dropped input," 2026-10-17) — a frontend/backend bug-fix batch
spanning six unrelated form defects across this feature and Events; only
one of its six items touches a training-core file. The in-scope change
wires `instructor_id` through on `create_recurring_training_session`'s
write (`training_session_service.py:721-725`, was previously read and
checked but silently dropped before the row was built — a correctness
bug, not new surface):

```python
instructor_id=(
    str(session_data.instructor_id)
    if session_data.instructor_id
    else None
),
```

**Verified good — no new tenancy gap.** `instructor_id` is a client-
supplied FK (a `User` id) and this is exactly the shape CLAUDE.md Pitfall
#14c and this checklist's XC-1 item cover. Read `_validate_linkage_ids`
(`training_session_service.py:122-181`) directly: both call sites that
build a session with `instructor_id` —`create_training_session` (line 446) and `create_recurring_training_session` (line 607) — call
`self._validate_linkage_ids(session_data, organization_id)` and bail out
on its error message **before** reaching the row construction this
commit's write sits inside. The validator's own `instructor_id` branch
(`:167-171`) rejects a foreign id via `is_in_org(self.db, User,
instructor_id, organization_id)`. This is the same validator pass 7's
"New functionality this window" section already reviewed in full for the
sibling `create_training_session` path; this pass confirms
`create_recurring_training_session` is gated by the identical call,
so wiring the field through does not create a new unvalidated write —
it only makes a value that was already org-checked actually land in the
database instead of being silently discarded.

**TR7-1 re-verified — still OPEN/FLAGGED, citation unchanged.** The
zero-diff on `training.py` and `training_program_service.py` between
`5b711066` and `8da1eb88` (confirmed by the `git diff --stat` above
listing only `training_session_service.py`) guarantees
`enroll_member_in_program`'s citation (`training.py:2232-2324`) and
`TrainingProgramService.enroll_member`'s (`training_program_service.py:
2391-2526`) are byte-identical to pass 8's reading — no re-read needed to
confirm the defect (no lock, no unique constraint, no
`RequirementProgress`/phase/recert/notification, and the prerequisite-
enforcement gap pass 8 found widened) still applies exactly as described
there. Checked `docs/KNOWN_LIMITATIONS.md`'s "Training —
`POST /training/enrollments` Duplicates, and Lags, the Fixed Enrollment
Path" entry: no owner decision recorded since pass 8. Carrying forward
unchanged.

**Module-audit / app-review cross-check:** re-read `docs/module-audit/
training.md` and `docs/app-review/training.md` per this pass's Step 2.
Every finding in those documents that falls inside this feature's three
declared files (TR-1 `certifications/expiring`, TR-2 `POST /records`
`user_id` validation, TR-4 the `year`-default dead-code removal) is
already marked ✅ FIXED there. The one still-flagged item inside scope,
TR-4's `year`-default semantics, is an acknowledged compliance-semantics
decision reserved for the owner, unchanged since app-review pass 3 — not
re-opened here. Everything else those two documents still flag (TR-5
auto-approve SoD, TR-6 residual backstops, external-training decrypt) is
`training_submissions.py`/`external_training.py` territory — Feature
18/19's scope, not this feature's.

### Verified good ✅ (pass 9 addition)

- **`create_recurring_training_session`'s newly-wired `instructor_id`
  write is validated in-org before it is reached** — traced the call to
  `_validate_linkage_ids` at line 607, which runs before the row
  construction at line 721, and confirmed the validator's own
  `instructor_id` branch rejects a foreign id. No new finding.

## Schema & migration notes (pass 9)

No migration in this window touches a training-core table; the one
in-scope commit is a service-layer field-wiring fix with no schema
change.

## Guard tests added (pass 9)

None. No new finding this pass; TR7-1 remains flagged, not fixed, for the
same reason passes 7 and 8 gave.

## Completion gate (pass 9)

| Check                                                 | Result                                            |
| ----------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/`                  | ✅ clean (2467 files unchanged)                   |
| `isort --check-only app/ tests/ alembic/`             | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`     | ✅ 629 revisions, single head `01cdde60c919`      |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 272 routes, 0 errors, 0 warnings               |
| `pytest tests/ -q -k "training or compliance"`        | ✅ 1908 passed, 1 pre-existing skip (`pywebpush`) |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors                                       |
| `cd frontend && npm run lint`                         | ✅ clean                                          |

Rotation row 17 → ✅ (pending this PR's merge). Next: Feature 18 (Training
extended).
