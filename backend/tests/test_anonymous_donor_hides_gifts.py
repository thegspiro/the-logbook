"""
An anonymous donor's gifts reach a view-only caller without the donor.

Owner decision, 2026-12-16: a donor's anonymous flag hides every gift of
theirs from ``fundraising.view``, whether or not the gift itself was marked
anonymous. The flag is on the donor's row, so each query that feeds a
view-only screen has to bring the donor with the gift; these run the real
queries, where a missing load would raise instead of passing unnoticed.
"""

import pytest

from app.models.grant import Donor
from app.services.donor_privacy import present_donation
from app.services.fundraising_service import FundraisingService
from tests.test_public_site_donors import _campaign, _department, _gift

pytestmark = pytest.mark.integration


async def _gift_from(db, org_id, *, donor_anonymous):
    donor = Donor(
        organization_id=org_id,
        first_name="Margaret",
        last_name="Okafor",
        is_anonymous=donor_anonymous,
    )
    db.add(donor)
    await db.flush()
    campaign = await _campaign(db, org_id)
    gift = await _gift(db, org_id, campaign.id, donor_id=donor.id)
    gift_id = gift.id
    # Read back from the database, as a request does, not from this session's
    # already-loaded objects.
    db.expire_all()
    return gift_id


async def _as_view_only(db, org_id, gift_id):
    service = FundraisingService(db)
    listed = await service.list_donations(org_id)
    one = await service.get_donation(gift_id, org_id)
    dashboard = await service.get_dashboard_data(org_id)
    return [
        present_donation(row, can_see_identity=False)
        for row in (listed[0], one, dashboard["recent_donations"][0])
    ]


async def test_an_anonymous_donors_named_gift_is_hidden_everywhere(db_session):
    org_id = await _department(db_session)
    gift_id = await _gift_from(db_session, org_id, donor_anonymous=True)
    for shown in await _as_view_only(db_session, org_id, gift_id):
        assert shown.donor_name is None
        assert shown.donor_id is None
        assert shown.is_anonymous is True


async def test_a_named_donors_gift_keeps_its_name(db_session):
    org_id = await _department(db_session)
    gift_id = await _gift_from(db_session, org_id, donor_anonymous=False)
    for shown in await _as_view_only(db_session, org_id, gift_id):
        assert shown.donor_name == "Margaret Okafor"
        assert shown.donor_id is not None
        assert shown.is_anonymous is False
