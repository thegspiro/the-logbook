"""
App review B23 pass 7: the IP-exception free-text fields are bounded by their
column.

They are TEXT columns (65,535 bytes), and a request schema with no
``max_length`` let any member post a longer value, which MySQL refused at the
insert with ``DataError 1406``: a 500 in place of the 422 the schema owes.
The cap is the column's, in four-byte characters, so nothing that fits the
column is refused.
"""

import pytest
from pydantic import ValidationError

from app.schemas.ip_security import (
    TEXT_COLUMN_MAX_CHARS,
    CountryBlockRuleCreate,
    IPExceptionApprove,
    IPExceptionReject,
    IPExceptionRequestCreate,
    IPExceptionRevoke,
)

pytestmark = pytest.mark.unit

_REQUEST = {
    "ip_address": "198.51.100.7",
    "reason": "Travelling",
    "requested_duration_days": 7,
    "use_case": "travel",
}

CASES = [
    (IPExceptionRequestCreate, _REQUEST, "reason"),
    (IPExceptionRequestCreate, _REQUEST, "description"),
    (IPExceptionApprove, {}, "approval_notes"),
    (IPExceptionReject, {"rejection_reason": "No"}, "rejection_reason"),
    (IPExceptionRevoke, {"revoke_reason": "Left"}, "revoke_reason"),
    (CountryBlockRuleCreate, {"country_code": "RU", "reason": "Abuse"}, "reason"),
]


def test_the_cap_fits_a_text_column_of_four_byte_characters():
    assert TEXT_COLUMN_MAX_CHARS * 4 <= 65535


@pytest.mark.parametrize(("schema", "base", "field"), CASES)
def test_a_value_longer_than_the_column_is_refused(schema, base, field):
    with pytest.raises(ValidationError):
        schema(**{**base, field: "x" * (TEXT_COLUMN_MAX_CHARS + 1)})


@pytest.mark.parametrize(("schema", "base", "field"), CASES)
def test_a_value_that_fits_the_column_is_accepted(schema, base, field):
    value = "x" * TEXT_COLUMN_MAX_CHARS
    assert getattr(schema(**{**base, field: value}), field) == value
