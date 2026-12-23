"""Skills testing business logic.

Scoring and pass/fail evaluation for skill-test records is kept here, out of
the HTTP endpoint layer, so it can be unit-tested in isolation. ``calculate_test_result``
is pure (it reads only the template definition and the recorded section results),
so it takes no database session and its model imports are type-checking only.

``apply_test_pass_to_pipeline`` is the one DB-touching helper here: it feeds a
passing test's result into the training pipeline, and uses lazy imports so the
pure-scoring path stays import-light.
"""

from __future__ import annotations

import copy
from datetime import date, datetime, timezone
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, overload
from uuid import UUID

from loguru import logger
from sqlalchemy.ext.asyncio import AsyncSession

from app.utils.edit_window import as_utc
from app.utils.rounding import round_half_up

if TYPE_CHECKING:
    from app.models.skills_testing import SkillTemplate, SkillTest


def build_template_snapshot(template: SkillTemplate) -> dict[str, Any]:
    """Freeze the parts of a template a test must be scored and displayed against.

    Deep-copied because ``sections`` is a JSON column: storing the live list
    would leave the snapshot aliasing the template's own value, so a later edit
    to that template would mutate the "frozen" copy too — exactly the bug this
    exists to prevent (Pitfall #12).
    """
    return {
        "version": template.version,
        "sections": copy.deepcopy(template.sections or []),
        "passing_percentage": template.passing_percentage,
        "require_all_critical": template.require_all_critical,
        "time_limit_seconds": template.time_limit_seconds,
        "score_pass_fail_criteria": bool(
            getattr(template, "score_pass_fail_criteria", False)
        ),
    }


@overload
def resolve_test_template(
    test: SkillTest, template: SkillTemplate
) -> SimpleNamespace | SkillTemplate:
    """With a live template in hand there is always something to score by."""


@overload
def resolve_test_template(
    test: SkillTest, template: SkillTemplate | None
) -> SimpleNamespace | SkillTemplate | None:
    """Without one, a test that has no snapshot has no structure at all."""


def resolve_test_template(
    test: SkillTest, template: SkillTemplate | None
) -> SimpleNamespace | SkillTemplate | None:
    """The structure and scoring rules a given test must be judged by.

    Prefers the test's own snapshot, so editing a published template never
    re-scores or re-labels a test taken against the old one. Falls back to the
    live template for rows created before snapshots existed and for any row the
    backfill could not reach.
    """
    snapshot = getattr(test, "template_snapshot", None)
    if not snapshot:
        return template

    return SimpleNamespace(
        sections=snapshot.get("sections") or [],
        passing_percentage=snapshot.get("passing_percentage"),
        require_all_critical=snapshot.get("require_all_critical"),
        time_limit_seconds=snapshot.get("time_limit_seconds"),
        # Absent from snapshots taken before the setting existed, and absence
        # must read as "off" — those tests were scored on point criteria alone,
        # and defaulting to on would silently re-score every historical result
        # the moment its scorecard is next opened.
        score_pass_fail_criteria=bool(snapshot.get("score_pass_fail_criteria", False)),
        # Display name always comes from the live template — a renamed template
        # is the same template, and the snapshot exists to freeze structure and
        # scoring rules, not identity.
        name=getattr(template, "name", None),
    )


def resolve_elapsed_seconds(
    measured_seconds: int | None,
    started_at: datetime | None,
    completed_at: datetime | None,
) -> int | None:
    """How long the evaluation took, preferring the examiner's stopwatch.

    The test screen runs a timer the examiner starts, pauses between attempts,
    and stops while equipment resets; its reading is saved before the test is
    completed. Wall clock (``completed_at - started_at``) measures the whole
    sitting instead — a test begun at 09:00 and finished after lunch logged
    seven hours — and time limits are pass/fail criteria here, so it is only a
    fallback for tests completed without a measured value.
    """
    if measured_seconds is not None:
        return measured_seconds
    if started_at and completed_at:
        return int((completed_at - started_at).total_seconds())
    return None


def _find_section_result(
    section_results: list[Any], section_idx: int, section: dict[str, Any]
) -> dict[str, Any] | None:
    """The recorded result for one template section, matched by id or by name."""
    section_id = f"section-{section_idx}"
    section_name = section.get("name")
    entries = [sr for sr in section_results if isinstance(sr, dict)]
    # The id first, and the name only for an entry that carries no id: nothing
    # makes names unique, and with two sections called "Part" the second read
    # the first one's results, leaving its own critical step unmarked
    # (app-review CS6-1).
    for sr in entries:
        if sr.get("section_id") == section_id:
            return sr
    for sr in entries:
        if not sr.get("section_id") and sr.get("section_name") == section_name:
            return sr
    return None


def _find_criterion_result(
    section_result: dict[str, Any] | None,
    section_idx: int,
    criterion_idx: int,
    criterion: dict[str, Any],
) -> dict[str, Any] | None:
    """The recorded result for one criterion, matched by id or by label.

    Criterion identity is positional (``criterion-<section>-<index>``), which is
    why tests are scored against a frozen template snapshot; the label match is
    the fallback for results written by clients that sent labels instead.
    """
    if not section_result:
        return None
    criterion_id = f"criterion-{section_idx}-{criterion_idx}"
    criterion_label = criterion.get("label")
    entries = [
        cr
        for cr in section_result.get("criteria_results", []) or []
        if isinstance(cr, dict)
    ]
    # As for sections: two steps labelled "Check seal" read the first one's
    # mark, so a failed critical step behind a passed namesake scored a pass.
    for cr in entries:
        if cr.get("criterion_id") == criterion_id:
            return cr
    for cr in entries:
        if not cr.get("criterion_id") and cr.get("criterion_label") == criterion_label:
            return cr
    return None


# How a criterion judged by its ``passed`` flag touches the percentage. Stored
# on the criterion itself (``score_mode``), inside the template's ``sections``
# JSON, so adding it needed no migration.
#
# The three modes exist because departments disagree about what a missed step
# is worth, and the two settings that existed before could only express the
# extremes: a step was either critical (one slip fails the whole evaluation) or
# free (a recorded "Fail" moved the percentage by nothing at all, so a
# scorecard could show a failed question above a 100%). Severity is orthogonal
# to the critical flag — a step can deduct points *and* be critical.
SCORE_MODE_NONE = "none"
SCORE_MODE_POINTS = "points"
SCORE_MODE_DEDUCT = "deduct"
SCORE_MODES = (SCORE_MODE_NONE, SCORE_MODE_POINTS, SCORE_MODE_DEDUCT)

# Types whose result is a pass/fail judgement, and which may therefore carry a
# score_mode. ``score`` is excluded because it already carries points by
# definition, and ``statement`` because it is read aloud rather than judged.
SCORABLE_MODE_TYPES = ("pass_fail", "checklist", "time_limit")

# What an unweighted step is worth, in either direction — one point, as on a
# paper skill sheet.
DEFAULT_CRITERION_WEIGHT = 1.0


def _criterion_score_mode(criterion: dict[str, Any], score_pass_fail: bool) -> str:
    """How this criterion affects the percentage: not at all, earns, or deducts.

    ``score`` criteria have always carried points and continue to. For the
    pass/fail-judged types the mode is read off the criterion, and an *unset*
    mode falls back to the template-wide ``score_pass_fail_criteria`` toggle,
    which is the only control that existed before and governed pass/fail steps
    alone. That fallback is what keeps every template written under the old
    model scoring exactly as it did.
    """
    ctype = criterion.get("type")
    if ctype == "score":
        return SCORE_MODE_POINTS
    if ctype not in SCORABLE_MODE_TYPES:
        return SCORE_MODE_NONE

    mode = criterion.get("score_mode")
    if mode in SCORE_MODES:
        return str(mode)

    if ctype == "pass_fail" and score_pass_fail:
        return SCORE_MODE_POINTS
    return SCORE_MODE_NONE


def _criterion_point_value(
    criterion: dict[str, Any], score_pass_fail: bool
) -> float | None:
    """What this criterion is worth toward the percentage, or None if unscored.

    Only ``points``-mode criteria have a value here: a ``deduct``-mode step is
    never *earned*, so it must not enlarge the denominator — a candidate who
    performs it correctly should read the same percentage as one testing on a
    sheet that does not list it. Its cost is :func:`_criterion_deduction`.

    A ``score`` criterion is worth its ``max_score``. Anything else in points
    mode is worth its ``max_score`` when the author weighted it, and one point
    otherwise.
    """
    if _criterion_score_mode(criterion, score_pass_fail) != SCORE_MODE_POINTS:
        return None

    max_score = criterion.get("max_score")
    if criterion.get("type") == "score":
        if max_score is None or max_score <= 0:
            return None
        return float(max_score)
    if max_score is not None and max_score > 0:
        return float(max_score)
    return DEFAULT_CRITERION_WEIGHT


PASS_MARK_WITHOUT_POINTS = (
    "This skill sheet has a passing percentage but no step that earns points, "
    "so the pass mark could never fail anyone. Score at least one step, turn "
    "on scoring for pass/fail steps, or clear the passing percentage."
)


def pass_mark_has_no_points(
    sections: Any, passing_percentage: float | None, score_pass_fail: bool
) -> bool:
    """Whether a sheet sets a pass mark that no step can count toward.

    With no point-earning step a test has no percentage, and
    :func:`calculate_test_result` reads a missing percentage as meeting the
    mark. Saving or publishing such a sheet is refused (owner decision CS6-3).
    """
    if passing_percentage is None:
        return False
    return not any(
        _criterion_point_value(criterion, score_pass_fail) is not None
        for section in (sections or [])
        if isinstance(section, dict)
        for criterion in (section.get("criteria") or [])
        if isinstance(criterion, dict)
    )


def _criterion_deduction(criterion: dict[str, Any], score_pass_fail: bool) -> float:
    """Points this criterion takes off the total when it is failed.

    Zero unless the author put the step in ``deduct`` mode. Deliberately not
    charged for a step left unscored: a deduction is a recorded judgement about
    what the candidate did, and an examiner who never marked the step made no
    such judgement. (A blank *critical* step is a different matter and is
    already reported as a critical failure.)
    """
    if _criterion_score_mode(criterion, score_pass_fail) != SCORE_MODE_DEDUCT:
        return 0.0
    points = criterion.get("deduction_points")
    if points is not None and points > 0:
        return float(points)
    return DEFAULT_CRITERION_WEIGHT


def _criterion_outcome(criterion: dict[str, Any], result: dict[str, Any] | None) -> str:
    """How one criterion should be tallied on a scorecard.

    One of ``statement``, ``waived``, ``points``, ``not_scored``, ``passed`` or
    ``failed``.

    Non-critical ``score`` criteria are deliberately excluded ("points"). The
    examiner screen stamps ``passed: true`` on every one of them regardless of
    the number recorded — only critical steps can fail on points — so counting
    that flag reported a step scored 0 of 1 as "passed". Their contribution is
    the point total shown alongside, and nothing else.
    """
    ctype = criterion.get("type")
    if ctype == "statement":
        return "statement"

    # Checked ahead of everything else a result can say, including the "points"
    # shortcut below: a waiver is a statement about whether the step was
    # observed at all, so it outranks any mark left on it by an earlier pass.
    if result is not None and result.get("waived"):
        return "waived"

    is_critical = bool(criterion.get("required", False))
    if ctype == "score" and not is_critical:
        return "points"

    if result is None:
        return "not_scored"
    if ctype == "score":
        score = result.get("score")
        if score is None:
            return "not_scored"
        passing_score = criterion.get("passing_score") or 0
        return "passed" if score >= passing_score else "failed"

    passed = result.get("passed")
    if passed is None:
        return "not_scored"
    return "passed" if passed else "failed"


def build_score_breakdown(
    test: SkillTest, template: SkillTemplate | SimpleNamespace
) -> dict[str, Any]:
    """The arithmetic behind a test's percentage, section by section.

    Exists so a scorecard can show its own working. The overall percentage is
    driven entirely by point-carrying criteria, which means whole sections of a
    template can contribute nothing to it — a set of pass/fail knowledge
    questions scored nothing at all until this was made configurable. A reader
    who cannot see which sections counted has no way to tell a 86% earned
    across the whole sheet from one that ignored half of it.

    This is the single implementation of the scoring rules;
    :func:`calculate_test_result` reads its totals rather than recomputing them.
    """
    section_results = test.section_results or []
    template_sections = template.sections or []
    score_pass_fail = bool(getattr(template, "score_pass_fail_criteria", False))
    require_all_critical = bool(getattr(template, "require_all_critical", False))

    total_earned = 0.0
    total_available = 0.0
    total_deducted = 0.0
    sections: list[dict[str, Any]] = []
    critical_failures: list[dict[str, Any]] = []
    deductions: list[dict[str, Any]] = []

    for section_idx, section in enumerate(template_sections):
        if not isinstance(section, dict):
            continue
        sr_match = _find_section_result(section_results, section_idx, section)
        criteria = section.get("criteria", []) or []

        earned = 0.0
        available = 0.0
        deducted = 0.0
        tally = {
            "passed": 0,
            "failed": 0,
            "not_scored": 0,
            "statements": 0,
            "waived": 0,
        }

        for ci, criterion in enumerate(criteria):
            if not isinstance(criterion, dict):
                continue
            cr_result = _find_criterion_result(sr_match, section_idx, ci, criterion)
            outcome = _criterion_outcome(criterion, cr_result)

            point_value = _criterion_point_value(criterion, score_pass_fail)
            # A waived step leaves the pool in both directions. Counting it in
            # the denominator alone would charge the candidate full marks for
            # something the examiner recorded as unobservable, which is the
            # same silent penalty a blank step used to carry.
            if point_value is not None and outcome != "waived":
                available += point_value
                if criterion.get("type") == "score":
                    recorded = (cr_result or {}).get("score")
                    if recorded is not None:
                        # Clamped to what the step is worth: the API accepts any
                        # non-negative number, and an over-max score would push
                        # the total past the denominator and report above 100%.
                        earned += min(float(recorded), point_value)
                elif (cr_result or {}).get("passed") is True:
                    earned += point_value

            if outcome == "statement":
                tally["statements"] += 1
            elif outcome == "waived":
                tally["waived"] += 1
            elif outcome in tally:
                tally[outcome] += 1

            # Charged on a recorded failure only, which is why this reads the
            # outcome rather than the raw flag: it is the same judgement the
            # scorecard prints beside the step, so a reader can always point at
            # the "Fail" that produced the deduction.
            if outcome == "failed":
                penalty = _criterion_deduction(criterion, score_pass_fail)
                if penalty > 0:
                    deducted += penalty
                    deductions.append(
                        {
                            "section_name": section.get("name"),
                            "criterion_label": criterion.get("label"),
                            "points": penalty,
                        }
                    )

            # A required criterion left blank scores exactly like a failed one,
            # so it is reported as a reason for the outcome rather than left to
            # look like a harmless omission.
            if (
                require_all_critical
                and criterion.get("required", False)
                and criterion.get("type") != "statement"
                and outcome in ("failed", "not_scored")
            ):
                critical_failures.append(
                    {
                        "section_name": section.get("name"),
                        "criterion_label": criterion.get("label"),
                        "reason": outcome,
                    }
                )

        total_earned += earned
        total_available += available
        total_deducted += deducted
        sections.append(
            {
                # Positional identity, the same scheme section results and the
                # frontend's hydrated sections use. Matching on it means a
                # client never has to assume this list lines up index-for-index
                # with the template's own (non-dict entries are skipped here).
                "section_id": f"section-{section_idx}",
                "section_name": section.get("name"),
                # A section holding nothing but deduct-mode steps earns no
                # points and still moves the percentage, so "counted" cannot be
                # read off the point pool alone.
                "counts_toward_score": available > 0 or deducted > 0,
                "earned": earned if available > 0 else None,
                "available": available if available > 0 else None,
                "deducted": deducted,
                **tally,
            }
        )

    if total_available > 0:
        method = "points"
        # Clamped at zero: enough deductions can drive the net total negative,
        # and a negative percentage is not a mark anyone can act on. The
        # deductions are reported in full alongside, so the clamp hides nothing.
        net_earned = max(total_earned - total_deducted, 0.0)
        percentage: float | None = round_half_up(
            (net_earned / total_available) * 100, 1
        )
    else:
        # Templates built entirely from pass/fail, checklist or timed steps
        # carry no point pool. Older clients wrote a per-section percentage;
        # averaging those is the only score such a test can have.
        method = "section_average"
        section_scores = [
            sr["section_score"]
            for sr in section_results
            if isinstance(sr, dict) and sr.get("section_score") is not None
        ]
        percentage = (
            round_half_up(sum(section_scores) / len(section_scores), 1)
            if section_scores
            else None
        )
        if percentage is None:
            method = "none"

    passing_percentage = getattr(template, "passing_percentage", None)
    meets_threshold = True
    if passing_percentage is not None and percentage is not None:
        meets_threshold = percentage >= passing_percentage

    return {
        "method": method,
        "score_pass_fail_criteria": score_pass_fail,
        # Gross points earned, before deductions. Kept gross so a scorecard can
        # show the subtraction as its own line rather than presenting a reduced
        # total the reader cannot reconcile against the marks above it.
        "earned": total_earned,
        "available": total_available,
        "deducted": total_deducted,
        "deductions": deductions,
        # True when deductions were recorded against a sheet with no point pool
        # for them to come off — the template is misconfigured, and the number
        # would otherwise silently ignore judgements the examiner did record.
        "deductions_unapplied": bool(total_deducted > 0 and total_available <= 0),
        "percentage": percentage,
        "passing_percentage": passing_percentage,
        "meets_threshold": meets_threshold,
        "require_all_critical": require_all_critical,
        "critical_failures": critical_failures,
        "sections": sections,
    }


def iter_criterion_rows(test: SkillTest, template: Any):
    """Yield one flat row per criterion on ``test``, in sheet order.

    Exists so an export or a printed scorecard can list what was recorded
    against each step without re-deriving the matching and outcome rules that
    :func:`build_score_breakdown` already owns. Those rules are not obvious —
    results are matched positionally with a label fallback, statements are not
    judged, and a non-critical scored step is never reported as passed or
    failed — and a second implementation of them would drift the moment one
    side was fixed.

    Callers must pass the template :func:`resolve_test_template` returned, not
    the live row: a test is judged against the structure frozen when it was
    created.

    Each row is a dict with ``section_index``, ``section_name``,
    ``criterion_index``, ``label``, ``type``, ``critical``, ``outcome`` (the
    same vocabulary ``_criterion_outcome`` uses), ``score_mode`` and
    ``points_delta`` (what the step actually moved the total by, negative for a
    deduction), and whichever of ``score`` / ``max_score`` / ``time_seconds`` /
    ``checklist`` carries the evidence for that type, plus the examiner's
    ``notes``.
    """
    section_results = getattr(test, "section_results", None) or []
    template_sections = getattr(template, "sections", None) or []
    score_pass_fail = bool(getattr(template, "score_pass_fail_criteria", False))

    for section_idx, section in enumerate(template_sections):
        if not isinstance(section, dict):
            continue
        sr_match = _find_section_result(section_results, section_idx, section)

        for ci, criterion in enumerate(section.get("criteria", []) or []):
            if not isinstance(criterion, dict):
                continue
            cr_result = _find_criterion_result(sr_match, section_idx, ci, criterion)
            recorded = cr_result or {}
            checklist = recorded.get("checklist_completed")
            outcome = _criterion_outcome(criterion, cr_result)

            mode = _criterion_score_mode(criterion, score_pass_fail)
            points_delta = 0.0
            # The same clamp and the same waiver rule as build_score_breakdown,
            # so the rows add up to the score printed above them.
            if mode == SCORE_MODE_POINTS and outcome != "waived":
                worth = _criterion_point_value(criterion, score_pass_fail) or 0.0
                if criterion.get("type") == "score":
                    points_delta = min(float(recorded.get("score") or 0), worth)
                elif recorded.get("passed") is True:
                    points_delta = worth
            elif mode == SCORE_MODE_DEDUCT and outcome == "failed":
                points_delta = -_criterion_deduction(criterion, score_pass_fail)

            yield {
                "section_index": section_idx,
                "section_name": section.get("name") or f"Section {section_idx + 1}",
                "criterion_index": ci,
                "label": criterion.get("label") or f"Criterion {ci + 1}",
                "type": criterion.get("type") or "pass_fail",
                "critical": bool(criterion.get("required", False)),
                "outcome": outcome,
                "score_mode": mode,
                # Signed: what this step moved the point total by. An export
                # reader reconciling a percentage against the marks needs the
                # deduction as a number, not as an inference from the mode.
                "points_delta": points_delta,
                "score": recorded.get("score"),
                "max_score": criterion.get("max_score"),
                "time_seconds": recorded.get("time_seconds"),
                # Rendered as "3/5 ticked" by callers; the raw list is kept so a
                # caller that wants the individual boxes still has them.
                "checklist": checklist if isinstance(checklist, list) else None,
                "checklist_items": criterion.get("checklist_items") or None,
                "notes": recorded.get("notes"),
                # Carried alongside the outcome so an export reader can tell a
                # step that left the point pool from one that scored zero.
                "waived": bool(recorded.get("waived")),
                "waive_reason": recorded.get("waive_reason"),
            }


def unresolved_criteria(test: SkillTest, template: Any) -> list[dict[str, Any]]:
    """Every step on ``test`` the examiner has neither marked nor waived.

    A scorecard filed with blanks is the quietest way this module can report a
    wrong result: a point-carrying step left unmarked enlarges the denominator
    and earns nothing, so it costs the candidate full marks with nothing on the
    screen saying so — and it is the exact opposite of how an unmarked
    ``deduct`` step is treated (:func:`_criterion_deduction`, which charges
    nothing because the examiner made no judgement). Rather than pick one of
    those two rules and leave the reader to guess which applied, completion
    requires every step to carry a judgement: a mark, or an explicit waiver
    with a reason.

    Statements are excluded — they are read aloud and mark themselves, so there
    is nothing for an examiner to resolve. Everything else counts, including
    steps carrying no points: on the pass/fail sheets in the starter library
    almost nothing carries points, and a blank there is just as unreadable on
    the filed result.

    Matching reuses the scorer's own helpers so this cannot drift from what
    :func:`build_score_breakdown` considers scored. Callers must pass the
    template :func:`resolve_test_template` returned.

    Returns one dict per unresolved step with ``section_index``,
    ``section_name``, ``criterion_index``, ``label`` and ``critical``, in sheet
    order, so the caller can name them rather than report a count.
    """
    unresolved: list[dict[str, Any]] = []
    section_results = getattr(test, "section_results", None) or []
    template_sections = getattr(template, "sections", None) or []

    for section_idx, section in enumerate(template_sections):
        if not isinstance(section, dict):
            continue
        sr_match = _find_section_result(section_results, section_idx, section)

        for ci, criterion in enumerate(section.get("criteria", []) or []):
            if not isinstance(criterion, dict):
                continue
            if criterion.get("type") == "statement":
                continue

            cr_result = _find_criterion_result(sr_match, section_idx, ci, criterion)
            outcome = _criterion_outcome(criterion, cr_result)

            if outcome == "points":
                # A non-critical scored step always reports "points", whatever
                # is recorded against it, so the outcome alone cannot tell a
                # blank one from a scored one. Its evidence is the number, and
                # the absence of a number is what makes it unresolved.
                if (cr_result or {}).get("score") is not None:
                    continue
            elif outcome != "not_scored":
                continue

            unresolved.append(
                {
                    "section_index": section_idx,
                    "section_name": section.get("name") or f"Section {section_idx + 1}",
                    "criterion_index": ci,
                    "label": criterion.get("label") or f"Criterion {ci + 1}",
                    "critical": bool(criterion.get("required", False)),
                }
            )

    return unresolved


def waived_critical_criteria(test: SkillTest, template: Any) -> list[dict[str, Any]]:
    """Critical steps carrying a waiver, which is not a state this module allows.

    A critical step is one the candidate must demonstrate to pass. Letting an
    examiner waive it out of the point pool would produce a pass for someone who
    never performed it, which is the one outcome ``require_all_critical`` exists
    to prevent. Under today's rules an unobservable critical step is already a
    failure (a blank one is reported as a critical failure), so refusing the
    waiver takes nothing away from the examiner — it only stops the scorecard
    claiming the step did not apply.

    Returns the same row shape as :func:`unresolved_criteria`.
    """
    offenders: list[dict[str, Any]] = []
    section_results = getattr(test, "section_results", None) or []
    template_sections = getattr(template, "sections", None) or []

    for section_idx, section in enumerate(template_sections):
        if not isinstance(section, dict):
            continue
        sr_match = _find_section_result(section_results, section_idx, section)

        for ci, criterion in enumerate(section.get("criteria", []) or []):
            if not isinstance(criterion, dict):
                continue
            if not criterion.get("required", False):
                continue
            if criterion.get("type") == "statement":
                continue

            cr_result = _find_criterion_result(sr_match, section_idx, ci, criterion)
            if not (cr_result or {}).get("waived"):
                continue
            offenders.append(
                {
                    "section_index": section_idx,
                    "section_name": section.get("name") or f"Section {section_idx + 1}",
                    "criterion_index": ci,
                    "label": criterion.get("label") or f"Criterion {ci + 1}",
                    "critical": True,
                }
            )

    return offenders


def calculate_test_result(
    test: SkillTest, template: SkillTemplate | SimpleNamespace
) -> tuple[float | None, str]:
    """
    Calculate the overall score and pass/fail result for a completed test.

    Returns:
        Tuple of (overall_score, result_string)
    """
    if not (test.section_results or []):
        return None, "fail"

    breakdown = build_score_breakdown(test, template)
    passed = breakdown["meets_threshold"] and not breakdown["critical_failures"]
    return breakdown["percentage"], "pass" if passed else "fail"


# A view tier that is not a disclosure setting: the reader may see that the
# test exists and is awaiting an officer's sign-off, but none of its marks. It
# sits outside ResultDisclosure deliberately — disclosure is what the
# department configured, this is a transient state of one test.
RESULT_VIEW_PENDING = "pending"


def is_pending_validation(test: SkillTest) -> bool:
    """Whether ``test`` is a completed official result no officer has signed off.

    Practice attempts are never validated (there is nothing to credit), and a
    test that is still in progress, cancelled, or voided is not waiting on
    anyone.

    Read through ``getattr`` like the rest of this module's pure helpers, so it
    accepts any object shaped like a test — the disclosure rules are unit-tested
    against lightweight stand-ins rather than ORM rows.
    """
    from app.models.skills_testing import SkillTestStatus

    if getattr(test, "is_practice", False):
        return False
    if getattr(test, "status", None) != SkillTestStatus.COMPLETED.value:
        return False
    return getattr(test, "validated_at", None) is None


def pending_validation_criteria(organization_id: str) -> tuple:
    """``is_pending_validation`` as SQL: the officer review queue for one org.

    One definition for every count of that queue — the records tab's filter,
    the CSV export behind it, the summary badge and the training hub's
    attention item — so the badge can never disagree with the list it opens.
    """
    from app.models.skills_testing import SkillTest, SkillTestStatus

    return (
        SkillTest.organization_id == organization_id,
        SkillTest.is_practice.is_(False),
        SkillTest.status == SkillTestStatus.COMPLETED.value,
        SkillTest.validated_at.is_(None),
    )


def is_under_correction(test: SkillTest) -> bool:
    """Whether ``test`` is a submission an officer sent back, not yet resubmitted.

    Deliberately *not* folded into ``is_pending_validation``: a returned test is
    not in anyone's review queue, and the officer counts and the queue filter
    both read that predicate. This one answers a different question — has this
    result been submitted once and bounced? — and only the disclosure rules ask
    it.

    A test reopened this way sits at ``in_progress`` with every mark intact, so
    without this it reads to the disclosure rules as an evaluation still in
    progress and discloses in full.
    """
    from app.models.skills_testing import SkillTestStatus

    if getattr(test, "is_practice", False):
        return False
    if getattr(test, "returned_at", None) is None:
        return False
    return getattr(test, "status", None) == SkillTestStatus.IN_PROGRESS.value


class AttemptLimitReached(Exception):
    """Raised when a candidate has used every attempt a requirement allows."""


async def lock_attempt_capacity(db: AsyncSession, requirement_id: str):
    """Acquire the attempt-cap serialization lock for a requirement.

    Locks the ``TrainingRequirement`` row itself — the one row guaranteed to
    exist for every requirement_id that reaches ``assert_attempts_remaining``,
    unlike a candidate's ``RequirementProgress`` row (see that function's own
    docstring). Returns the row (or ``None`` if the id does not resolve) so
    callers that already need it, like ``assert_attempts_remaining``, do not
    have to fetch it twice.

    Safe to call more than once for the same requirement within one
    transaction — re-acquiring a row lock you already hold is a no-op, not a
    self-deadlock.

    ``validate_test`` calls this *before* ``_lock_test_for_transition`` locks
    the specific ``SkillTest`` row being validated, and
    ``assert_attempts_remaining`` calls it again internally (a no-op by the
    time it runs there). That order matters: without it, two officers
    validating two different pending tests for the same candidate+requirement
    could each hold their own test row locked and then deadlock waiting on
    this lock in the opposite order, because the attempt count's own locking
    read (below) walks every test row for that candidate+requirement,
    including whichever one the other transaction is holding (Codex review,
    PR #1901).
    """
    from sqlalchemy import select

    from app.models.training import TrainingRequirement

    return (
        await db.execute(
            select(TrainingRequirement)
            .where(TrainingRequirement.id == str(requirement_id))
            .with_for_update()
        )
    ).scalar_one_or_none()


async def attempt_cycle_start(
    db: AsyncSession, candidate_id: str, requirement_id: str
) -> datetime | None:
    """When the member's current cycle on a requirement began, if it was reset.

    A recertification or an officer's reset blanks the requirement and starts a
    new cycle, so attempts from before it no longer count against the cap. None
    when no active enrollment with this requirement has been reset, and then
    every attempt counts.
    """
    from sqlalchemy import func, select

    from app.models.training import (
        EnrollmentStatus,
        ProgramEnrollment,
        RequirementProgress,
    )

    start: datetime | None = (
        await db.execute(
            select(func.max(ProgramEnrollment.cycle_started_at))
            .join(
                RequirementProgress,
                RequirementProgress.enrollment_id == ProgramEnrollment.id,
            )
            .where(
                ProgramEnrollment.user_id == str(candidate_id),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                ProgramEnrollment.cycle_started_at > ProgramEnrollment.enrolled_at,
                RequirementProgress.requirement_id == str(requirement_id),
            )
        )
    ).scalar()
    return start


async def assert_attempts_remaining(
    db: AsyncSession,
    candidate_id: str,
    requirement_id: str | None,
    organization_id: UUID | str,
) -> None:
    """Guard a requirement's ``max_attempts`` cap for skills tests.

    A passing skills test completes its linked pipeline requirement, so the cap
    has to hold here too — otherwise a candidate capped at two attempts can be
    tested a third time and have the pass credited, while the officer-entered
    knowledge-test path (``update_requirement_progress``) refuses the same
    thing. This mirrors that check: attempts already spent, the cap, and an
    exemption once the requirement is satisfied.

    An attempt is a *validated*, official, non-voided test against this
    requirement — pass or fail, because a failure is an attempt. Voided results
    are excluded: the department withdrew them, so they should not consume a
    candidate's remaining chances. Tests still in progress do not count, which
    means the test currently being completed is not counted against itself.

    Validation, not completion, is what spends the attempt. A peer-run test an
    officer has not signed off is not yet a result, and one the officer
    ultimately rejects must cost the candidate nothing — the same reasoning that
    excludes voided tests.

    Callers must skip practice attempts before calling — they are never
    recorded or credited, so they never consume an attempt.

    Raises:
        AttemptLimitReached: when no attempts remain.
    """
    if not requirement_id:
        return

    from sqlalchemy import func, select

    from app.models.skills_testing import SkillTest, SkillTestStatus
    from app.models.training import (
        EnrollmentStatus,
        ProgramEnrollment,
        RequirementProgress,
        RequirementProgressStatus,
    )

    # Locks TrainingRequirement.id, not the candidate's RequirementProgress
    # row: a RequirementProgress row only exists once the candidate has an
    # active enrollment, which nothing on the link-a-requirement-to-a-test
    # path requires (Codex review, PR #1901) — locking it would sometimes
    # lock nothing at all, and two concurrent validations would still both
    # read "spent" before either commits (Pitfall #27). TrainingRequirement
    # exists for every requirement_id that reaches this point, because the
    # link was validated against the organization's own requirements when the
    # test (or its template) was created.
    requirement = await lock_attempt_capacity(db, requirement_id)

    max_attempts = getattr(requirement, "max_attempts", None) if requirement else None
    if not max_attempts:
        return

    # Already satisfied — nothing to ration. Matches the knowledge-test path,
    # and keeps recertification testing possible for a completed requirement.
    satisfied = (
        await db.execute(
            select(func.count(RequirementProgress.id))
            .join(
                ProgramEnrollment,
                RequirementProgress.enrollment_id == ProgramEnrollment.id,
            )
            .where(
                ProgramEnrollment.user_id == str(candidate_id),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                RequirementProgress.requirement_id == str(requirement_id),
                RequirementProgress.status.in_(
                    [
                        RequirementProgressStatus.COMPLETED,
                        RequirementProgressStatus.VERIFIED,
                        RequirementProgressStatus.WAIVED,
                    ]
                ),
            )
        )
    ).scalar() or 0
    if satisfied:
        return

    cycle_start = await attempt_cycle_start(db, candidate_id, requirement_id)

    # A locking read, not a plain SELECT: under REPEATABLE READ, acquiring the
    # TrainingRequirement lock above does not by itself refresh this
    # transaction's snapshot, so a plain count here could still answer with
    # the count from before the other transaction committed (Pitfall #27).
    spent = (
        await db.execute(
            select(func.count(SkillTest.id))
            .where(
                SkillTest.organization_id == str(organization_id),
                SkillTest.candidate_id == str(candidate_id),
                SkillTest.requirement_id == str(requirement_id),
                SkillTest.is_practice.is_(False),
                SkillTest.status == SkillTestStatus.COMPLETED.value,
                SkillTest.validated_at.isnot(None),
                *([SkillTest.completed_at >= cycle_start] if cycle_start else []),
            )
            .with_for_update(of=SkillTest)
        )
    ).scalar() or 0

    if spent >= max_attempts:
        raise AttemptLimitReached(
            f"Maximum attempts ({max_attempts}) reached for this requirement. "
            f"Practice attempts are still available and are never recorded."
        )


async def apply_test_pass_to_pipeline(
    db: AsyncSession,
    candidate_id: str,
    requirement_id: str,
    organization_id: UUID | str,
    verified_by: UUID | str,
) -> None:
    """Mark a passed skills test's linked requirement complete on the
    candidate's active enrollment(s).

    Routes through ``TrainingProgramService.update_requirement_progress`` — the
    same path shift completion and session approval use — so the requirement
    reaches 100%, the enrollment rolls up, and phases auto-advance. Call this
    AFTER the test has committed (the updater commits internally); failures are
    logged, never surfaced, since the test result is already saved.
    """
    from sqlalchemy import select

    from app.models.training import (
        EnrollmentStatus,
        ProgramEnrollment,
        RequirementProgress,
    )
    from app.schemas.training_program import RequirementProgressUpdate
    from app.services.training_program_service import TrainingProgramService

    try:
        rows = await db.execute(
            select(RequirementProgress)
            .join(
                ProgramEnrollment,
                RequirementProgress.enrollment_id == ProgramEnrollment.id,
            )
            .where(
                ProgramEnrollment.user_id == str(candidate_id),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                RequirementProgress.requirement_id == str(requirement_id),
            )
        )
        progress_rows = rows.scalars().all()
        if not progress_rows:
            return

        service = TrainingProgramService(db)
        for progress in progress_rows:
            _, error = await service.update_requirement_progress(
                progress_id=progress.id,
                organization_id=organization_id,
                updates=RequirementProgressUpdate(status="completed"),
                verified_by=verified_by,
            )
            if error:
                logger.error(
                    f"Skills-test pipeline feed failed: candidate={candidate_id} "
                    f"requirement={requirement_id}: {error}"
                )
    except Exception as e:  # pragma: no cover - defensive
        logger.error(f"Failed to apply skills-test pipeline progress: {e}")


async def _latest_standing_pass(
    db: AsyncSession, voided: SkillTest, requirement_id: str
) -> datetime | None:
    """When the newest validated pass other than *voided* was validated.

    Read after the void has committed, so that of two passes voided at once
    the later one sees neither.
    """
    from sqlalchemy import func, select

    from app.models import skills_testing as models

    latest = await db.execute(
        select(func.max(models.SkillTest.validated_at)).where(
            models.SkillTest.organization_id == str(voided.organization_id),
            models.SkillTest.candidate_id == str(voided.candidate_id),
            models.SkillTest.requirement_id == str(requirement_id),
            models.SkillTest.id != str(voided.id),
            models.SkillTest.is_practice.is_(False),
            models.SkillTest.status == models.SkillTestStatus.COMPLETED.value,
            models.SkillTest.result == models.SkillTestResult.PASS.value,
            models.SkillTest.validated_at.isnot(None),
        )
    )
    return as_utc(latest.scalar_one_or_none())


async def revert_test_pass_from_pipeline(
    db: AsyncSession,
    candidate_id: str,
    requirement_id: str,
    organization_id: UUID | str,
    voided_test: SkillTest | None = None,
) -> None:
    """Release the requirement a now-voided passing test had credited.

    The mirror of :func:`apply_test_pass_to_pipeline`, run when an official pass
    is voided. Without it a voided test leaves the candidate's enrollment
    showing a satisfied requirement — and a phase possibly advanced — on the
    strength of a result the department has withdrawn.

    Only rows still sitting in a satisfied state are reverted, and they go back
    to ``not_started`` (which clears ``completed_at`` and the rollup
    percentage). A requirement a member has since re-earned by another route
    reads as completed for that reason, not this test, but the two are
    indistinguishable at this layer: ``RequirementProgress`` records the state,
    not which artifact produced it. Reverting is the safe direction — an
    officer re-verifies, whereas a silently retained pass is a credential the
    member never earned. ``WAIVED`` is deliberately left alone: a waiver is an
    officer's own decision, not something this test granted.

    With ``voided_test``, a requirement stays met while another official,
    validated pass by the member stands (owner decision CS6-9), if that pass
    was validated in the enrollment's current cycle. One from before a
    recertification reset earned the cycle that reset ended, not this one. For
    the same reason voiding a pass from an earlier cycle takes nothing from
    this one.

    Runs after the void has committed; failures are logged, never surfaced,
    since the void itself is already saved.
    """
    from sqlalchemy import select
    from sqlalchemy.orm import selectinload

    from app.models.training import (
        EnrollmentStatus,
        ProgramEnrollment,
        RequirementProgress,
        RequirementProgressStatus,
    )
    from app.schemas.training_program import RequirementProgressUpdate
    from app.services.training_program_service import TrainingProgramService

    try:
        rows = await db.execute(
            select(RequirementProgress)
            .options(selectinload(RequirementProgress.enrollment))
            .join(
                ProgramEnrollment,
                RequirementProgress.enrollment_id == ProgramEnrollment.id,
            )
            .where(
                ProgramEnrollment.user_id == str(candidate_id),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                RequirementProgress.requirement_id == str(requirement_id),
                RequirementProgress.status.in_(
                    [
                        RequirementProgressStatus.COMPLETED,
                        RequirementProgressStatus.VERIFIED,
                    ]
                ),
            )
        )
        progress_rows = rows.scalars().all()
        if not progress_rows:
            return

        voided_at = latest_pass = None
        if voided_test is not None:
            voided_at = as_utc(voided_test.validated_at)
            latest_pass = await _latest_standing_pass(db, voided_test, requirement_id)
        service = TrainingProgramService(db)
        for progress in progress_rows:
            if voided_test is not None:
                enrollment = progress.enrollment
                cycle_start = as_utc(
                    enrollment.cycle_started_at or enrollment.enrolled_at
                )
                if voided_at and cycle_start and voided_at < cycle_start:
                    continue
                if latest_pass and (cycle_start is None or latest_pass >= cycle_start):
                    continue
            _, error = await service.update_requirement_progress(
                progress_id=progress.id,
                organization_id=organization_id,
                updates=RequirementProgressUpdate(status="not_started"),
            )
            if error:
                logger.error(
                    f"Skills-test pipeline revert failed: candidate={candidate_id} "
                    f"requirement={requirement_id}: {error}"
                )
    except Exception as e:  # pragma: no cover - defensive
        logger.error(f"Failed to revert skills-test pipeline progress: {e}")


# ===========================================================================
# Result disclosure — who may see a scorecard, and how much of it
# ===========================================================================


def resolve_disclosure_policy(
    test: SkillTest,
    template: SkillTemplate | None,
    org_config: Any | None,
) -> tuple[str, str]:
    """The disclosure tier and release mode in force for one test.

    Three levels, most specific first: the test's own override, then its
    template's, then the department default on ``TrainingModuleConfig``. Each
    field falls back independently — a template that only sets a release mode
    still inherits the department's disclosure tier.

    Falls back to full/on_completion, which is the behavior members already
    have. A department that wants results withheld or redacted opts in; nobody
    silently loses sight of results they can see today.
    """
    from app.models.skills_testing import ResultDisclosure, ResultRelease

    def _first(*values: str | None) -> str | None:
        for value in values:
            if value:
                return value
        return None

    disclosure = (
        _first(
            getattr(test, "result_disclosure", None),
            getattr(template, "result_disclosure", None),
            getattr(org_config, "skills_result_disclosure", None),
        )
        or ResultDisclosure.FULL.value
    )
    release = (
        _first(
            getattr(test, "result_release", None),
            getattr(template, "result_release", None),
            getattr(org_config, "skills_result_release", None),
        )
        or ResultRelease.ON_COMPLETION.value
    )

    # SKT4-5 follow-up: the write-time validators in app/schemas/skills_testing.py
    # stop a *new* bad value from being saved, but cannot retroactively fix a
    # row written before they existed (a pre-fix bug, a direct DB edit, a
    # migration mistake). Without this, a stored value outside the known enum
    # reaches redact_test_for_view's fall-through, which treats anything that
    # isn't literally "pending"/"scores" as full disclosure, and reaches the
    # release check below, which treats anything that isn't literally
    # "on_release" as immediate release — both fail open. Fail closed here
    # instead: an unrecognised disclosure reads as the most restrictive tier,
    # an unrecognised release mode reads as the one that requires an explicit
    # release rather than exposing immediately.
    if disclosure not in {e.value for e in ResultDisclosure}:
        disclosure = ResultDisclosure.NONE.value
    if release not in {e.value for e in ResultRelease}:
        release = ResultRelease.ON_RELEASE.value

    return disclosure, release


def viewer_positions_for(test: SkillTest, template: SkillTemplate | None) -> set[str]:
    """Position slugs granted sight of this test's result.

    The test's slugs are added to the template's rather than replacing them:
    these are grants, and a per-test list is naturally read as "these people
    as well", not "these people instead of the standing ones".
    """
    slugs: set[str] = set()
    for source in (template, test):
        values = getattr(source, "result_viewer_positions", None) or []
        if isinstance(values, list):
            slugs.update(str(v) for v in values if v)
    return slugs


def resolve_result_view(
    test: SkillTest,
    template: SkillTemplate | None,
    org_config: Any | None,
    *,
    is_officer: bool,
    user_id: str,
    named_viewer_ids: set[str] | None = None,
    user_position_slugs: set[str] | None = None,
    subject_only: bool = False,
) -> str:
    """How much of ``test`` this user may see: "none", "pending", "scores" or "full".

    ``subject_only`` reads as the candidate and nothing else: being the
    examiner, a named viewer or a position holder grants nothing. A suspended
    reader is resolved this way, so a suspension lapses every grant that
    names them on somebody else's record, as it lapses positions.

    Officers and the examiner who ran the test always get the full scorecard —
    the policy exists to govern what the person *being evaluated* sees, not to
    hide an officer's own record-keeping from them.

    Everyone else (the candidate, named viewers, position holders) is bound by
    the resolved policy, and by release: under ``on_release`` a completed
    result stays invisible until an officer releases it. A viewer never sees
    more than the candidate does.

    "pending" is returned for an official result still awaiting an officer's
    validation: the reader is told the test exists and is under review, but no
    marks are shown. It is resolved *after* the disclosure and release gates, so
    a test those gates hide stays hidden rather than surfacing as a pending row
    that would vanish again the moment it was validated.
    """
    from app.models.skills_testing import (
        ResultDisclosure,
        ResultRelease,
        SkillTestStatus,
    )

    if is_officer:
        return ResultDisclosure.FULL.value

    uid = str(user_id)

    # The examiner sees what they themselves recorded, including a practice
    # test they ran as a peer with no officer involved. Read as the subject
    # only, that still covers a test they ran on themselves: it is their own
    # record, not a grant over somebody else's.
    if str(test.examiner_id) == uid and (
        not subject_only or str(test.candidate_id) == uid
    ):
        return ResultDisclosure.FULL.value

    is_candidate = str(test.candidate_id) == uid
    is_named = not subject_only and uid in (named_viewer_ids or set())
    is_position_viewer = not subject_only and bool(
        viewer_positions_for(test, template) & (user_position_slugs or set())
    )

    if not (is_candidate or is_named or is_position_viewer):
        return ResultDisclosure.NONE.value

    disclosure, release = resolve_disclosure_policy(test, template, org_config)

    if disclosure == ResultDisclosure.NONE.value:
        return ResultDisclosure.NONE.value

    # Practice attempts are the candidate's own drill notes, never recorded and
    # never credited. They are not the department's evaluation record, so the
    # release gate does not apply to them.
    if release == ResultRelease.ON_RELEASE.value and not test.is_practice:
        if not getattr(test, "released_at", None):
            return ResultDisclosure.NONE.value

    # A returned test is between submissions: it has been sat and marked, but
    # the officer bounced it and nothing about it stands. Same answer as a
    # pending one — the reader may know it exists, not how it went.
    if is_pending_validation(test) or is_under_correction(test):
        return RESULT_VIEW_PENDING

    # SKT4-6: voiding overwrites status to VOIDED, which fails both checks
    # above, so a submission an officer rejected unvalidated would otherwise
    # fall through to the resolved tier and hand over its scores. The outcome
    # stays withheld; that it was voided does not (redact_test_for_view).
    if (
        getattr(test, "status", None) == SkillTestStatus.VOIDED.value
        and getattr(test, "validated_at", None) is None
    ):
        return RESULT_VIEW_PENDING

    return disclosure


def redact_test_for_view(payload: dict[str, Any], view: str) -> dict[str, Any]:
    """Strip from a test response whatever ``view`` does not permit.

    ``scores`` removes every piece of written commentary while leaving the marks
    and points intact. That covers the test's own notes, each criterion's note,
    and the synthetic per-section review-notes entries the examiner writes on
    the review screen — which live inside criteria_results rather than in a
    field of their own, so dropping the obvious `notes` keys alone would leak
    them.

    ``pending`` removes the outcome entirely. The reader may know an official
    test was taken and is awaiting an officer's sign-off; they may not know how
    it went, because until it is validated nobody has decided that it stands.
    The result reads as ``incomplete`` — the same value an unfinished test
    carries — rather than a pass/fail the officer may yet reject.

    Mutates nothing the caller passed in: section results are rebuilt rather
    than edited, so the ORM's loaded JSON is never touched (Pitfall #12).
    """
    from app.models.skills_testing import ResultDisclosure, SkillTestResult

    if view == RESULT_VIEW_PENDING:
        withheld = dict(payload)
        withheld["result"] = SkillTestResult.INCOMPLETE.value
        withheld["overall_score"] = None
        withheld["section_results"] = []
        withheld["notes"] = None
        # The breakdown is the score restated as arithmetic — leaving it would
        # hand over the very outcome the rest of this branch withholds.
        withheld["score_breakdown"] = None
        # The correction trail is the officer's business with the examiner.
        # "Step 4 contradicts your note" tells the candidate both that something
        # was wrong with their evaluation and what the examiner is being asked
        # to change, before anyone has decided the result stands.
        withheld["return_reason"] = None
        withheld["returned_at"] = None
        withheld["returned_by"] = None
        withheld["returned_by_name"] = None
        # Zero rather than None: the field is a non-optional count, and zero is
        # what a test that was never returned carries — so a returned one is
        # indistinguishable from a clean one, which is the point.
        withheld["return_count"] = 0
        # An unvalidated void reaches this branch too. The candidate is told it
        # was voided (SKT17-1, owner decision 2026-12-15), so the status and
        # date stay. The officer's reason and name do not: a reason such as
        # "scored too low to be right" is the outcome in words.
        withheld["void_reason"] = None
        withheld["voided_by"] = None
        withheld["voided_by_name"] = None
        return withheld

    if view != ResultDisclosure.SCORES.value:
        return payload

    redacted = dict(payload)
    redacted["notes"] = None
    # Return-for-correction metadata is internal reviewer commentary, not part
    # of the candidate's score.  In particular, exposing the reason would
    # defeat a scores-only policy's redaction of written notes.
    redacted["return_reason"] = None
    redacted["returned_at"] = None
    redacted["returned_by"] = None
    redacted["returned_by_name"] = None
    redacted["return_count"] = 0

    sections = redacted.get("section_results") or []
    clean_sections = []
    for section in sections:
        if not isinstance(section, dict):
            continue
        criteria = []
        for criterion in section.get("criteria_results") or []:
            if not isinstance(criterion, dict):
                continue
            criterion_id = str(criterion.get("criterion_id") or "")
            # The section review note is a pseudo-criterion carrying nothing
            # but prose — redacting its text would leave an empty row, so drop
            # the entry entirely.
            if criterion_id.endswith("-review-notes"):
                continue
            scrubbed = dict(criterion)
            scrubbed["notes"] = None
            # The examiner's reason a step could not be observed is written
            # commentary, the same shape as `notes` — this view's own contract
            # is to keep the marks and points but drop the prose. The `waived`
            # flag itself is a mark, not commentary, so it is left alone.
            scrubbed["waive_reason"] = None
            criteria.append(scrubbed)
        clean_section = dict(section)
        clean_section["criteria_results"] = criteria
        clean_section["notes"] = None
        clean_sections.append(clean_section)

    redacted["section_results"] = clean_sections
    return redacted


# ===========================================================================
# Candidate notification — telling the member a result is theirs to read
# ===========================================================================


def candidate_result_view(
    test: SkillTest,
    template: SkillTemplate | None,
    org_config: Any | None,
) -> str:
    """How much of ``test`` its own candidate may currently see.

    A thin wrapper over :func:`resolve_result_view` that fixes the reader as the
    person tested. Used by the officer-facing UI to state, before an officer
    acts, exactly what the member will end up seeing — and by the notification
    path below to decide whether there is anything to tell them about at all.
    """
    return resolve_result_view(
        test,
        template,
        org_config,
        is_officer=False,
        user_id=str(test.candidate_id),
    )


def format_score_percent(score: float) -> str:
    """A stored score to its one decimal: 80.0 -> "80%", 79.6 -> "79.6%".

    Never to the whole number: 79.6 on an 80% pass mark would read
    "Failed (80%)".
    """
    return f"{score:.1f}".removesuffix(".0") + "%"


def _result_headline(test: SkillTest) -> str:
    """ "Passed (86%)" / "Failed" — the outcome in the form a member reads it."""
    from app.models.skills_testing import SkillTestResult

    outcome = {
        SkillTestResult.PASS.value: "Passed",
        SkillTestResult.FAIL.value: "Failed",
    }.get(getattr(test, "result", None) or "", "Recorded")

    score = getattr(test, "overall_score", None)
    if score is None:
        return outcome
    return f"{outcome} ({format_score_percent(float(score))})"


async def notify_candidate_result_available(
    db: AsyncSession,
    *,
    test: SkillTest,
    template: SkillTemplate | None,
    org_config: Any | None,
    organization_id: Any,
) -> bool:
    """Tell the candidate their result is now theirs to read. Returns whether it sent.

    Gated on :func:`candidate_result_view` rather than on the officer's action,
    because the two are not the same event. Validating a result under the
    ``on_release`` mode makes it count without making it visible; releasing one
    that is still awaiting validation reveals nothing. A notification is only
    honest when the member can actually open what it points at, so the same
    resolver the read endpoints use decides whether this fires.

    Best-effort: a notification failure must not fail the validation or release
    that produced it, so everything here is caught and logged. The result stands
    either way; the member would simply find it in their history unprompted.
    """
    if getattr(test, "is_practice", False):
        return False

    view = candidate_result_view(test, template, org_config)
    from app.models.skills_testing import ResultDisclosure

    if view not in (ResultDisclosure.SCORES.value, ResultDisclosure.FULL.value):
        return False

    template_name = getattr(template, "name", None) or "Skills test"
    # SCORES strips every note before the member ever sees the scorecard, so
    # promising notes at that tier would send them looking for something that
    # was deliberately withheld.
    notes_line = (
        " The scorecard includes the examiner's notes."
        if view == ResultDisclosure.FULL.value
        else " Per-criterion scoring is shown; examiner notes are not."
    )

    return await _log_candidate_notification(
        db,
        organization_id=organization_id,
        candidate_id=str(test.candidate_id),
        test_id=str(test.id),
        subject=f"Skills test result: {template_name}",
        message=(
            f"Your {template_name} skills test has been reviewed and recorded: "
            f"{_result_headline(test)}.{notes_line}"
        ),
        push_body="A skills test result is ready",
    )


async def notify_candidate_result_voided(
    db: AsyncSession,
    *,
    test: SkillTest,
    template: SkillTemplate | None,
    org_config: Any | None,
    organization_id: Any,
) -> bool:
    """Tell the candidate a test of theirs was voided. Returns whether it sent.

    Same visibility gate as the release notification: where the department
    shows members nothing, or has not released this test, saying one was voided
    would disclose by implication the evaluation the policy withheld.

    A test voided before an officer accepted it was on the candidate's list as
    awaiting validation, so they are told that it was voided (SKT17-1, owner
    decision 2026-12-15) without the reason, which can give the outcome away.
    """
    if getattr(test, "is_practice", False):
        return False

    view = candidate_result_view(test, template, org_config)
    from app.models.skills_testing import ResultDisclosure

    template_name = getattr(template, "name", None) or "Skills test"
    if view == RESULT_VIEW_PENDING:
        subject = f"Skills test voided: {template_name}"
        message = (
            f"Your {template_name} skills test was voided before a training "
            "officer accepted it. It counts toward nothing. Ask a training "
            "officer whether you should test again."
        )
    elif view in (ResultDisclosure.SCORES.value, ResultDisclosure.FULL.value):
        reason = (getattr(test, "void_reason", None) or "").strip()
        subject = f"Skills test result withdrawn: {template_name}"
        message = (
            f"Your {template_name} skills test result has been voided and no "
            "longer counts toward your record."
            + (f" Reason: {reason}" if reason else "")
        )
    else:
        return False

    return await _log_candidate_notification(
        db,
        organization_id=organization_id,
        candidate_id=str(test.candidate_id),
        test_id=str(test.id),
        subject=subject,
        message=message,
        push_body="A skills test result was updated",
    )


async def _log_candidate_notification(
    db: AsyncSession,
    *,
    organization_id: Any,
    candidate_id: str,
    test_id: str,
    subject: str,
    message: str,
    push_body: str,
) -> bool:
    """Write one in-app notification to the candidate, swallowing any failure.

    A push shows on a lock screen, and the device may be a shared station
    computer, so it carries ``push_body`` and nothing about the outcome or
    which test it was (NOTIF2-22, owner decision 2026-12-16).
    """
    try:
        from app.models.notification import NotificationCategory, NotificationChannel
        from app.services.notifications_service import NotificationsService

        _, error = await NotificationsService(db).log_notification(
            organization_id=organization_id,
            log_data={
                "recipient_id": candidate_id,
                "channel": NotificationChannel.IN_APP,
                "subject": subject,
                "message": message,
                "category": NotificationCategory.TRAINING,
                "action_url": f"/training/my-skill-tests/{test_id}",
                "delivered": True,
                "sent_at": datetime.now(timezone.utc),
            },
            push_text=("Skills test", push_body),
        )
        if error:
            logger.error(f"Skills-test candidate notification failed: {error}")
            return False
        return True
    except Exception as e:  # pragma: no cover - defensive
        logger.error(f"Skills-test candidate notification failed: {e}")
        return False


# ---------------------------------------------------------------------------
# How long a passing official test stays valid
# ---------------------------------------------------------------------------


def skill_test_expiration(passed_on: date, valid_for_months: int) -> date:
    """The day a pass taken on ``passed_on`` stops being valid.

    Whole calendar months from the day it was taken, clamped to the end of a
    shorter month: a pass on 2026-01-31 valid for one month lapses on
    2026-02-28, not on a day that does not exist.
    """
    from dateutil.relativedelta import relativedelta

    return passed_on + relativedelta(months=valid_for_months)


async def member_skill_expirations(
    db: AsyncSession,
    organization_id: str,
    user_id: str,
    *,
    is_officer: bool,
    today: date,
) -> list[dict[str, Any]]:
    """The skills a member currently holds that lapse, with when.

    One entry per skill template that declares ``valid_for_months``, from the
    member's newest official pass: completed, passed, validated by an officer
    and not voided. A practice attempt is never recorded, and an unvalidated
    result has not been decided yet, so neither starts a clock.

    A pass is listed only if the member may see it. Whether a department shows
    a candidate their result is configurable (``resolve_result_view``, the same
    gate the skills-test list applies), and an expiry date on a skill the
    member was told nothing about would announce the outcome the policy
    withholds.
    """
    from sqlalchemy import select

    from app.models.skills_testing import (
        ResultDisclosure,
        SkillTemplate,
        SkillTest,
        SkillTestResult,
        SkillTestStatus,
    )
    from app.services.training_module_config_service import (
        TrainingModuleConfigService,
    )
    from app.utils.org_timezone import local_date, resolve_scheduling_timezone

    rows = (
        await db.execute(
            select(SkillTest, SkillTemplate)
            .join(SkillTemplate, SkillTemplate.id == SkillTest.template_id)
            .where(
                SkillTest.organization_id == organization_id,
                SkillTemplate.organization_id == organization_id,
                SkillTest.candidate_id == user_id,
                SkillTemplate.valid_for_months.isnot(None),
                SkillTest.is_practice.is_(False),
                SkillTest.status == SkillTestStatus.COMPLETED.value,
                SkillTest.result == SkillTestResult.PASS.value,
                SkillTest.voided_at.is_(None),
                SkillTest.validated_at.isnot(None),
            )
            .order_by(SkillTest.completed_at.desc())
        )
    ).all()
    if not rows:
        return []

    org_config = await TrainingModuleConfigService(db).get_config(organization_id)
    tz = await resolve_scheduling_timezone(db, organization_id)

    newest_per_template: dict[str, tuple[Any, Any]] = {}
    for test, template in rows:
        newest_per_template.setdefault(str(template.id), (test, template))

    entries: list[dict[str, Any]] = []
    for test, template in newest_per_template.values():
        view = resolve_result_view(
            test, template, org_config, is_officer=is_officer, user_id=user_id
        )
        if view not in (ResultDisclosure.SCORES.value, ResultDisclosure.FULL.value):
            continue
        taken = test.completed_at or test.validated_at
        if taken is None or template.valid_for_months is None:
            continue
        expires = skill_test_expiration(
            local_date(taken, tz), template.valid_for_months
        )
        entries.append(
            {
                "id": str(test.id),
                "template_id": str(template.id),
                "template_name": template.name,
                "passed_on": str(local_date(taken, tz)),
                "expiration_date": str(expires),
                "days_until_expiry": (expires - today).days,
            }
        )
    entries.sort(key=lambda e: e["expiration_date"])
    return entries
