"""Nobody acts on an account or a role that holds more than they do.

Owner decisions of December 2026: undoing a drop and reactivating carry the
status route's ceiling and step-up (ORU2-5); taking a role away, renaming one
or deleting one carries the ceiling that granting it does (ORU2-34); so does
another member's photo (ORU2-36). A former member's calendar feed stops
(PP2-8), and what is read back about an erased member names nothing about them
(ORU2-35).
"""

import inspect
import io
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException, UploadFile
from PIL import Image
from starlette.datastructures import Headers

from app.api.dependencies import require_stepup
from app.api.v1.endpoints.error_logs import clear_errors
from app.api.v1.endpoints.member_status import (
    ReactivateMemberRequest,
    UndoDropRequest,
    reactivate_member,
    undo_member_drop,
)
from app.api.v1.endpoints.roles import delete_role, update_role
from app.api.v1.endpoints.users import (
    assign_user_roles,
    delete_photo,
    get_member_audit_history,
    remove_role_from_user,
    upload_photo,
)
from app.core.audit import log_audit_event
from app.models.user import Organization, Position, User, UserStatus
from app.schemas.role import RoleUpdate, UserRoleAssignment
from app.services.scheduling_service import SchedulingService
from tests.fake_request import fake_request

COORDINATOR = [
    "members.manage",
    "members.view",
    "users.update_positions",
    "positions.edit",
    "positions.delete",
]


@pytest.mark.unit
@pytest.mark.parametrize("route", [undo_member_drop, reactivate_member, clear_errors])
def test_the_route_asks_for_step_up(route):
    dependencies = [
        getattr(parameter.default, "dependency", None)
        for parameter in inspect.signature(route).parameters.values()
    ]
    assert require_stepup in dependencies


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Ceiling Department",
        slug=f"ceiling-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _position(db_session, org, permissions) -> Position:
    handle = uuid.uuid4().hex[:10]
    position = Position(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=f"Position {handle}",
        slug=f"p_{handle}",
        permissions=list(permissions),
        is_system=False,
    )
    db_session.add(position)
    await db_session.flush()
    return position


async def _user(db_session, org, positions=(), **overrides) -> User:
    handle = uuid.uuid4().hex[:10]
    fields = {
        "id": str(uuid.uuid4()),
        "organization_id": org.id,
        "username": f"c-{handle}",
        "email": f"{handle}@ceiling.test",
        "first_name": "Alex",
        "last_name": "Reed",
        "password_hash": "x",
        "status": UserStatus.ACTIVE,
        "positions": list(positions),
    }
    fields.update(overrides)
    user = User(**fields)
    db_session.add(user)
    await db_session.flush()
    return user


@pytest.fixture
async def people(db_session):
    """A coordinator, and the chief's position they do not cover."""
    org = await _org(db_session)
    coordinator = await _user(
        db_session, org, [await _position(db_session, org, COORDINATOR)]
    )
    chief_role = await _position(db_session, org, ["*"])
    # Somebody who keeps the department administered whatever a test does.
    await _user(db_session, org, [await _position(db_session, org, ["*"])])
    return org, coordinator, chief_role


def _photo() -> UploadFile:
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(buffer, "PNG")
    buffer.seek(0)
    return UploadFile(
        buffer, filename="me.png", headers=Headers({"content-type": "image/png"})
    )


@pytest.mark.integration
class TestReturningAMember:
    async def test_undoing_a_drop_is_refused_above_the_ceiling(
        self, db_session, people
    ):
        org, coordinator, chief_role = people
        member = await _user(
            db_session,
            org,
            [chief_role],
            status=UserStatus.DROPPED_VOLUNTARY,
            status_changed_at=datetime.now(timezone.utc),
        )

        with pytest.raises(HTTPException) as refused:
            await undo_member_drop(
                user_id=uuid.UUID(member.id),
                request=UndoDropRequest(),
                db=db_session,
                current_user=coordinator,
            )

        assert refused.value.status_code == 403
        assert "restore" in refused.value.detail
        assert member.status == UserStatus.DROPPED_VOLUNTARY

    @pytest.mark.parametrize("privileged", [True, False])
    async def test_reactivating_follows_the_ceiling(
        self, db_session, people, privileged
    ):
        org, coordinator, chief_role = people
        member = await _user(
            db_session,
            org,
            [chief_role] if privileged else [],
            status=UserStatus.ARCHIVED,
            archived_at=datetime.now(timezone.utc) - timedelta(days=90),
        )

        # A former officer comes back, without the access above the caller's
        # (owner decision 2026-12-21), so neither case is refused.
        result = await reactivate_member(
            user_id=uuid.UUID(member.id),
            request=ReactivateMemberRequest(),
            db=db_session,
            current_user=coordinator,
        )

        assert result["access_removed"] is privileged
        assert member.status == UserStatus.ACTIVE
        await db_session.refresh(member, ["positions"])
        assert chief_role.id not in {role.id for role in member.positions}


@pytest.mark.integration
class TestTakingARoleAway:
    async def test_removing_one_is_refused(self, db_session, people):
        org, coordinator, chief_role = people
        member = await _user(db_session, org, [chief_role])

        with pytest.raises(HTTPException) as refused:
            await remove_role_from_user(
                user_id=uuid.UUID(member.id),
                role_id=uuid.UUID(chief_role.id),
                db=db_session,
                current_user=coordinator,
                request=fake_request(),
            )

        assert refused.value.status_code == 403
        assert "remove a role" in refused.value.detail

    async def test_leaving_it_out_of_the_list_is_the_same_removal(
        self, db_session, people
    ):
        org, coordinator, chief_role = people
        member = await _user(db_session, org, [chief_role])

        with pytest.raises(HTTPException) as refused:
            await assign_user_roles(
                user_id=uuid.UUID(member.id),
                role_assignment=UserRoleAssignment(role_ids=[]),
                request=fake_request(),
                db=db_session,
                current_user=coordinator,
            )

        assert refused.value.status_code == 403
        assert "remove a role" in refused.value.detail

    async def test_keeping_it_while_adding_another_is_allowed(self, db_session, people):
        org, coordinator, chief_role = people
        driver = await _position(db_session, org, ["members.view"])
        member = await _user(db_session, org, [chief_role])

        await assign_user_roles(
            user_id=uuid.UUID(member.id),
            role_assignment=UserRoleAssignment(
                role_ids=[uuid.UUID(chief_role.id), uuid.UUID(driver.id)]
            ),
            request=fake_request(),
            db=db_session,
            current_user=coordinator,
        )

        assert {p.id for p in member.positions} == {chief_role.id, driver.id}

    async def test_deleting_the_role_is_refused(self, db_session, people):
        _, coordinator, chief_role = people

        with pytest.raises(HTTPException) as refused:
            await delete_role(
                role_id=uuid.UUID(chief_role.id),
                request=fake_request(),
                db=db_session,
                current_user=coordinator,
            )

        assert refused.value.status_code == 403
        assert "cannot delete a role" in refused.value.detail

    async def test_renaming_the_role_is_refused(self, db_session, people):
        _, coordinator, chief_role = people
        name = chief_role.name

        with pytest.raises(HTTPException) as refused:
            await update_role(
                role_id=uuid.UUID(chief_role.id),
                role_update=RoleUpdate(name="Probationary"),
                request=fake_request(),
                db=db_session,
                current_user=coordinator,
            )

        assert refused.value.status_code == 403
        assert chief_role.name == name


@pytest.mark.integration
class TestAnotherMembersPhoto:
    async def test_is_held_to_the_ceiling_both_ways(self, db_session, people):
        org, coordinator, chief_role = people
        member = await _user(db_session, org, [chief_role], photo_url="data:image/x")

        with pytest.raises(HTTPException) as replacing:
            await upload_photo(
                user_id=uuid.UUID(member.id),
                file=_photo(),
                db=db_session,
                current_user=coordinator,
                request=fake_request(),
            )
        with pytest.raises(HTTPException) as removing:
            await delete_photo(
                user_id=uuid.UUID(member.id),
                db=db_session,
                current_user=coordinator,
                request=fake_request(),
            )

        assert (replacing.value.status_code, removing.value.status_code) == (403, 403)
        assert member.photo_url == "data:image/x"

    async def test_a_member_changes_their_own(self, db_session, people):
        org, _, chief_role = people
        member = await _user(db_session, org, [chief_role], photo_url="data:image/x")

        await delete_photo(
            user_id=uuid.UUID(member.id),
            db=db_session,
            current_user=member,
            request=fake_request(),
        )

        assert member.photo_url is None


@pytest.mark.integration
@pytest.mark.parametrize(
    ("status", "served"),
    [
        (UserStatus.ACTIVE, True),
        (UserStatus.PROBATIONARY, True),
        (UserStatus.DROPPED_VOLUNTARY, False),
        (UserStatus.ARCHIVED, False),
    ],
)
async def test_a_calendar_feed_stops_when_its_member_leaves(db_session, status, served):
    org = await _org(db_session)
    token = uuid.uuid4().hex
    member = await _user(db_session, org, status=status, calendar_feed_token=token)

    found = await SchedulingService(db_session).get_user_by_calendar_token(token)

    assert (found is not None and found.id == member.id) is served


@pytest.mark.integration
class TestHistoryOfAnErasedMember:
    async def _history(self, db_session, org, coordinator, *, anonymized_at):
        member = await _user(
            db_session, org, username="jsmith-old", anonymized_at=anonymized_at
        )
        for actor in (coordinator, member):
            await log_audit_event(
                db=db_session,
                event_type="user_profile_updated",
                event_category="user_management",
                severity="info",
                event_data={
                    "updated_user_id": str(member.id),
                    "fields_updated": ["email"],
                    "old_email": "jsmith@home.test",
                },
                user_id=str(actor.id),
                username=actor.username,
                organization_id=str(org.id),
            )
        await db_session.flush()
        return await get_member_audit_history(
            user_id=uuid.UUID(member.id),
            page=1,
            page_size=50,
            event_type=None,
            db=db_session,
            current_user=coordinator,
        )

    async def test_carries_nothing_about_them(self, db_session, people):
        org, coordinator, _ = people

        entries = await self._history(
            db_session, org, coordinator, anonymized_at=datetime.now(timezone.utc)
        )

        assert len(entries) == 2
        served = repr([entry.model_dump() for entry in entries])
        assert "jsmith" not in served
        # Who else acted, what kind of change and when are still there.
        assert {entry.changed_by_username for entry in entries} == {
            None,
            coordinator.username,
        }
        assert all("email" in entry.description.lower() for entry in entries)

    async def test_is_whole_for_everyone_else(self, db_session, people):
        org, coordinator, _ = people

        entries = await self._history(db_session, org, coordinator, anonymized_at=None)

        assert all(
            entry.event_data["old_email"] == "jsmith@home.test" for entry in entries
        )
        assert "jsmith-old" in {entry.changed_by_username for entry in entries}
