"""Fulfilling a request refuses a return date in the past (B3 pass 9, INV2-43).

The future-date rule was added to ``CheckOutCreate`` and the temporary
assignment, but a request fulfilled as a checkout or an assignment went
through ``EquipmentRequestFulfill``, which had none: the loan was overdue the
moment it was made.
"""

from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from app.schemas.inventory import EquipmentRequestFulfill

pytestmark = [pytest.mark.unit]


def test_a_past_return_date_is_refused():
    yesterday = datetime.now(timezone.utc) - timedelta(days=1)
    with pytest.raises(ValidationError, match="must be in the future"):
        EquipmentRequestFulfill(
            fulfillment_type="checkout", expected_return_at=yesterday
        )


def test_a_future_return_date_is_accepted():
    tomorrow = datetime.now(timezone.utc) + timedelta(days=1)
    body = EquipmentRequestFulfill(
        fulfillment_type="checkout", expected_return_at=tomorrow
    )
    assert body.expected_return_at == tomorrow


def test_no_return_date_is_still_accepted():
    body = EquipmentRequestFulfill(fulfillment_type="issuance")
    assert body.expected_return_at is None


def test_an_issuance_ignores_a_past_date():
    # An issuance stores no return date, so a stale one from the form is not
    # a reason to refuse it.
    yesterday = datetime.now(timezone.utc) - timedelta(days=1)
    body = EquipmentRequestFulfill(
        fulfillment_type="issuance", expected_return_at=yesterday
    )
    assert body.fulfillment_type == "issuance"


@pytest.mark.parametrize("method", ["checkout", "assignment"])
def test_both_holding_methods_refuse_a_past_date(method):
    yesterday = datetime.now(timezone.utc) - timedelta(days=1)
    with pytest.raises(ValidationError, match="must be in the future"):
        EquipmentRequestFulfill(fulfillment_type=method, expected_return_at=yesterday)
