"""App review B22 pass 9: compliance and skills, database-free checks."""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.compliance_officer_service import ComplianceAttestationService

pytestmark = pytest.mark.unit


def _db_returning(rows):
    result = MagicMock()
    result.scalars.return_value.all.return_value = rows
    db = MagicMock()
    db.execute = AsyncMock(return_value=result)
    return db


class TestAttestationHistoryLeavesTheAuditRowAlone:
    """The history adds two keys to what it returns. It must add them to a
    copy: the dict it read is the audit row's own ``event_data``, and an audit
    record is not something a read may change, in memory or otherwise."""

    async def test_audit_row_event_data_is_not_modified(self):
        event_data = {"organization_id": "org-1", "period_year": 2026}
        row = SimpleNamespace(
            id=41,
            event_data=event_data,
            timestamp=datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc),
        )
        service = ComplianceAttestationService(_db_returning([row]))

        history = await service.get_attestation_history("org-1")

        assert history == [
            {
                "organization_id": "org-1",
                "period_year": 2026,
                "audit_log_id": 41,
                "timestamp": "2026-12-01T15:00:00+00:00",
            }
        ]
        assert row.event_data == {"organization_id": "org-1", "period_year": 2026}
