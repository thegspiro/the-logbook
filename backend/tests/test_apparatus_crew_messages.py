"""Message crew on an apparatus night (owner decisions of 2026-12-12).

Reaches the members seated on this night only, by email and a bell notice
each. The email is a Department message, which members cannot turn off, and is
never a text. Each send is recorded and the crew card shows the last one.
"""

import json
import uuid
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.apparatus_event import ApparatusEventCrewMessage
from app.models.notification import NotificationLog
from app.models.user import User
from app.services.apparatus_crew_message_service import ApparatusCrewMessageService
from tests.clock_support import reread_each_test
from tests.test_apparatus_event_service import (
    _clock,
    _night,
    _scheduled,
    _seat,
    _world,
)

pytestmark = pytest.mark.integration

(FUTURE,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)
_reread_service_clock = reread_each_test("tests.test_apparatus_event_service", _clock)

SEND = "app.services.email_service.EmailService.send_email"
URL = "https://logbook.example.test"


async def _seat_member(db: AsyncSession, w, event_id: str, name: str, user) -> None:
    seat = await _seat(w, event_id, name)
    await db.execute(
        text("UPDATE event_apparatus_seats SET user_id = :u WHERE id = :s"),
        {"u": user.id, "s": seat.id},
    )


async def _two_nights(db: AsyncSession, w):
    """Monday's crew is Santa and an elf; Wednesday's is the driver."""
    _t, _s, (monday, wednesday) = await _scheduled(w, db, nights=[_night(0), _night(2)])
    await _seat_member(db, w, monday, "Santa", w.santa)
    await _seat_member(db, w, monday, "Elf", w.elf)
    await _seat_member(db, w, wednesday, "Santa", w.driver)
    return monday, wednesday


async def _send(db, w, event_id, message="Meet at Station 1 at 5:30."):
    return await ApparatusCrewMessageService(db).send(
        event_id, w.org, w.org.id, w.coordinator.id, message, URL
    )


class TestWhoItReaches:
    async def test_only_this_nights_crew_by_email_and_bell(self, db_session):
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)
        send = AsyncMock(return_value=(2, 0))

        with patch(SEND, send):
            result = await _send(db_session, w, monday)

        assert sorted(send.await_args.kwargs["to_emails"]) == sorted(
            [w.santa.email, w.elf.email]
        )
        assert "Meet at Station 1 at 5:30." in send.await_args.kwargs["text_body"]
        assert (result["recipients"], result["emailed"]) == (2, 2)
        assert result["message"] == "Messaged 2 crew members."
        bells = (
            (
                await db_session.execute(
                    select(NotificationLog.recipient_id).where(
                        NotificationLog.organization_id == w.org.id,
                        NotificationLog.action_url == f"/events/{monday}",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert sorted(bells) == sorted([w.santa.id, w.elf.id])

    async def test_a_member_who_turned_email_off_is_still_emailed(self, db_session):
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)
        await db_session.execute(
            text("UPDATE users SET notification_preferences = :p WHERE id = :u"),
            {"p": json.dumps({"email_notifications": False}), "u": w.elf.id},
        )
        await db_session.refresh(w.elf)
        send = AsyncMock(return_value=(2, 0))

        with patch(SEND, send):
            await _send(db_session, w, monday)

        assert w.elf.email in send.await_args.kwargs["to_emails"]

    async def test_a_former_member_in_a_seat_is_not_messaged(self, db_session):
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)
        await db_session.execute(
            text("UPDATE users SET status = 'dropped_voluntary' WHERE id = :u"),
            {"u": w.elf.id},
        )
        send = AsyncMock(return_value=(1, 0))

        with patch(SEND, send):
            result = await _send(db_session, w, monday)

        assert send.await_args.kwargs["to_emails"] == [w.santa.email]
        assert result["recipients"] == 1


class TestRefusals:
    async def test_nobody_seated(self, db_session):
        w = await _world(db_session)
        _t, _s, (event_id,) = await _scheduled(w, db_session)

        with pytest.raises(ValueError, match="Nobody holds a seat"):
            await _send(db_session, w, event_id)

    async def test_a_cancelled_night(self, db_session):
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)
        await db_session.execute(
            text("UPDATE events SET is_cancelled = 1 WHERE id = :e"), {"e": monday}
        )

        with pytest.raises(ValueError, match="cancelled"):
            await _send(db_session, w, monday)

    async def test_a_blank_or_overlong_message(self, db_session):
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)

        with pytest.raises(ValueError, match="Write a message"):
            await _send(db_session, w, monday, "   ")
        with pytest.raises(ValueError, match="at most 2000"):
            await _send(db_session, w, monday, "x" * 2001)

    async def test_a_draft_night(self, db_session):
        """Review finding (Devin): a night switched back to a draft is hidden
        from members, so a message would leak its title and time."""
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)
        await db_session.execute(
            text("UPDATE events SET is_draft = 1 WHERE id = :e"), {"e": monday}
        )

        with pytest.raises(ValueError, match="draft"):
            await _send(db_session, w, monday)

    async def test_another_departments_night_is_not_found(self, db_session):
        w = await _world(db_session)
        other = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)

        with pytest.raises(LookupError):
            await ApparatusCrewMessageService(db_session).send(
                monday, other.org, other.org.id, other.coordinator.id, "Hi", URL
            )


class TestTheRecord:
    async def test_with_no_email_the_bells_still_go_and_it_says_so(self, db_session):
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)

        with patch(SEND, AsyncMock(return_value=(0, 2))):
            result = await _send(db_session, w, monday)

        assert result["emailed"] == 0
        assert "No email went out" in result["message"]
        record = await db_session.scalar(
            select(ApparatusEventCrewMessage).where(
                ApparatusEventCrewMessage.event_id == monday
            )
        )
        assert (record.recipients, record.emailed) == (2, 0)

    async def test_the_card_shows_the_last_send(self, db_session):
        w = await _world(db_session)
        monday, wednesday = await _two_nights(db_session, w)
        service = ApparatusCrewMessageService(db_session)
        with patch(SEND, AsyncMock(return_value=(2, 0))):
            await _send(db_session, w, monday, "First")
        await db_session.execute(
            text(
                "UPDATE apparatus_event_crew_messages "
                "SET sent_at = sent_at - INTERVAL 1 HOUR WHERE event_id = :e"
            ),
            {"e": monday},
        )
        with patch(SEND, AsyncMock(return_value=(2, 0))):
            await _send(db_session, w, monday, "Second")

        last = await service.last_message(monday, w.org.id)

        assert last["message"] == "Second"
        assert last["recipients"] == 2
        assert last["sent_by_name"] == "Coordinator Tester"
        assert await service.last_message(wednesday, w.org.id) is None

    async def test_two_sends_in_one_second_show_the_later(self, db_session):
        """Review finding (Codex): sends a fraction of a second apart must
        not tie, whatever their random ids happen to sort as."""
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)
        for record_id, at, message in (
            ("ffffffff-ffff-4fff-bfff-ffffffffffff", "10:00:00.100000", "Wrong"),
            ("00000000-0000-4000-8000-000000000000", "10:00:00.900000", "Right"),
        ):
            await db_session.execute(
                text(
                    "INSERT INTO apparatus_event_crew_messages "
                    "(id, organization_id, event_id, sent_by, sent_at, message, "
                    "recipients, emailed) VALUES (:id, :org, :e, :by, :at, :m, 2, 2)"
                ),
                {
                    "id": record_id,
                    "org": w.org.id,
                    "e": monday,
                    "by": w.coordinator.id,
                    "at": f"2026-12-01 {at}",
                    "m": message,
                },
            )

        last = await ApparatusCrewMessageService(db_session).last_message(
            monday, w.org.id
        )

        assert last["message"] == "Right"

    async def test_the_count_offered_is_who_a_send_reaches(self, db_session):
        """Review finding (Devin): a former member still in a seat is not
        counted, so the card never offers a message the server refuses."""
        w = await _world(db_session)
        monday, _wednesday = await _two_nights(db_session, w)
        await db_session.execute(
            text("UPDATE users SET status = 'dropped_voluntary' WHERE id = :u"),
            {"u": w.elf.id},
        )

        count = await ApparatusCrewMessageService(db_session).crew_count(
            monday, w.org.id
        )

        assert count == 1


@pytest.fixture
async def bench(db_session: AsyncSession):
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    from app.api.dependencies import get_current_user
    from app.api.v1.endpoints import apparatus_events
    from app.core.database import get_db

    w = await _world(db_session)
    monday, _wednesday = await _two_nights(db_session, w)
    await db_session.commit()
    ids = {
        "org": w.org.id,
        "coordinator": w.coordinator.id,
        "santa": w.santa.id,
        "monday": monday,
    }
    holder: dict = {}

    async def get_session_like():
        try:
            yield db_session
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            raise

    async def act_as(member: str, *permissions: str) -> None:
        position_id = str(uuid.uuid4())
        await db_session.execute(
            text(
                "INSERT INTO positions (id, organization_id, name, slug, permissions) "
                "VALUES (:id, :org, :name, :slug, :perms)"
            ),
            {
                "id": position_id,
                "org": ids["org"],
                "name": f"Bench {position_id[:6]}",
                "slug": f"bench_{position_id[:6]}",
                "perms": json.dumps(list(permissions)),
            },
        )
        await db_session.execute(
            text("DELETE FROM user_positions WHERE user_id = :u"), {"u": ids[member]}
        )
        await db_session.execute(
            text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
            {"u": ids[member], "p": position_id},
        )
        await db_session.commit()
        user = await db_session.get(User, ids[member])
        await db_session.refresh(user, ["positions"])
        holder["user"] = user

    app = FastAPI()
    app.include_router(apparatus_events.router, prefix="/apparatus-events")
    app.dependency_overrides[get_current_user] = lambda: holder["user"]
    app.dependency_overrides[get_db] = get_session_like
    async with AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    ) as client:
        yield client, act_as, ids, db_session


class TestOverHttp:
    async def test_a_coordinator_messages_and_the_card_shows_it(self, bench):
        client, act_as, ids, db = bench
        await act_as("coordinator", "apparatus_events.manage", "events.view")

        with patch(SEND, AsyncMock(return_value=(2, 0))):
            sent = await client.post(
                f"/apparatus-events/events/{ids['monday']}/crew-message",
                json={"message": "  Bring a hat.  "},
            )
        board = await client.get(f"/apparatus-events/events/{ids['monday']}")

        assert sent.status_code == 200, sent.text
        assert sent.json()["recipients"] == 2
        assert board.json()["crew_recipients"] == 2
        last = board.json()["last_crew_message"]
        assert (last["message"], last["recipients"]) == ("Bring a hat.", 2)
        count = await db.scalar(
            select(func.count(ApparatusEventCrewMessage.id)).where(
                ApparatusEventCrewMessage.event_id == ids["monday"]
            )
        )
        assert count == 1

    async def test_the_card_is_told_when_a_night_is_a_draft(self, bench):
        """The server refuses to message a draft night's crew, so the board
        says which nights are drafts and the card does not offer the button."""
        client, act_as, ids, db = bench
        await act_as("coordinator", "apparatus_events.manage", "events.view")
        published = await client.get(f"/apparatus-events/events/{ids['monday']}")
        await db.execute(
            text("UPDATE events SET is_draft = 1 WHERE id = :e"), {"e": ids["monday"]}
        )
        await db.commit()

        draft = await client.get(f"/apparatus-events/events/{ids['monday']}")

        assert published.status_code == 200, published.text
        assert published.json()["is_draft"] is False
        assert draft.status_code == 200, draft.text
        assert draft.json()["is_draft"] is True

    async def test_a_crew_member_cannot_message_or_see_the_record(self, bench):
        client, act_as, ids, _db = bench
        await act_as("santa", "apparatus_events.signup", "events.view")

        refused = await client.post(
            f"/apparatus-events/events/{ids['monday']}/crew-message",
            json={"message": "Hello"},
        )
        # The refusal rolled the session back; sign in again.
        await act_as("santa", "apparatus_events.signup", "events.view")
        board = await client.get(f"/apparatus-events/events/{ids['monday']}")

        assert refused.status_code == 403
        assert board.json()["last_crew_message"] is None
        assert board.json()["crew_recipients"] == 0

    async def test_a_blank_message_is_refused(self, bench):
        client, act_as, ids, _db = bench
        await act_as("coordinator", "apparatus_events.manage", "events.view")

        refused = await client.post(
            f"/apparatus-events/events/{ids['monday']}/crew-message",
            json={"message": "   "},
        )

        assert refused.status_code == 422
