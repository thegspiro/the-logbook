"""No test module reads the clock when it is imported.

A module-level ``NOW = datetime.now(timezone.utc)`` is read once, during
collection, and used by tests that run many minutes later; a module-level
``TODAY = date.today()`` is yesterday's date for every test that runs after a
midnight the run crosses. Both fail only at some times of day. A module reads
its clock in a function registered with ``tests.clock_support.reread_each_test``
instead, so each test starts from values read at that moment.
"""

import ast
from functools import lru_cache
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

TESTS = Path(__file__).resolve().parent

# date.today(), datetime.now(...), datetime.utcnow(), datetime.today(), and the
# same through the module: datetime.date.today(), datetime.datetime.now(...).
_CLOCK_READS = {"today", "now", "utcnow"}
_CLOCK_OWNERS = {"date", "datetime"}


def _evaluated_now(node: ast.AST):
    """The nodes evaluated when ``node`` is: a lambda's body runs later."""
    yield node
    for child in ast.iter_child_nodes(node):
        if not isinstance(child, ast.Lambda):
            yield from _evaluated_now(child)


def _reads_the_clock(node: ast.AST) -> bool:
    for call in _evaluated_now(node):
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute)):
            continue
        if call.func.attr not in _CLOCK_READS:
            continue
        owner = call.func.value
        name = (
            owner.attr
            if isinstance(owner, ast.Attribute)
            else getattr(owner, "id", None)
        )
        if name in _CLOCK_OWNERS:
            return True
    return False


def _parsed(path: Path) -> ast.Module:
    return ast.parse(path.read_text(), filename=str(path))


def _import_time_reads(path: Path, tree: ast.Module) -> list[str]:
    found = []
    for stmt in tree.body:
        if isinstance(stmt, (ast.Assign, ast.AnnAssign)) and stmt.value is not None:
            if _reads_the_clock(stmt.value):
                found.append(f"{path.name}:{stmt.lineno}")
    return found


def _clock_names(tree: ast.Module) -> set[str]:
    """The names a module takes from its _clock(): ``NOW, X = _clock().values()``."""
    names: set[str] = set()
    for stmt in tree.body:
        if not (isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Call)):
            continue
        func = stmt.value.func
        if not (isinstance(func, ast.Attribute) and func.attr == "values"):
            continue
        for target in stmt.targets:
            elements = target.elts if isinstance(target, ast.Tuple) else [target]
            names.update(e.id for e in elements if isinstance(e, ast.Name))
    return names


def _frozen_clock_defaults(path: Path, tree: ast.Module) -> list[str]:
    """Defaults that capture a clock name: evaluated once, at definition."""
    names = _clock_names(tree)
    if not names:
        return []
    found = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            continue
        defaults = node.args.defaults + [d for d in node.args.kw_defaults if d]
        for default in defaults:
            if {n.id for n in ast.walk(default) if isinstance(n, ast.Name)} & names:
                found.append(f"{path.name}:{node.lineno}")
    return found


def _decorator_reads(path: Path, tree: ast.Module) -> list[str]:
    """Decorator arguments that read the clock, directly or through one of the
    module's own functions: ``parametrize("at", [_later(-1)])`` is evaluated
    once, at collection."""
    functions = (ast.FunctionDef, ast.AsyncFunctionDef)
    helpers = {stmt.name: stmt for stmt in tree.body if isinstance(stmt, functions)}
    classes = [stmt for stmt in tree.body if isinstance(stmt, ast.ClassDef)]
    decorated = [*helpers.values(), *classes]
    for cls in classes:
        decorated += [stmt for stmt in cls.body if isinstance(stmt, functions)]
    found = []
    for node in decorated:
        for decorator in node.decorator_list:
            called = [
                helpers[call.func.id]
                for call in _evaluated_now(decorator)
                if isinstance(call, ast.Call)
                and isinstance(call.func, ast.Name)
                and call.func.id in helpers
            ]
            if _reads_the_clock(decorator) or any(map(_reads_the_clock, called)):
                found.append(f"{path.name}:{decorator.lineno}")
    return found


@lru_cache(maxsize=None)
def _sweep() -> dict[str, list[str]]:
    """Each check's hits. One pass, because parsing the tree is what takes the
    time; the trees are not kept, which would cost more than parsing again."""
    checks = (_import_time_reads, _frozen_clock_defaults, _decorator_reads)
    hits: dict[str, list[str]] = {check.__name__: [] for check in checks}
    for path in sorted(TESTS.rglob("*.py")):
        tree = _parsed(path)
        for check in checks:
            hits[check.__name__] += check(path, tree)
    return hits


def test_no_test_module_reads_the_clock_at_import():
    offenders = _sweep()["_import_time_reads"]
    assert offenders == [], (
        "These module-level assignments read the clock when the file is "
        "imported, so the tests that use them run against a stale time, or "
        "yesterday's date once the run crosses midnight. Move them into a "
        "_clock() function registered with tests.clock_support."
        "reread_each_test: " + ", ".join(offenders)
    )


def test_no_default_argument_freezes_a_clock_value():
    offenders = _sweep()["_frozen_clock_defaults"]
    assert offenders == [], (
        "These functions take a clock value as a parameter default, which is "
        "evaluated once when the function is defined at import, so the "
        "per-test refresh never reaches it. Default to None and read the "
        "name in the body: " + ", ".join(offenders)
    )


def test_no_decorator_reads_the_clock():
    offenders = _sweep()["_decorator_reads"]
    assert offenders == [], (
        "These decorators read the clock when the file is collected, so the "
        "case runs against a stale time. Pass a lambda and call it in the "
        "test: " + ", ".join(offenders)
    )


def test_a_decorator_reading_the_clock_is_seen(tmp_path):
    module = tmp_path / "test_example.py"
    module.write_text(
        "def _later():\n"
        "    return datetime.now()\n"
        "@pytest.mark.parametrize('at', [_later()])\n"
        "def test_a(at): ...\n"
        "@pytest.mark.parametrize('at', [date.today()])\n"
        "def test_b(at): ...\n"
        "@pytest.mark.parametrize('at', [lambda: _later()])\n"
        "def test_c(at): ...\n"
    )
    assert _decorator_reads(module, _parsed(module)) == [
        "test_example.py:3",
        "test_example.py:5",
    ]


def test_a_default_naming_a_clock_value_is_seen(tmp_path):
    module = tmp_path / "test_example.py"
    module.write_text(
        "NOW, SOON = _clock().values()\n"
        "def made(at=SOON):\n"
        "    return at\n"
        "def fine(at=None):\n"
        "    return at or SOON\n"
    )
    assert _frozen_clock_defaults(module, _parsed(module)) == ["test_example.py:2"]


def test_the_sweep_sees_each_shape_it_names():
    source = (
        "from datetime import date, datetime, timezone\n"
        "import datetime as dt\n"
        "A = date.today()\n"
        "B = datetime.now(timezone.utc)\n"
        "C = datetime.utcnow()\n"
        "D = dt.date.today()\n"
        "E: object = dt.datetime.now()\n"
        "F = (datetime.now(timezone.utc) + 1).isoformat()\n"
        "G = datetime(2026, 1, 1)\n"
        "H = st.builds(lambda m: datetime.now() + m, st.integers())\n"
        "def later():\n"
        "    return date.today()\n"
    )
    tree = ast.parse(source)
    flagged = [
        stmt.targets[0].id if isinstance(stmt, ast.Assign) else stmt.target.id
        for stmt in tree.body
        if isinstance(stmt, (ast.Assign, ast.AnnAssign))
        and stmt.value is not None
        and _reads_the_clock(stmt.value)
    ]
    assert flagged == ["A", "B", "C", "D", "E", "F"]
