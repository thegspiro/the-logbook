"""Changing what the public portal publishes leaves an audit record.

Switching the portal on, changing its rate limit and choosing the fields it
returns decide what the department publishes, and none of them was recorded.
"""

import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from starlette.requests import Request

from app.api.v1.public_portal_admin import (
    bulk_update_whitelist,
    create_portal_config,
    create_whitelist_entry,
    get_access_logs,
    update_portal_config,
    update_whitelist_entry,
)
from app.models.audit import AuditLog
from app.models.public_portal import (
    PublicPortalAccessLog,
    PublicPortalConfig,
    PublicPortalDataWhitelist,
)
from app.schemas.public_portal import (
    PublicPortalConfigCreate,
    PublicPortalConfigUpdate,
    PublicPortalDataWhitelistBulkUpdate,
    PublicPortalDataWhitelistCreate,
    PublicPortalDataWhitelistUpdate,
)

pytestmark = [pytest.mark.integration]

CLIENT_IP = "192.0.2.44"


def _request() -> Request:
    return Request({"type": "http", "headers": [], "client": (CLIENT_IP, 443)})


@pytest.fixture
async def portal(db_session, setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    config = PublicPortalConfig(
        organization_id=org_id, enabled=False, default_rate_limit=1000
    )
    db_session.add(config)
    await db_session.flush()
    fields = {}
    for name in ("phone", "email"):
        entry = PublicPortalDataWhitelist(
            organization_id=org_id,
            config_id=config.id,
            data_category="organization",
            field_name=name,
            is_enabled=False,
        )
        db_session.add(entry)
        await db_session.flush()
        fields[name] = str(entry.id)
    return SimpleNamespace(
        org_id=org_id,
        config_id=str(config.id),
        fields=fields,
        call={
            "request": _request(),
            "current_user": SimpleNamespace(organization_id=org_id, id=admin_id),
            "db": db_session,
        },
    )


async def _audit(db, org_id: str) -> list[tuple[str, dict]]:
    rows = (
        await db.execute(
            select(AuditLog)
            .where(
                AuditLog.organization_id == org_id,
                AuditLog.event_type.like("public_portal.%"),
            )
            .order_by(AuditLog.id)
        )
    ).scalars()
    return [(row.event_type, row.event_data["changes"]) for row in rows]


async def test_portal_settings_changes_are_recorded(db_session, portal):
    await update_portal_config(
        config_update=PublicPortalConfigUpdate(enabled=True), **portal.call
    )
    # The same value again changes nothing, so it records nothing.
    await update_portal_config(
        config_update=PublicPortalConfigUpdate(enabled=True), **portal.call
    )
    await create_portal_config(
        config_data=PublicPortalConfigCreate(
            enabled=True, allowed_origins=[], default_rate_limit=50
        ),
        **portal.call,
    )

    assert await _audit(db_session, portal.org_id) == [
        ("public_portal.config_updated", {"enabled": {"old": False, "new": True}}),
        (
            "public_portal.config_updated",
            {"default_rate_limit": {"old": 1000, "new": 50}},
        ),
    ]


async def test_published_field_changes_are_recorded(db_session, portal):
    await update_whitelist_entry(
        whitelist_id=portal.fields["phone"],
        entry_update=PublicPortalDataWhitelistUpdate(is_enabled=True),
        **portal.call,
    )
    result = await bulk_update_whitelist(
        bulk_update=PublicPortalDataWhitelistBulkUpdate(
            updates=[
                {"category": "organization", "field": "phone", "enabled": True},
                {"category": "organization", "field": "email", "enabled": True},
            ]
        ),
        **portal.call,
    )
    await create_whitelist_entry(
        entry_data=PublicPortalDataWhitelistCreate(
            data_category="organization", field_name="website", is_enabled=True
        ),
        **portal.call,
    )

    assert result["message"] == "Updated 2 fields"
    assert await _audit(db_session, portal.org_id) == [
        ("public_portal.fields_updated", {"organization.phone": True}),
        ("public_portal.fields_updated", {"organization.email": True}),
        ("public_portal.fields_updated", {"organization.website": True}),
    ]


async def test_requests_in_the_same_second_page_without_repeats(db_session, portal):
    from datetime import datetime, timezone

    moment = datetime(2026, 3, 1, 12, tzinfo=timezone.utc)
    ids = [f"{n:x}{uuid.uuid4()}"[:36] for n in (3, 1, 5, 2, 4)]
    for log_id in ids:
        db_session.add(
            PublicPortalAccessLog(
                id=log_id,
                organization_id=portal.org_id,
                config_id=portal.config_id,
                ip_address=CLIENT_IP,
                endpoint="/api/public/v1/organization/info",
                method="GET",
                status_code=200,
                timestamp=moment,
            )
        )
        await db_session.flush()

    logs = await get_access_logs(
        current_user=portal.call["current_user"],
        db=db_session,
        api_key_id=None,
        ip_address=None,
        endpoint=None,
        status_code=None,
        flagged_suspicious=None,
        start_date=None,
        end_date=None,
        limit=5,
        offset=0,
    )

    assert [log.id for log in logs] == sorted(ids, reverse=True)
