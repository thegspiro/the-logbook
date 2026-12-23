"""Program completion needs the full recorded hours.

Owner decision (2026-12-13): compliance screens grade the quarter-hour figure
shown, but completing a training program does more than show a status. An
EVOC program certifies a driver on completion, so a program's hours
requirement is complete only once the recorded total reaches the target.
"""

import pytest

from app.models.training import RequirementProgressStatus, TrainingStatus
from app.services.training_compliance import RequirementEvaluation
from app.services.training_program_service import compliance_projection

pytestmark = pytest.mark.unit


def _hours(status: str, current: float, required: float, **kw) -> RequirementEvaluation:
    return RequirementEvaluation(
        status=status,
        progress_current=current,
        progress_required=required,
        progress_unit="hours",
        **kw,
    )


def test_a_total_met_only_on_the_shown_figure_does_not_complete_a_program():
    # 7h53m shows as 8 and meets 8 on compliance screens.
    ev = _hours(TrainingStatus.COMPLETED.value, 473 / 60, 8.0)

    status, value, pct = compliance_projection(ev)

    assert status == RequirementProgressStatus.IN_PROGRESS
    assert value == pytest.approx(473 / 60)
    assert pct == pytest.approx(473 / 60 / 8 * 100)
    assert pct < 100


def test_the_full_recorded_hours_complete_a_program():
    ev = _hours(TrainingStatus.COMPLETED.value, 8.0, 8.0)

    assert compliance_projection(ev)[0] == RequirementProgressStatus.COMPLETED


def test_float_drift_at_the_target_still_completes_a_program():
    ev = _hours(TrainingStatus.COMPLETED.value, 4.999999999999999, 5.0)

    assert compliance_projection(ev)[0] == RequirementProgressStatus.COMPLETED


def test_an_excused_requirement_still_completes_a_program():
    ev = _hours(TrainingStatus.COMPLETED.value, 0.0, 8.0, excused=True)

    assert compliance_projection(ev)[0] == RequirementProgressStatus.COMPLETED


@pytest.mark.parametrize("logged", [0.0, 4.0])
def test_a_target_prorated_to_nothing_keeps_the_hours_recorded(logged):
    # Leave covering the whole period leaves nothing owed (TR2-5).
    ev = _hours(TrainingStatus.COMPLETED.value, logged, 0.0, excused=True)

    status, value, pct = compliance_projection(ev)

    assert status == RequirementProgressStatus.COMPLETED
    assert value == logged
    assert pct == 100.0


def test_a_counted_requirement_is_unaffected():
    ev = RequirementEvaluation(
        status=TrainingStatus.COMPLETED.value,
        progress_current=4,
        progress_required=4,
        progress_unit="shifts",
    )

    assert compliance_projection(ev)[0] == RequirementProgressStatus.COMPLETED
