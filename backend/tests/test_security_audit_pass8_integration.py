"""Security audit pass 8 -- audit chain, audit-log dates and IP exceptions.

- SEC8-1: with every sealed row gone, ``verify_integrity`` returned "verified"
  before it reached the tail check, so deleting the whole chain was the one
  truncation a checkpoint could not report.
- SEC8-2: ``/audit-logs`` read ``start_date``/``end_date`` as naive UTC
  instants, so a department's evening rows were filed under the next day and
  the named end day was left out entirely.
- SEC8-3: an approved exception for ``203.0.113.7`` did not match the same
  peer reported as ``::ffff:203.0.113.7`` by a dual-stack listener.
"""

import inspect
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import TypeAdapter
from sqlalchemy import delete, text

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import audit_logs as audit_logs_endpoints
from app.api.v1.endpoints.audit_logs import list_audit_logs
from app.core.audit import audit_logger
from app.core.database import get_db
from app.models.audit import AuditLog, AuditLogCheckpoint
from app.models.ip_security import (
    IPException,
    IPExceptionApprovalStatus,
    IPExceptionType,
)
from app.models.user import Organization, User
from app.services.ip_security_service import ip_security_service

pytestmark = pytest.mark.integration


async def _seed(db, tz="UTC"):
    org = Organization(
        id=str(uuid.uuid4()),
        name="P8",
        slug=f"p8-{uuid.uuid4().hex[:8]}",
        organization_type="fire_department",
        timezone=tz,
    )
    db.add(org)
    await db.flush()
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"p8-{uuid.uuid4().hex[:8]}",
        email=f"p8-{uuid.uuid4().hex[:8]}@t.com",
        first_name="A",
        last_name="B",
        password_hash="x",
    )
    db.add(user)
    await db.flush()
    return org, user


# --- SEC8-1: the whole chain deleted under a checkpoint ---------------------


def _tail_errors(result):
    return [e for e in result["errors"] if "tail truncated" in e["error"]]


async def _two_sealed_rows_on_an_empty_chain(db):
    """Start from an empty chain (rolled back with the test) and seal two."""
    await db.execute(delete(AuditLogCheckpoint))
    await db.execute(delete(AuditLog))
    await db.flush()
    rows = [
        await audit_logger.create_log_entry(
            db,
            event_type=f"p8_chain_{i}",
            event_category="security",
            severity="info",
            event_data={},
        )
        for i in range(2)
    ]
    await audit_logger.seal_pending(db, batch_size=100000)
    return rows


async def _delete_every_row(db):
    await db.execute(delete(AuditLog))
    await db.flush()
    db.expunge_all()


async def test_deleting_the_whole_chain_is_reported_as_truncation(db_session):
    first, last = await _two_sealed_rows_on_an_empty_chain(db_session)
    await audit_logger.create_checkpoint(db_session, first.id, last.id)
    assert (await audit_logger.verify_integrity(db_session))["verified"] is True

    await _delete_every_row(db_session)
    result = await audit_logger.verify_integrity(db_session)

    assert result["verified"] is False
    assert _tail_errors(result), result["errors"]


async def test_an_empty_window_under_a_checkpoint_is_reported(db_session):
    first, last = await _two_sealed_rows_on_an_empty_chain(db_session)
    await audit_logger.create_checkpoint(db_session, first.id, last.id)

    await _delete_every_row(db_session)

    inside = await audit_logger.verify_integrity(db_session, start_id=last.id)
    assert inside["verified"] is False
    assert _tail_errors(inside), inside["errors"]
    # A window that starts past everything the checkpoint vouches for is
    # legitimately empty.
    past = await audit_logger.verify_integrity(db_session, start_id=last.id + 1)
    assert past["verified"] is True
    assert past["errors"] == []


async def test_a_chain_emptied_by_archival_still_verifies(db_session):
    """Retention archival purges whole checkpoint ranges and stamps only the
    boundary (newest purged) checkpoint archived; the earlier ones keep
    ``archived_at`` NULL. Rows purged that way are not a truncation."""
    first, last = await _two_sealed_rows_on_an_empty_chain(db_session)
    await audit_logger.create_checkpoint(db_session, first.id, first.id)
    boundary = await audit_logger.create_checkpoint(db_session, last.id, last.id)
    _mark_archived(boundary, last.current_hash, signed=True)
    await db_session.flush()

    await _delete_every_row(db_session)
    result = await audit_logger.verify_integrity(db_session)

    assert result["errors"] == []
    assert result["verified"] is True


def _mark_archived(checkpoint, last_hash, *, signed, attestation=None):
    """Stamp ``checkpoint`` the way retention archival does.

    ``signed`` attaches the keyed attestation archival computes; otherwise the
    marker carries ``attestation`` as given -- what a database writer without
    the signing key can produce.
    """
    checkpoint.archived_at = datetime.now(timezone.utc)
    checkpoint.last_log_hash = last_hash
    checkpoint.archive_attestation = (
        audit_logger.compute_archive_attestation(
            checkpoint.first_log_id, checkpoint.last_log_id, last_hash
        )
        if signed
        else attestation
    )


@pytest.mark.parametrize("attestation", [None, "0" * 64])
async def test_an_unattested_archive_marker_does_not_hide_a_deleted_chain(
    db_session, attestation
):
    """Archival's markers are signed so that database access alone cannot
    sanction a deletion; an unsigned or forged one is no marker at all."""
    first, last = await _two_sealed_rows_on_an_empty_chain(db_session)
    await audit_logger.create_checkpoint(db_session, first.id, first.id)
    boundary = await audit_logger.create_checkpoint(db_session, last.id, last.id)
    _mark_archived(boundary, last.current_hash, signed=False, attestation=attestation)
    await db_session.flush()

    await _delete_every_row(db_session)
    result = await audit_logger.verify_integrity(db_session)

    assert result["verified"] is False
    assert _tail_errors(result), result["errors"]


@pytest.mark.parametrize("attestation", ["\u00e9" * 64, "\u0430" * 64])
async def test_a_non_ascii_attestation_is_tamper_evidence_not_a_crash(
    db_session, attestation
):
    """``hmac.compare_digest`` raises on non-ASCII text; a database writer
    must not be able to turn the verifier into an exception instead of a
    verdict."""
    first, last = await _two_sealed_rows_on_an_empty_chain(db_session)
    await audit_logger.create_checkpoint(db_session, first.id, first.id)
    boundary = await audit_logger.create_checkpoint(db_session, last.id, last.id)
    _mark_archived(boundary, last.current_hash, signed=False, attestation=attestation)
    await db_session.flush()
    assert (
        await audit_logger._is_archived_boundary(
            db_session, last.id + 1, last.current_hash
        )
        is False
    )

    await _delete_every_row(db_session)
    result = await audit_logger.verify_integrity(db_session)

    assert result["verified"] is False
    assert _tail_errors(result), result["errors"]


async def test_a_non_ascii_row_hash_is_tamper_evidence_not_a_crash(db_session):
    """The stored row hash goes through the same comparison, so the same
    rewrite on an entry must also read as tampering."""
    first, last = await _two_sealed_rows_on_an_empty_chain(db_session)
    last.current_hash = "\u00e9" * 64
    await db_session.flush()

    result = await audit_logger.verify_integrity(db_session)

    assert result["verified"] is False
    assert any(e["log_id"] == last.id for e in result["errors"]), result["errors"]


async def test_marking_the_only_checkpoint_archived_does_not_hide_its_rows(
    db_session,
):
    first, last = await _two_sealed_rows_on_an_empty_chain(db_session)
    checkpoint = await audit_logger.create_checkpoint(db_session, first.id, last.id)
    _mark_archived(checkpoint, last.current_hash, signed=False)
    await db_session.flush()

    await _delete_every_row(db_session)
    result = await audit_logger.verify_integrity(db_session)

    assert result["verified"] is False
    assert _tail_errors(result), result["errors"]


async def test_an_unsigned_marker_on_the_tail_does_not_hide_a_truncation(
    db_session,
):
    """Rows remain, the newest is deleted, and its checkpoint is stamped
    archived to drop it out of the tail check."""
    first, last = await _two_sealed_rows_on_an_empty_chain(db_session)
    checkpoint = await audit_logger.create_checkpoint(db_session, first.id, last.id)
    _mark_archived(checkpoint, last.current_hash, signed=False)
    await db_session.execute(delete(AuditLog).where(AuditLog.id == last.id))
    await db_session.flush()
    db_session.expunge_all()

    result = await audit_logger.verify_integrity(db_session)

    assert result["verified"] is False
    assert _tail_errors(result), result["errors"]


async def test_a_chain_with_no_checkpoint_and_no_rows_verifies(db_session):
    await db_session.execute(delete(AuditLogCheckpoint))
    await _delete_every_row(db_session)

    result = await audit_logger.verify_integrity(db_session)

    assert result["verified"] is True
    assert result["total_checked"] == 0


# --- SEC8-2: audit-log date filters are department days, end day included ---


def _query_value(name, raw):
    """Parse ``raw`` the way FastAPI parses the endpoint's query parameter."""
    annotation = inspect.signature(list_audit_logs).parameters[name].annotation
    return TypeAdapter(annotation).validate_python(raw)


def _request():
    return SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"), headers={})


async def test_date_filters_are_the_departments_calendar_days(db_session):
    org, user = await _seed(db_session, tz="America/New_York")
    stamps = {
        # 22:00 on 3 December in New York.
        "p8_day_before": datetime(2026, 12, 4, 3, 0, tzinfo=timezone.utc),
        # Mid-afternoon, 4 December.
        "p8_day_mid": datetime(2026, 12, 4, 15, 0, tzinfo=timezone.utc),
        # 23:30 on 4 December in New York, already 5 December in UTC.
        "p8_day_late": datetime(2026, 12, 5, 4, 30, tzinfo=timezone.utc),
        # 00:30 on 5 December in New York.
        "p8_day_after": datetime(2026, 12, 5, 5, 30, tzinfo=timezone.utc),
    }
    for event_type, stamp in stamps.items():
        row = await audit_logger.create_log_entry(
            db_session,
            event_type=event_type,
            event_category="p8_dates",
            severity="info",
            event_data={},
            user_id=user.id,
            organization_id=org.id,
        )
        assert row is not None
        row.timestamp = stamp
    await db_session.flush()
    # The list checks medical_screening.view, which reads the positions; a
    # request's user has them loaded, so this one does too.
    await db_session.refresh(user, ["positions"])

    body = await list_audit_logs(
        request=_request(),
        event_type=None,
        event_category="p8_dates",
        severity=None,
        user_id=None,
        search=None,
        start_date=_query_value("start_date", "2026-12-04"),
        end_date=_query_value("end_date", "2026-12-04"),
        up_to_id=None,
        skip=0,
        limit=50,
        db=db_session,
        current_user=user,
    )

    assert sorted(row["event_type"] for row in body["logs"]) == [
        "p8_day_late",
        "p8_day_mid",
    ]
    assert body["total"] == 2


async def _http_client(db, user):
    """The audit-log router over HTTP, so FastAPI parses the query string."""
    position_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, 'Auditor', :slug, :permissions)"
        ),
        {
            "id": position_id,
            "org": user.organization_id,
            "slug": f"aud-{position_id[:8]}",
            "permissions": '["audit.view"]',
        },
    )
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user.id, "p": position_id},
    )
    await db.refresh(user, ["positions"])

    async def same_session():
        yield db

    app = FastAPI()
    app.include_router(audit_logs_endpoints.router, prefix="/audit-logs")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = same_session
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


async def _stamped_rows(db, org, user, stamps):
    for event_type, stamp in stamps.items():
        row = await audit_logger.create_log_entry(
            db,
            event_type=event_type,
            event_category="p8_dates",
            severity="info",
            event_data={},
            user_id=user.id,
            organization_id=org.id,
        )
        assert row is not None
        row.timestamp = stamp
    await db.flush()


async def _listed(client, **params):
    response = await client.get(
        "/audit-logs", params={"event_category": "p8_dates", **params}
    )
    assert response.status_code == 200, response.text
    return sorted(row["event_type"] for row in response.json()["logs"])


async def test_timestamp_filters_are_exact_instants_over_http(db_session):
    """The documented form: a full timestamp is the instant it names, both
    bounds inclusive, whatever the department's timezone."""
    org, user = await _seed(db_session, tz="America/New_York")
    await _stamped_rows(
        db_session,
        org,
        user,
        {
            "p8_jan_31_late": datetime(2026, 1, 31, 23, 0, tzinfo=timezone.utc),
            "p8_feb_1_midnight": datetime(2026, 2, 1, 0, 0, tzinfo=timezone.utc),
            "p8_feb_1_noon": datetime(2026, 2, 1, 12, 0, tzinfo=timezone.utc),
            "p8_feb_1_evening": datetime(2026, 2, 1, 18, 0, tzinfo=timezone.utc),
        },
    )
    async with await _http_client(db_session, user) as client:
        assert await _listed(
            client, start_date="2026-01-01T00:00:00Z", end_date="2026-02-01T00:00:00Z"
        ) == ["p8_feb_1_midnight", "p8_jan_31_late"]
        assert await _listed(
            client, start_date="2026-02-01T00:00:00Z", end_date="2026-02-01T12:00:00Z"
        ) == ["p8_feb_1_midnight", "p8_feb_1_noon"]
        # An offset is honoured: 07:00 in New York is noon UTC.
        assert await _listed(
            client,
            start_date="2026-02-01T00:00:01Z",
            end_date="2026-02-01T07:00:00-05:00",
        ) == ["p8_feb_1_noon"]
        # No offset reads as UTC, as the stored timestamps are.
        assert await _listed(client, start_date="2026-02-01T12:00:00") == [
            "p8_feb_1_evening",
            "p8_feb_1_noon",
        ]
        bad = await client.get("/audit-logs", params={"end_date": "yesterday"})
        assert bad.status_code == 422, bad.text
        # A blank bound is a malformed one, not an omitted one: dropping it
        # would widen the result past what the caller asked for.
        for name in ("start_date", "end_date"):
            for blank in ("", "   "):
                response = await client.get("/audit-logs", params={name: blank})
                assert response.status_code == 422, (name, blank, response.text)


async def test_bare_dates_are_department_days_over_http(db_session):
    org, user = await _seed(db_session, tz="America/New_York")
    await _stamped_rows(
        db_session,
        org,
        user,
        {
            # 22:00 on 3 December in New York.
            "p8_day_before": datetime(2026, 12, 4, 3, 0, tzinfo=timezone.utc),
            "p8_day_mid": datetime(2026, 12, 4, 15, 0, tzinfo=timezone.utc),
            # 23:30 on 4 December in New York, already 5 December in UTC.
            "p8_day_late": datetime(2026, 12, 5, 4, 30, tzinfo=timezone.utc),
            # 00:30 on 5 December in New York.
            "p8_day_after": datetime(2026, 12, 5, 5, 30, tzinfo=timezone.utc),
        },
    )
    async with await _http_client(db_session, user) as client:
        assert await _listed(
            client, start_date="2026-12-04", end_date="2026-12-04"
        ) == ["p8_day_late", "p8_day_mid"]
        # One bound of each form: a day from its local midnight, an instant
        # exactly.
        assert await _listed(
            client, start_date="2026-12-04", end_date="2026-12-04T15:00:00Z"
        ) == ["p8_day_mid"]


# --- SEC8-3: an IPv4-mapped peer matches its IPv4 exception, and only it ----


def _approved(org, user, ip):
    now = datetime.now(timezone.utc)
    return IPException(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=user.id,
        requested_by=user.id,
        ip_address=ip,
        exception_type=IPExceptionType.ALLOWLIST,
        reason="Travel",
        requested_duration_days=7,
        approval_status=IPExceptionApprovalStatus.APPROVED,
        valid_from=now - timedelta(days=1),
        valid_until=now + timedelta(days=6),
    )


async def test_a_mapped_peer_matches_the_ipv4_exception(db_session):
    org, user = await _seed(db_session)
    db_session.add(_approved(org, user, "198.51.100.207"))
    await db_session.flush()

    has = ip_security_service.ip_has_active_allowlist_exception
    assert await has(db_session, "198.51.100.207") is True
    assert await has(db_session, "::ffff:198.51.100.207") is True
    assert await has(db_session, "::FFFF:c633:64cf") is True
    # Exact address only: a neighbour, a prefix-sharing address and the same
    # bits under a different IPv6 prefix are other hosts.
    assert await has(db_session, "198.51.100.208") is False
    assert await has(db_session, "198.51.100.20") is False
    assert await has(db_session, "::198.51.100.207") is False
    assert await has(db_session, "64:ff9b::198.51.100.207") is False
    assert await has(db_session, "unknown") is False


async def test_an_ipv4_peer_matches_a_mapped_exception(db_session):
    org, user = await _seed(db_session)
    db_session.add(_approved(org, user, "::ffff:198.51.100.209"))
    await db_session.flush()

    has = ip_security_service.ip_has_active_allowlist_exception
    assert await has(db_session, "198.51.100.209") is True
    assert await has(db_session, "198.51.100.210") is False


@pytest.mark.parametrize(
    "stored",
    [
        "0:0:0:0:0:ffff:c633:64d1",
        "0000:0000:0000:0000:0000:FFFF:C633:64D1",
        "::ffff:c633:64d1",
        "0:0:0:0:0:ffff:198.51.100.209",
    ],
)
async def test_a_legacy_mapped_spelling_matches_the_same_host(db_session, stored):
    """Before W74 an exception was stored as typed, so an approval can hold
    any spelling of the address; each names the one host it always did."""
    org, user = await _seed(db_session)
    db_session.add(_approved(org, user, stored))
    await db_session.flush()

    has = ip_security_service.ip_has_active_allowlist_exception
    assert await has(db_session, "198.51.100.209") is True
    assert await has(db_session, "::ffff:198.51.100.209") is True
    assert await has(db_session, "198.51.100.210") is False


async def test_a_legacy_ipv6_spelling_matches_and_other_prefixes_do_not(db_session):
    org, user = await _seed(db_session)
    db_session.add(_approved(org, user, "2001:DB8:0:0:0:0:0:1"))
    # IPv4-compatible (deprecated) and NAT64 embed the same bits under other
    # prefixes: different hosts from 198.51.100.211.
    db_session.add(_approved(org, user, "0:0:0:0:0:0:c633:64d3"))
    db_session.add(_approved(org, user, "64:ff9b:0:0:0:0:c633:64d3"))
    await db_session.flush()

    has = ip_security_service.ip_has_active_allowlist_exception
    assert await has(db_session, "2001:db8::1") is True
    assert await has(db_session, "2001:db8::2") is False
    assert await has(db_session, "198.51.100.211") is False
    assert await has(db_session, "::ffff:198.51.100.211") is False
