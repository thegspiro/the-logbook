"""GET /security/audit-log/export/file — the whole matching log as one file.

The Audit Log page's Export button saves this response as it arrives. Two
properties make that file verifiable offline, and each one failed in the
first version of the button, which paged the JSON route from the browser:

* one SELECT, so one consistent snapshot. Paging by id across requests
  missed an entry that took a lower id but committed after its page passed;
* the export's own audit event is outside the snapshot. It is sealed in
  the background after its commit, so a snapshot that included it could
  save it with no hash to verify;
* the body is the server's own JSON text. A browser that parses it rounds
  the 19-digit ``timestamp_nanos`` to a nearby double, and the row's hash no
  longer matches the row in the file.
"""

import json
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy.dialects import mysql

from app.api.v1.endpoints import security_monitoring
from app.models.audit import AuditLog, SeverityLevel

pytestmark = pytest.mark.unit

# Past 2**53, the largest integer a JavaScript number holds exactly.
NANOS = 1797083760000123457


def _row(row_id: int, **overrides) -> AuditLog:
    values = dict(
        id=row_id,
        timestamp=datetime(2026, 12, 12, 13, 0, 0, tzinfo=timezone.utc),
        timestamp_nanos=NANOS + row_id,
        event_type="login",
        event_category="auth",
        severity=SeverityLevel.INFO,
        user_id="u1",
        username="jordan.avery",
        organization_id="org-1",
        ip_address="10.0.0.5",
        user_agent=None,
        session_id="raw-session-token",
        event_data={"method": "password"},
        chain_seq=row_id,
        previous_hash="0" * 64,
        current_hash=f"{row_id:064d}",
        hash_version=4,
        signing_key_id="k1",
    )
    values.update(overrides)
    return AuditLog(**values)


def _user():
    return SimpleNamespace(id="admin-1", organization_id="org-1", username="it.mgr")


class _Rows:
    """Stands in for iter_row_batches; records the query and when it ran."""

    def __init__(self, batches, events):
        self.batches = batches
        self.events = events
        self.query = None

    def __call__(self, db, query, batch_size=None, *, scalars=False):
        self.query = query
        self.events.append("select")

        async def gen():
            for batch in self.batches:
                yield batch

        return gen()


async def _download(rows: _Rows, events: list, last_id=7, **filters):
    db = MagicMock()

    async def scalar(query):
        events.append("bound")
        rows.bound_query = query
        return last_id

    db.scalar = AsyncMock(side_effect=scalar)
    db.commit = AsyncMock(side_effect=lambda: events.append("commit"))
    audit = AsyncMock(side_effect=lambda **_: events.append("audit"))
    with (
        patch.object(security_monitoring, "iter_row_batches", rows),
        patch.object(security_monitoring, "log_audit_event", audit),
    ):
        response = await security_monitoring.download_audit_log_export(
            MagicMock(),
            filters.get("event_type"),
            filters.get("event_category"),
            filters.get("severity"),
            db,
            _user(),
        )
        body = "".join([chunk async for chunk in response.body_iterator])
    return response, body, audit


class TestExportFile:
    async def test_the_file_is_one_json_document_with_every_row(self):
        events: list = []
        rows = _Rows([[_row(1), _row(2)], [_row(5)]], events)
        response, body, _ = await _download(rows, events)

        document = json.loads(body)
        assert [e["id"] for e in document["entries"]] == [1, 2, 5]
        assert document["total_entries"] == 3
        assert document["exported_by"] == "it.mgr"
        assert response.media_type == "application/json"
        assert "attachment" in response.headers["content-disposition"]

    async def test_timestamp_nanos_reaches_the_file_as_its_exact_integer(self):
        events: list = []
        rows = _Rows([[_row(1)]], events)
        _, body, _ = await _download(rows, events)

        assert f'"timestamp_nanos": {NANOS + 1}' in body
        assert json.loads(body)["entries"][0]["timestamp_nanos"] == NANOS + 1

    async def test_rows_carry_the_hash_fields_and_no_raw_session_id(self):
        events: list = []
        rows = _Rows([[_row(1)]], events)
        _, body, _ = await _download(rows, events)

        entry = json.loads(body)["entries"][0]
        for field in ("previous_hash", "current_hash", "hash_version", "chain_seq"):
            assert field in entry
        assert entry["session_id"] != "raw-session-token"
        assert "raw-session-token" not in body

    async def test_the_snapshot_stops_before_the_exports_own_event(self):
        events: list = []
        rows = _Rows([[_row(1)]], events)
        await _download(rows, events, last_id=41)

        bound = str(
            rows.bound_query.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "max(audit_logs.id)" in bound
        assert "audit_logs.organization_id = 'org-1'" in bound
        sql = str(
            rows.query.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "audit_logs.id <= 41" in sql

    async def test_an_empty_log_is_still_a_valid_document(self):
        events: list = []
        rows = _Rows([], events)
        _, body, _ = await _download(rows, events, last_id=None)
        sql = str(
            rows.query.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "audit_logs.id <= 0" in sql
        assert json.loads(body)["entries"] == []
        assert json.loads(body)["total_entries"] == 0

    async def test_one_org_scoped_select_carries_the_filters(self):
        events: list = []
        rows = _Rows([[_row(1)]], events)
        await _download(rows, events, event_category="security", severity="warning")

        assert events.count("select") == 1
        sql = str(
            rows.query.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "audit_logs.organization_id = 'org-1'" in sql
        assert "audit_logs.event_category = 'security'" in sql
        assert "audit_logs.severity = 'warning'" in sql
        assert "order by audit_logs.id" in sql

    async def test_the_export_is_recorded_and_committed_before_rows_stream(self):
        events: list = []
        rows = _Rows([[_row(1)]], events)
        _, _, audit = await _download(rows, events, severity="critical")

        assert events == ["bound", "audit", "commit", "select"]
        recorded = audit.await_args.kwargs
        assert recorded["event_type"] == "audit_log_exported"
        assert recorded["organization_id"] == "org-1"
        assert recorded["event_data"]["filters"] == {
            "event_type": None,
            "event_category": None,
            "severity": "critical",
        }
