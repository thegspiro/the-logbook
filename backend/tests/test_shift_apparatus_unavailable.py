"""Shift responses carry the rig's "cannot respond to calls" status."""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import insert, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import scheduling as endpoint
from app.core.database import get_db
from app.models.apparatus import Apparatus, ApparatusStatus, ApparatusType
from app.models.training import BasicApparatus, Shift, ShiftAssignment
from app.models.user import Position, User, user_positions
from tests.clock_support import reread_each_test

pytestmark = pytest.mark.integration

SINCE = datetime(2026, 12, 28, 14, 30, tzinfo=timezone.utc)


def _clock() -> dict[str, datetime]:
    return {"NOW": datetime.now(timezone.utc).replace(microsecond=0)}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _uid() -> str:
    return str(uuid.uuid4())


async def _org(db: AsyncSession) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Rig FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"rig-{org_id[:8]}"},
    )
    return org_id


async def _viewer(db: AsyncSession, org_id: str, permissions: list[str]) -> User:
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES "
            "(:id, :org, :un, 'Shift', 'Viewer', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"v-{user_id[:8]}",
            "em": f"v-{user_id[:8]}@t.com",
        },
    )
    position = Position(
        organization_id=org_id,
        name=f"Position {user_id[:8]}",
        slug=f"position-{user_id[:8]}",
        permissions=permissions,
    )
    db.add(position)
    await db.flush()
    await db.execute(
        insert(user_positions).values(user_id=user_id, position_id=position.id)
    )
    return (
        await db.execute(
            select(User).options(selectinload(User.positions)).where(User.id == user_id)
        )
    ).scalar_one()


async def _rig(db: AsyncSession, org_id: str, *, available: bool) -> str:
    apparatus_type = ApparatusType(
        id=_uid(), organization_id=org_id, name="Engine", code=f"E{_uid()[:6]}"
    )
    status = ApparatusStatus(
        id=_uid(),
        organization_id=org_id,
        name="In Service" if available else "Out of Service",
        code=f"S{_uid()[:6]}",
        is_available=available,
    )
    db.add_all([apparatus_type, status])
    await db.flush()
    rig = Apparatus(
        id=_uid(),
        organization_id=org_id,
        unit_number="Engine 1",
        apparatus_type_id=apparatus_type.id,
        status_id=status.id,
        status_reason=None if available else "pump leak",
        status_changed_at=SINCE,
    )
    db.add(rig)
    await db.flush()
    return rig.id


async def _shift(db: AsyncSession, viewer: User, apparatus_id: str) -> str:
    """A shift dated today, with the viewer on it so every read is allowed."""
    start = NOW
    shift = Shift(
        id=_uid(),
        organization_id=viewer.organization_id,
        shift_date=start.date(),
        start_time=start,
        end_time=start + timedelta(hours=12),
        apparatus_id=apparatus_id,
    )
    db.add(shift)
    await db.flush()
    db.add(
        ShiftAssignment(
            id=_uid(),
            organization_id=viewer.organization_id,
            shift_id=shift.id,
            user_id=str(viewer.id),
            position="firefighter",
            assignment_status="assigned",
        )
    )
    await db.commit()
    return shift.id


def _client(db: AsyncSession, viewer: User) -> AsyncClient:
    app = FastAPI()
    app.include_router(endpoint.router, prefix="/scheduling")
    app.dependency_overrides[get_current_user] = lambda: viewer
    app.dependency_overrides[get_db] = lambda: db
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


async def _read(db: AsyncSession, viewer: User, shift_id: str) -> dict[str, Any]:
    """The shift as each shape of shift endpoint serves it, by endpoint."""
    async with _client(db, viewer) as client:
        detail = await client.get(f"/scheduling/shifts/{shift_id}")
        listing = await client.get("/scheduling/shifts")
        mine = await client.get("/scheduling/my-shifts")
        apparatus_id = detail.json()["apparatus_id"]
        active = await client.get(f"/scheduling/apparatus/{apparatus_id}/active-shift")
    assert detail.status_code == 200, detail.text
    assert listing.status_code == 200, listing.text
    assert mine.status_code == 200, mine.text
    found = {"detail": detail.json()}
    found["list"] = next(s for s in listing.json()["shifts"] if s["id"] == shift_id)
    for row in mine.json()["shifts"]:
        found["mine"] = row
    if active.status_code == 200:
        found["active"] = active.json()
    return found


def _warning(shift: dict[str, Any]) -> dict[str, Any]:
    warning = shift["apparatus_unavailable"]
    assert warning is not None
    return {**warning, "since": datetime.fromisoformat(warning["since"])}


@pytest.mark.parametrize(
    "permission",
    ["apparatus.view", "apparatus.edit", "apparatus.manage", "apparatus.maintenance"],
)
async def test_unavailable_rig_warns_on_shift(db_session, permission):
    org_id = await _org(db_session)
    viewer = await _viewer(db_session, org_id, ["scheduling.view", permission])
    rig_id = await _rig(db_session, org_id, available=False)
    shift_id = await _shift(db_session, viewer, rig_id)

    found = await _read(db_session, viewer, shift_id)

    assert set(found) == {"detail", "list", "mine", "active"}
    for name, shift in found.items():
        assert _warning(shift) == {
            "status_name": "Out of Service",
            "since": SINCE,
            "reason": "pump leak",
        }, name


async def test_available_rig_has_no_warning(db_session):
    org_id = await _org(db_session)
    viewer = await _viewer(db_session, org_id, ["scheduling.view", "apparatus.view"])
    rig_id = await _rig(db_session, org_id, available=True)
    shift_id = await _shift(db_session, viewer, rig_id)

    for name, shift in (await _read(db_session, viewer, shift_id)).items():
        assert shift["apparatus_unavailable"] is None, name


async def test_reason_withheld_without_apparatus_permission(db_session):
    org_id = await _org(db_session)
    viewer = await _viewer(db_session, org_id, ["scheduling.view"])
    rig_id = await _rig(db_session, org_id, available=False)
    shift_id = await _shift(db_session, viewer, rig_id)

    found = await _read(db_session, viewer, shift_id)

    assert set(found) == {"detail", "list", "mine", "active"}
    for name, shift in found.items():
        assert _warning(shift) == {
            "status_name": "Out of Service",
            "since": SINCE,
            "reason": None,
        }, name


async def test_basic_apparatus_shift_has_no_warning(db_session):
    org_id = await _org(db_session)
    viewer = await _viewer(db_session, org_id, ["scheduling.view", "apparatus.view"])
    basic = BasicApparatus(
        id=_uid(), organization_id=org_id, unit_number="E2", name="Engine 2"
    )
    db_session.add(basic)
    await db_session.flush()
    shift_id = await _shift(db_session, viewer, basic.id)

    for name, shift in (await _read(db_session, viewer, shift_id)).items():
        assert shift["apparatus_unavailable"] is None, name


async def test_other_org_status_not_read(db_session):
    org_id = await _org(db_session)
    viewer = await _viewer(db_session, org_id, ["scheduling.view", "apparatus.view"])
    other_org = await _org(db_session)
    foreign_rig = await _rig(db_session, other_org, available=False)
    shift_id = await _shift(db_session, viewer, foreign_rig)

    for name, shift in (await _read(db_session, viewer, shift_id)).items():
        assert shift["apparatus_unavailable"] is None, name
