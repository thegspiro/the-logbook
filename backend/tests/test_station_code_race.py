"""Shared-station requests that overlap, driven on real connections.

A screen, a phone and an IT Manager can all reach one station at the same
moment. Each test holds the two requests at the point where they used to
collide, so they are certain to overlap.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.database import database_manager
from app.core.security import hash_data_sha256
from app.models.station import Station, StationCode
from app.models.user import Organization
from app.models.user import Session as UserSession
from app.models.user import User, UserStatus
from app.services import station_service
from app.services.station_pin_service import StationPinService
from app.services.station_service import StationError, StationService

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def engine():
    # Its own, closed here: a connection left in the shared pool belongs to this
    # test's event loop, and the next test would be handed it.
    if database_manager.engine is None:
        await database_manager.connect()
    engine = create_async_engine(database_manager.engine.url)
    yield engine
    await engine.dispose()


@pytest.fixture
async def station_id(engine):
    """A committed station with a member; everything goes with its department."""
    org_id, station_id = str(uuid.uuid4()), str(uuid.uuid4())
    async with AsyncSession(engine) as db:
        db.add(
            Organization(
                id=org_id,
                name="Station Race Department",
                slug=f"race-{org_id[:8]}",
                timezone="UTC",
            )
        )
        await db.flush()
        db.add(
            User(
                id=str(uuid.uuid4()),
                organization_id=org_id,
                username=f"race-{org_id[:8]}",
                email=f"race-{org_id[:8]}@example.org",
                first_name="Sam",
                last_name="Jones",
                password_changed_at=datetime.now(timezone.utc),
                status=UserStatus.ACTIVE,
            )
        )
        db.add(
            Station(
                id=station_id,
                organization_id=org_id,
                name="Bay desk",
                areas=["inventory"],
                device_secret_hash=hash_data_sha256(station_id),
            )
        )
        await db.commit()
    yield station_id
    async with AsyncSession(engine) as db:
        await db.execute(delete(StationCode).where(StationCode.kind == "setup"))
        await db.execute(delete(Organization).where(Organization.id == org_id))
        await db.commit()


async def _together(*requests):
    return await asyncio.wait_for(
        asyncio.gather(*requests, return_exceptions=True), timeout=25
    )


async def test_two_screens_can_ask_for_a_setup_code_together(engine, monkeypatch):
    """A DELETE by date before the insert locks the gaps it searched, even when
    it finds nothing, so each screen would hold one the other needs."""
    both_ready = asyncio.Barrier(2)
    flush = AsyncSession.flush

    async def flush_together(self, *args, **kwargs):
        await both_ready.wait()
        await flush(self, *args, **kwargs)

    async def ask() -> str:
        async with AsyncSession(engine, expire_on_commit=False) as db:
            code, _, _ = await StationService(db).new_setup_code()
            await db.commit()
            return code

    with monkeypatch.context() as patched:
        patched.setattr(AsyncSession, "flush", flush_together)
        codes = await _together(ask(), ask())
    async with AsyncSession(engine) as db:
        await db.execute(
            delete(StationCode).where(
                StationCode.code_hash.in_([hash_data_sha256(str(c)) for c in codes])
            )
        )
        await db.commit()
    assert [type(code) for code in codes] == [str, str]
    assert codes[0] != codes[1]


async def test_a_screen_replaced_as_it_opens_ends_signed_out(
    engine, station_id, monkeypatch
):
    """The old screen collects its sign-in while an IT Manager replaces it."""
    async with AsyncSession(engine, expire_on_commit=False) as db:
        setup, _, _ = await StationService(db).new_setup_code()
        station = await db.get_one(Station, station_id)
        user_id = await db.scalar(
            select(User.id).where(User.organization_id == station.organization_id)
        )
        db.add(
            StationCode(
                kind="sign_in",
                code_hash=uuid.uuid4().hex * 2,
                collector_hash=hash_data_sha256("shown-here"),
                status="approved",
                station_id=station_id,
                user_id=user_id,
                proof_method="totp",
                expires_at=datetime.now(timezone.utc) + timedelta(minutes=1),
            )
        )
        await db.commit()

    drop_codes = StationService._drop_codes

    async def slowly(self, station):
        await asyncio.sleep(0.5)
        await drop_codes(self, station)

    monkeypatch.setattr(StationService, "_drop_codes", slowly)

    async def open_old():
        async with AsyncSession(engine, expire_on_commit=False) as db:
            old = await StationService(db).for_device(station_id)
            await StationService(db).collect_session(old, ["shown-here"], None, None)
            await db.commit()

    async def replace():
        async with AsyncSession(engine, expire_on_commit=False) as db:
            station = await db.get_one(Station, station_id)
            await StationService(db).connect_device(station, setup)
            await db.commit()

    assert await _together(open_old(), replace()) == [None, None]
    async with AsyncSession(engine) as db:
        open_sessions = await db.scalars(
            select(UserSession.id).where(UserSession.station_id == station_id)
        )
        assert open_sessions.all() == []


async def test_an_old_screen_cannot_open_once_it_was_replaced(engine, station_id):
    """It was recognized a moment before its replacement was accepted."""
    async with AsyncSession(engine, expire_on_commit=False) as screen:
        old = await StationService(screen).for_device(station_id)
        async with AsyncSession(engine) as office:
            await office.execute(
                update(Station)
                .where(Station.id == station_id)
                .values(device_secret_hash=None)
            )
            user_id = await office.scalar(
                select(User.id).where(User.organization_id == old.organization_id)
            )
            office.add(
                StationCode(
                    kind="sign_in",
                    code_hash=uuid.uuid4().hex * 2,
                    collector_hash=hash_data_sha256("shown-here"),
                    status="approved",
                    station_id=station_id,
                    user_id=user_id,
                    proof_method="totp",
                    expires_at=datetime.now(timezone.utc) + timedelta(minutes=1),
                )
            )
            await office.commit()
        opened = await StationService(screen).collect_session(
            old, ["shown-here"], None, None
        )
        assert opened is None


async def test_a_screen_asks_for_a_code_as_a_phone_takes_the_last_one(
    engine, station_id
):
    """Another code would let a second phone push the first one out."""
    async with AsyncSession(engine, expire_on_commit=False) as screen:
        station = await screen.get_one(Station, station_id)
        shown = await StationService(screen).new_sign_in_code(station)
        assert shown is not None
        await screen.commit()
        # What the screen's request read before the phone's arrived.
        assert await StationService(screen).sign_in_status(station) == "shown"
        async with AsyncSession(engine, expire_on_commit=False) as phone:
            _, held = await StationService(phone).claim(shown.code, None)
            await phone.commit()
        assert await StationService(screen).new_sign_in_code(station) is None
        await screen.commit()
    async with AsyncSession(engine) as phone:
        assert await StationService(phone).claimed_station(held) is not None


async def test_two_phones_scanning_one_screen_do_not_block_each_other(
    engine, station_id, monkeypatch
):
    """Its last code still works while the next is up, so each has its own."""
    async with AsyncSession(engine, expire_on_commit=False) as db:
        station = await db.get_one(Station, station_id)
        codes = [await StationService(db).new_sign_in_code(station) for _ in range(2)]
        await db.commit()

    active_station = StationService._active_station

    async def slowly(self, code):
        await asyncio.sleep(0.5)
        return await active_station(self, code)

    monkeypatch.setattr(StationService, "_active_station", slowly)

    async def scan(code):
        async with AsyncSession(engine, expire_on_commit=False) as db:
            await StationService(db).claim(code, None)
            await db.commit()

    outcomes = await _together(*(scan(shown.code) for shown in codes))
    assert sorted(type(o).__name__ for o in outcomes) == ["NoneType", "StationError"]
    assert any(isinstance(o, StationError) for o in outcomes)


async def test_clearing_out_codes_spares_one_given_longer(
    engine, station_id, monkeypatch
):
    """A phone can take a code in the last moment before it runs out."""
    async with AsyncSession(engine, expire_on_commit=False) as db:
        station = await db.get_one(Station, station_id)
        shown = await StationService(db).new_sign_in_code(station)
        assert shown is not None
        mine = StationCode.code_hash == hash_data_sha256(shown.code)
        past = datetime.now(timezone.utc) - timedelta(seconds=5)
        await db.execute(update(StationCode).where(mine).values(expires_at=past))
        await db.commit()

    scalars = AsyncSession.scalars

    async def claimed_after_it_was_picked(self, *args, **kwargs):
        result = await scalars(self, *args, **kwargs)
        async with AsyncSession(engine) as phone:
            later = datetime.now(timezone.utc) + timedelta(minutes=5)
            await phone.execute(
                update(StationCode).where(mine).values(expires_at=later)
            )
            await phone.commit()
        return result

    async with AsyncSession(engine) as db:
        with monkeypatch.context() as patched:
            patched.setattr(AsyncSession, "scalars", claimed_after_it_was_picked)
            await StationService(db).clear_old_codes()
    async with AsyncSession(engine) as db:
        assert await db.scalar(select(StationCode.id).where(mine)) is not None


async def test_clearing_out_codes_spares_one_just_accepted(
    engine, station_id, monkeypatch
):
    monkeypatch.setattr(station_service, "MAX_PENDING_SETUPS", 1)
    async with AsyncSession(engine, expire_on_commit=False) as db:
        first, _, _ = await StationService(db).new_setup_code()
        await StationService(db).new_setup_code()
        await db.execute(
            update(StationCode)
            .where(StationCode.code_hash == hash_data_sha256(first))
            .values(expires_at=datetime.now(timezone.utc) + timedelta(minutes=5))
        )
        await db.commit()

    scalars = AsyncSession.scalars

    async def accepted_after_it_was_picked(self, *args, **kwargs):
        result = await scalars(self, *args, **kwargs)
        async with AsyncSession(engine) as office:
            await office.execute(
                update(StationCode)
                .where(StationCode.code_hash == hash_data_sha256(first))
                .values(status="approved", station_id=station_id)
            )
            await office.commit()
        return result

    async with AsyncSession(engine) as db:
        with monkeypatch.context() as patched:
            patched.setattr(AsyncSession, "scalars", accepted_after_it_was_picked)
            await StationService(db).clear_old_codes()
    async with AsyncSession(engine) as db:
        kept = await db.scalar(
            select(StationCode.status).where(
                StationCode.code_hash == hash_data_sha256(first)
            )
        )
    assert kept == "approved"


async def test_wrong_pins_sent_together_are_each_counted(engine, station_id):
    """Read-then-write without the lock would count five tries as one."""
    async with AsyncSession(engine, expire_on_commit=False) as db:
        station = await db.get_one(Station, station_id)
        member = (
            await db.scalars(
                select(User).where(User.organization_id == station.organization_id)
            )
        ).one()
        await StationPinService(db).set(member, "482913", None)
        await db.commit()

    async def wrong():
        async with AsyncSession(engine, expire_on_commit=False) as db:
            # Read first, as a request has: what it then sees must not be stale.
            await StationPinService(db).get(member.id)
            result = await StationPinService(db).check(member.id, "000001")
            await db.commit()
            return result

    answers = await _together(*[wrong() for _ in range(5)])
    assert sorted(turned_off for _, turned_off in answers) == [False] * 4 + [True]
    async with AsyncSession(engine) as db:
        assert await StationPinService(db).check(member.id, "482913") == (None, False)
