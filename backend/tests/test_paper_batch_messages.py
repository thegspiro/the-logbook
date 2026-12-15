"""A paper batch's messages count votes, not ballots.

``record_manual_ballots`` returns the number of vote rows it wrote — one per
race a sheet marked — so four sheets over three offices came back as
"Recorded 11 paper ballot(s)". The sheet count is ``ballots_cast``; these
messages name the rows as votes.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.api.v1.endpoints import elections as endpoints
from app.schemas.election import ManualBallotsRequest, VoidManualBallotsRequest

pytestmark = [pytest.mark.unit]

USER = SimpleNamespace(id=uuid.uuid4(), organization_id=uuid.uuid4())


def _service(required: int) -> MagicMock:
    service = MagicMock()
    service.record_manual_ballots = AsyncMock(return_value=(11, "b1", None))
    service.get_required_attestations = AsyncMock(return_value=required)
    service.void_manual_ballot_batch = AsyncMock(return_value=(11, None))
    return service


@pytest.mark.parametrize("required", [0, 2])
async def test_recording_a_batch_counts_votes(required):
    payload = ManualBallotsRequest(
        entries=[{"candidate_id": str(uuid.uuid4()), "count": 11}]
    )
    with patch.object(endpoints, "ElectionService", return_value=_service(required)):
        body = await endpoints.record_manual_ballots(
            uuid.uuid4(), payload, db=MagicMock(), current_user=USER
        )
    assert body["message"].startswith("Recorded 11 paper vote(s)")
    assert "ballot(s)" not in body["message"]


async def test_voiding_a_batch_counts_votes():
    payload = VoidManualBallotsRequest(reason="Entered twice")
    with patch.object(endpoints, "ElectionService", return_value=_service(0)):
        body = await endpoints.void_manual_ballots(
            uuid.uuid4(), "b1", payload, db=MagicMock(), current_user=USER
        )
    assert body["message"] == "Voided 11 paper vote(s) from batch"
