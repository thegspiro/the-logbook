"""Security audit pass 7 -- audit-chain checks against the database.

- A checkpoint records the first and last sealed ids it found, not the range
  the caller typed, so a range past the chain end cannot make every later
  full verify report a truncated tail.
- A zero ``end_id`` is a bound (an empty window), not "no bound": it must not
  walk the whole chain while skipping the tail-truncation check.
- The audit export carries every field the row hash covers, so the
  advertised offline verification can actually recompute it.
"""

import uuid

import pytest
from starlette.requests import Request

from app.api.v1.endpoints.security_monitoring import export_audit_logs
from app.core.audit import audit_logger, log_audit_event
from app.models.audit import AuditLogCheckpoint
from app.models.user import Organization, User

pytestmark = pytest.mark.integration


def _request():
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [],
            "client": ("10.0.0.5", 1234),
            "query_string": b"",
        }
    )


async def _seed(db):
    org = Organization(
        id=str(uuid.uuid4()),
        name="P7",
        slug=f"p7-{uuid.uuid4().hex[:8]}",
        organization_type="fire_department",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"p7-{uuid.uuid4().hex[:8]}",
        email=f"p7-{uuid.uuid4().hex[:8]}@t.com",
        first_name="A",
        last_name="B",
        password_hash="x",
    )
    db.add(user)
    await db.flush()
    return org, user


async def _sealed_chain(db, prefix, count):
    org, user = await _seed(db)
    for i in range(count):
        await log_audit_event(db, f"{prefix}_{i}", "audit", "info", {}, user_id=user.id)
    await audit_logger.seal_pending(db, batch_size=100000)
    return org, user


def _tail_errors(result):
    return [e for e in result["errors"] if "tail truncated" in e["error"]]


async def test_checkpoint_past_the_chain_end_stores_the_ids_found(db_session):
    await _sealed_chain(db_session, "p7_cp", 3)
    before = await audit_logger.verify_integrity(db_session)
    assert not _tail_errors(before), before["errors"][:3]
    max_id = before["last_id"]

    # An officer types a range whose end is past the newest row.
    cp = await audit_logger.create_checkpoint(db_session, max_id - 1, max_id + 500)

    assert (cp.first_log_id, cp.last_log_id) == (max_id - 1, max_id)
    after = await audit_logger.verify_integrity(db_session)
    assert not _tail_errors(after), after["errors"][:3]
    assert after["verified"] is before["verified"]


async def test_archival_reads_an_empty_id_gap_as_contiguous(db_session, tmp_path):
    """A checkpoint now starts at the first id it found, so an id nobody holds
    (a rolled-back insert) separates two adjacent checkpoints. Archival must
    still treat them as one contiguous run rather than stop at the first."""

    async def write(tag, count):
        rows = [
            await audit_logger.create_log_entry(
                db_session,
                event_type=f"p7_gap_{tag}_{i}",
                event_category="security",
                severity="info",
                event_data={},
            )
            for i in range(count)
        ]
        await audit_logger.seal_pending(db_session)
        return rows

    first = await write("a", 2)
    await audit_logger.create_checkpoint(db_session, first[0].id, first[-1].id)
    # Consume an id without leaving a row, as a rolled-back insert does.
    lost = await audit_logger.create_log_entry(
        db_session,
        event_type="p7_gap_lost",
        event_category="security",
        severity="info",
        event_data={},
    )
    await db_session.delete(lost)
    await db_session.flush()
    second = await write("b", 2)
    cp = await audit_logger.create_checkpoint(db_session, lost.id, second[-1].id)
    assert cp.first_log_id == second[0].id > first[-1].id + 1

    result = await audit_logger.archive_expired_logs(
        db_session, retention_days=-1, archive_dir=str(tmp_path)
    )

    assert result["skipped_reason"] is None
    assert result["purge_end_id"] == second[-1].id


async def test_zero_end_bound_is_not_an_unbounded_walk(db_session):
    await _sealed_chain(db_session, "p7_z", 2)
    max_id = (await audit_logger.verify_integrity(db_session))["last_id"]
    # A checkpoint attesting rows past the real end: a full walk reports the
    # tail as truncated.
    db_session.add(
        AuditLogCheckpoint(
            first_log_id=max_id,
            last_log_id=max_id + 500,
            total_entries=1,
            merkle_root="0" * 64,
            checkpoint_hash="0" * 64,
        )
    )
    await db_session.flush()
    assert _tail_errors(await audit_logger.verify_integrity(db_session))

    zero = await audit_logger.verify_integrity(db_session, start_id=0, end_id=0)

    # 0 used to read as "no bound" to the window filter but as "a bound" to the
    # anchors, so this walked the whole chain with both anchors skipped and
    # reported it verified. The window [0, 0] holds no rows.
    assert zero["total_checked"] == 0
    assert not zero["errors"]


async def test_export_row_recomputes_to_its_stored_hash(db_session):
    org, user = await _seed(db_session)
    await log_audit_event(
        db_session, "p7_export", "audit", "info", {"a": 1}, user_id=user.id
    )
    await audit_logger.seal_pending(db_session, batch_size=100000)
    # The export reads the reader's permissions; the request's own user is
    # loaded with its positions, which a lazy load cannot fetch here.
    await db_session.refresh(user, ["positions"])

    out = await export_audit_logs(
        request=_request(),
        event_type="p7_export",
        event_category=None,
        severity=None,
        start_id=None,
        end_id=None,
        limit=10,
        db=db_session,
        current_user=user,
        _stepup=user,
    )

    entry = out["entries"][0]
    assert entry["organization_id"] == org.id
    assert entry["hash_version"] is not None
    assert "signing_key_id" in entry
    assert {"username", "session_id"} <= entry.keys()
    recomputed = audit_logger.calculate_hash(
        entry, entry["previous_hash"], entry["hash_version"]
    )
    assert recomputed == entry["current_hash"]
