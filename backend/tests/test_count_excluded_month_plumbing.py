"""
Every grader call that says whether the current month is excluded also says
whether that month's training still counts.

``count_excluded_month`` (owner decision 2026-12-14) defaults to waiting for
month-end, so a caller that passes the department's ``org_include_current_month``
but not its companion would grade a department that counts the month as though
it did not, and the screens would disagree (CLAUDE.md pitfall 29). This sweep fails
on such a call.
"""

import ast
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

APP = Path(__file__).resolve().parent.parent / "app"

# Calls that take the department's exclude-month flag but read no record
# dates: they resolve windows only, so the companion has nothing to change.
WINDOW_ONLY = {
    "requirement_as_of",
    "resolve_as_of_date",
    "graded_records_clause",
    "load_graded_records",
    "load_credited_shift_dates",
    "load_evaluation_credits",
    "_preload_window",
    "effective_include_current_month",
}


def _name(func: ast.expr) -> str:
    if isinstance(func, ast.Attribute):
        return func.attr
    if isinstance(func, ast.Name):
        return func.id
    return ""


def test_every_graded_call_passes_count_excluded_month():
    missing = []
    for path in sorted(APP.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            keywords = {k.arg for k in node.keywords}
            if "org_include_current_month" not in keywords:
                continue
            if _name(node.func) in WINDOW_ONLY:
                continue
            if "count_excluded_month" not in keywords:
                missing.append(
                    f"{path.relative_to(APP.parent)}:{node.lineno} "
                    f"{_name(node.func)}"
                )
    assert missing == []
