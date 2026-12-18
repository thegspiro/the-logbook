"""``app.services`` must not import its submodules when the package loads.

The package ``__init__`` used to re-export four services, so importing any
``app.services.<x>`` submodule first ran ``organization_service``, and through
it a chain of schema imports. A schema that imports a service
(``schemas/member_audience.py`` imports ``app.services.member_audience``)
therefore re-entered ``app.schemas.event`` while it was half initialised, and
``import app.schemas.grant`` failed in a fresh interpreter.

The check runs in a subprocess: in this process the modules are already
loaded, which hides the cycle.
"""

import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    "module",
    ["app.schemas.grant", "app.schemas.attendance_waiver", "app.schemas"],
)
def test_module_imports_in_a_fresh_interpreter(module):
    result = subprocess.run(
        [sys.executable, "-c", f"import {module}"],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr[-2000:]
