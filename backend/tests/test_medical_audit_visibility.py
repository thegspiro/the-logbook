"""Medical audit events are shown only to medical screening viewers.

An officer overriding the seat clearance gate is audited with the member and
the reason, which says the member was not medically cleared. ``audit.view``
is held by roles that may not see that (the treasurer), so every in-app audit
reader — the audit log screen and the security monitoring entries — leaves
those events out for anyone without ``medical_screening.view``
(owner decision, 2026-12-14). The row itself is stored and chained as usual.
"""

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import audit_logs, security_monitoring
from app.core.audit import AUDIT_EVENT_SEAT_CLEARANCE_OVERRIDE, log_audit_event
from app.models.audit import AuditLog
from app.models.user import User

pytestmark = [pytest.mark.integration]


async def _world(db: AsyncSession):
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Audit FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"mav-{org_id[:8]}"},
    )
    user_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES (:id, :org, :un, "
            "'Test', 'Reader', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"mav_{user_id[:8]}",
            "em": f"mav_{user_id[:8]}@test.com",
        },
    )
    for event_type in (AUDIT_EVENT_SEAT_CLEARANCE_OVERRIDE, "shift_created"):
        await log_audit_event(
            db=db,
            event_type=event_type,
            event_category="scheduling",
            severity="warning",
            event_data={"member_id": "m-1", "reason": "Physical booked"},
            user_id=user_id,
            organization_id=org_id,
        )
    await db.flush()
    reader = (await db.execute(select(User).where(User.id == user_id))).scalar_one()
    override_id = (
        await db.execute(
            select(AuditLog.id).where(
                AuditLog.organization_id == org_id,
                AuditLog.event_type == AUDIT_EVENT_SEAT_CLEARANCE_OVERRIDE,
            )
        )
    ).scalar_one()
    return reader, override_id


def _request():
    return SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"), headers={})


def _grant(monkeypatch, *permissions):
    monkeypatch.setattr(
        audit_logs,
        "user_has_permission",
        lambda _user, permission: permission in permissions,
    )


async def _listed(db, reader):
    body = await audit_logs.list_audit_logs(
        request=_request(),
        event_type=None,
        event_category="scheduling",
        severity=None,
        user_id=None,
        search=None,
        start_date=None,
        end_date=None,
        up_to_id=None,
        skip=0,
        limit=50,
        db=db,
        current_user=reader,
    )
    return {row["event_type"] for row in body["logs"]}, body["total"]


async def test_an_audit_reader_does_not_see_it(db_session, monkeypatch):
    reader, override_id = await _world(db_session)
    _grant(monkeypatch, "audit.view")

    types, total = await _listed(db_session, reader)
    assert types == {"shift_created"}
    assert total == 1

    with pytest.raises(HTTPException) as caught:
        await audit_logs.get_audit_log_entry(
            log_id=override_id,
            request=_request(),
            db=db_session,
            current_user=reader,
        )
    assert caught.value.status_code == 404

    stats = await audit_logs.audit_log_stats(db=db_session, current_user=reader)
    assert stats["by_category"].get("scheduling") == 1


async def test_a_medical_viewer_does(db_session, monkeypatch):
    reader, override_id = await _world(db_session)
    _grant(monkeypatch, "audit.view", "medical_screening.view")

    types, _ = await _listed(db_session, reader)
    assert AUDIT_EVENT_SEAT_CLEARANCE_OVERRIDE in types

    entry = await audit_logs.get_audit_log_entry(
        log_id=override_id,
        request=_request(),
        db=db_session,
        current_user=reader,
    )
    assert entry["event_data"]["reason"] == "Physical booked"


async def _security_entries(db, reader):
    body = await security_monitoring.get_audit_log_entries(
        request=_request(),
        event_type=None,
        event_category="scheduling",
        severity=None,
        user_id=None,
        skip=0,
        limit=100,
        db=db,
        current_user=reader,
    )
    return {row["event_type"] for row in body["entries"]}, body["total"]


async def test_the_security_entries_reader_leaves_it_out_too(db_session, monkeypatch):
    reader, _ = await _world(db_session)
    _grant(monkeypatch, "audit.view")

    types, total = await _security_entries(db_session, reader)
    assert types == {"shift_created"}
    assert total == 1


async def test_the_security_entries_reader_shows_a_medical_viewer(
    db_session, monkeypatch
):
    reader, _ = await _world(db_session)
    _grant(monkeypatch, "audit.view", "medical_screening.view")

    types, total = await _security_entries(db_session, reader)
    assert types == {AUDIT_EVENT_SEAT_CLEARANCE_OVERRIDE, "shift_created"}
    assert total == 2


async def _exported(db, reader):
    body = await security_monitoring.export_audit_logs(
        request=_request(),
        event_type=None,
        event_category="scheduling",
        severity=None,
        start_id=None,
        end_id=None,
        limit=1000,
        db=db,
        current_user=reader,
    )
    return body


async def test_the_export_withholds_it_but_keeps_its_place_in_the_chain(
    db_session, monkeypatch
):
    """The export exists for offline verification of the hash chain, so the
    row is not dropped: its chain fields stay and its contents go."""
    reader, override_id = await _world(db_session)
    _grant(monkeypatch, "audit.export")

    body = await _exported(db_session, reader)
    by_id = {entry["id"]: entry for entry in body["entries"]}
    withheld = by_id[override_id]
    assert withheld["withheld"] is True
    for field in ("event_type", "event_data", "user_id", "ip_address", "username"):
        assert field not in withheld
    for field in ("chain_seq", "previous_hash", "current_hash", "hash_version"):
        assert field in withheld
    assert body["medical_entries_withheld"] is True
    others = [e for e in body["entries"] if e["id"] != override_id]
    assert [e["event_type"] for e in others] == ["shift_created"]


async def test_the_export_shows_it_to_a_medical_viewer(db_session, monkeypatch):
    reader, override_id = await _world(db_session)
    _grant(monkeypatch, "audit.export", "medical_screening.view")

    body = await _exported(db_session, reader)
    entry = {e["id"]: e for e in body["entries"]}[override_id]
    assert entry["event_type"] == AUDIT_EVENT_SEAT_CLEARANCE_OVERRIDE
    assert entry["event_data"]["reason"] == "Physical booked"
    assert "withheld" not in entry
    assert body["medical_entries_withheld"] is False
