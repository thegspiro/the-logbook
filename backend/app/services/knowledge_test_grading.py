"""Grade a knowledge-test attempt against the questions it was given.

Each question is graded on its own into a result:

``points_possible``  what the question is worth (0 for an ungraded rating)
``points_awarded``   what the answer earned; None while it awaits an officer
``correct``          True / False, or None when ungraded or awaiting review
``status``           ``auto`` (graded here), ``pending`` (an officer must
                     grade it), ``ungraded`` (a self-assessment rating) or
                     ``officer`` (an officer has graded or overridden it)

A question in ``partial`` scoring mode earns its points in proportion to the
parts of it answered right (items, pairs, steps, blanks, rows, zones, spans);
in ``all_or_nothing`` mode it earns them only when every part is right. Where
a member could game partial credit by selecting everything (multiple choice,
hotspot clicks, highlighted spans), each wrong pick cancels a right one and
the fraction never goes below zero.
"""

from __future__ import annotations

import math
from typing import Any, Optional

from app.services.knowledge_test_questions import MANUAL_TYPES, is_single_choice
from app.utils.rounding import round_half_up

AUTO = "auto"
PENDING = "pending"
UNGRADED = "ungraded"
OFFICER = "officer"


def _norm(text: str, case_sensitive: bool) -> str:
    text = " ".join(str(text).split())
    return text if case_sensitive else text.casefold()


def _within(value: float, target: float, tolerance: float, kind: str) -> bool:
    allowed = abs(target) * tolerance / 100 if kind == "percent" else tolerance
    return abs(value - target) <= allowed + 1e-9


def _ratio(right: int, total: int) -> float:
    return right / total if total else 0.0


def _net(right: int, wrong: int, total: int) -> float:
    return max(0.0, (right - wrong) / total) if total else 0.0


def _in_region(point: dict, region: dict) -> bool:
    x, y = point["x"], point["y"]
    if region["shape"] == "rect":
        return bool(region["x"] <= x <= region["x"] + region["width"]) and bool(
            region["y"] <= y <= region["y"] + region["height"]
        )
    if region["shape"] == "circle":
        return bool(math.hypot(x - region["x"], y - region["y"]) <= region["radius"])
    pts = region.get("points") or []
    inside = False
    j = len(pts) - 1
    for i in range(len(pts)):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def _per_key(answer: Any, key: dict[str, str]) -> tuple[int, int]:
    given = answer if isinstance(answer, dict) else {}
    return sum(1 for k, v in key.items() if given.get(k) == v), len(key)


def _fraction(entry: dict, answer: Any) -> tuple[float, bool]:
    """(fraction right under partial scoring, every part right)."""
    qtype = entry["question_type"]
    c = entry.get("config") or {}

    if qtype in ("single_choice", "multiple_choice", "true_false", "image_based"):
        correct = set(entry.get("correct_option_ids") or [])
        chosen = set(answer or [])
        exact = bool(chosen) and chosen == correct
        if is_single_choice(qtype, c):
            return float(exact), exact
        right = len(chosen & correct)
        return _net(right, len(chosen - correct), len(correct)), exact

    if qtype == "rating_scale":
        value = float(answer)
        if c.get("accept_min") is not None and c.get("accept_max") is not None:
            ok = c["accept_min"] - 1e-9 <= value <= c["accept_max"] + 1e-9
        else:
            ok = abs(value - float(c["target"])) <= 1e-9
        return float(ok), ok

    if qtype == "short_text":
        text = _norm(answer, c.get("case_sensitive", False))
        accepted = [
            _norm(a, c.get("case_sensitive", False)) for a in c["accepted_answers"]
        ]
        if c.get("match") == "contains":
            ok = any(a in text for a in accepted)
        else:
            ok = text in accepted
        return float(ok), ok

    if qtype == "matching":
        right, total = _per_key(answer, c["pairs"])
        return _ratio(right, total), right == total

    if qtype == "ordering":
        order = [i["id"] for i in c["items"]]
        seq = list(answer or [])
        right = sum(
            1 for i, item in enumerate(order) if i < len(seq) and seq[i] == item
        )
        return _ratio(right, len(order)), seq == order

    if qtype == "fill_in_blank":
        filled = answer if isinstance(answer, dict) else {}
        right = 0
        for blank in c["blanks"]:
            sensitive = blank.get("case_sensitive", False)
            typed = filled.get(blank["id"])
            if typed is not None and _norm(typed, sensitive) in {
                _norm(a, sensitive) for a in blank["accepted_answers"]
            }:
                right += 1
        total = len(c["blanks"])
        return _ratio(right, total), right == total

    if qtype == "numeric":
        ok = _within(
            float(answer),
            float(c["answer"]),
            float(c["tolerance"]),
            c["tolerance_type"],
        )
        return float(ok), ok

    if qtype == "calculated_numeric":
        expected = float(c["expected"])
        tolerance = float(c.get("tolerance") or 0)
        kind = c.get("tolerance_type", "absolute")
        # A member rounding to the decimals asked for is never marked wrong
        # for that rounding.
        rounding = 0.5 * 10 ** -int(c.get("answer_decimals", 2))
        ok = _within(float(answer), expected, tolerance, kind) or _within(
            float(answer), expected, rounding, "absolute"
        )
        return float(ok), ok

    if qtype == "hotspot":
        regions = c["regions"]
        clicks = list(answer or [])
        hit = {r["id"] for r in regions for p in clicks if _in_region(p, r)}
        stray = sum(1 for p in clicks if not any(_in_region(p, r) for r in regions))
        exact = len(hit) == len(regions) and stray == 0
        return _net(len(hit), stray, len(regions)), exact

    if qtype == "categorization":
        right, total = _per_key(answer, {i["id"]: i["category_id"] for i in c["items"]})
        return _ratio(right, total), right == total

    if qtype == "options_grid":
        right, total = _per_key(answer, {r["id"]: r["column_id"] for r in c["rows"]})
        return _ratio(right, total), right == total

    if qtype == "image_labeling":
        right, total = _per_key(answer, {z["id"]: z["label_id"] for z in c["zones"]})
        return _ratio(right, total), right == total

    if qtype == "inline_dropdown":
        right, total = _per_key(
            answer, {d["id"]: d["correct_option_id"] for d in c["dropdowns"]}
        )
        return _ratio(right, total), right == total

    if qtype == "highlight_text":
        targets = set(c.get("target_unit_ids") or [])
        chosen = set(answer or [])
        exact = chosen == targets
        return _net(len(chosen & targets), len(chosen - targets), len(targets)), exact

    return 0.0, False


def grade_question(entry: dict, answer: Any) -> dict[str, Any]:
    """Grade one answer against its frozen question."""
    qtype = entry["question_type"]
    c = entry.get("config") or {}
    points = float(entry.get("points") or 0)
    answered = answer is not None and answer != [] and answer != {}

    if qtype == "rating_scale" and not c.get("graded"):
        return {
            "points_possible": 0.0,
            "points_awarded": 0.0,
            "correct": None,
            "status": UNGRADED,
        }
    if qtype in MANUAL_TYPES:
        if not answered:
            return {
                "points_possible": points,
                "points_awarded": 0.0,
                "correct": False,
                "status": AUTO,
            }
        return {
            "points_possible": points,
            "points_awarded": None,
            "correct": None,
            "status": PENDING,
        }
    if not answered:
        fraction, exact = 0.0, False
    else:
        fraction, exact = _fraction(entry, answer)
    partial = entry.get("scoring_mode") == "partial"
    earned = points * (fraction if partial else float(exact))
    result: dict[str, Any] = {
        "points_possible": points,
        "points_awarded": round(earned, 4),
        "correct": exact,
        "status": AUTO,
    }
    # An author can ask an officer to look at every auto-graded text or
    # numeric answer; the automatic grade is kept as a suggestion.
    if answered and c.get("manual_review"):
        result.update(
            status=PENDING,
            points_awarded=None,
            correct=None,
            suggested_points=round(earned, 4),
        )
    return result


def grade_attempt(snapshot: list[dict], answers: dict[str, Any]) -> dict[str, dict]:
    """Every question's result, by question id."""
    return {q["id"]: grade_question(q, (answers or {}).get(q["id"])) for q in snapshot}


def pending_count(results: dict[str, dict]) -> int:
    return sum(1 for r in results.values() if r.get("status") == PENDING)


def totals(results: dict[str, dict]) -> tuple[float, float]:
    """(points earned, points possible). Pending answers count as possible
    but not yet earned; callers finalize only once none is pending."""
    earned = sum(float(r.get("points_awarded") or 0) for r in results.values())
    possible = sum(float(r.get("points_possible") or 0) for r in results.values())
    return round(earned, 4), round(possible, 4)


def score_percent(earned: float, possible: float) -> float:
    return round_half_up(earned / possible * 100, 2) if possible else 0.0


def apply_officer_grade(
    result: dict, points_awarded: float, feedback: Optional[str], officer_id: str
) -> dict:
    """An officer's grade on one answer, bounded by what it is worth."""
    possible = float(result.get("points_possible") or 0)
    if result.get("status") == UNGRADED or possible <= 0:
        raise ValueError("This question is not graded")
    if points_awarded > possible + 1e-9:
        raise ValueError(f"A grade cannot exceed the question's {possible:g} points")
    updated = dict(result)
    if "auto_points" not in updated and result.get("status") == AUTO:
        updated["auto_points"] = result.get("points_awarded")
    updated.update(
        points_awarded=round(points_awarded, 4),
        correct=abs(points_awarded - possible) <= 1e-9,
        status=OFFICER,
        feedback=(feedback or "").strip() or None,
        graded_by=officer_id,
    )
    return updated
