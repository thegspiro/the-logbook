"""Tests for Web Push delivery (app/services/push_service.py).

These run against the real MySQL test database and a real HTTP server standing
in for the browser push service, so the encryption, the VAPID signing, and the
migration-created ``push_subscriptions`` table are all genuinely exercised —
not mocked. Mocking ``webpush`` here would test almost nothing: the parts that
actually break in production are the wire format (a malformed
``applicationServerKey`` or an unsigned token gets a silent 401 from Apple) and
the DB constraints (a duplicate endpoint hits the unique index).

The local push service returns 201 for most paths and 410 for ``/gone``, which
is how a real push service reports that the browser has dropped the
subscription.
"""

import asyncio
import base64
import json
import os
import threading
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Dict, List
from unittest.mock import AsyncMock, MagicMock

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy import text

# py_vapid ships with pywebpush, which is optional (Web Push is gated behind
# PUSH_ENABLED) and whose wheel does not build on every platform. A bare
# module-level import makes that a COLLECTION error, and pytest aborts the
# entire session on one — so a developer without the optional dependency gets
# 0 tests, not 4,535. importorskip contains the loss to this module.
Vapid02 = pytest.importorskip(
    "py_vapid",
    reason="py_vapid (from the optional pywebpush dependency) is not installed",
).Vapid02

from app.core.config import settings
from app.core.database import database_manager
from app.models.notification import NotificationChannel
from app.services.notifications_service import NotificationsService
from app.services.push_dispatch import wait_for_queued_pushes
from app.services.push_service import (
    PYWEBPUSH_AVAILABLE,
    PushService,
    hash_endpoint,
)

# integration: these need a live database. CI's unit job runs without one and
# selects on this marker, so an unmarked DB test errors there instead of
# running in the MySQL/MariaDB matrix where it belongs.
pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(not PYWEBPUSH_AVAILABLE, reason="pywebpush not installed"),
]

# Port 9 is the discard service: reserved, and never listening. Connecting to
# it fails immediately, which is what makes the transport-error test fast.
UNREACHABLE_ENDPOINT = "http://127.0.0.1:9/push/dead"


class _PushServiceHandler(BaseHTTPRequestHandler):
    received: List[Dict[str, Any]] = []

    def do_POST(self):  # noqa: N802 - BaseHTTPRequestHandler's naming
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        type(self).received.append(
            {
                "path": self.path,
                "headers": {k.lower(): v for k, v in self.headers.items()},
                "body": body,
            }
        )
        self.send_response(410 if self.path.endswith("/gone") else 201)
        self.end_headers()

    def log_message(self, *args):
        """Silence the default stderr access log."""


@pytest.fixture(scope="module")
def push_service_url():
    """A real HTTP server acting as the browser vendor's push endpoint."""
    server = HTTPServer(("127.0.0.1", 0), _PushServiceHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()


@pytest.fixture(autouse=True)
def _reach_the_local_push_service(monkeypatch):
    """The stand-in push service is http://127.0.0.1, which the send-time pin
    rightly refuses. Pinning is on by default everywhere (MSG-15); this file
    switches it off through the explicit test-only flag, not by depending on
    what ENVIRONMENT happens to say."""
    monkeypatch.setattr("app.services.push_service._UNPINNED_SENDS_FOR_TESTS", True)
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")


@pytest.fixture
def received():
    _PushServiceHandler.received = []
    return _PushServiceHandler.received


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _client_keys() -> tuple[str, str]:
    """A browser subscription's real keys, so pywebpush actually encrypts."""
    key = ec.generate_private_key(ec.SECP256R1())
    p256dh = _b64url(
        key.public_key().public_bytes(
            serialization.Encoding.X962,
            serialization.PublicFormat.UncompressedPoint,
        )
    )
    return p256dh, _b64url(os.urandom(16))


@pytest.fixture
def vapid_keys(monkeypatch):
    """Configure the process with a fresh VAPID pair, exactly as
    scripts/generate_vapid_keys.py emits it. A wrong encoding here is the
    failure mode that silently produces 401s from real push services."""
    from scripts.generate_vapid_keys import generate

    private, public = generate()
    monkeypatch.setattr(settings, "PUSH_ENABLED", True)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", private)
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", public)
    monkeypatch.setattr(settings, "VAPID_SUBJECT", "mailto:ops@example.org")
    return public


@pytest.fixture
async def two_orgs(db_session):
    """Two orgs each with one user, for the cross-tenant assertions.

    Inserted as raw rows rather than through the models: the subscription table
    only needs the two foreign keys to resolve, and building full Organization
    and User objects would couple this test to unrelated required columns.
    """
    orgs = {}
    for label in ("a", "b"):
        org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
        await db_session.execute(
            text("INSERT INTO organizations (id, name, slug) VALUES (:i,:n,:s)"),
            {"i": org_id, "n": f"Dept {label}", "s": f"dept-{org_id[:8]}"},
        )
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, email)"
                " VALUES (:i,:o,:u,:e)"
            ),
            {
                "i": user_id,
                "o": org_id,
                "u": f"user-{user_id[:8]}",
                "e": f"user-{user_id[:8]}@example.org",
            },
        )
        orgs[label] = (org_id, user_id)
    await db_session.commit()
    return orgs


async def _count(db, column: str, value: str) -> int:
    result = await db.execute(
        text(f"SELECT COUNT(*) FROM push_subscriptions WHERE {column} = :v"),
        {"v": value},
    )
    return result.scalar() or 0


class TestDeadlockRetry:
    """`subscribe()`'s lock ordering closes the specific two-party deadlock
    shapes this rotation found (see TestConcurrentEndpointSwapDoesNotDeadlock
    and TestConcurrentRefreshDuringTransferStaysConsistent below), but a
    deeper interleaving among three or more concurrent callers can still
    hit a real InnoDB deadlock (Codex, round 4) -- a deadlock is not a
    correctness failure, just a transaction MySQL cleanly aborts and rolls
    back, so the standard response is to retry the loser once."""

    async def test_a_deadlock_is_retried_once_and_then_succeeds(self):
        from sqlalchemy.exc import OperationalError

        from app.services.push_service import PushService

        class _FakeOrig(Exception):
            args = (1213, "Deadlock found when trying to get lock")

        db = MagicMock()
        db.rollback = AsyncMock()
        svc = PushService(db)

        calls = {"n": 0}

        async def fake_once(*args, **kwargs):
            calls["n"] += 1
            if calls["n"] == 1:
                raise OperationalError("stmt", {}, _FakeOrig())
            return "the-subscription"

        svc._subscribe_once = fake_once
        result = await svc.subscribe(
            "org-1", "user-1", "https://push.example/x", "p", "a"
        )

        assert result == "the-subscription"
        assert calls["n"] == 2
        db.rollback.assert_awaited_once()

    async def test_a_second_deadlock_is_not_retried_again(self):
        from sqlalchemy.exc import OperationalError

        from app.services.push_service import PushService

        class _FakeOrig(Exception):
            args = (1213, "Deadlock found when trying to get lock")

        db = MagicMock()
        db.rollback = AsyncMock()
        svc = PushService(db)

        calls = {"n": 0}

        async def always_deadlocks(*args, **kwargs):
            calls["n"] += 1
            raise OperationalError("stmt", {}, _FakeOrig())

        svc._subscribe_once = always_deadlocks
        with pytest.raises(OperationalError):
            await svc.subscribe("org-1", "user-1", "https://push.example/x", "p", "a")

        assert calls["n"] == 2

    async def test_a_non_deadlock_operational_error_is_never_retried(self):
        """A blanket retry-on-OperationalError would also retry a lost
        connection, a lock-wait timeout, or a syntax error -- silently
        masking failures that aren't the specific, always-safe-to-retry
        deadlock case."""
        from sqlalchemy.exc import OperationalError

        from app.services.push_service import PushService

        class _FakeOrig(Exception):
            args = (2006, "MySQL server has gone away")

        db = MagicMock()
        db.rollback = AsyncMock()
        svc = PushService(db)

        calls = {"n": 0}

        async def connection_lost(*args, **kwargs):
            calls["n"] += 1
            raise OperationalError("stmt", {}, _FakeOrig())

        svc._subscribe_once = connection_lost
        with pytest.raises(OperationalError):
            await svc.subscribe("org-1", "user-1", "https://push.example/x", "p", "a")

        assert calls["n"] == 1
        db.rollback.assert_not_awaited()


class TestSubscribe:
    async def test_subscribe_stores_hashed_endpoint(self, db_session, two_orgs):
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)

        sub = await svc.subscribe(
            org_id, user_id, "https://push.example/abc", p256dh, auth, "iPhone"
        )

        assert sub.endpoint_hash == hash_endpoint("https://push.example/abc")
        assert await _count(db_session, "user_id", user_id) == 1

    async def test_resubscribe_updates_in_place(self, db_session, two_orgs):
        """Browsers re-issue the same endpoint on refresh. Inserting again
        would hit the unique index, so the row must be re-pointed instead."""
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)

        first = await svc.subscribe(
            org_id, user_id, "https://push.example/abc", p256dh, auth, "iOS 17"
        )
        again = await svc.subscribe(
            org_id, user_id, "https://push.example/abc", p256dh, auth, "iOS 18"
        )

        assert again.id == first.id
        assert again.user_agent == "iOS 18"
        assert await _count(db_session, "user_id", user_id) == 1

    async def test_device_can_change_hands_between_members(self, db_session, two_orgs):
        """A station tablet re-subscribed by a different member must follow
        that member, not keep pushing the previous one's notifications."""
        org_a, user_a = two_orgs["a"]
        org_b, user_b = two_orgs["b"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)

        await svc.subscribe(org_a, user_a, "https://push.example/t", p256dh, auth)
        moved = await svc.subscribe(
            org_b, user_b, "https://push.example/t", p256dh, auth
        )

        assert moved.user_id == str(user_b)
        assert moved.organization_id == str(org_b)
        assert await _count(db_session, "user_id", user_a) == 0

    async def test_a_user_cannot_register_unbounded_devices(self, db_session, two_orgs):
        """With no cap, every future notification to this member becomes a
        many-thousand-fold fan-out of real network sends (send_to_user loops
        every stored subscription). A handful of real devices never
        approaches the cap; only a scripted flood does."""
        from app.services.push_service import _MAX_PUSH_SUBSCRIPTIONS_PER_USER

        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)

        for i in range(_MAX_PUSH_SUBSCRIPTIONS_PER_USER):
            await svc.subscribe(
                org_id, user_id, f"https://push.example/{i}", p256dh, auth
            )

        with pytest.raises(ValueError, match="Maximum"):
            await svc.subscribe(
                org_id,
                user_id,
                "https://push.example/one-too-many",
                p256dh,
                auth,
            )
        assert await _count(db_session, "user_id", user_id) == (
            _MAX_PUSH_SUBSCRIPTIONS_PER_USER
        )

    async def test_reassigning_someone_elses_device_still_respects_the_cap(
        self, db_session, two_orgs
    ):
        """Claiming a device currently registered to another member is a new
        subscription for the claimant, not a refresh — two accounts trading
        one endpoint back and forth must not be a way around the cap."""
        from app.services.push_service import _MAX_PUSH_SUBSCRIPTIONS_PER_USER

        org_a, user_a = two_orgs["a"]
        org_b, user_b = two_orgs["b"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)

        for i in range(_MAX_PUSH_SUBSCRIPTIONS_PER_USER):
            await svc.subscribe(
                org_a, user_a, f"https://push.example/{i}", p256dh, auth
            )
        await svc.subscribe(org_b, user_b, "https://push.example/shared", p256dh, auth)

        with pytest.raises(ValueError, match="Maximum"):
            await svc.subscribe(
                org_a, user_a, "https://push.example/shared", p256dh, auth
            )
        assert await _count(db_session, "user_id", user_a) == (
            _MAX_PUSH_SUBSCRIPTIONS_PER_USER
        )
        assert await _count(db_session, "user_id", user_b) == 1

    async def test_resubscribing_an_existing_endpoint_is_not_blocked_by_the_cap(
        self, db_session, two_orgs
    ):
        """Re-pointing an already-stored endpoint (browser refresh) must not
        count as a new device — otherwise a member at the cap could never
        refresh an existing subscription."""
        from app.services.push_service import _MAX_PUSH_SUBSCRIPTIONS_PER_USER

        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)

        for i in range(_MAX_PUSH_SUBSCRIPTIONS_PER_USER):
            await svc.subscribe(
                org_id, user_id, f"https://push.example/{i}", p256dh, auth
            )

        again = await svc.subscribe(
            org_id, user_id, "https://push.example/0", p256dh, auth, "refreshed"
        )
        assert again.user_agent == "refreshed"
        assert await _count(db_session, "user_id", user_id) == (
            _MAX_PUSH_SUBSCRIPTIONS_PER_USER
        )


class TestSend:
    async def test_request_is_a_valid_encrypted_vapid_push(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_id, user_id, f"{push_service_url}/ok", p256dh, auth)

        sent = await svc.send_to_user(
            org_id, user_id, "Structure fire", "Box 4-1", url="/events/9"
        )

        assert sent == 1
        assert len(received) == 1
        request = received[0]
        headers = request["headers"]

        assert headers["content-encoding"] == "aes128gcm"
        assert "ttl" in headers

        # A push service rejects an unsigned or malformed token with 401, and
        # the browser drops a message whose k= is not the applicationServerKey
        # it subscribed with. Both are invisible without checking the wire.
        authorization = headers["authorization"]
        assert Vapid02.verify(authorization)
        parts = dict(
            token.split("=", 1) for token in authorization.split(" ", 1)[1].split(",")
        )
        assert parts["k"] == vapid_keys
        claims = json.loads(base64.urlsafe_b64decode(parts["t"].split(".")[1] + "=="))
        assert claims["aud"] == push_service_url
        assert claims["sub"] == settings.VAPID_SUBJECT

        # The push service must never be able to read the notification.
        assert request["body"]
        assert b"Structure fire" not in request["body"]
        assert b"/events/9" not in request["body"]

    async def test_payload_matches_what_the_service_worker_reads(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        """push-sw.js destructures these four keys; a rename here shows up as a
        notification titled "undefined" and nothing else."""
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_id, user_id, f"{push_service_url}/ok", p256dh, auth)

        captured: Dict[str, str] = {}
        original = svc._send_one

        def spy(sub_info, payload):
            captured["payload"] = payload
            return original(sub_info, payload)

        svc._send_one = spy  # type: ignore[method-assign]
        await svc.send_to_user(
            org_id, user_id, "Roll call", "Tonight 1900", url="/e/9", tag="events"
        )

        assert json.loads(captured["payload"]) == {
            "title": "Roll call",
            "body": "Tonight 1900",
            "url": "/e/9",
            "tag": "events",
        }

    @pytest.mark.parametrize(
        ("requested", "delivered"),
        [
            ("/events/9", "/events/9"),
            ("/notifications?tab=inbox", "/notifications?tab=inbox"),
            # The worker opens or navigates to this on a tap. Anything that is
            # not a path on this site falls back to the inbox.
            ("https://elsewhere.example/phish", "/notifications?tab=inbox"),
            ("//elsewhere.example/phish", "/notifications?tab=inbox"),
            ("/\\elsewhere.example/phish", "/notifications?tab=inbox"),
            ("javascript:alert(1)", "/notifications?tab=inbox"),
            (None, "/notifications?tab=inbox"),
            ("", "/notifications?tab=inbox"),
        ],
    )
    async def test_the_click_target_is_always_a_path_on_this_site(
        self,
        db_session,
        two_orgs,
        push_service_url,
        received,
        vapid_keys,
        requested,
        delivered,
    ):
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_id, user_id, f"{push_service_url}/ok", p256dh, auth)

        captured: Dict[str, str] = {}
        original = svc._send_one

        def spy(sub_info, payload):
            captured["payload"] = payload
            return original(sub_info, payload)

        svc._send_one = spy  # type: ignore[method-assign]
        await svc.send_to_user(org_id, user_id, "Title", "Body", url=requested)

        assert json.loads(captured["payload"])["url"] == delivered

    async def test_reaches_every_device_the_member_registered(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        org_id, user_id = two_orgs["a"]
        svc = PushService(db_session)
        for name in ("phone", "tablet"):
            p256dh, auth = _client_keys()
            await svc.subscribe(
                org_id, user_id, f"{push_service_url}/{name}", p256dh, auth
            )

        sent = await svc.send_to_user(org_id, user_id, "Drill", "1900")

        assert sent == 2
        assert {r["path"] for r in received} == {"/phone", "/tablet"}

    async def test_delivery_is_capped_for_an_account_that_predates_the_limit(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        """MSG-13's cap in `subscribe()` only rejects *future* additions --
        an account that already exceeded it before that fix shipped would
        otherwise still fan every notification out to every legacy row.
        Newest-first, so the devices actually reached are the ones a member
        would expect to still be current."""
        from datetime import datetime, timedelta, timezone

        from app.services.push_service import _MAX_PUSH_SUBSCRIPTIONS_PER_USER

        org_id, user_id = two_orgs["a"]
        now = datetime.now(timezone.utc)
        for i in range(_MAX_PUSH_SUBSCRIPTIONS_PER_USER + 5):
            p256dh, auth = _client_keys()
            endpoint = f"{push_service_url}/device-{i}"
            await db_session.execute(
                text(
                    "INSERT INTO push_subscriptions"
                    " (id, organization_id, user_id, endpoint, endpoint_hash,"
                    " p256dh, auth, created_at)"
                    " VALUES (:id, :org, :user, :endpoint, :hash, :p256dh, :auth, :created)"
                ),
                {
                    "id": str(uuid.uuid4()),
                    "org": org_id,
                    "user": user_id,
                    "endpoint": endpoint,
                    "hash": hash_endpoint(endpoint),
                    "p256dh": p256dh,
                    "auth": auth,
                    # Oldest first (device-0 is oldest), so the newest
                    # _MAX_PUSH_SUBSCRIPTIONS_PER_USER are device-5..24.
                    "created": now + timedelta(seconds=i),
                },
            )
        await db_session.commit()
        assert await _count(db_session, "user_id", user_id) == (
            _MAX_PUSH_SUBSCRIPTIONS_PER_USER + 5
        )

        svc = PushService(db_session)
        sent = await svc.send_to_user(org_id, user_id, "Drill", "1900")

        assert sent == _MAX_PUSH_SUBSCRIPTIONS_PER_USER
        reached = {r["path"] for r in received}
        assert reached == {f"/device-{i}" for i in range(5, 25)}

    async def test_unconfigured_deployment_sends_nothing(
        self,
        db_session,
        two_orgs,
        push_service_url,
        received,
        vapid_keys,
        monkeypatch,
    ):
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_id, user_id, f"{push_service_url}/ok", p256dh, auth)
        monkeypatch.setattr(settings, "PUSH_ENABLED", False)

        assert not svc.is_configured()
        assert await svc.send_to_user(org_id, user_id, "x", "y") == 0
        assert received == []

    @pytest.mark.parametrize("status", ["deceased", "suspended", "dropped_voluntary"])
    async def test_a_departed_member_is_not_pushed_to(
        self,
        db_session,
        two_orgs,
        push_service_url,
        received,
        vapid_keys,
        status,
    ):
        """CLAUDE.md pitfall #32: the account-lifecycle gate is "is this a
        current member", not a hardcoded status. Nothing in the send path
        checked account status at all -- a member who left kept getting
        every department push to their phone indefinitely, since their
        subscription row outlives their access and no caller is required to
        filter the roster before notifying."""
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_id, user_id, f"{push_service_url}/ok", p256dh, auth)
        await db_session.execute(
            text("UPDATE users SET status = :status WHERE id = :id"),
            {"status": status, "id": user_id},
        )
        await db_session.commit()

        sent = await svc.send_to_user(org_id, user_id, "Drill", "1900")

        assert sent == 0
        assert received == []
        # The subscription itself is untouched -- a later reactivation must
        # not require re-registering every device.
        assert await _count(db_session, "user_id", user_id) == 1

    async def test_a_probationary_member_is_still_pushed_to(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        """Probationary is a current member on probation, not a former one
        (ACTIVE_ACCOUNT_STATUSES) -- the gate must not over-match and silence
        a junior member's drills and roll calls."""
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_id, user_id, f"{push_service_url}/ok", p256dh, auth)
        await db_session.execute(
            text("UPDATE users SET status = 'probationary' WHERE id = :id"),
            {"id": user_id},
        )
        await db_session.commit()

        sent = await svc.send_to_user(org_id, user_id, "Drill", "1900")

        assert sent == 1
        assert len(received) == 1


class TestStaleSubscriptionPruning:
    async def test_410_prunes_only_the_dropped_endpoint(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        """Browsers give no unsubscribe callback, so pruning on a 410 is the
        only thing that stops a dead endpoint being retried forever."""
        org_id, user_id = two_orgs["a"]
        svc = PushService(db_session)
        for path in ("ok", "gone"):
            p256dh, auth = _client_keys()
            await svc.subscribe(
                org_id, user_id, f"{push_service_url}/{path}", p256dh, auth
            )

        sent = await svc.send_to_user(org_id, user_id, "Drill", "1900")

        assert sent == 1
        assert len(received) == 2
        gone = hash_endpoint(f"{push_service_url}/gone")
        live = hash_endpoint(f"{push_service_url}/ok")
        assert await _count(db_session, "endpoint_hash", gone) == 0
        assert await _count(db_session, "endpoint_hash", live) == 1

    async def test_transport_error_does_not_prune_or_raise(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        """A push service outage is transient. Dropping subscriptions over it
        would silently unsubscribe the whole department, and the send must not
        fail the notification that triggered it."""
        org_id, user_id = two_orgs["a"]
        svc = PushService(db_session)
        for endpoint in (f"{push_service_url}/ok", UNREACHABLE_ENDPOINT):
            p256dh, auth = _client_keys()
            await svc.subscribe(org_id, user_id, endpoint, p256dh, auth)

        sent = await svc.send_to_user(org_id, user_id, "Drill", "1900")

        assert sent == 1
        dead = hash_endpoint(UNREACHABLE_ENDPOINT)
        assert await _count(db_session, "endpoint_hash", dead) == 1

    async def test_blocking_http_call_runs_off_the_event_loop(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        """pywebpush is synchronous and does network I/O; send_to_user offloads
        it with asyncio.to_thread. Calling it inline would stall every other
        request in the worker for the duration of the push, once per device.

        Asserted on the thread identity rather than on elapsed time: a timing
        proxy still passes when the offload is removed, because the awaits
        around the call yield anyway.
        """
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_id, user_id, f"{push_service_url}/ok", p256dh, auth)

        loop_thread = threading.get_ident()
        send_threads: List[int] = []
        original = svc._send_one

        def spy(sub_info, payload):
            send_threads.append(threading.get_ident())
            return original(sub_info, payload)

        svc._send_one = spy  # type: ignore[method-assign]
        assert await svc.send_to_user(org_id, user_id, "Drill", "1900") == 1

        assert len(send_threads) == 1
        assert loop_thread not in send_threads


class TestOrgScoping:
    async def test_another_org_cannot_unsubscribe_this_endpoint(
        self, db_session, two_orgs
    ):
        """Endpoints appear in client-side code and logs. Without the org
        filter, knowing one would be enough to silence another department."""
        org_a, user_a = two_orgs["a"]
        org_b, user_b = two_orgs["b"]
        endpoint = "https://push.example/abc"
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_a, user_a, endpoint, p256dh, auth)

        assert await svc.unsubscribe(org_b, user_b, endpoint) is False
        assert await _count(db_session, "endpoint_hash", hash_endpoint(endpoint)) == 1

        assert await svc.unsubscribe(org_a, user_a, endpoint) is True
        assert await _count(db_session, "endpoint_hash", hash_endpoint(endpoint)) == 0

    async def test_another_member_of_the_same_org_cannot_unsubscribe_this_endpoint(
        self, db_session, two_orgs
    ):
        """MSG-16: a device endpoint is a client-supplied id like any other,
        and this route is self-scoped (mark-read, pin, and subscribe all
        filter on the caller's own id, not merely the org) -- so a plain
        org filter alone let any member of the same department silence a
        colleague's push notifications by submitting an endpoint they
        should not know but might obtain (a shared device, a leaked log
        line, a bug elsewhere)."""
        org_a, user_a = two_orgs["a"]
        colleague_id = str(uuid.uuid4())
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, email)"
                " VALUES (:i,:o,:u,:e)"
            ),
            {
                "i": colleague_id,
                "o": org_a,
                "u": f"user-{colleague_id[:8]}",
                "e": f"user-{colleague_id[:8]}@example.org",
            },
        )
        await db_session.commit()

        endpoint = "https://push.example/colleague-device"
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_a, user_a, endpoint, p256dh, auth)

        assert await svc.unsubscribe(org_a, colleague_id, endpoint) is False
        assert await _count(db_session, "endpoint_hash", hash_endpoint(endpoint)) == 1

        assert await svc.unsubscribe(org_a, user_a, endpoint) is True
        assert await _count(db_session, "endpoint_hash", hash_endpoint(endpoint)) == 0

    async def test_send_is_scoped_by_org_and_user(
        self, db_session, two_orgs, push_service_url, received, vapid_keys
    ):
        org_a, user_a = two_orgs["a"]
        org_b, user_b = two_orgs["b"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_a, user_a, f"{push_service_url}/ok", p256dh, auth)

        assert await svc.send_to_user(org_b, user_b, "x", "y") == 0
        # org A's user paired with org B's id must not resolve either
        assert await svc.send_to_user(org_b, user_a, "x", "y") == 0
        assert received == []


class TestCascade:
    async def test_deleting_the_user_removes_their_subscriptions(
        self, db_session, two_orgs
    ):
        """A departed member's devices must stop receiving department traffic
        without a separate cleanup step."""
        org_id, user_id = two_orgs["a"]
        p256dh, auth = _client_keys()
        svc = PushService(db_session)
        await svc.subscribe(org_id, user_id, "https://push.example/x", p256dh, auth)

        await db_session.execute(
            text("DELETE FROM users WHERE id = :i"), {"i": user_id}
        )
        await db_session.commit()

        assert await _count(db_session, "user_id", user_id) == 0


async def _insert_org_and_user(session, org_id: str, user_id: str, label: str) -> None:
    await session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone)"
            " VALUES (:id, :name, :otype, :slug, :tz)"
        ),
        {
            "id": org_id,
            "name": f"Push Cap Deadlock Test Org {label}",
            "otype": "fire_department",
            "slug": f"pcdt-{org_id[:8]}",
            "tz": "UTC",
        },
    )
    await session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name,"
            " last_name, email, password_hash, status)"
            " VALUES (:id, :org, :un, :fn, :ln, :em, :pw, 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"member-{user_id[:8]}",
            "fn": "Test",
            "ln": "Member",
            "em": f"member-{user_id[:8]}@test.com",
            "pw": "hashed",
        },
    )


async def _cleanup_users(*org_ids: str) -> None:
    async with database_manager.session_factory() as session:
        for org_id in org_ids:
            await session.execute(
                text("DELETE FROM push_subscriptions WHERE organization_id = :o"),
                {"o": org_id},
            )
            await session.execute(
                text("DELETE FROM users WHERE organization_id = :o"), {"o": org_id}
            )
            await session.execute(
                text("DELETE FROM organizations WHERE id = :o"), {"o": org_id}
            )
        await session.commit()


@pytest.mark.usefixtures("_initialize_database")
class TestConcurrentEndpointSwapDoesNotDeadlock:
    async def test_two_users_swapping_endpoints_at_once_both_succeed(self):
        """Codex round 1 on MSG-13: locking the *target* user's row to
        serialize the cap check introduces a new deadlock if two callers
        swap endpoints with each other at the same moment -- A claims B's
        device while B claims A's. Each request would lock its own target
        first and then block on the other's existing row: a textbook
        AB/BA cycle. Locking every affected user (target and, when
        reassigning, the previous owner) in a fixed sorted order -- not in
        whichever order each request happens to reach them -- must make one
        request's full lock set a strict subset of a consistent order, so
        neither can hold half of a cycle. Both requests must complete
        (whichever wins the race for the smaller id proceeds fully before
        the other can start), not raise a deadlock error.

        Real committed rows and two genuinely independent sessions running
        concurrently via asyncio.gather -- a mocked session cannot
        reproduce a real InnoDB lock-wait/deadlock detector outcome.
        """
        org_a, user_a = str(uuid.uuid4()), str(uuid.uuid4())
        org_b, user_b = str(uuid.uuid4()), str(uuid.uuid4())
        p256dh, auth = _client_keys()

        async with database_manager.session_factory() as setup:
            await _insert_org_and_user(setup, org_a, user_a, "A")
            await _insert_org_and_user(setup, org_b, user_b, "B")
            await setup.commit()

        session_a = database_manager.session_factory()
        session_b = database_manager.session_factory()
        try:
            # Each user starts by owning one endpoint, then both requests
            # try to claim the OTHER's endpoint at the same time.
            svc_a = PushService(session_a)
            svc_b = PushService(session_b)
            await svc_a.subscribe(
                org_a, user_a, "https://push.example/dev-a", p256dh, auth
            )
            await session_a.commit()
            await svc_b.subscribe(
                org_b, user_b, "https://push.example/dev-b", p256dh, auth
            )
            await session_b.commit()

            async def claim(svc, session, org_id, user_id, endpoint):
                sub = await svc.subscribe(org_id, user_id, endpoint, p256dh, auth)
                await session.commit()
                return sub

            result_a, result_b = await asyncio.gather(
                claim(svc_a, session_a, org_a, user_a, "https://push.example/dev-b"),
                claim(svc_b, session_b, org_b, user_b, "https://push.example/dev-a"),
                return_exceptions=True,
            )

            for label, result in (("A", result_a), ("B", result_b)):
                assert not isinstance(result, BaseException), (
                    f"claim {label} raised {result!r} instead of completing -- "
                    "the swap deadlocked"
                )

            assert result_a.user_id == str(user_a)
            assert result_b.user_id == str(user_b)
        finally:
            await session_a.rollback()
            await session_b.rollback()
            await session_a.close()
            await session_b.close()
            await _cleanup_users(org_a, org_b)


@pytest.mark.usefixtures("_initialize_database")
class TestConcurrentRefreshDuringTransferStaysConsistent:
    async def test_a_refresh_racing_a_transfer_never_splits_owner_from_keys(self):
        """Codex round 3 on MSG-13: the self-refresh fast path decided
        "I already own this" from a plain, unlocked read. If a transfer
        away from the old owner committed in between that read and the
        refresh's own commit, the refresh would still write its (old
        owner's) encryption keys onto a row a transfer had just reassigned
        to someone else -- leaving `user_id` pointing at the new owner
        while `p256dh`/`auth` still belong to the old owner's browser. A
        push meant for the new owner would then be encrypted with keys the
        OLD owner's device holds the matching private key for, and
        delivered there instead.

        Real committed rows, two independent sessions, and asyncio.gather:
        the old owner "refreshes" (re-subscribes with new keys, believing
        they still own the endpoint) at the same moment a different user
        claims that same endpoint. Whichever request the database
        serializes first must fully decide the row -- user_id and its keys
        must always agree on which request produced them, never a mix.
        """
        org_old, user_old = str(uuid.uuid4()), str(uuid.uuid4())
        org_new, user_new = str(uuid.uuid4()), str(uuid.uuid4())
        endpoint = "https://push.example/contested-device"
        old_keys = _client_keys()
        new_keys = _client_keys()

        async with database_manager.session_factory() as setup:
            await _insert_org_and_user(setup, org_old, user_old, "OLD")
            await _insert_org_and_user(setup, org_new, user_new, "NEW")
            await setup.commit()

        session_old = database_manager.session_factory()
        session_new = database_manager.session_factory()
        try:
            svc_old = PushService(session_old)
            svc_new = PushService(session_new)
            # OLD owns the endpoint to start.
            await svc_old.subscribe(org_old, user_old, endpoint, *old_keys)
            await session_old.commit()

            async def act(svc, session, org_id, user_id, keys):
                sub = await svc.subscribe(org_id, user_id, endpoint, *keys)
                await session.commit()
                return sub

            result_old, result_new = await asyncio.gather(
                act(svc_old, session_old, org_old, user_old, old_keys),
                act(svc_new, session_new, org_new, user_new, new_keys),
                return_exceptions=True,
            )

            for label, result in (
                ("OLD's refresh", result_old),
                ("NEW's transfer", result_new),
            ):
                assert not isinstance(
                    result, BaseException
                ), f"{label} raised {result!r}"

            async with database_manager.session_factory() as check:
                row = (
                    await check.execute(
                        text(
                            "SELECT user_id, p256dh FROM push_subscriptions"
                            " WHERE endpoint_hash = :h"
                        ),
                        {"h": hash_endpoint(endpoint)},
                    )
                ).one()
            final_user_id, final_p256dh = row[0], row[1]

            if final_user_id == str(user_old):
                assert final_p256dh == old_keys[0], (
                    "row belongs to OLD but carries NEW's encryption key -- "
                    "a push meant for NEW would be decryptable on OLD's device"
                )
            else:
                assert final_user_id == str(user_new)
                assert final_p256dh == new_keys[0], (
                    "row belongs to NEW but carries OLD's encryption key -- "
                    "a push meant for NEW would be decryptable on OLD's device"
                )
        finally:
            await session_old.rollback()
            await session_new.rollback()
            await session_old.close()
            await session_new.close()
            await _cleanup_users(org_old, org_new)


class TestNotificationPush:
    """The push that accompanies an in-app notification."""

    async def test_logging_a_notification_does_not_wait_for_its_push(
        self, db_session, two_orgs, vapid_keys, monkeypatch
    ):
        """An announcement logs one notification per member, so a push sent
        in-line made the officer's request wait on every device in turn —
        past the client's timeout on a large roster or a slow push service,
        and a retry then notified everyone twice."""
        org_id, user_id = two_orgs["a"]
        release = asyncio.Event()
        sent: List[Dict[str, Any]] = []

        async def slow_push_service(self, **kwargs):
            sent.append(kwargs)
            await release.wait()
            return 1

        monkeypatch.setattr(PushService, "send_to_user", slow_push_service)

        log, error = await asyncio.wait_for(
            NotificationsService(db_session).log_notification(
                org_id,
                {
                    "recipient_id": user_id,
                    "channel": NotificationChannel.IN_APP,
                    "subject": "Drill: Ladder ops",
                    "message": "New announcement",
                    "category": "events",
                    "action_url": "/events/42",
                },
            ),
            timeout=5,
        )

        assert error is None
        assert log is not None
        release.set()
        await wait_for_queued_pushes(timeout=5)

        # The tap opens the event the notification is about, not the inbox.
        assert sent == [
            {
                "organization_id": org_id,
                "user_id": user_id,
                "title": "Drill: Ladder ops",
                "body": "New announcement",
                "url": "/events/42",
                "tag": "events",
            }
        ]
