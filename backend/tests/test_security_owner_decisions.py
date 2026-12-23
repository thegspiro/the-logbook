"""
Security owner decisions built on 2026-12-22.

SEC2-12: reading the audit log adds a row to the top of it, so page 2 repeated
the last row of page 1 and the total rose on every view.
SEC9-1: the severity filters are typed; case does not matter, an unknown value
is refused.
"""

import uuid

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user, require_stepup
from app.api.v1.endpoints import audit_logs, security_monitoring
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.models.user import Organization, Position, User

pytestmark = pytest.mark.integration


async def _client(db: AsyncSession) -> tuple[AsyncClient, User]:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Anchor VFD",
        slug=f"anchor-{uuid.uuid4().hex[:8]}",
        timezone="America/New_York",
    )
    db.add(org)
    await db.flush()
    name = f"anchor-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org.id,
        username=name,
        first_name="Robin",
        last_name="Okafor",
        email=f"{name}@example.com",
        positions=[
            Position(
                organization_id=org.id,
                name="Auditor",
                slug="auditor",
                permissions=["audit.view", "audit.export"],
            )
        ],
    )
    db.add(user)
    await db.flush()
    app = FastAPI()
    app.include_router(audit_logs.router, prefix="/audit-logs")
    app.include_router(security_monitoring.router, prefix="/security")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[require_stepup] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    return (
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test"),
        user,
    )


async def _probe(db: AsyncSession, user: User, name: str, severity: str) -> None:
    await log_audit_event(
        db, name, "probe", severity, {}, organization_id=str(user.organization_id)
    )


async def test_pages_behind_the_anchor_neither_repeat_nor_grow(
    db_session: AsyncSession,
):
    client, user = await _client(db_session)
    for number in range(4):
        await _probe(db_session, user, f"probe_{number}", "info")

    async with client:
        first = (await client.get("/audit-logs", params={"limit": 2})).json()
        second = (
            await client.get(
                "/audit-logs",
                params={"limit": 2, "skip": 2, "up_to_id": first["anchor_id"]},
            )
        ).json()
        fresh = (await client.get("/audit-logs", params={"limit": 1})).json()

    names = [row["event_type"] for row in first["logs"] + second["logs"]]
    assert names == ["probe_3", "probe_2", "probe_1", "probe_0"]
    assert (first["total"], second["total"]) == (4, 4)
    assert second["anchor_id"] == first["anchor_id"]
    # The reads themselves are still recorded and listed.
    assert fresh["logs"][0]["event_type"] == "audit_log_queried"
    assert fresh["total"] == 6


@pytest.mark.parametrize("path", ["entries", "export"])
async def test_the_severity_filter_ignores_case_and_refuses_an_unknown_value(
    db_session: AsyncSession, path: str
):
    client, user = await _client(db_session)
    await _probe(db_session, user, "probe_info", "info")
    await _probe(db_session, user, "probe_critical", "critical")

    async with client:
        found = await client.get(
            f"/security/audit-log/{path}", params={"severity": "CRITICAL"}
        )
        refused = await client.get(
            f"/security/audit-log/{path}", params={"severity": "urgent"}
        )

    assert [row["event_type"] for row in found.json()["entries"]] == ["probe_critical"]
    assert refused.status_code == 422


async def test_the_file_export_refuses_an_unknown_severity(db_session: AsyncSession):
    client, _ = await _client(db_session)
    async with client:
        refused = await client.get(
            "/security/audit-log/export/file", params={"severity": "urgent"}
        )
    assert refused.status_code == 422
