"""Security alert times carry a UTC offset (app review B23 pass 6, SEC2-3).

MySQL hands ``DateTime(timezone=True)`` columns back naive. Serialized with a
bare ``isoformat()``, an alert raised at 14:00Z reached the browser as
"2026-11-30T14:00:00", which ``new Date()`` reads as local time.
"""

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.services.security_monitoring import _alert_record_to_dict

pytestmark = pytest.mark.unit


def test_a_naive_stored_time_is_sent_as_utc():
    record = SimpleNamespace(
        id="a-1",
        alert_type="brute_force",
        threat_level="high",
        description="Five failed sign-ins",
        source_ip="203.0.113.9",
        user_id=None,
        details={},
        organization_id="org-1",
        timestamp=datetime(2026, 11, 30, 14, 0),
        acknowledged=True,
        acknowledged_at=datetime(2026, 11, 30, 14, 5),
        acknowledged_by="u-1",
        resolved=False,
        resolved_at=None,
        resolved_by=None,
        resolution_note=None,
    )
    out = _alert_record_to_dict(record)
    assert out["timestamp"] == "2026-11-30T14:00:00+00:00"
    assert out["acknowledged_at"] == "2026-11-30T14:05:00+00:00"
    assert out["resolved_at"] is None


def test_an_aware_time_is_normalized_to_utc():
    from app.services.security_monitoring import _iso

    from_new_york = datetime.fromisoformat("2026-11-30T09:00:00-05:00")
    assert _iso(from_new_york) == "2026-11-30T14:00:00+00:00"
    assert _iso(datetime(2026, 1, 1, tzinfo=timezone.utc)) == (
        "2026-01-01T00:00:00+00:00"
    )
