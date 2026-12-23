"""EV2-10: self check-in needs the code shown at the event.

Owner decision 2026-12-16: a rotating QR code. The unit half checks what each
code admits; the integration half drives the endpoints a phone calls.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints.events import get_qr_check_in_data, self_check_in
from app.api.v1.endpoints.locations import get_check_in_tag_keys
from app.core.config import settings
from app.models.event import EventRSVP
from app.models.user import User
from app.schemas.event import SelfCheckInRequest
from app.services import event_check_in_code as codes
from tests.test_event_attendance_petitions import _event as _event_row
from tests.test_event_attendance_petitions import _org, _uid, _user

ORG, EVENT, OTHER, ROOM, MEMBER = "org-1", "event-1", "event-2", "room-1", "member-1"
AT = datetime(2026, 12, 22, 18, 30, 5, tzinfo=timezone.utc)


def _event(event_id=EVENT, organization_id=ORG, location_id=ROOM):
    return SimpleNamespace(
        id=event_id, organization_id=organization_id, location_id=location_id
    )


@pytest.mark.unit
class TestWhatACodeAdmits:
    def test_the_display_code_works_for_two_minutes_and_then_does_not(self):
        code = codes.display_code(ORG, EVENT, now=AT)
        assert codes.admits(code, _event(), now=AT)
        assert codes.admits(code, _event(), now=AT + timedelta(minutes=2))
        assert not codes.admits(code, _event(), now=AT + timedelta(minutes=3))

    def test_the_display_code_changes_every_minute(self):
        assert codes.display_code(ORG, EVENT, now=AT) != codes.display_code(
            ORG, EVENT, now=AT + timedelta(minutes=1)
        )

    def test_a_code_is_for_one_event_in_one_department(self):
        code = codes.display_code(ORG, EVENT, now=AT)
        assert not codes.admits(code, _event(OTHER), now=AT)
        assert not codes.admits(code, _event(organization_id="org-2"), now=AT)

    def test_an_event_tag_does_not_expire_and_is_for_its_event(self):
        key = codes.event_tag_key(ORG, EVENT)
        assert codes.admits(key, _event(), now=AT + timedelta(days=400))
        assert not codes.admits(key, _event(OTHER), now=AT)

    def test_a_room_tag_is_good_for_any_event_held_there(self):
        key = codes.room_tag_key(ORG, ROOM)
        assert codes.admits(key, _event(), now=AT)
        assert codes.admits(key, _event(OTHER), now=AT)
        assert not codes.admits(key, _event(location_id="room-2"), now=AT)
        assert not codes.admits(key, _event(location_id=None), now=AT)

    def test_one_kind_of_code_cannot_stand_in_for_another(self):
        key = codes.event_tag_key(ORG, EVENT)
        assert not codes.admits("q" + key[1:], _event(), now=AT)
        assert not codes.admits(codes.issue_pass(EVENT, MEMBER, now=AT), _event())

    @pytest.mark.parametrize("junk", ["", "q", "é" * 10, "q" * 65, "zzz"])
    def test_junk_is_refused(self, junk):
        assert not codes.admits(junk, _event(), now=AT)

    def test_another_installation_s_code_is_refused(self, monkeypatch):
        code = codes.display_code(ORG, EVENT, now=AT)
        monkeypatch.setattr(settings, "SECRET_KEY", "another-installation-secret")
        assert not codes.admits(code, _event(), now=AT)


@pytest.mark.unit
class TestThePass:
    def test_it_lasts_fifteen_minutes(self):
        issued = codes.issue_pass(EVENT, MEMBER, now=AT)
        just_inside = AT + timedelta(minutes=14, seconds=59)
        assert codes.pass_is_valid(issued, EVENT, MEMBER, now=just_inside)
        assert not codes.pass_is_valid(
            issued, EVENT, MEMBER, now=AT + timedelta(minutes=15)
        )

    def test_it_is_for_one_member_and_one_event(self):
        issued = codes.issue_pass(EVENT, MEMBER, now=AT)
        assert not codes.pass_is_valid(issued, EVENT, "member-2", now=AT)
        assert not codes.pass_is_valid(issued, OTHER, MEMBER, now=AT)

    def test_its_expiry_cannot_be_edited(self):
        expires, signature = codes.issue_pass(EVENT, MEMBER, now=AT).split(".")
        assert not codes.pass_is_valid(
            f"{int(expires) + 900}.{signature}", EVENT, MEMBER, now=AT
        )

    @pytest.mark.parametrize("junk", [None, "", ".", "abc.def", "²." + "x" * 22])
    def test_junk_is_refused(self, junk):
        assert not codes.pass_is_valid(junk, EVENT, MEMBER, now=AT)


@pytest.fixture
async def hall(db_session):
    org_id = await _org(db_session)
    organizer = await _user(db_session, org_id, "Olive")
    room_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO locations (id, organization_id, name, is_active) "
            "VALUES (:id, :org, 'Training Room', 1)"
        ),
        {"id": room_id, "org": org_id},
    )
    # Still running, so check-in is open.
    event_id = await _event_row(
        db_session,
        org_id,
        organizer,
        ended_ago=timedelta(minutes=-30),
        event_type="other",
    )
    await db_session.execute(
        text("UPDATE events SET location_id = :room WHERE id = :id"),
        {"room": room_id, "id": event_id},
    )
    await db_session.flush()
    return SimpleNamespace(
        org=org_id,
        room=room_id,
        event=event_id,
        organizer=organizer,
        manager=await _user(db_session, org_id, "Mia", ["events.manage"]),
        member=await _user(db_session, org_id, "Sam"),
    )


async def _caller(db_session, user_id):
    return (
        await db_session.execute(
            select(User).where(User.id == user_id).options(selectinload(User.positions))
        )
    ).scalar_one()


async def _scan(db_session, hall, user_id, code=None):
    return await get_qr_check_in_data(
        UUID(hall.event),
        request=SimpleNamespace(headers={}),
        scan=False,
        code=code,
        db=db_session,
        current_user=await _caller(db_session, user_id),
    )


async def _tap(db_session, hall, user_id, **body):
    return await self_check_in(
        UUID(hall.event),
        request=SimpleNamespace(headers={}),
        check_in_data=SelfCheckInRequest(**body),
        override=False,
        db=db_session,
        current_user=await _caller(db_session, user_id),
    )


async def _checked_in(db_session, hall, user_id):
    return bool(
        await db_session.scalar(
            select(EventRSVP.checked_in).where(
                EventRSVP.event_id == hall.event, EventRSVP.user_id == user_id
            )
        )
    )


@pytest.mark.integration
class TestTheEndpoints:
    async def test_a_member_is_shown_no_code(self, db_session, hall):
        seen = await _scan(db_session, hall, hall.member)
        assert (seen.check_in_code, seen.nfc_tag_key, seen.check_in_pass) == (
            None,
            None,
            None,
        )

    async def test_the_organizer_shows_the_code_but_writes_no_tag(
        self, db_session, hall
    ):
        seen = await _scan(db_session, hall, hall.organizer)
        assert seen.check_in_code
        assert seen.nfc_tag_key is None

    async def test_a_scan_of_the_shown_code_checks_the_member_in(
        self, db_session, hall
    ):
        shown = (await _scan(db_session, hall, hall.manager)).check_in_code
        scanned = await _scan(db_session, hall, hall.member, code=shown)
        await _tap(db_session, hall, hall.member, check_in_pass=scanned.check_in_pass)
        assert await _checked_in(db_session, hall, hall.member)

    @pytest.mark.parametrize("sent", [None, "1.forged"])
    async def test_without_a_scan_the_member_is_refused(self, db_session, hall, sent):
        with pytest.raises(HTTPException) as refused:
            await _tap(db_session, hall, hall.member, check_in_pass=sent)
        assert refused.value.status_code == 403
        assert "Scan the code" in refused.value.detail
        assert not await _checked_in(db_session, hall, hall.member)

    async def test_another_member_s_pass_is_refused(self, db_session, hall):
        shown = (await _scan(db_session, hall, hall.manager)).check_in_code
        theirs = await _scan(db_session, hall, hall.organizer, code=shown)
        with pytest.raises(HTTPException):
            await _tap(
                db_session, hall, hall.member, check_in_pass=theirs.check_in_pass
            )

    async def test_checking_out_needs_no_scan(self, db_session, hall):
        await _tap(
            db_session,
            hall,
            hall.member,
            check_in_pass=codes.issue_pass(hall.event, hall.member),
        )
        left = await _tap(db_session, hall, hall.member, is_checkout=True)
        assert left.checked_out_at is not None

    async def test_event_and_room_tags_give_a_pass(self, db_session, hall):
        manager = await _scan(db_session, hall, hall.manager)
        rooms = await get_check_in_tag_keys(
            db=db_session, current_user=await _caller(db_session, hall.manager)
        )
        assert set(rooms) == {hall.room}
        for key in (manager.nfc_tag_key, rooms[hall.room]):
            assert (await _scan(db_session, hall, hall.member, code=key)).check_in_pass
