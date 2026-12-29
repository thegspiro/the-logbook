"""Two shared stations asking for a code at the same moment both get one.

Clearing out expired codes used to be a DELETE by date just before the insert.
It locks the gaps it searched even when it finds nothing, so two screens each
held a gap the other had to insert into, and one of them got a 1213. Driven on
real connections, held between the two steps so they are certain to overlap.
"""

import asyncio

import pytest
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.database import database_manager
from app.core.security import hash_data_sha256
from app.models.station import StationCode
from app.services.station_service import StationService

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


async def test_two_screens_can_ask_for_a_setup_code_together(engine, monkeypatch):
    both_counted = asyncio.Barrier(2)
    count = AsyncSession.scalar

    async def counted_together(self, *args, **kwargs):
        result = await count(self, *args, **kwargs)
        await both_counted.wait()
        return result

    monkeypatch.setattr(AsyncSession, "scalar", counted_together)

    async def ask() -> str:
        async with AsyncSession(engine, expire_on_commit=False) as db:
            code, _, _ = await StationService(db).new_setup_code()
            await db.commit()
            return code

    codes = await asyncio.wait_for(asyncio.gather(ask(), ask()), timeout=20)
    monkeypatch.undo()
    async with AsyncSession(engine) as db:
        await db.execute(
            delete(StationCode).where(
                StationCode.code_hash.in_([hash_data_sha256(c) for c in codes])
            )
        )
        await db.commit()
    assert codes[0] != codes[1]
