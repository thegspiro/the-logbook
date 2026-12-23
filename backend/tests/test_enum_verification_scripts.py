"""The two enum checks an operator runs by hand must work on a healthy database.

``verify_database_enums.py`` opened the async URL with a sync engine and read a
setting that does not exist, so it always stopped with a traceback.
``verify_all_enums.py`` could not be started from ``backend/`` at all, and
compared the database with a hand-written list that had fallen behind the
models, so a correct database was reported as wrong.
"""

import os
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent


def _run(script: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, f"scripts/{script}"],
        cwd=BACKEND,
        env=os.environ.copy(),
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


@pytest.mark.integration
@pytest.mark.usefixtures("_initialize_database")
@pytest.mark.timeout(90)
@pytest.mark.parametrize(
    ("script", "success"),
    [
        ("verify_database_enums.py", "ALL ENUMS VERIFIED"),
        ("verify_all_enums.py", "All ENUM values match the models"),
    ],
)
def test_the_script_passes_on_a_database_built_from_the_models(script, success):
    result = _run(script)

    assert result.returncode == 0, result.stdout + result.stderr
    assert success in result.stdout
