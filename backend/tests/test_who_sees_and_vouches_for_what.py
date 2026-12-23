"""Who may see, or vouch for, what: owner decisions of 2026-12-15 and -16.

Each class is one decision, named by its id in ``docs/KNOWN_LIMITATIONS.md``.
The handlers are called directly, so a gate that is only a route dependency is
read off the route table instead.
"""

from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.dependencies import PermissionChecker
from app.api.v1.endpoints import (
    analytics,
    events,
    facilities,
    finance,
    grants,
    inventory,
    scheduling,
)
from app.models.event import Event, EventType
from app.models.finance import MemberDues
from app.models.grant import Donor, Pledge, PledgeStatus
from app.models.inventory import InventoryCategory, ItemType
from app.models.user import UserStatus
from app.services.donor_privacy import present_donation
from tests.test_inventory_never_inspected import _item
from tests.test_public_site_donors import _campaign, _department, _gift
from tests.test_zeffy_sync_service import _dues, _member


def _user(*permissions: str, user_id: str = "me", org_id: str = "org"):
    return SimpleNamespace(
        id=user_id,
        organization_id=org_id,
        status=UserStatus.ACTIVE,
        rank=None,
        positions=[SimpleNamespace(permissions=list(permissions))],
    )


def _gate(router, method: str, path: str) -> set[str]:
    """The permissions the route's own dependency accepts."""
    route = next(
        r for r in router.routes if r.path == path and method in (r.methods or set())
    )
    return {
        permission
        for dependency in route.dependant.dependencies
        if isinstance(dependency.call, PermissionChecker)
        for permission in dependency.call.required_permissions
    }


@pytest.mark.unit
class TestOnlyTheServerRecordsCheckIns:
    """RPT2-33."""

    @pytest.mark.parametrize(
        "event_type",
        [
            "qr_scan",
            "check_in_success",
            "check_in_failure",
            # MySQL compares this equal to the one above.
            "QR_Scan",
        ],
    )
    def test_a_posted_scan_or_check_in_is_refused(self, event_type):
        with pytest.raises(ValidationError, match="recorded by the server"):
            analytics.AnalyticsEventCreate(event_type=event_type)

    @pytest.mark.parametrize(
        "event_type",
        # MySQL also ignores accents, trailing spaces and zero-width characters.
        ["check_in_success ", "qr_scán", "ｑｒ_scan", "qr\u200b_scan", ""],
    )
    def test_a_look_alike_name_is_refused(self, event_type):
        with pytest.raises(ValidationError, match="may use only letters"):
            analytics.AnalyticsEventCreate(event_type=event_type)

    def test_other_events_are_still_accepted(self):
        event = analytics.AnalyticsEventCreate(event_type="page_view")
        assert event.event_type == "page_view"


@pytest.mark.unit
class TestIssuingAnAccessKey:
    """FAC2-51."""

    def test_it_asks_for_what_revoking_one_does(self):
        issue = _gate(facilities.router, "POST", "/access-keys")
        revoke = _gate(facilities.router, "PATCH", "/access-keys/{key_id}")
        assert issue == revoke == {"facilities.edit", "facilities.manage"}


@pytest.mark.unit
class TestAnEventsAttachments:
    """EV2-44."""

    ATTACHMENTS = [
        {"id": "a1", "file_name": "readahead.pdf", "file_path": "/uploads/org/x.pdf"}
    ]

    def _event(self, event_type=EventType.BUSINESS_MEETING):
        return Event(event_type=event_type, attachments=self.ATTACHMENTS)

    async def _listed(self, monkeypatch, event, user):
        monkeypatch.setattr(
            events, "_load_event_for_attachment_read", AsyncMock(return_value=event)
        )
        return await events.list_event_attachments("e1", db=object(), current_user=user)

    async def test_a_member_is_not_told_the_storage_path(self, monkeypatch):
        listed = await self._listed(monkeypatch, self._event(), _user("events.view"))
        assert listed == [{"id": "a1", "file_name": "readahead.pdf"}]

    async def test_the_stored_list_keeps_its_path(self, monkeypatch):
        event = self._event()
        await self._listed(monkeypatch, event, _user("events.view"))
        assert event.attachments[0]["file_path"] == "/uploads/org/x.pdf"

    async def test_an_organizer_keeps_it_to_copy_the_event(self, monkeypatch):
        listed = await self._listed(monkeypatch, self._event(), _user("events.manage"))
        assert listed == self.ATTACHMENTS

    async def test_so_does_a_training_events_training_manager(self, monkeypatch):
        user = _user("training.manage")
        training = self._event(EventType.TRAINING)
        assert await self._listed(monkeypatch, training, user) == self.ATTACHMENTS
        meeting = await self._listed(monkeypatch, self._event(), user)
        assert "file_path" not in meeting[0]


@pytest.mark.unit
class TestAShiftsAttendanceAndCalls:
    """SCH2-79."""

    SHIFT = SimpleNamespace(id="shift", shift_officer_id="officer")

    async def _read(self, user, *, seated=frozenset()):
        service = SimpleNamespace(
            member_seated_shift_ids=AsyncMock(return_value=set(seated))
        )
        await scheduling._ensure_shift_record_reader(service, user, self.SHIFT)

    async def test_someone_who_only_staffs_shifts_is_refused(self):
        with pytest.raises(HTTPException) as exc:
            await self._read(_user("scheduling.view", "scheduling.assign"))
        assert exc.value.status_code == 403

    async def test_the_crew_the_officer_and_a_manager_read_them(self):
        await self._read(_user("scheduling.view"), seated={"shift"})
        await self._read(_user("scheduling.view", user_id="officer"))
        await self._read(_user("scheduling.manage"))

    @pytest.mark.parametrize(
        "handler", ["get_attendance", "list_shift_calls", "get_call"]
    )
    async def test_each_endpoint_applies_it(self, monkeypatch, handler):
        service = SimpleNamespace(
            member_seated_shift_ids=AsyncMock(return_value=set()),
            get_shift_attendance=AsyncMock(return_value=[]),
            get_shift_calls=AsyncMock(return_value=[]),
            get_shift_call_by_id=AsyncMock(
                return_value=SimpleNamespace(shift_id="shift")
            ),
        )
        monkeypatch.setattr(scheduling, "SchedulingService", lambda _db: service)
        monkeypatch.setattr(
            scheduling, "_visible_shift", AsyncMock(return_value=self.SHIFT)
        )
        with pytest.raises(HTTPException) as exc:
            await getattr(scheduling, handler)(
                "id",
                db=object(),
                current_user=_user("scheduling.view", "scheduling.assign"),
            )
        assert exc.value.status_code == 403
        service.get_shift_attendance.assert_not_awaited()
        service.get_shift_calls.assert_not_awaited()


@pytest.mark.integration
class TestTheDuesSummary:
    """FIN2-9."""

    async def test_a_viewer_gets_their_own_totals_and_a_manager_everyones(
        self, db_session, setup_org_and_admin
    ):
        org_id, officer_id = setup_org_and_admin
        mine = await _member(db_session, org_id, "mine@example.org")
        theirs = await _member(db_session, org_id, "theirs@example.org")
        schedule, _ = await _dues(db_session, org_id, officer_id, mine)
        db_session.add(
            MemberDues(
                organization_id=org_id,
                dues_schedule_id=schedule.id,
                user_id=theirs,
                billing_period="2026",
                amount_due=Decimal("80.00"),
                amount_paid=Decimal("80.00"),
                status="paid",
                due_date=schedule.due_date,
            )
        )
        await db_session.flush()

        async def expected(*permissions):
            summary = await finance.get_dues_summary(
                None, db_session, _user(*permissions, user_id=mine, org_id=org_id)
            )
            return summary["total_expected"], summary["members_paid"]

        assert await expected("finance.view") == (Decimal("120.00"), 0)
        assert await expected("finance.manage") == (Decimal("200.00"), 1)


@pytest.mark.integration
class TestMedicalGearOnTheMaintenanceLists:
    """INV2-30."""

    async def test_it_is_listed_only_for_who_may_view_medical(
        self, db_session, setup_org_and_admin
    ):
        org_id, _ = setup_org_and_admin
        org = SimpleNamespace(id=org_id)
        medical = InventoryCategory(
            organization_id=org_id,
            name="Monitors",
            item_type=ItemType.MEDICAL,
            requires_maintenance=True,
        )
        db_session.add(medical)
        await db_session.flush()
        due = date(2020, 1, 1)
        await _item(db_session, org, "Defibrillator", medical, next_due=due)
        await _item(db_session, org, "Ladder", next_due=due)
        await _item(db_session, org, "New monitor", medical)
        await _item(db_session, org, "New meter", interval=90)

        async def names(*permissions):
            user = _user(*permissions, org_id=org_id)
            due_rows = await inventory.get_maintenance_due(
                days_ahead=30, db=db_session, current_user=user
            )
            never = await inventory.get_never_inspected(
                limit=200, db=db_session, current_user=user
            )
            return {row.name for row in due_rows}, {row.name for row in never}

        assert await names("inventory.view") == ({"Ladder"}, {"New meter"})
        assert await names("inventory.view", "inventory.view_medical") == (
            {"Ladder", "Defibrillator"},
            {"New meter", "New monitor"},
        )


@pytest.mark.integration
class TestWhatGivesAnAnonymousGiftAway:
    """GF2-35."""

    async def _pledge(self, db, org_id, campaign_id, *, donor_anonymous=False):
        donor = Donor(
            organization_id=org_id,
            first_name="Margaret",
            last_name="Okafor",
            is_anonymous=donor_anonymous,
        )
        db.add(donor)
        await db.flush()
        pledge = Pledge(
            organization_id=org_id,
            campaign_id=campaign_id,
            donor_id=donor.id,
            pledged_amount=Decimal("500.00"),
            pledge_date=date(2026, 5, 1),
            status=PledgeStatus.PENDING,
            notes="Margaret will bring a check",
        )
        db.add(pledge)
        await db.flush()
        return pledge

    async def _listed(self, db, org_id, *permissions):
        rows = await grants.list_pledges(
            status_filter=None,
            campaign_id=None,
            donor_id=None,
            pagination=SimpleNamespace(skip=0, limit=50),
            db=db,
            current_user=_user(*permissions, org_id=org_id),
        )
        return {str(row.id): row for row in rows}

    async def test_only_the_pledges_that_would_tell_are_hidden(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        plain = await self._pledge(db_session, org_id, campaign.id)
        paid = await self._pledge(db_session, org_id, campaign.id)
        asked = await self._pledge(
            db_session, org_id, campaign.id, donor_anonymous=True
        )
        await _gift(
            db_session, org_id, campaign.id, pledge_id=plain.id, is_anonymous=False
        )
        await _gift(
            db_session, org_id, campaign.id, pledge_id=paid.id, is_anonymous=True
        )

        seen = await self._listed(db_session, org_id, "fundraising.view")
        assert seen[plain.id].donor_id is not None
        assert seen[plain.id].notes == "Margaret will bring a check"
        for hidden in (paid, asked):
            assert seen[hidden.id].donor_id is None
            assert seen[hidden.id].notes is None
            assert seen[hidden.id].donor_hidden is True

        managed = await self._listed(
            db_session, org_id, "fundraising.view", "fundraising.manage"
        )
        assert all(row.donor_id and row.notes for row in managed.values())

    async def test_the_gifts_own_notes_are_hidden(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        gift = await _gift(
            db_session, org_id, campaign.id, is_anonymous=True, notes="From Margaret"
        )
        # The defaults the database fills in are not on the object until read back.
        await db_session.refresh(gift)
        await db_session.refresh(gift, ["donor"])
        assert present_donation(gift, can_see_identity=False).notes is None
        assert present_donation(gift, can_see_identity=True).notes == "From Margaret"
