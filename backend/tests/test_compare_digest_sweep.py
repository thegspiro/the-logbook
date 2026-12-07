"""Every constant-time comparison goes through ``text_equals``.

``hmac.compare_digest`` raises ``TypeError`` on a ``str`` holding any
non-ASCII character, so a caller comparing request text with it answers a
stray byte with a 500 instead of a refusal. ``app/utils/constant_time.py``
compares UTF-8 bytes instead; ``test_constant_time_text_equals.py`` proves it
and its callers. This sweep keeps a new caller from reaching for the raw
function, which is the obvious thing to reach for. It matches on the AST, so a
docstring naming the banned call is not flagged.
"""

import ast
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
ROOTS = (BACKEND / "app", BACKEND / "scripts")

#: The one module allowed to call ``compare_digest``: it wraps it.
CONSTANT_TIME = BACKEND / "app" / "utils" / "constant_time.py"

pytestmark = pytest.mark.unit


def _calls(source: str) -> list[int]:
    """Lines calling ``compare_digest`` by attribute or by bare name."""
    lines = []
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        name = (
            func.attr
            if isinstance(func, ast.Attribute)
            else func.id if isinstance(func, ast.Name) else None
        )
        if name == "compare_digest":
            lines.append(node.lineno)
    return lines


def test_compare_digest_is_called_only_by_text_equals():
    offenders = []
    for root in ROOTS:
        for path in sorted(root.rglob("*.py")):
            if path == CONSTANT_TIME:
                continue
            for line in _calls(path.read_text(encoding="utf-8")):
                offenders.append(f"{path.relative_to(BACKEND)}:{line}")
    assert not offenders, (
        "Call app.utils.constant_time.text_equals instead of compare_digest, "
        "which raises on non-ASCII text:\n" + "\n".join(offenders)
    )


def test_the_wrapper_itself_is_where_the_sweep_expects():
    assert _calls(CONSTANT_TIME.read_text(encoding="utf-8"))


class TestTheDetectionItself:
    def test_an_attribute_call_is_found(self):
        assert _calls("import hmac\nhmac.compare_digest(a, b)\n") == [2]

    def test_a_bare_name_call_is_found(self):
        assert _calls("from secrets import compare_digest\ncompare_digest(a, b)\n")

    def test_a_mention_in_a_docstring_is_not(self):
        assert _calls('"""Use compare_digest(a, b) carefully."""\n') == []
