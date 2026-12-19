"""Every in-app category the code writes has a decision about its subjects.

The Recipients tab lists an in-app category's subject lines only when the
category is in ``SUBJECT_SAFE_CATEGORIES``. Anything else is hidden, so a new
category is safe by default, but nobody is told it needs reading. This sweep
finds the categories the app writes and fails on one that is in neither set.

It follows a category given as a literal, a module constant (in any module,
by name) or a ``NotificationCategory`` member. A category passed through a
function parameter is found at the caller that names it; one built at run
time is not found at all, and stays hidden.
"""

import ast
import re
from collections import defaultdict
from functools import lru_cache
from pathlib import Path

import pytest

from app.models.notification import NotificationCategory
from app.services.recipient_report_service import (
    SUBJECT_HIDDEN_CATEGORIES,
    SUBJECT_SAFE_CATEGORIES,
    is_sensitive_message,
)

pytestmark = [pytest.mark.unit]

APP = Path(__file__).resolve().parent.parent / "app"


_CONSTANT = re.compile(r'^\s*([A-Z][A-Z0-9_]*)(?::[^=]+)?\s*=\s*"([^"]*)"\s*$', re.M)


def _sources() -> list[str]:
    return [path.read_text() for path in sorted(APP.rglob("*.py"))]


def _string_constants(sources: list[str]) -> dict[str, set[str]]:
    """Every ``NAME = "text"`` in the app, by name.

    Matched as text: parsing all of ``app/`` to find them takes longer than
    the suite's per-test timeout allows.
    """
    found: dict[str, set[str]] = defaultdict(set)
    for source in sources:
        for name, value in _CONSTANT.findall(source):
            found[name].add(value)
    return found


def _resolve(node: ast.expr, constants: dict[str, set[str]]) -> set[str]:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value}
    if isinstance(node, ast.Name):
        return constants.get(node.id, set())
    if isinstance(node, ast.Attribute):
        if ast.unparse(node.value).endswith("NotificationCategory"):
            return {NotificationCategory[node.attr].value}
        return constants.get(node.attr, set())
    return set()


@lru_cache(maxsize=1)
def _written_categories() -> frozenset[str]:
    sources = _sources()
    constants = _string_constants(sources)
    written: set[str] = set()
    for source in sources:
        if "category=" not in source:
            continue
        for node in ast.walk(ast.parse(source)):
            if not isinstance(node, ast.Call):
                continue
            keywords = {kw.arg: kw.value for kw in node.keywords if kw.arg}
            if "category" not in keywords:
                continue
            # A notification row itself, or a helper handed both halves of one.
            is_row = ast.unparse(node.func).endswith("NotificationLog")
            if is_row or "subject" in keywords:
                written |= _resolve(keywords["category"], constants)
    return frozenset(written)


def test_the_sweep_finds_the_categories_it_is_meant_to():
    written = _written_categories()

    # A literal, a module constant, an imported constant and an enum member.
    assert {
        "shift_decline",
        "member_archived",
        "attendance_waiver_update",
        "training",
    } <= written


def test_every_written_category_has_a_decision_about_its_subjects():
    undecided = sorted(
        category
        for category in _written_categories()
        if not is_sensitive_message(category)
        and category not in SUBJECT_SAFE_CATEGORIES
        and category not in SUBJECT_HIDDEN_CATEGORIES
    )

    assert undecided == [], (
        "Read the subject lines these in-app categories are written with, "
        "then add each to SUBJECT_SAFE_CATEGORIES (fixed wording, counts, "
        "dates) or SUBJECT_HIDDEN_CATEGORIES (a name, a title, a record's "
        f"text) in recipient_report_service.py: {undecided}"
    )


def test_no_category_is_decided_twice():
    assert SUBJECT_SAFE_CATEGORIES.isdisjoint(SUBJECT_HIDDEN_CATEGORIES)
    assert not [c for c in SUBJECT_SAFE_CATEGORIES if is_sensitive_message(c)]
