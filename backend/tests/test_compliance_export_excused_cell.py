"""The compliance CSV/PDF prints a requirement excused for the whole period as
"Excused", not "Met".

Owner decision 2026-12-01 (#4856): such a requirement counts as met, but no
screen may present it as the member having met it. The matrix, My Training
and the printout say "Excused"; the export said "Met".
"""

from dataclasses import replace
from types import SimpleNamespace

import pytest

from app.services.training_compliance import RequirementEvaluation
from app.services.training_enhancement_service import _requirement_cells

pytestmark = pytest.mark.unit


def _compliance(*evaluations):
    return SimpleNamespace(evaluations=tuple(evaluations))


def test_an_excused_requirement_prints_excused():
    excused = SimpleNamespace(id="r1")
    met = SimpleNamespace(id="r2")
    done = RequirementEvaluation(status="completed")

    cells = _requirement_cells(
        [excused, met],
        _compliance((excused, replace(done, excused=True)), (met, done)),
    )

    assert cells == ["Excused", "Met"]
