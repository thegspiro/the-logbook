"""A deleted role or member must not leave a department message unsaveable.

The edit form sends a message's stored audience back on every save. Once a
targeted role was deleted, or a targeted member hard-deleted, that stored id
no longer existed in the organization and ``_validate_targeting`` refused every
later save — a title fix included — over an entry the editor never touched and
could not see. Entries already stored are now dropped when their row is gone;
an unknown id the caller is *adding* is still refused. Deleting a role also
takes it out of every message audience, so the message stops claiming an
audience that reaches nobody.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import delete, select, text

from app.api.v1.endpoints import messages as messages_endpoint
from app.models.notification import DepartmentMessage, DepartmentMessageRecipient
from app.models.user import Position, User, UserStatus, user_roles
from app.services.messaging_service import AudienceRefusal, MessagingService
from app.services.role_service import role_service

pytestmark = pytest.mark.integration


async def _position(db, org_id, name, permissions=None):
    position = Position(
        organization_id=org_id,
        name=name,
        slug=f"{name.lower().replace(' ', '-')}-{uuid.uuid4().hex[:6]}",
        permissions=permissions or [],
    )
    db.add(position)
    await db.flush()
    return position


async def _member(db, org_id, first_name):
    user = User(
        organization_id=org_id,
        username=f"{first_name.lower()}-{uuid.uuid4().hex[:8]}",
        first_name=first_name,
        last_name="Member",
        email=f"{uuid.uuid4().hex[:10]}@example.test",
        password_hash="hashed",
    )
    db.add(user)
    await db.flush()
    return user


async def _other_org(db):
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Other Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"other-{org_id[:8]}"},
    )
    return org_id


@pytest.fixture
async def dept(db_session, setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    # Deleting a position is refused if it would leave no administrator.
    chief = await _position(db_session, org_id, "Chief", ["*"])
    await db_session.execute(
        user_roles.insert().values(user_id=admin_id, position_id=chief.id)
    )
    await db_session.flush()
    return org_id, admin_id


async def _role_message(db, org_id, admin_id, roles):
    message, error = await MessagingService(db).create_message(
        organization_id=org_id,
        posted_by=admin_id,
        title="Drill night",
        body="Bring your gear.",
        target_type="roles",
        target_roles=roles,
    )
    assert error is None, error
    return message.id


async def _stored(db, message_id, column):
    return (
        await db.execute(
            select(getattr(DepartmentMessage, column)).where(
                DepartmentMessage.id == message_id
            )
        )
    ).scalar_one()


class TestAnEditAfterARoleIsDeleted:
    async def test_a_title_only_edit_succeeds_and_drops_the_deleted_role(
        self, db_session, dept
    ):
        org_id, admin_id = dept
        engine = await _position(db_session, org_id, "Engine Company")
        truck = await _position(db_session, org_id, "Truck Company")
        engine_id, truck_id = str(engine.id), str(truck.id)
        message_id = await _role_message(
            db_session, org_id, admin_id, [engine_id, truck_id]
        )
        # Removed underneath the message, as a role deleted before the
        # role-delete cleanup existed would have been.
        await db_session.execute(delete(Position).where(Position.id == truck_id))
        await db_session.commit()

        updated, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {
                "title": "Drill night (moved)",
                "target_type": "roles",
                "target_roles": [engine_id, truck_id],
                "target_statuses": None,
                "target_member_ids": None,
            },
        )

        assert error is None
        assert updated is not None
        assert await _stored(db_session, message_id, "title") == "Drill night (moved)"
        assert await _stored(db_session, message_id, "target_roles") == [engine_id]

    async def test_adding_an_unknown_role_is_still_refused(self, db_session, dept):
        org_id, admin_id = dept
        engine = await _position(db_session, org_id, "Engine Company")
        engine_id = str(engine.id)
        message_id = await _role_message(db_session, org_id, admin_id, [engine_id])
        await db_session.commit()
        planted = str(uuid.uuid4())

        updated, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {"target_type": "roles", "target_roles": [engine_id, planted]},
        )

        assert updated is None
        assert error is not None
        assert "target roles" in error
        assert await _stored(db_session, message_id, "target_roles") == [engine_id]

    async def test_another_orgs_role_is_never_kept(self, db_session, dept):
        # Existence is checked within the caller's organization only, so a
        # foreign id already on the row reads as gone and is dropped, and one
        # being added is refused. Either way it is never persisted.
        org_id, admin_id = dept
        other_org = await _other_org(db_session)
        foreign = await _position(db_session, other_org, "Their Captain")
        engine = await _position(db_session, org_id, "Engine Company")
        engine_id, foreign_id = str(engine.id), str(foreign.id)
        stored_foreign = await _role_message(db_session, org_id, admin_id, [engine_id])
        await db_session.execute(
            DepartmentMessage.__table__.update()
            .where(DepartmentMessage.id == stored_foreign)
            .values(target_roles=[engine_id, foreign_id])
        )
        added_foreign = await _role_message(db_session, org_id, admin_id, [engine_id])
        await db_session.commit()
        service = MessagingService(db_session)

        _, kept_error = await service.update_message(
            stored_foreign,
            org_id,
            {
                "title": "x",
                "target_type": "roles",
                "target_roles": [engine_id, foreign_id],
            },
        )
        _, added_error = await service.update_message(
            added_foreign,
            org_id,
            {"target_type": "roles", "target_roles": [engine_id, foreign_id]},
        )

        assert kept_error is None
        assert await _stored(db_session, stored_foreign, "target_roles") == [engine_id]
        assert added_error is not None
        assert "target roles" in added_error
        assert await _stored(db_session, added_foreign, "target_roles") == [engine_id]


class TestAnEditAfterAMemberIsHardDeleted:
    async def test_a_title_only_edit_succeeds_and_drops_the_deleted_member(
        self, db_session, dept
    ):
        org_id, admin_id = dept
        stays = await _member(db_session, org_id, "Stays")
        goes = await _member(db_session, org_id, "Goes")
        stays_id, goes_id = str(stays.id), str(goes.id)
        message, error = await MessagingService(db_session).create_message(
            organization_id=org_id,
            posted_by=admin_id,
            title="Uniform fitting",
            body="See the quartermaster.",
            target_type="members",
            target_member_ids=[stays_id, goes_id],
            # Scheduled, so no recipient rows reference the member deleted below.
            scheduled_at=datetime.now(timezone.utc) + timedelta(days=2),
        )
        assert error is None, error
        message_id = message.id
        await db_session.execute(delete(User).where(User.id == goes_id))
        await db_session.commit()

        updated, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {
                "title": "Uniform fitting (room 2)",
                "target_type": "members",
                "target_roles": None,
                "target_statuses": None,
                "target_member_ids": [stays_id, goes_id],
            },
        )

        assert error is None
        assert updated is not None
        assert await _stored(db_session, message_id, "target_member_ids") == [stays_id]

    async def test_adding_an_unknown_member_is_still_refused(self, db_session, dept):
        org_id, admin_id = dept
        stays = await _member(db_session, org_id, "Stays")
        stays_id = str(stays.id)
        message, error = await MessagingService(db_session).create_message(
            organization_id=org_id,
            posted_by=admin_id,
            title="Uniform fitting",
            body="See the quartermaster.",
            target_type="members",
            target_member_ids=[stays_id],
        )
        assert error is None, error
        message_id = message.id
        await db_session.commit()

        _, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {"target_type": "members", "target_member_ids": [stays_id, "nobody"]},
        )

        assert error is not None

        assert "target members" in error


class TestAnEditAfterAMemberIsSoftDeleted:
    """A soft-deleted account is never delivered to, so it is not a recipient."""

    async def _message(self, db, org_id, admin_id, member_ids):
        message, error = await MessagingService(db).create_message(
            organization_id=org_id,
            posted_by=admin_id,
            title="Uniform fitting",
            body="See the quartermaster.",
            target_type="members",
            target_member_ids=member_ids,
            scheduled_at=datetime.now(timezone.utc) + timedelta(days=2),
        )
        assert error is None, error
        return message.id

    async def test_it_is_dropped_from_a_saved_audience(self, db_session, dept):
        org_id, admin_id = dept
        stays = await _member(db_session, org_id, "Stays")
        goes = await _member(db_session, org_id, "Goes")
        stays_id, goes_id = str(stays.id), str(goes.id)
        message_id = await self._message(
            db_session, org_id, admin_id, [stays_id, goes_id]
        )
        goes.deleted_at = datetime.now(timezone.utc)
        await db_session.commit()

        _, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {"target_type": "members", "target_member_ids": [stays_id, goes_id]},
        )

        assert error is None
        assert await _stored(db_session, message_id, "target_member_ids") == [stays_id]

    async def test_an_audience_of_only_deleted_accounts_is_refused(
        self, db_session, dept
    ):
        org_id, admin_id = dept
        stays = await _member(db_session, org_id, "Stays")
        goes = await _member(db_session, org_id, "Goes")
        stays_id, goes_id = str(stays.id), str(goes.id)
        message_id = await self._message(
            db_session, org_id, admin_id, [stays_id, goes_id]
        )
        goes.deleted_at = datetime.now(timezone.utc)
        await db_session.commit()

        _, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {"target_type": "members", "target_member_ids": [goes_id]},
        )

        assert error is not None
        assert "target member" in error
        assert await _stored(db_session, message_id, "target_member_ids") == [
            stays_id,
            goes_id,
        ]

    async def test_adding_a_deleted_account_is_refused(self, db_session, dept):
        org_id, admin_id = dept
        stays = await _member(db_session, org_id, "Stays")
        gone = await _member(db_session, org_id, "Gone")
        gone.deleted_at = datetime.now(timezone.utc)
        stays_id, gone_id = str(stays.id), str(gone.id)
        message_id = await self._message(db_session, org_id, admin_id, [stays_id])
        await db_session.commit()

        _, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {"target_type": "members", "target_member_ids": [stays_id, gone_id]},
        )

        assert error is not None
        assert "target members" in error


class TestAnAudienceOfOnlyDeletedMembers:
    """Refused as a field error, and never published to nobody."""

    async def _scheduled_for(self, db, org_id, admin_id, member_id):
        message, error = await MessagingService(db).create_message(
            organization_id=org_id,
            posted_by=admin_id,
            title="Uniform fitting",
            body="See the quartermaster.",
            target_type="members",
            target_member_ids=[member_id],
            scheduled_at=datetime.now(timezone.utc) + timedelta(days=2),
        )
        assert error is None, error
        return message.id

    async def test_resending_it_is_refused_with_the_field_named(self, db_session, dept):
        org_id, admin_id = dept
        goes = await _member(db_session, org_id, "Goes")
        goes_id = str(goes.id)
        message_id = await self._scheduled_for(db_session, org_id, admin_id, goes_id)
        await db_session.execute(delete(User).where(User.id == goes_id))
        await db_session.commit()

        _, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {
                "title": "Moved",
                "target_type": "members",
                "target_member_ids": [goes_id],
            },
        )

        assert isinstance(error, AudienceRefusal)
        assert error.field == "target_member_ids"
        assert await _stored(db_session, message_id, "title") == "Uniform fitting"

    async def test_the_endpoint_answers_with_a_field_error(self, db_session, dept):
        org_id, admin_id = dept
        goes = await _member(db_session, org_id, "Goes")
        goes_id = str(goes.id)
        message_id = await self._scheduled_for(db_session, org_id, admin_id, goes_id)
        await db_session.execute(delete(User).where(User.id == goes_id))
        await db_session.commit()
        caller = MagicMock(spec=User)
        caller.organization_id = org_id

        with pytest.raises(HTTPException) as refused:
            await messages_endpoint.update_message(
                message_id,
                messages_endpoint.MessageUpdate(
                    title="Moved", target_type="members", target_member_ids=[goes_id]
                ),
                BackgroundTasks(),
                db_session,
                caller,
            )

        assert refused.value.status_code == 422
        assert refused.value.detail == [
            {
                "field": "target_member_ids",
                "message": "At least one target member is required",
            }
        ]

    async def test_publishing_it_without_touching_the_audience_is_refused(
        self, db_session, dept
    ):
        org_id, admin_id = dept
        goes = await _member(db_session, org_id, "Goes")
        goes_id = str(goes.id)
        message_id = await self._scheduled_for(db_session, org_id, admin_id, goes_id)
        await db_session.execute(delete(User).where(User.id == goes_id))
        await db_session.commit()

        _, error = await MessagingService(db_session).update_message(
            message_id, org_id, {"scheduled_at": None}
        )

        assert isinstance(error, AudienceRefusal)
        assert await _stored(db_session, message_id, "scheduled_at") is not None

    async def test_publishing_drops_a_deleted_member_and_keeps_the_rest(
        self, db_session, dept
    ):
        org_id, admin_id = dept
        stays = await _member(db_session, org_id, "Stays")
        goes = await _member(db_session, org_id, "Goes")
        stays_id, goes_id = str(stays.id), str(goes.id)
        message, error = await MessagingService(db_session).create_message(
            organization_id=org_id,
            posted_by=admin_id,
            title="Uniform fitting",
            body="See the quartermaster.",
            target_type="members",
            target_member_ids=[stays_id, goes_id],
            scheduled_at=datetime.now(timezone.utc) + timedelta(days=2),
        )
        assert error is None, error
        message_id = message.id
        await db_session.execute(delete(User).where(User.id == goes_id))
        await db_session.commit()

        updated, error = await MessagingService(db_session).update_message(
            message_id, org_id, {"scheduled_at": None}
        )

        assert error is None
        assert updated is not None
        assert await _stored(db_session, message_id, "scheduled_at") is None
        assert await _stored(db_session, message_id, "target_member_ids") == [stays_id]


class TestCleanupOfADeletedRecipient:
    async def test_a_title_edit_keeps_the_inbox_of_a_member_on_leave(
        self, db_session, dept
    ):
        # Dropping a deleted id is cleanup, not an audience edit, so it must
        # not re-resolve recipients against today's roster, which leaves out
        # a member on leave.
        org_id, admin_id = dept
        away = await _member(db_session, org_id, "Away")
        goes = await _member(db_session, org_id, "Goes")
        away_id, goes_id = str(away.id), str(goes.id)
        message, error = await MessagingService(db_session).create_message(
            organization_id=org_id,
            posted_by=admin_id,
            title="Uniform fitting",
            body="See the quartermaster.",
            target_type="members",
            target_member_ids=[away_id, goes_id],
        )
        assert error is None, error
        message_id = message.id
        away.status = UserStatus.SUSPENDED
        goes.deleted_at = datetime.now(timezone.utc)
        await db_session.commit()

        _, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {
                "title": "Uniform fitting (room 2)",
                "target_type": "members",
                "target_roles": None,
                "target_statuses": None,
                "target_member_ids": [away_id, goes_id],
            },
        )

        assert error is None
        assert await _stored(db_session, message_id, "target_member_ids") == [away_id]
        row = (
            await db_session.execute(
                select(DepartmentMessageRecipient).where(
                    DepartmentMessageRecipient.message_id == message_id,
                    DepartmentMessageRecipient.user_id == away_id,
                )
            )
        ).scalar_one_or_none()
        assert row is not None
        assert row.revoked_at is None
        gone_row = (
            await db_session.execute(
                select(DepartmentMessageRecipient).where(
                    DepartmentMessageRecipient.message_id == message_id,
                    DepartmentMessageRecipient.user_id == goes_id,
                )
            )
        ).scalar_one_or_none()
        assert gone_row is None

    async def test_a_deleted_recipient_who_read_it_keeps_a_revoked_receipt(
        self, db_session, dept
    ):
        org_id, admin_id = dept
        stays = await _member(db_session, org_id, "Stays")
        goes = await _member(db_session, org_id, "Goes")
        stays_id, goes_id = str(stays.id), str(goes.id)
        message, error = await MessagingService(db_session).create_message(
            organization_id=org_id,
            posted_by=admin_id,
            title="Uniform fitting",
            body="See the quartermaster.",
            target_type="members",
            target_member_ids=[stays_id, goes_id],
            requires_acknowledgment=True,
        )
        assert error is None, error
        message_id = message.id
        await db_session.execute(
            DepartmentMessageRecipient.__table__.update()
            .where(
                DepartmentMessageRecipient.message_id == message_id,
                DepartmentMessageRecipient.user_id == goes_id,
            )
            .values(read_at=datetime.now(timezone.utc))
        )
        goes.deleted_at = datetime.now(timezone.utc)
        await db_session.commit()

        _, error = await MessagingService(db_session).update_message(
            message_id,
            org_id,
            {
                "title": "Uniform fitting (room 2)",
                "target_type": "members",
                "target_member_ids": [stays_id, goes_id],
            },
        )

        assert error is None
        receipt = (
            await db_session.execute(
                select(DepartmentMessageRecipient).where(
                    DepartmentMessageRecipient.message_id == message_id,
                    DepartmentMessageRecipient.user_id == goes_id,
                )
            )
        ).scalar_one()
        assert receipt.read_at is not None
        assert receipt.revoked_at is not None


class TestDeletingARole:
    async def test_it_leaves_every_message_audience_that_names_it(
        self, db_session, dept
    ):
        org_id, admin_id = dept
        engine = await _position(db_session, org_id, "Engine Company")
        truck = await _position(db_session, org_id, "Truck Company")
        engine_id, truck_id = str(engine.id), str(truck.id)
        by_id = await _role_message(db_session, org_id, admin_id, [engine_id, truck_id])
        # A legacy row that targets the role by name.
        by_name = await _role_message(db_session, org_id, admin_id, [engine_id])
        await db_session.execute(
            DepartmentMessage.__table__.update()
            .where(DepartmentMessage.id == by_name)
            .values(target_roles=[engine_id, "Truck Company"])
        )
        # Another department's message naming a role of the same name is
        # theirs, and is left alone.
        other_org = await _other_org(db_session)
        theirs = DepartmentMessage(
            id=str(uuid.uuid4()),
            organization_id=other_org,
            title="Their notice",
            body="Not ours.",
            target_type="roles",
            target_roles=["Truck Company"],
        )
        db_session.add(theirs)
        theirs_id = theirs.id
        await db_session.commit()

        await role_service.delete_role(db_session, truck_id, org_id, admin_id)

        assert await _stored(db_session, by_id, "target_roles") == [engine_id]
        assert await _stored(db_session, by_name, "target_roles") == [engine_id]
        assert await _stored(db_session, theirs_id, "target_roles") == ["Truck Company"]
