"""SCH2-100: free text on a shift, its seats and its requests is bounded.

The columns are MySQL ``TEXT``, 65,535 bytes. A longer value passed validation
and failed at the write as a general error; now the request names the field
(owner decision 2026-12-22).
"""

import pytest
from pydantic import ValidationError

from app.models.training import Shift, ShiftAssignment, ShiftSwapRequest, ShiftTimeOff
from app.schemas import scheduling as schemas
from app.schemas.column_bounds import TEXT_MAX_BYTES

pytestmark = pytest.mark.unit

FIELDS = [
    (schemas.ShiftCreate, "notes", Shift.notes),
    (schemas.ShiftUpdate, "notes", Shift.notes),
    (schemas.ShiftFinalizeRequest, "pass_down_notes", Shift.pass_down_notes),
    (schemas.ShiftCancelRequest, "reason", Shift.cancellation_reason),
    (schemas.ShiftAssignmentCreate, "notes", ShiftAssignment.notes),
    (schemas.ShiftAssignmentUpdate, "notes", ShiftAssignment.notes),
    (schemas.ShiftSwapRequestCreate, "reason", ShiftSwapRequest.reason),
    (schemas.ShiftSwapReview, "reviewer_notes", ShiftSwapRequest.reviewer_notes),
    (schemas.ShiftTimeOffCreate, "reason", ShiftTimeOff.reason),
    (schemas.ShiftTimeOffReview, "reviewer_notes", ShiftTimeOff.reviewer_notes),
]


def _refused_fields(schema, field, value):
    try:
        schema(**{field: value})
    except ValidationError as refused:
        # Other required fields are missing on purpose; only this one is asked.
        return {error["loc"][0] for error in refused.errors()}
    return set()


@pytest.mark.parametrize(("schema", "field", "column"), FIELDS)
def test_the_limit_is_the_columns_own(schema, field, column):
    assert column.type.__class__.__name__ == "Text"
    assert field not in _refused_fields(schema, field, "a" * TEXT_MAX_BYTES)
    assert field in _refused_fields(schema, field, "a" * (TEXT_MAX_BYTES + 1))


def test_the_limit_counts_bytes_not_characters():
    # Two bytes each, so half as many fit.
    fits = "\u00e9" * (TEXT_MAX_BYTES // 2)
    assert "reason" not in _refused_fields(
        schemas.ShiftTimeOffCreate, "reason", fits + "a"
    )
    assert "reason" in _refused_fields(
        schemas.ShiftTimeOffCreate, "reason", fits + "aa"
    )
