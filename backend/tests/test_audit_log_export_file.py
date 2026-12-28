"""GET /security/audit-log/export/file — the whole matching log as one file.

The Audit Log page's Export button saves this response as it arrives. Two
properties make that file verifiable offline, and each one failed in the
first version of the button, which paged the JSON route from the browser:

* one SELECT, so one consistent snapshot. Paging by id across requests
  missed an entry that took a lower id but committed after its page passed;
* the export's own audit event is outside the snapshot. It is sealed in
  the background after its commit, so a snapshot that included it could
  save it with no hash to verify;
* one export per organization at a time. Each holds a database connection
  for as long as it streams, so concurrent ones could take the whole pool;
* the body is the server's own JSON text. A browser that parses it rounds
  the 19-digit ``timestamp_nanos`` to a nearby double, and the row's hash no
  longer matches the row in the file.
"""

import asyncio
import json
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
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


@pytest.fixture(autouse=True)
def _no_redis():
    """Each test starts with no export claimed and Redis absent."""
    security_monitoring._local_export_claims.clear()
    with patch.object(
        security_monitoring,
        "cache_manager",
        SimpleNamespace(is_connected=False, redis_client=None),
    ):
        yield
    security_monitoring._local_export_claims.clear()


def _user():
    return SimpleNamespace(
        id="admin-1",
        organization_id="org-1",
        username="it.mgr",
        positions=[],
        rank=None,
    )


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
    response, audit = await _open_download(rows, events, last_id, **filters)
    sent: list = []

    async def send(message):
        sent.append(message)

    with patch.object(security_monitoring, "iter_row_batches", rows):
        await response(_http_scope("2.4"), _never_disconnects, send)
    body = b"".join(
        m.get("body", b"") for m in sent if m["type"] == "http.response.body"
    )
    return response, body.decode(), audit


def _http_scope(spec_version: str) -> dict:
    return {"type": "http", "asgi": {"spec_version": spec_version}}


async def _never_disconnects():
    await asyncio.Event().wait()


async def _open_download(rows: _Rows, events: list, last_id=7, **filters):
    """Start a download and return its response with the body not yet read."""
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
            filters.get("search"),
            db,
            _user(),
        )
    return response, audit


def _sql(query) -> str:
    return str(
        query.compile(dialect=mysql.dialect(), compile_kwargs={"literal_binds": True})
    ).lower()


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

    async def test_the_file_is_the_sealed_chain_up_to_the_export(self):
        """A prefix of the chain by ``chain_seq``, never a cut by id.

        Ids commit out of order and the sealer chains rows in the order they
        commit, so an id cut can keep a row and drop the predecessor its hash
        names. Every row with ``chain_seq`` up to the bound is sealed and
        stays sealed, and the export's own event is sealed later, past it.
        """
        events: list = []
        rows = _Rows([[_row(1)]], events)
        _, body, _ = await _download(rows, events, last_id=41)
        sql = _sql(rows.query)
        assert "audit_logs.id <=" not in sql
        assert json.loads(body)["chain_seq_through"] == 41

    async def test_the_snapshot_stops_before_the_exports_own_event(self):
        events: list = []
        rows = _Rows([[_row(1)]], events)
        await _download(rows, events, last_id=41)

        bound = str(
            rows.bound_query.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "max(audit_logs.chain_seq)" in bound
        assert "audit_logs.organization_id = 'org-1'" in bound
        sql = str(
            rows.query.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "audit_logs.chain_seq <= 41" in sql
        assert "order by audit_logs.chain_seq" in sql
        # No search: the whole chain, medical rows as withheld stubs.
        assert "join users" not in sql
        assert "not in" not in sql

    async def test_a_search_exports_the_rows_the_screen_lists(self):
        """The page's search box: the actor's username or the event type."""
        events: list = []
        rows = _Rows([[_row(1)]], events)
        _, _, audit = await _download(rows, events, search="jor%dan")

        sql = _sql(rows.query)
        assert "left outer join users" in sql
        assert "users.organization_id = 'org-1'" in sql
        # The wildcard is matched as typed.
        assert "lower('%jor" in sql.replace("%%", "%")
        assert "audit_logs.event_type) like" in sql
        # A search is not a chain to verify, so a medical row this reader may
        # not see is left out, as the screen leaves it out.
        assert "audit_logs.event_type not in" in sql
        assert audit.await_args.kwargs["event_data"]["filters"]["search"] == "jor%dan"

    async def test_an_empty_log_is_still_a_valid_document(self):
        events: list = []
        rows = _Rows([], events)
        _, body, _ = await _download(rows, events, last_id=None)
        sql = str(
            rows.query.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "audit_logs.chain_seq <= 0" in sql
        assert json.loads(body)["entries"] == []
        assert json.loads(body)["total_entries"] == 0

    async def test_one_org_scoped_select_carries_the_filters(self):
        events: list = []
        rows = _Rows([[_row(1)]], events)
        await _download(
            rows, events, event_category="security", severity=SeverityLevel.WARNING
        )

        assert events.count("select") == 1
        sql = str(
            rows.query.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "audit_logs.organization_id = 'org-1'" in sql
        assert "audit_logs.event_category = 'security'" in sql
        assert "audit_logs.severity = 'warning'" in sql
        assert "order by audit_logs.chain_seq" in sql

    async def test_the_export_is_recorded_and_committed_before_rows_stream(self):
        events: list = []
        rows = _Rows([[_row(1)]], events)
        _, _, audit = await _download(rows, events, severity=SeverityLevel.CRITICAL)

        assert events == ["bound", "audit", "commit", "select"]
        recorded = audit.await_args.kwargs
        assert recorded["event_type"] == "audit_log_exported"
        assert recorded["organization_id"] == "org-1"
        assert recorded["event_data"]["filters"] == {
            "event_type": None,
            "event_category": None,
            "severity": "critical",
            "search": None,
        }


class FakeRedis:
    """SET NX EX, GET and DELETE, shared as if by several workers."""

    def __init__(self):
        self.store: dict[str, str] = {}
        self.renewals: list[int] = []

    async def set(self, key, value, nx=False, ex=None):
        if nx and key in self.store:
            return None
        self.store[key] = value
        return True

    async def get(self, key):
        await asyncio.sleep(0)
        return self.store.get(key)

    async def delete(self, key):
        await asyncio.sleep(0)
        self.store.pop(key, None)

    async def eval(self, script, numkeys, key, token, *args):
        """The two compare-and-act scripts the export uses."""
        await asyncio.sleep(0)
        if self.store.get(key) != token:
            return 0
        if script == security_monitoring._RENEW_CLAIM_LUA:
            self.renewals.append(int(args[0]))
            return 1
        if script == security_monitoring._RELEASE_CLAIM_LUA:
            del self.store[key]
            return 1
        raise AssertionError("unexpected script")


class TestOneExportAtATime:
    async def test_a_second_export_is_refused_while_one_streams(self):
        events: list = []
        first, _ = await _open_download(_Rows([[_row(1)]], events), events)

        second_events: list = []
        with pytest.raises(HTTPException) as refused:
            await _open_download(_Rows([[_row(1)]], second_events), second_events)
        assert refused.value.status_code == 429
        assert "already running" in refused.value.detail
        assert second_events == []
        await first.body_iterator.aclose()

    async def test_the_slot_frees_once_the_file_is_sent(self):
        events: list = []
        await _download(_Rows([[_row(1)]], events), events)
        again: list = []
        _, body, _ = await _download(_Rows([[_row(2)]], again), again)
        assert json.loads(body)["total_entries"] == 1


class _BlockedRows(_Rows):
    """Rows whose read never finishes, as a slow database read."""

    def __init__(self, events):
        super().__init__([], events)
        self.reading = asyncio.Event()

    def __call__(self, db, query, batch_size=None, *, scalars=False):
        self.events.append("select")

        async def gen():
            self.reading.set()
            await asyncio.Event().wait()
            yield []

        return gen()


class TestAnAbandonedDownloadFreesTheSlot:
    """A download the member abandons must not hold the slot until expiry.

    Starlette cancels the streaming task when the client goes away, so the
    release runs under cancellation. With Redis it awaits, and an unshielded
    await there is cancelled before the claim is deleted.
    """

    @pytest.fixture
    def redis(self):
        redis = FakeRedis()
        with patch.object(
            security_monitoring,
            "cache_manager",
            SimpleNamespace(is_connected=True, redis_client=redis),
        ):
            yield redis

    async def _start(self, rows, events):
        response, _ = await _open_download(rows, events)
        return response

    async def _settle(self):
        for _ in range(10):
            await asyncio.sleep(0)

    async def test_a_disconnect_during_a_database_read(self, redis):
        events: list = []
        rows = _BlockedRows(events)
        response = await self._start(rows, events)
        disconnected = asyncio.Event()

        async def receive():
            await rows.reading.wait()
            disconnected.set()
            return {"type": "http.disconnect"}

        async def send(message):
            pass

        with patch.object(security_monitoring, "iter_row_batches", rows):
            await asyncio.wait_for(response(_http_scope("2.3"), receive, send), 5)
        await self._settle()

        assert disconnected.is_set()
        assert redis.store == {}

    async def test_a_cancel_while_the_stream_reads(self, redis):
        events: list = []
        rows = _BlockedRows(events)
        response = await self._start(rows, events)

        async def send(message):
            pass

        with patch.object(security_monitoring, "iter_row_batches", rows):
            task = asyncio.create_task(
                response(_http_scope("2.4"), _never_disconnects, send)
            )
            await rows.reading.wait()
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        await self._settle()

        assert redis.store == {}

    async def test_a_cancel_while_a_chunk_is_being_sent(self, redis):
        events: list = []
        rows = _Rows([[_row(1)], [_row(2)]], events)
        response = await self._start(rows, events)
        sending = asyncio.Event()

        async def send(message):
            if message["type"] == "http.response.body":
                sending.set()
                await asyncio.Event().wait()

        with patch.object(security_monitoring, "iter_row_batches", rows):
            task = asyncio.create_task(
                response(_http_scope("2.4"), _never_disconnects, send)
            )
            await sending.wait()
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        await self._settle()

        assert redis.store == {}

    async def test_a_failure_before_streaming_frees_the_slot(self):
        events: list = []
        db = MagicMock()
        db.scalar = AsyncMock(return_value=1)
        db.commit = AsyncMock(side_effect=RuntimeError("commit failed"))
        with (
            patch.object(security_monitoring, "log_audit_event", AsyncMock()),
            pytest.raises(RuntimeError),
        ):
            await security_monitoring.download_audit_log_export(
                MagicMock(), None, None, None, None, db, _user()
            )
        assert security_monitoring._local_export_claims == {}

        await _download(_Rows([[_row(1)]], events), events)
        assert events.count("select") == 1

    async def test_redis_holds_the_claim_across_workers_and_frees_only_its_own(
        self,
    ):
        redis = FakeRedis()
        with patch.object(
            security_monitoring,
            "cache_manager",
            SimpleNamespace(is_connected=True, redis_client=redis),
        ):
            token = await security_monitoring._claim_export("org-1")
            assert token is not None
            assert redis.store == {"audit_export:org-1": token}
            assert await security_monitoring._claim_export("org-1") is None
            assert await security_monitoring._claim_export("org-2") is not None

            # A claim that expired and went to another export is not freed.
            redis.store["audit_export:org-1"] = "someone-else"
            await security_monitoring._release_export("org-1", token)
            assert redis.store["audit_export:org-1"] == "someone-else"

            redis.store["audit_export:org-1"] = token
            await security_monitoring._release_export("org-1", token)
            assert "audit_export:org-1" not in redis.store


class TestTheClaimIsALease:
    """The claim's TTL must not run out under a long export.

    Without renewal, an export streaming past the TTL would let a second one
    take the claim beside it, and every TTL another, each holding a database
    connection.
    """

    @pytest.fixture
    def redis(self):
        redis = FakeRedis()
        with patch.object(
            security_monitoring,
            "cache_manager",
            SimpleNamespace(is_connected=True, redis_client=redis),
        ):
            yield redis

    async def test_each_batch_renews_the_claim(self, redis):
        events: list = []
        _, body, _ = await _download(_Rows([[_row(1)], [_row(2)]], events), events)

        ttl = security_monitoring._EXPORT_CLAIM_TTL_SECONDS
        assert redis.renewals == [ttl, ttl]
        assert json.loads(body)["total_entries"] == 2
        assert redis.store == {}

    async def test_a_stream_that_lost_its_claim_stops(self, redis):
        events: list = []
        rows = _Rows([[_row(1)], [_row(2)]], events)
        response, _ = await _open_download(rows, events)
        redis.store["audit_export:org-1"] = "another-export"

        chunks: list = []

        async def read_all():
            async for chunk in response.body_iterator:
                chunks.append(chunk)

        with (
            patch.object(security_monitoring, "iter_row_batches", rows),
            pytest.raises(security_monitoring._ExportClaimLost),
        ):
            await read_all()

        assert "total_entries" not in "".join(chunks)
        assert redis.store == {"audit_export:org-1": "another-export"}

    async def test_a_send_that_stalls_keeps_the_claim_alive(self, redis):
        """A client that stops reading parks the stream inside send, between
        batches, where the per-batch renewal cannot run. The claim must not
        lapse there and let a second export open another connection."""
        events: list = []
        rows = _Rows([[_row(1)], [_row(2)]], events)
        response, _ = await _open_download(rows, events)
        stalled = asyncio.Event()
        unstall = asyncio.Event()

        async def send(message):
            if message["type"] == "http.response.body" and not stalled.is_set():
                stalled.set()
                await unstall.wait()

        with (
            patch.object(security_monitoring, "iter_row_batches", rows),
            patch.object(security_monitoring, "_EXPORT_CLAIM_RENEW_SECONDS", 0.01),
        ):
            task = asyncio.create_task(
                response(_http_scope("2.4"), _never_disconnects, send)
            )
            await stalled.wait()
            before = len(redis.renewals)
            await asyncio.sleep(0.1)
            renewed_while_stalled = len(redis.renewals) - before
            unstall.set()
            await asyncio.wait_for(task, 5)
            after_finish = len(redis.renewals)
            await asyncio.sleep(0.05)

        assert renewed_while_stalled >= 2
        assert len(redis.renewals) == after_finish
        assert redis.store == {}
