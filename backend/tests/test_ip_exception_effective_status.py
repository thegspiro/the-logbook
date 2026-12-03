"""
An approval whose window has ended reads as expired on the wire.

The daily sweep is what flips an approval to EXPIRED, so for up to a day after
``valid_until`` the row still says APPROVED. The member and admin lists showed
it as "Approved" and offered Revoke on an exception that no longer allowed
anything. ``effectiveStatus`` reports what the row means now, by the same rule
the service's ``_live_or_pending`` applies in SQL.
"""

from datetime import datetime, timedelta, timezone
from typing import Any

import pytest

from app.schemas.ip_security import IPExceptionResponse

pytestmark = pytest.mark.unit


def _row(approval_status: str, valid_until: datetime) -> dict[str, Any]:
    return {
        "id": "ex-1",
        "ip_address": "203.0.113.50",
        "exception_type": "country_block",
        "reason": "Deployed overseas",
        "user_id": "u-1",
        "organization_id": "org-1",
        "requested_duration_days": 7,
        "valid_until": valid_until,
        "approval_status": approval_status,
        "requested_by": "u-1",
    }


def test_lapsed_approval_reads_expired():
    lapsed = datetime.now(timezone.utc) - timedelta(hours=2)

    body = IPExceptionResponse.model_validate(_row("approved", lapsed)).model_dump(
        by_alias=True
    )

    assert body["effectiveStatus"] == "expired"
    assert body["approvalStatus"] == "approved"


def test_lapsed_approval_stored_naive_reads_expired():
    # MySQL hands DATETIME back without tzinfo; the value is UTC.
    lapsed = (datetime.now(timezone.utc) - timedelta(hours=2)).replace(tzinfo=None)

    response = IPExceptionResponse.model_validate(_row("approved", lapsed))

    assert response.effective_status == "expired"


def test_live_approval_reads_approved():
    live = datetime.now(timezone.utc) + timedelta(days=3)

    body = IPExceptionResponse.model_validate(_row("approved", live)).model_dump(
        by_alias=True
    )

    assert body["effectiveStatus"] == "approved"


@pytest.mark.parametrize("status", ["pending", "rejected", "revoked", "expired"])
def test_other_statuses_pass_through(status: str):
    lapsed = datetime.now(timezone.utc) - timedelta(days=1)

    response = IPExceptionResponse.model_validate(_row(status, lapsed))

    assert response.effective_status == status
