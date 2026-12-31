"""
An administrator clears a member's tie to their Google, Microsoft or Authentik
account.

The tie is to the account's id, so a member whose account was deleted and made
again at the same address is refused, and until this existed nothing in the app
could let them back in through the provider (owner decision 2026-12-30).
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints import users as users_endpoints
from app.models.audit import AuditLog
from app.models.mcp_oauth import McpOAuthClient, McpOAuthGrant
from app.models.user import Organization
from app.models.user import Session as UserSession
from app.models.user import User
from app.services import oauth_service
from tests.fake_request import fake_request

pytestmark = pytest.mark.integration


async def _member(db, org, name, *, provider=None, subject=None):
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"{name}-{uuid.uuid4().hex[:8]}",
        first_name=name.title(),
        last_name="Member",
        email=f"{name}-{uuid.uuid4().hex[:8]}@dept.example",
        oauth_provider=provider,
        oauth_subject=subject,
    )
    db.add(user)
    await db.flush()
    return user


@pytest.fixture
async def dept(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Relink Dept",
        slug=f"relink-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        active=True,
        settings={"auth": {"provider": "google"}},
    )
    db_session.add(org)
    await db_session.flush()
    admin = await _member(db_session, org, "admin")
    member = await _member(
        db_session, org, "pat", provider="google", subject="old-subject"
    )
    return org, admin, member


async def _reset(db, admin, member_id, *, ceiling=None):
    """Call the route; returns the mocked notice."""
    with (
        patch.object(
            users_endpoints,
            "_enforce_account_reset_ceiling",
            new=ceiling or AsyncMock(),
        ),
        patch.object(
            users_endpoints, "notify_security_event", new=AsyncMock()
        ) as notice,
    ):
        await users_endpoints.admin_reset_provider_link(
            uuid.UUID(member_id),
            MagicMock(),
            db,
            admin,
            admin,
            request=fake_request(),
        )
    return notice


async def _sign_in(db, org, email, subject):
    # The lookup takes the oldest active organization, and the test database
    # may hold others.
    others = await db.execute(select(Organization).where(Organization.id != org.id))
    for other in others.scalars().all():
        other.active = False
    await db.flush()
    return await oauth_service._link_existing_user(db, email, subject, "google")


async def test_the_replaced_account_can_sign_in_after_a_reset(db_session, dept):
    org, admin, member = dept
    refused, code = await _sign_in(db_session, org, member.email, "new-subject")
    assert (refused, code) == (None, "account_conflict")

    await _reset(db_session, admin, member.id)

    user, code = await _sign_in(db_session, org, member.email, "new-subject")
    assert code is None
    assert user.id == member.id
    assert (user.oauth_provider, user.oauth_subject) == ("google", "new-subject")


async def test_it_signs_the_member_out_audits_and_tells_them(db_session, dept):
    _, admin, member = dept
    db_session.add(
        UserSession(
            id=str(uuid.uuid4()),
            user_id=member.id,
            token=uuid.uuid4().hex,
            refresh_token=uuid.uuid4().hex,
            expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
        )
    )
    await db_session.flush()

    notice = await _reset(db_session, admin, member.id)

    left = await db_session.execute(
        select(UserSession).where(UserSession.user_id == member.id)
    )
    assert left.scalars().all() == []
    entry = (
        (
            await db_session.execute(
                select(AuditLog)
                .where(AuditLog.event_type == "admin_provider_link_reset")
                .where(AuditLog.user_id == admin.id)
            )
        )
        .scalars()
        .one()
    )
    assert entry.event_data["target_user_id"] == member.id
    assert entry.event_data["provider"] == "google"
    assert notice.await_args.args[1].id == member.id
    assert notice.await_args.kwargs["subject"] == "Your Google sign-in was reset"


async def test_it_ends_the_claude_connections_the_old_account_made(db_session, dept):
    org, admin, member = dept
    client = McpOAuthClient(
        organization_id=org.id,
        client_id=uuid.uuid4().hex,
        name="Claude",
        redirect_uris=["https://claude.ai/callback"],
    )
    db_session.add(client)
    await db_session.flush()
    grant = McpOAuthGrant(
        organization_id=org.id,
        client_pk=client.id,
        user_id=member.id,
        scope="mcp:read",
        resource="https://example.org/api/mcp",
        expires_at=datetime.now(timezone.utc) + timedelta(days=30),
    )
    db_session.add(grant)
    await db_session.flush()

    await _reset(db_session, admin, member.id)

    await db_session.refresh(grant)
    assert grant.revoked_at is not None
    assert grant.revoked_reason == "provider_link_reset"


async def test_a_member_beyond_the_administrators_own_access_is_refused(
    db_session, dept
):
    _, admin, member = dept
    refuse = AsyncMock(side_effect=HTTPException(status_code=403, detail="no"))
    with pytest.raises(HTTPException) as exc:
        await _reset(db_session, admin, member.id, ceiling=refuse)
    assert exc.value.status_code == 403
    assert member.oauth_subject == "old-subject"


async def test_a_member_of_another_organization_is_not_found(db_session, dept):
    _, admin, _ = dept
    other = Organization(
        id=str(uuid.uuid4()), name="Other", slug=f"other-{uuid.uuid4().hex[:8]}"
    )
    db_session.add(other)
    await db_session.flush()
    stranger = await _member(
        db_session, other, "sam", provider="google", subject="theirs"
    )
    with pytest.raises(HTTPException) as exc:
        await _reset(db_session, admin, stranger.id)
    assert exc.value.status_code == 404
    assert stranger.oauth_subject == "theirs"


async def test_there_is_nothing_to_reset_without_a_link(db_session, dept):
    org, admin, _ = dept
    unlinked = await _member(db_session, org, "lee")
    with pytest.raises(HTTPException) as exc:
        await _reset(db_session, admin, unlinked.id)
    assert exc.value.status_code == 400


async def test_an_administrator_cannot_reset_their_own(db_session, dept):
    _, admin, _ = dept
    with pytest.raises(HTTPException) as exc:
        await _reset(db_session, admin, admin.id)
    assert exc.value.status_code == 400


@pytest.mark.parametrize(
    ("permissions", "seen"),
    [({"members.manage"}, "google"), ({"users.view"}, None)],
)
async def test_only_member_managers_see_who_is_linked(
    db_session, dept, permissions, seen
):
    _, admin, member = dept
    with patch.object(
        users_endpoints, "_collect_user_permissions", return_value=permissions
    ):
        rows = await users_endpoints.list_users_with_roles(db_session, admin)
    assert {r.id: r.oauth_provider for r in rows}[uuid.UUID(member.id)] == seen
