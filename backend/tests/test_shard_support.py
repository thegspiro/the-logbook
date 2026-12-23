"""``--shard INDEX/TOTAL``: every test file runs on exactly one leg.

The integration job is split across runners by ``tests/shard_support.py``. The
failure these tests exist to prevent is silent: a file that no leg selects is
never run, and every leg still passes.
"""

from __future__ import annotations

import re
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from tests import conftest
from tests.shard_support import file_of, parse_shard, shard_of, split_items

pytestmark = pytest.mark.unit

_TESTS_DIR = Path(__file__).resolve().parent
_CI_WORKFLOW = _TESTS_DIR.parents[1] / ".github" / "workflows" / "ci.yml"


def _test_files() -> list[str]:
    return sorted(f"tests/{path.name}" for path in _TESTS_DIR.glob("test_*.py"))


class TestParseShard:
    @pytest.mark.parametrize(
        ("value", "expected"),
        [("1/3", (1, 3)), ("3/3", (3, 3)), ("1/1", (1, 1)), ("12/40", (12, 40))],
    )
    def test_reads_index_and_total(self, value: str, expected: tuple[int, int]) -> None:
        assert parse_shard(value) == expected

    @pytest.mark.parametrize(
        "value",
        ["", "3", "0/3", "4/3", "1/0", "-1/3", "1/-3", "a/3", "1/b", "1/3/5", " 1/3"],
    )
    def test_refuses_anything_else(self, value: str) -> None:
        with pytest.raises(ValueError, match="--shard"):
            parse_shard(value)


class TestShardOf:
    def test_is_the_same_on_every_runner(self) -> None:
        # Pinned values. If these move, the hash changed, and two runners on
        # different versions of this file would disagree about who runs what.
        assert shard_of("tests/test_encrypt_rsvp_needs_migration.py", 3) == 1
        assert shard_of("tests/test_like_escaping.py", 3) == 2
        assert shard_of("tests/test_event_lifecycle.py", 3) == 3

    @pytest.mark.parametrize("total", [1, 2, 3, 4, 7])
    def test_every_file_is_on_exactly_one_shard(self, total: int) -> None:
        files = _test_files()
        legs = [
            {name for name in files if shard_of(name, total) == index}
            for index in range(1, total + 1)
        ]
        assert sum(len(leg) for leg in legs) == len(files)
        assert set().union(*legs) == set(files)

    def test_no_leg_of_three_is_starved_or_overloaded(self) -> None:
        files = _test_files()
        sizes = [
            sum(1 for name in files if shard_of(name, 3) == index)
            for index in (1, 2, 3)
        ]
        # A third each, give or take a quarter of that.
        expected = len(files) / 3
        assert min(sizes) > expected * 0.75
        assert max(sizes) < expected * 1.25

    def test_a_file_keeps_all_of_its_tests(self) -> None:
        assert file_of("tests/test_a.py::TestThing::test_one[x::y]") == (
            "tests/test_a.py"
        )


class TestSplitItems:
    def test_keeps_whole_files_in_their_order(self) -> None:
        nodeids = [
            f"{name}::test_{number}"
            for name in ("tests/test_a.py", "tests/test_b.py", "tests/test_c.py")
            for number in (1, 2)
        ]
        seen: list[str] = []
        for index in (1, 2):
            kept, dropped = split_items(nodeids, nodeids, index, 2)
            assert sorted(kept + dropped) == sorted(nodeids)
            assert kept == [n for n in nodeids if n in kept]
            assert {shard_of(file_of(nodeid), 2) for nodeid in kept} <= {index}
            seen.extend(kept)
        assert sorted(seen) == sorted(nodeids)


class _Hook:
    def __init__(self) -> None:
        self.deselected: list[Any] = []

    def pytest_deselected(self, items: list[Any]) -> None:
        self.deselected.extend(items)


def _config(shard: str | None) -> Any:
    return SimpleNamespace(getoption=lambda name: shard, hook=_Hook())


def _items() -> list[Any]:
    return [
        SimpleNamespace(nodeid=f"tests/test_{name}.py::test_it")
        for name in ("a", "b", "c", "d", "e", "f", "g", "h")
    ]


class TestTheCollectionHook:
    def test_without_the_option_every_test_runs(self) -> None:
        config, items = _config(None), _items()
        conftest.pytest_collection_modifyitems(config, items)
        assert len(items) == 8
        assert config.hook.deselected == []

    def test_the_legs_together_run_each_test_once(self) -> None:
        ran: list[str] = []
        for index in (1, 2, 3):
            config, items = _config(f"{index}/3"), _items()
            conftest.pytest_collection_modifyitems(config, items)
            assert len(items) + len(config.hook.deselected) == 8
            ran.extend(item.nodeid for item in items)
        assert sorted(ran) == sorted(item.nodeid for item in _items())

    def test_a_mistyped_shard_stops_the_run(self) -> None:
        with pytest.raises(pytest.UsageError, match="between 1 and TOTAL"):
            conftest.pytest_collection_modifyitems(_config("4/3"), _items())


class TestTheWorkflowAgreesWithItself:
    """The shard total is written four times in ci.yml's integration job."""

    def _job(self) -> str:
        workflow = _CI_WORKFLOW.read_text(encoding="utf-8")
        start = workflow.index("\n  backend-test-integration:\n")
        following = re.search(r"\n  [a-z][a-z0-9-]*:\n", workflow[start + 1 :])
        assert following is not None
        return workflow[start : start + 1 + following.start()]

    def test_every_leg_names_the_number_of_legs_there_are(self) -> None:
        job = self._job()
        matrix = re.search(r"^        shard: \[([0-9, ]+)\]$", job, re.MULTILINE)
        assert matrix is not None
        legs = [int(part) for part in matrix.group(1).split(",")]
        total = len(legs)
        assert legs == list(range(1, total + 1))

        command = re.findall(r"--shard=\$\{\{ matrix\.shard \}\}/(\d+)", job)
        assert command == [str(total)]
        labels = re.findall(
            r"Backend Integration Tests \(\$\{\{ matrix\.db\.name \}\} "
            r"\$\{\{ matrix\.shard \}\}/(\d+)\)",
            job,
        )
        assert labels == [str(total), str(total)]

    def test_each_leg_uploads_its_own_report(self) -> None:
        # Two legs uploading under one artifact name fail the second upload.
        assert (
            "backend-integration-reports-${{ matrix.db.slug }}-${{ matrix.shard }}"
            in self._job()
        )
