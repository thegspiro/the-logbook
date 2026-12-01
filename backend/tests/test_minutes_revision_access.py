"""App review B6 pass 7, MM7-7: an earlier approved version of executive
minutes stayed readable after the minutes were retyped.

``list_revisions`` and ``get_revision`` decided access by the minutes'
*current* type. Executive minutes approved as version 1, reopened, retyped to
a business meeting and approved again passed the restricted gate, and every
``minutes.view`` member could list version 1 and read its snapshot, which
holds the closed-session record. A restricted caller now never sees a
revision sealed while the minutes were executive.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.minute_service import MinuteService
from app.services.minutes_record_service import MinutesRecordService

pytestmark = pytest.mark.unit

ORG = "org-1"


def _revision(version: int, meeting_type: str):
    return SimpleNamespace(
        id=f"rev-{version}",
        version=version,
        snapshot={"meeting_type": meeting_type, "sections": ["closed text"]},
    )


EXECUTIVE_V1 = _revision(1, "executive")
BUSINESS_V2 = _revision(2, "business")


@pytest.fixture
def service(monkeypatch):
    monkeypatch.setattr(
        MinuteService,
        "get_minutes",
        AsyncMock(return_value=SimpleNamespace(id="m1")),
    )
    db = MagicMock()
    db.execute = AsyncMock()
    return MinutesRecordService(db)


def _listing(*revisions):
    return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: list(revisions)))


def _single(revision):
    return SimpleNamespace(scalar_one_or_none=lambda: revision)


class TestRestrictedRevisionReads:
    async def test_list_leaves_out_a_version_sealed_as_executive(self, service):
        service.db.execute.return_value = _listing(BUSINESS_V2, EXECUTIVE_V1)

        revisions = await service.list_revisions("m1", ORG, restricted=True)

        assert [r.version for r in revisions] == [2]

    async def test_get_refuses_a_version_sealed_as_executive(self, service):
        service.db.execute.return_value = _single(EXECUTIVE_V1)

        revision = await service.get_revision("m1", "rev-1", ORG, restricted=True)

        assert revision is None

    async def test_a_manager_still_sees_every_version(self, service):
        service.db.execute.return_value = _listing(BUSINESS_V2, EXECUTIVE_V1)

        revisions = await service.list_revisions("m1", ORG, restricted=False)

        assert [r.version for r in revisions] == [2, 1]

    async def test_a_restricted_reader_still_gets_a_business_version(self, service):
        service.db.execute.return_value = _single(BUSINESS_V2)

        revision = await service.get_revision("m1", "rev-2", ORG, restricted=True)

        assert revision is BUSINESS_V2

    @pytest.mark.parametrize(
        "snapshot",
        [None, {}, {"meeting_type": None}, {"meeting_type": 7}, {"meeting_type": ""}],
    )
    async def test_a_version_whose_type_cannot_be_read_is_withheld(
        self, service, snapshot
    ):
        """App review B6 pass 7 (from review): the gate failed open. A
        snapshot without a readable meeting type was treated as not executive
        and shown to a restricted reader."""
        unreadable = SimpleNamespace(id="rev-3", version=3, snapshot=snapshot)
        service.db.execute.return_value = _listing(BUSINESS_V2, unreadable)

        revisions = await service.list_revisions("m1", ORG, restricted=True)

        assert [r.version for r in revisions] == [2]
