"""Every test in scripts/ is one CI's runner can see.

CI runs this directory with ``unittest discover``, which collects only methods
of ``unittest.TestCase`` classes. A file written as plain pytest functions
passes under pytest and is skipped by CI without a word: two files here were
never run by any build until 2026-12-23.

Run:  python -m unittest discover -s scripts -p 'test_*.py'
"""

import ast
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent


def uncollected_tests(source: str) -> list[str]:
    """Names of module-level tests ``unittest discover`` would not run."""
    return [
        node.name
        for node in ast.parse(source).body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        and node.name.startswith("test")
    ]


class TestsAreCollectedTest(unittest.TestCase):
    def test_no_file_defines_a_plain_test_function(self):
        skipped = {
            path.name: names
            for path in sorted(SCRIPTS.glob("test_*.py"))
            if (names := uncollected_tests(path.read_text(encoding="utf-8")))
        }
        assert (
            skipped == {}
        ), f"CI never runs these; move them into a TestCase: {skipped}"

    def test_a_plain_function_is_reported_and_a_method_is_not(self):
        source = (
            "def test_plain():\n    pass\n\n"
            "class T(unittest.TestCase):\n    def test_method(self):\n        pass\n"
        )
        assert uncollected_tests(source) == ["test_plain"]


if __name__ == "__main__":
    unittest.main()
