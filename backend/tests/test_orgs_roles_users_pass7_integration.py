"""
App review B21 pass 7: the member, retention and tier writers pass 6 left unread.

- Anonymizing reads the member under a lock, so a reinstatement committed
  while it waited is seen and refused (ORU2-25).
- The unattended tier scan does not clear the rank the department's only
  administrator's access rests on (ORU2-26).
- Saving a retention policy reads the organization's settings under a lock,
  so it does not write back a stale copy over another save (ORU2-27).
- The ``user_created`` audit row is committed with the member, so a directory
  link that fails afterwards cannot roll it back (ORU2-28).
"""

import uuid
from datetime import date

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select, text
from starlette.requests import Request

from app.models.user import Organization, Position, User, UserStatus

pytestmark = [pytest.mark.integration]


def _request(method: str = "PUT") -> Request:
    return Request(
        {
            "type": "http",
            "headers": [],
            "client": ("127.0.0.1", 1),
            "method": method,
            "path": "/",
            "query_string": b"",
        }
    )


async def _org(db, settings=None) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass 7",
        slug=f"p7-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings=settings or {},
    )
    db.add(org)
    await db.flush()
    return org


async def _position(db, org, permissions) -> Position:
    position = Position(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=f"P {uuid.uuid4().hex[:6]}",
        slug=f"p_{uuid.uuid4().hex[:6]}",
        permissions=permissions,
    )
    db.add(position)
    await db.flush()
    return position


async def _member(db, org, positions=(), **fields) -> User:
    tag = uuid.uuid4().hex[:10]
    values = dict(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"u-{tag}",
        email=f"{tag}@p7.test",
        first_name="Pat",
        last_name="Lee",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    values.update(fields)
    user = User(**values)
    user.positions = list(positions)
    db.add(user)
    await db.flush()
    return user


async def test_a_member_reinstated_meanwhile_is_not_anonymized(db_session):
    from app.api.v1.endpoints.users import anonymize_member

    org = await _org(db_session)
    admin = await _member(db_session, org, [await _position(db_session, org, ["*"])])
    member = await _member(db_session, org, [], status=UserStatus.DROPPED_VOLUNTARY)
    # A reinstatement committed after the member was first read in this
    # session: the copy in the session still says "dropped".
    await db_session.execute(
        text("UPDATE users SET status='ACTIVE' WHERE id=:i"), {"i": member.id}
    )

    with pytest.raises(HTTPException) as refused:
        await anonymize_member(
            user_id=member.id,
            request=_request("POST"),
            current_user=admin,
            db=db_session,
            _stepup=admin,
        )

    assert refused.value.status_code == 400
    row = (
        await db_session.execute(
            text("SELECT anonymized_at FROM users WHERE id=:i"), {"i": member.id}
        )
    ).one()
    assert row.anonymized_at is None


async def test_the_tier_scan_keeps_the_only_administrators_rank(db_session):
    from app.services.admin_continuity_service import _active_administrators
    from app.services.membership_tier_service import MembershipTierService

    tiers = {
        "auto_advance": True,
        "tiers": [
            {"id": "active", "name": "Active", "years_required": 0, "sort_order": 0},
            {
                "id": "administrative",
                "name": "Administrative",
                "years_required": 5,
                "sort_order": 1,
            },
        ],
    }
    org = await _org(db_session, settings={"membership_tiers": tiers})
    org_id = org.id
    chief = await _member(
        db_session,
        org,
        [],
        rank="fire_chief",
        hire_date=date(2010, 1, 1),
        member_status="regular",
    )
    chief_id = chief.id
    assert len(await _active_administrators(db_session, org_id)) == 1

    result = await MembershipTierService(db_session).advance_all(org_id, "system")

    rank = (
        await db_session.execute(
            text("SELECT `rank` FROM users WHERE id=:i"), {"i": chief_id}
        )
    ).scalar_one()
    assert rank == "fire_chief"
    assert result["advanced"] == 0
    assert result["kept_for_administrator"] == 1
    assert len(await _active_administrators(db_session, org_id)) == 1


async def test_a_retention_save_keeps_a_settings_change_made_meanwhile(db_session):
    from app.api.v1.endpoints.organizations import set_retention_policy
    from app.services.retention_service import RECORD_CLASSES

    org = await _org(db_session, settings={"marker": {"v": 1}})
    admin = await _member(db_session, org, [await _position(db_session, org, ["*"])])
    # Another save committed after this session read the organization.
    await db_session.get(Organization, org.id)
    await db_session.execute(
        text("UPDATE organizations SET settings = :s WHERE id = :i"),
        {"s": '{"marker": {"v": 2}}', "i": org.id},
    )

    await set_retention_policy(
        record_class=RECORD_CLASSES[0].key,
        request=_request(),
        days=None,
        db=db_session,
        current_user=admin,
    )

    stored = (
        await db_session.execute(
            text("SELECT settings FROM organizations WHERE id=:i"), {"i": org.id}
        )
    ).scalar_one()
    assert '"v": 2' in str(stored)


async def test_the_creation_audit_survives_a_failed_directory_link(
    db_session, monkeypatch
):
    from app.api.v1.endpoints.users import create_member
    from app.models.audit import AuditLog
    from app.schemas.user import AdminUserCreate
    from app.services.directory_account_service import DirectoryAccountService

    async def link_fails(self, *args, **kwargs):
        raise RuntimeError("directory lookup failed")

    async def not_breached(password):
        return True, None

    monkeypatch.setattr(DirectoryAccountService, "_link_new_member", link_fails)
    monkeypatch.setattr(
        "app.core.breached_password.check_password_not_breached", not_breached
    )
    org = await _org(db_session)
    org_id = org.id
    admin = await _member(db_session, org, [await _position(db_session, org, ["*"])])
    data = AdminUserCreate(
        username=f"new{uuid.uuid4().hex[:6]}",
        email=f"{uuid.uuid4().hex[:6]}@example.org",
        first_name="New",
        last_name="Member",
        send_welcome_email=False,
        password="Xq9!vLm#2pRt$7wZ",
    )

    created = await create_member(
        user_data=data,
        background_tasks=BackgroundTasks(),
        request=_request("POST"),
        db=db_session,
        current_user=admin,
        access_token=None,
    )
    await db_session.commit()

    member = (
        await db_session.execute(select(User).where(User.id == str(created.id)))
    ).scalar_one_or_none()
    audits = (
        (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "user_created",
                    AuditLog.organization_id == org_id,
                )
            )
        )
        .scalars()
        .all()
    )
    assert member is not None
    assert len(audits) == 1
