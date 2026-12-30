"""Schedulers are emailed when a rig with upcoming shifts goes out of service."""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import apparatus as endpoint
from app.core.database import get_db
from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusStatusHistory,
    ApparatusType,
)
from app.models.notification import NotificationLog
from app.models.training import Shift
from app.models.user import Organization, User
from app.schemas.apparatus import ApparatusStatusChange, ApparatusUpdate
from app.services.apparatus_service import ApparatusService
from app.services.email_policy import MASTER_SWITCH
from app.services.email_service import EmailService
from tests.clock_support import reread_each_test
from tests.test_finance_budget_owners import _position, _user

CATEGORY = "apparatus_unavailable"


def _clock() -> dict[str, datetime]:
    return {"NOW": datetime.now(timezone.utc).replace(second=0, microsecond=0)}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.mark.unit
class TestWentUnavailable:
    @pytest.mark.parametrize(
        ("previous", "new", "expected"),
        [
            (True, False, True),
            (None, False, True),
            (False, False, False),
            (False, True, False),
            (True, True, False),
            (None, True, False),
        ],
    )
    def test_went_unavailable(self, previous, new, expected):
        from app.services.apparatus_unavailable_notice import went_unavailable

        before = None if previous is None else ApparatusStatus(is_available=previous)
        assert went_unavailable(before, ApparatusStatus(is_available=new)) is expected


class Dept:
    """A department with two schedulers, one plain member and one rig."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def build(self) -> "Dept":
        self.org_id = _uid()
        self.db.add(
            Organization(
                id=self.org_id,
                name="Rig FD",
                slug=f"rig-{self.org_id[:8]}",
                timezone="America/Chicago",
            )
        )
        await self.db.flush()
        scheduler = await _position(
            self.db, self.org_id, "Scheduler", ["scheduling.manage"]
        )
        self.schedulers = [
            await _user(self.db, self.org_id, name, [scheduler])
            for name in ("first", "second")
        ]
        self.member = await _user(self.db, self.org_id, "plain", [])

        apparatus_type = ApparatusType(
            id=_uid(), organization_id=self.org_id, name="Engine", code="ENG"
        )
        self.in_service = self._status("In Service", True)
        self.out = self._status("Out of Service", False)
        self.shop = self._status("In the Shop", False)
        self.db.add(apparatus_type)
        await self.db.flush()
        self.rig = Apparatus(
            id=_uid(),
            organization_id=self.org_id,
            unit_number="E1",
            apparatus_type_id=apparatus_type.id,
            status_id=self.in_service.id,
        )
        self.db.add(self.rig)
        await self.db.commit()
        return self

    def _status(self, name: str, available: bool) -> ApparatusStatus:
        row = ApparatusStatus(
            id=_uid(),
            organization_id=self.org_id,
            name=name,
            code=f"S{_uid()[:8]}",
            is_available=available,
        )
        self.db.add(row)
        return row

    async def shift(self, days: int, *, cancelled: bool = False) -> str:
        start = NOW + timedelta(days=days)
        shift = Shift(
            id=_uid(),
            organization_id=self.org_id,
            shift_date=start.date(),
            start_time=start,
            end_time=start + timedelta(hours=12),
            apparatus_id=self.rig.id,
            cancelled_at=NOW if cancelled else None,
        )
        self.db.add(shift)
        await self.db.commit()
        return shift.id

    async def change_to(self, status: ApparatusStatus) -> Apparatus:
        return await ApparatusService(self.db).change_apparatus_status(
            self.rig.id,
            ApparatusStatusChange(status_id=status.id),
            self.org_id,
            self.member.id,
        )

    async def copies(self) -> list[NotificationLog]:
        rows = await self.db.scalars(
            select(NotificationLog).where(
                NotificationLog.organization_id == self.org_id,
                NotificationLog.category == CATEGORY,
            )
        )
        return list(rows.all())


@pytest.fixture
async def dept(db_session: AsyncSession) -> Dept:
    return await Dept(db_session).build()


@pytest.fixture
def send_email():
    with patch.object(
        EmailService, "send_email", AsyncMock(return_value=(1, 0))
    ) as send:
        yield send


@pytest.mark.integration
class TestTheNotice:
    async def test_going_out_of_service_emails_schedulers(self, dept, send_email):
        soon = await dept.shift(1)
        late = await dept.shift(13)
        outside = [
            await dept.shift(15),
            await dept.shift(2, cancelled=True),
            await dept.shift(-1),
        ]

        await dept.change_to(dept.out)

        assert send_email.await_count == 2
        addressed = sorted(c.kwargs["to_emails"] for c in send_email.await_args_list)
        assert addressed == sorted([u.email] for u in dept.schedulers)
        for call in send_email.await_args_list:
            assert call.kwargs["subject"] == (
                "E1 is Out of Service: 2 shifts in the next 14 days"
            )
            for body in (call.kwargs["html_body"], call.kwargs["text_body"]):
                assert body.index(soon) < body.index(late)
                assert not any(shift_id in body for shift_id in outside)

        copies = await dept.copies()
        assert sorted(c.recipient_id for c in copies) == sorted(
            u.id for u in dept.schedulers
        )
        assert {c.action_url for c in copies} == {f"/scheduling?shift={soon}"}

    async def test_the_time_is_the_departments_and_names_are_escaped(
        self, dept, send_email
    ):
        start = NOW + timedelta(days=3)
        await dept.shift(3)
        dept.rig.unit_number = "E<1>"
        await dept.db.commit()

        await dept.change_to(dept.out)

        local = start.astimezone(ZoneInfo("America/Chicago"))
        call = send_email.await_args_list[0]
        assert local.strftime("%b %d, %Y at %I:%M %p") in call.kwargs["text_body"]
        assert "E&lt;1&gt;" in call.kwargs["html_body"]
        assert "E<1>" not in call.kwargs["html_body"]

    async def test_a_long_list_is_cut_at_twenty(self, dept, send_email):
        ids = [await dept.shift(1) for _ in range(22)]

        await dept.change_to(dept.out)

        call = send_email.await_args_list[0]
        assert "22 shifts" in call.kwargs["subject"]
        assert sum(i in call.kwargs["text_body"] for i in ids) == 20
        assert "…and 2 more" in call.kwargs["text_body"]

    async def test_one_shift_is_singular(self, dept, send_email):
        await dept.shift(1)

        await dept.change_to(dept.out)

        assert send_email.await_args_list[0].kwargs["subject"] == (
            "E1 is Out of Service: 1 shift in the next 14 days"
        )

    async def test_a_scheduler_who_turned_the_email_off_keeps_the_bell(
        self, dept, send_email
    ):
        quiet = await dept.db.get(User, dept.schedulers[0].id)
        quiet.notification_preferences = {MASTER_SWITCH: False}
        await dept.shift(1)

        await dept.change_to(dept.out)

        assert [c.kwargs["to_emails"] for c in send_email.await_args_list] == [
            [dept.schedulers[1].email]
        ]
        assert len(await dept.copies()) == 2

    async def test_unavailable_to_unavailable_sends_nothing(self, dept, send_email):
        await dept.shift(1)
        await dept.change_to(dept.out)
        send_email.reset_mock()

        await dept.change_to(dept.shop)

        send_email.assert_not_awaited()
        assert len(await dept.copies()) == 2

    async def test_same_status_twice_sends_once(self, dept, send_email):
        await dept.shift(1)

        await dept.change_to(dept.out)
        await dept.change_to(dept.out)

        assert send_email.await_count == 2
        assert len(await dept.copies()) == 2

    async def test_return_to_service_sends_nothing(self, dept, send_email):
        await dept.change_to(dept.out)
        await dept.shift(1)

        await dept.change_to(dept.in_service)

        send_email.assert_not_awaited()
        assert await dept.copies() == []

    async def test_no_shifts_in_window_sends_nothing(self, dept, send_email):
        await dept.shift(15)

        await dept.change_to(dept.out)

        send_email.assert_not_awaited()
        assert await dept.copies() == []

    async def test_an_edit_that_takes_the_rig_down_emails_too(self, dept, send_email):
        await dept.shift(1)

        await ApparatusService(dept.db).update_apparatus(
            dept.rig.id,
            ApparatusUpdate(status_id=dept.out.id),
            dept.org_id,
            dept.member.id,
        )

        assert send_email.await_count == 2


@pytest.mark.integration
class TestTheCooldown:
    """One notice per rig in 30 minutes, however often its status flips."""

    async def _sent_ago(self, dept, age: timedelta) -> None:
        dept.rig.unavailable_notice_sent_at = datetime.now(timezone.utc) - age
        await dept.db.commit()

    async def test_flipping_the_rig_back_and_forth_sends_once(self, dept, send_email):
        await dept.shift(1)

        for _ in range(3):
            await dept.change_to(dept.out)
            await dept.change_to(dept.in_service)

        assert send_email.await_count == 2
        assert len(await dept.copies()) == 2

    async def test_an_edit_shares_the_same_cooldown(self, dept, send_email):
        await dept.shift(1)
        await dept.change_to(dept.out)
        await dept.change_to(dept.in_service)

        await ApparatusService(dept.db).update_apparatus(
            dept.rig.id,
            ApparatusUpdate(status_id=dept.out.id),
            dept.org_id,
            dept.member.id,
        )

        assert send_email.await_count == 2
        assert len(await dept.copies()) == 2

    @pytest.mark.parametrize(("minutes", "sent"), [(29, 0), (31, 2)])
    async def test_it_lasts_thirty_minutes(self, dept, send_email, minutes, sent):
        await dept.shift(1)
        await self._sent_ago(dept, timedelta(minutes=minutes))

        await dept.change_to(dept.out)

        assert send_email.await_count == sent
        assert len(await dept.copies()) == sent

    async def test_a_held_back_notice_does_not_extend_it(self, dept, send_email):
        await dept.shift(1)
        await self._sent_ago(dept, timedelta(minutes=29))
        before = dept.rig.unavailable_notice_sent_at

        await dept.change_to(dept.out)

        await dept.db.refresh(dept.rig)
        after = dept.rig.unavailable_notice_sent_at
        assert abs(after.replace(tzinfo=timezone.utc) - before) < timedelta(seconds=2)

    async def test_another_rig_has_its_own(self, dept, send_email):
        await dept.shift(1)
        await dept.change_to(dept.out)
        first = dept.rig
        dept.rig = Apparatus(
            id=_uid(),
            organization_id=dept.org_id,
            unit_number="E2",
            apparatus_type_id=first.apparatus_type_id,
            status_id=dept.in_service.id,
        )
        dept.db.add(dept.rig)
        await dept.db.commit()
        await dept.shift(1)

        await dept.change_to(dept.out)

        assert send_email.await_count == 4

    async def test_a_rig_without_shifts_does_not_start_it(self, dept, send_email):
        await dept.change_to(dept.out)
        await dept.change_to(dept.in_service)
        await dept.shift(1)

        await dept.change_to(dept.out)

        assert send_email.await_count == 2

    async def test_a_notice_that_was_never_recorded_does_not_start_it(
        self, dept, send_email
    ):
        await dept.shift(1)
        rig_id = dept.rig.id
        with patch(
            "app.services.apparatus_unavailable_notice.add_in_app_copies",
            AsyncMock(side_effect=RuntimeError("lost")),
        ):
            await dept.change_to(dept.out)

        sent_at = await dept.db.scalar(
            select(Apparatus.unavailable_notice_sent_at).where(Apparatus.id == rig_id)
        )
        assert sent_at is None


@pytest.mark.integration
class TestALostEmailKeepsTheStatusChange:
    @pytest.mark.parametrize(
        ("method", "path"), [("post", "/{id}/status"), ("patch", "/{id}")]
    )
    # A send fails after the notice has committed; the bell entry fails with
    # the session's transaction open, so the rollback expires what it holds.
    @pytest.mark.parametrize(
        "failing",
        [
            "app.services.email_service.EmailService.send_email",
            "app.services.apparatus_unavailable_notice.add_in_app_copies",
        ],
    )
    async def test_the_request_still_succeeds(self, dept, method, path, failing):
        await dept.shift(1)
        editor = await _position(dept.db, dept.org_id, "Fleet", ["apparatus.edit"])
        # get_current_user's user lives in the request's session, so a rollback
        # inside the request reaches it.
        actor = await _user(dept.db, dept.org_id, "fleet", [editor])
        await dept.db.refresh(actor, ["positions"])
        rig_id, out_id = dept.rig.id, dept.out.id
        app = FastAPI()
        app.include_router(endpoint.router, prefix="/apparatus")
        app.dependency_overrides[get_current_user] = lambda: actor
        app.dependency_overrides[get_db] = lambda: dept.db

        with patch(failing, AsyncMock(side_effect=RuntimeError("lost"))) as lost:
            async with AsyncClient(
                transport=ASGITransport(app=app), base_url="http://test"
            ) as client:
                response = await client.request(
                    method,
                    "/apparatus" + path.format(id=rig_id),
                    json={"statusId": out_id},
                )

        lost.assert_awaited()
        assert response.status_code == 200, response.text
        assert response.json()["statusId"] == out_id
        history = await dept.db.scalars(
            select(ApparatusStatusHistory.status_id).where(
                ApparatusStatusHistory.apparatus_id == rig_id
            )
        )
        assert list(history.all()) == [out_id]
