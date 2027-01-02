"""Records that differ between the other application and The Logbook.

The Logbook's stays as it is until a person decides, a settled difference is
not asked about again, and the IT Manager hears once a day while one is open.
"""

from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import outside_conflicts as endpoints
from app.api.v1.endpoints import outside_database as hours_endpoints
from app.models.integration import Integration
from app.models.outside_database import OutsideConflict
from app.models.user import Organization
from app.schemas.outside_conflicts import ConflictDecision, ConflictList
from app.services import outside_conflict_email as module
from app.services.outside_conflict_email import send_outside_conflict_email
from app.services.outside_hours_conflicts import changed
from app.services.scheduled_tasks import run_outside_database_pull
from tests import test_outside_hours as hours
from tests import test_outside_signups as signups
from tests.test_historical_import import _add_org, _add_user

pytestmark = pytest.mark.integration


@pytest.fixture
def hours_server():
    other = hours._OtherServer()
    with (
        patch.object(hours_endpoints, "open_outside_database", other.open),
        patch.object(hours.module, "open_outside_database", other.open),
    ):
        yield other


@pytest.fixture
def signups_server():
    other = signups._OtherServer()
    with (
        patch.object(signups.endpoints, "open_outside_database", other.open),
        patch.object(signups.module, "open_outside_database", other.open),
    ):
        yield other


async def _open(db: AsyncSession, user: SimpleNamespace) -> ConflictList:
    return await endpoints.list_outside_conflicts(db=db, current_user=user)


async def _settle(
    db: AsyncSession, user: SimpleNamespace, conflict_id: str, use_theirs: bool
) -> ConflictList:
    return await endpoints.settle_outside_conflict(
        conflict_id,
        ConflictDecision(use_theirs=use_theirs),
        db=db,
        current_user=user,
    )


async def _differing_hours(
    db: AsyncSession, server: Any
) -> tuple[str, SimpleNamespace]:
    """Nightly hours are on, and a shift was lengthened there."""
    org, user = await hours._going_nightly(db)
    server.cells[0]["end_column"] = datetime(2026, 11, 1, 20, 0)
    await run_outside_database_pull(db)
    return org, user


class TestHours:
    async def test_a_changed_row_is_shown_with_both_sides(
        self, db_session, hours_server
    ):
        _, user = await _differing_hours(db_session, hours_server)
        found = await _open(db_session, user)
        assert found.total == 1
        conflict = found.conflicts[0]
        assert (conflict.kind, conflict.reason) == ("hours", "changed")
        assert conflict.ours == {"End Time": "12:00", "Shift Hours": "4"}
        assert conflict.theirs == {"End Time": "20:00", "Shift Hours": "12"}
        assert str(conflict.on_date) == "2026-11-01"
        assert conflict.title == "Shift"
        assert conflict.person == "101"
        assert not conflict.can_use_theirs

    async def test_a_settled_one_returns_only_when_theirs_changes_again(
        self, db_session, hours_server
    ):
        _, user = await _differing_hours(db_session, hours_server)
        conflict = (await _open(db_session, user)).conflicts[0]
        with pytest.raises(HTTPException, match="own record"):
            await _settle(db_session, user, conflict.id, True)
        assert (await _settle(db_session, user, conflict.id, False)).total == 0
        with pytest.raises(HTTPException, match="already settled"):
            await _settle(db_session, user, conflict.id, False)
        await run_outside_database_pull(db_session)
        assert (await _open(db_session, user)).total == 0
        hours_server.cells[0]["end_column"] = datetime(2026, 11, 1, 21, 0)
        await run_outside_database_pull(db_session)
        assert (await _open(db_session, user)).total == 1

    async def test_it_closes_when_they_agree_again(self, db_session, hours_server):
        _, user = await _differing_hours(db_session, hours_server)
        hours_server.cells[0]["end_column"] = datetime(2026, 11, 1, 12, 0)
        await run_outside_database_pull(db_session)
        assert (await _open(db_session, user)).total == 0

    async def test_a_new_mapping_neither_opens_nor_loses_any(
        self, db_session, hours_server
    ):
        _, user = await _differing_hours(db_session, hours_server)
        await hours_endpoints.save_outside_hours(
            hours._save(default_unit="E1"), db=db_session, current_user=user
        )
        for _ in range(2):
            await hours_endpoints.pull_outside_hours(db=db_session, current_user=user)
            assert (await _open(db_session, user)).total == 1

    async def test_a_deleted_row_is_reported_unless_it_was_the_oldest(
        self, db_session, hours_server
    ):
        org, user = await hours._going_nightly(db_session)
        hours_server.cells.append(hours._row(4, "102", "Shift", 9))
        await run_outside_database_pull(db_session)
        # Row 1, the oldest, has aged out of a list of recent rows.
        del hours_server.cells[0]
        await run_outside_database_pull(db_session)
        assert (await _open(db_session, user)).total == 0
        # Row 3, between two that are still there, was deleted.
        del hours_server.cells[1]
        await run_outside_database_pull(db_session)
        found = (await _open(db_session, user)).conflicts
        assert [(c.reason, c.title, c.theirs) for c in found] == [
            ("gone", "Meeting", {})
        ]
        assert found[0].ours["Administrative Hours: Meeting"] == "4"
        assert await hours._count(db_session, hours.AdminHoursEntry, org) == 1


def test_a_row_moved_to_another_member_says_so():
    ours = {"Row ID": "1", "Member Name": "Ann Lee", "Date": "2026-11-01"}
    found = changed("t:1", {**ours, "Member Name": "Bob Diaz"}, ours, "h")
    assert (found.theirs, found.ours) == (
        {"Member": "Bob Diaz"},
        {"Member": "Ann Lee"},
    )


@pytest.mark.usefixtures("signups_server")
class TestSignups:
    async def _answer(self, db: AsyncSession, event_id: str) -> list[str]:
        return await signups._answers(db, event_id)

    async def test_a_changed_answer_can_be_used_or_not(
        self, db_session, signups_server
    ):
        _, user, breakfast = await signups._ready(db_session)
        await signups._pull(db_session, user)
        signups_server.signups[0]["answer"] = "no"
        await signups._pull(db_session, user)
        conflict = (await _open(db_session, user)).conflicts[0]
        assert conflict.ours == {"Answer": "Going"}
        assert conflict.theirs == {"Answer": "Not going"}
        assert conflict.person
        assert await self._answer(db_session, breakfast) == ["going", "not_going"]

        assert (await _settle(db_session, user, conflict.id, True)).total == 0
        assert await self._answer(db_session, breakfast) == [
            "not_going",
            "not_going",
        ]
        await signups._pull(db_session, user)
        assert (await _open(db_session, user)).total == 0

    async def test_a_withdrawn_sign_up(self, db_session, signups_server):
        _, user, breakfast = await signups._ready(db_session)
        await signups._pull(db_session, user)
        del signups_server.signups[0]
        await signups._pull(db_session, user)
        conflict = (await _open(db_session, user)).conflicts[0]
        assert (conflict.reason, conflict.theirs) == ("gone", {})
        await _settle(db_session, user, conflict.id, False)
        await signups._pull(db_session, user)
        assert (await _open(db_session, user)).total == 0
        assert await self._answer(db_session, breakfast) == ["going", "not_going"]

    async def test_a_member_who_answers_again_here_has_decided(self, db_session):
        _, user, breakfast = await signups._ready(db_session)
        await signups._pull(db_session, user)
        await db_session.execute(
            update(signups.EventRSVP)
            .where(signups.EventRSVP.event_id == breakfast)
            .values(status="maybe")
        )
        await db_session.commit()
        await signups._pull(db_session, user)
        assert (await _open(db_session, user)).total == 0

    async def test_an_answer_the_event_refuses_stays_open(
        self, db_session, signups_server
    ):
        _, user, breakfast = await signups._ready(db_session)
        await signups._pull(db_session, user)
        signups_server.signups[0]["answer"] = "no"
        await signups._pull(db_session, user)
        event = await db_session.get(signups.Event, breakfast)
        event.is_cancelled = True
        await db_session.commit()
        conflict = (await _open(db_session, user)).conflicts[0]
        with pytest.raises(HTTPException, match="cancelled"):
            await _settle(db_session, user, conflict.id, True)
        assert (await _open(db_session, user)).total == 1

    async def test_another_department_sees_and_settles_none(
        self, db_session, signups_server
    ):
        _, user, _ = await signups._ready(db_session)
        await signups._pull(db_session, user)
        signups_server.signups[0]["answer"] = "no"
        await signups._pull(db_session, user)
        conflict = (await _open(db_session, user)).conflicts[0]
        other = await _add_org(db_session, "Other FD")
        who = SimpleNamespace(
            id=await _add_user(db_session, other, "Zed", "Zee", "1"),
            organization_id=other,
        )
        assert (await _open(db_session, who)).total == 0
        with pytest.raises(HTTPException, match="already settled"):
            await _settle(db_session, who, conflict.id, True)
        assert (await _open(db_session, user)).total == 1


@pytest.fixture
def mail():
    sent = AsyncMock(return_value=(1, 0))
    with patch.object(module.EmailService, "send_email", sent):
        yield sent


class TestTheDailyEmail:
    async def _org(self, db: AsyncSession, org_id: str) -> Organization:
        found = await db.execute(select(Organization).where(Organization.id == org_id))
        return found.scalar_one()

    async def test_once_a_day_to_the_it_manager(self, db_session, hours_server, mail):
        org_id, user = await _differing_hours(db_session, hours_server)
        org = await self._org(db_session, org_id)
        address = (
            await db_session.execute(
                text("SELECT email FROM users WHERE id = :u"), {"u": user.id}
            )
        ).scalar_one()
        assert await send_outside_conflict_email(db_session, org) == 1
        assert await send_outside_conflict_email(db_session, org) == 0
        assert mail.await_count == 1
        message = mail.await_args.kwargs
        assert message["to_emails"] == [address]
        assert message["subject"] == "1 record differs from Old App"
        assert "There: End Time: 20:00, Shift Hours: 12" in message["html_body"]
        assert "Here: End Time: 12:00, Shift Hours: 4" in message["html_body"]
        assert "/integrations/mysql-database" in message["html_body"]

        await db_session.execute(
            update(OutsideConflict)
            .where(OutsideConflict.organization_id == org_id)
            .values(emailed_on=module.org_today(org) - timedelta(days=1))
        )
        await db_session.commit()
        assert await send_outside_conflict_email(db_session, org) == 1

    async def test_none_when_nothing_differs_or_it_is_disconnected(
        self, db_session, hours_server, mail
    ):
        org_id, user = await _differing_hours(db_session, hours_server)
        org = await self._org(db_session, org_id)
        await db_session.execute(
            update(Integration)
            .where(Integration.organization_id == org_id)
            .values(status="available")
        )
        await db_session.commit()
        assert await send_outside_conflict_email(db_session, org) == 0
        await db_session.execute(
            update(Integration)
            .where(Integration.organization_id == org_id)
            .values(status="connected")
        )
        conflict = (await _open(db_session, user)).conflicts[0]
        await _settle(db_session, user, conflict.id, False)
        assert await send_outside_conflict_email(db_session, org) == 0
        assert mail.await_count == 0

    async def test_a_failed_send_is_tried_again(self, db_session, hours_server, mail):
        org_id, _ = await _differing_hours(db_session, hours_server)
        org = await self._org(db_session, org_id)
        mail.return_value = (0, 1)
        assert await send_outside_conflict_email(db_session, org) == 0
        mail.return_value = (1, 0)
        assert await send_outside_conflict_email(db_session, org) == 1

    async def test_a_description_is_left_for_the_page(
        self, db_session, hours_server, mail
    ):
        org_id, _ = await hours._going_nightly(db_session)
        hours_server.cells[0]["description_column"] = "Transported Mr. Ruiz <b>"
        await run_outside_database_pull(db_session)
        org = await self._org(db_session, org_id)
        assert await send_outside_conflict_email(db_session, org) == 1
        body = mail.await_args.kwargs["html_body"]
        assert "another description" in body
        assert "Ruiz" not in body
