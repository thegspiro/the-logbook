"""
Tests for the security monitoring service
(app/services/security_monitoring.py).

Covers the in-memory threat detection that has no external deps: injection
pattern matching (SQLi / XSS / path traversal), per-IP API rate limiting,
and brute-force login detection. The audit-log call is stubbed. DB mocked.
"""

from dataclasses import fields
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services import security_monitoring
from app.services.security_monitoring import (
    AlertType,
    SecurityAlert,
    SecurityMonitoringService,
    ThreatLevel,
)


@pytest.fixture(autouse=True)
def _stub_audit(monkeypatch):
    monkeypatch.setattr("app.services.security_monitoring.log_audit_event", AsyncMock())


def _db():
    db = MagicMock()
    db.add = MagicMock()
    db.flush = AsyncMock()
    return db


def _svc():
    return SecurityMonitoringService()


class TestInjectionPatterns:
    async def test_clean_request_is_none(self):
        out = await _svc()._check_injection_patterns(
            _db(), {"path": "/api/users", "q": "hello world"}, "u1"
        )
        assert out is None

    async def test_sql_injection_detected(self):
        out = await _svc()._check_injection_patterns(
            _db(), {"q": "UNION SELECT * FROM users"}, "u1"
        )
        assert out is not None
        assert out.details["pattern_type"] == "sql_injection"
        assert out.threat_level.value == "high"

    async def test_xss_detected(self):
        out = await _svc()._check_injection_patterns(
            _db(), {"bio": "<script>alert(1)</script>"}, "u1"
        )
        assert out is not None
        assert out.details["pattern_type"] == "xss"

    async def test_path_traversal_detected(self):
        out = await _svc()._check_injection_patterns(
            _db(), {"file": "../../etc/passwd"}, None
        )
        assert out is not None
        assert out.details["pattern_type"] == "path_traversal"


class TestRateLimit:
    async def test_under_threshold_then_alert(self):
        svc = _svc()
        svc.thresholds.api_calls_per_minute = 3
        db = _db()
        ip = "203.0.113.5"
        # First 3 calls are within the limit (len 1,2,3 -> not > 3).
        for _ in range(3):
            assert await svc._check_rate_limit(db, ip, "u1") is None
        # 4th call pushes the count to 4 > 3 -> alert.
        alert = await svc._check_rate_limit(db, ip, "u1")
        assert alert is not None
        assert alert.details["threshold"] == 3
        assert alert.details["calls_per_minute"] == 4


class TestBruteForce:
    async def test_success_clears_and_returns_none(self):
        svc = _svc()
        now = datetime.now(timezone.utc)
        svc._login_attempts["1.2.3.4"] = [("u1", now), ("u2", now), (None, now)]
        svc._login_attempts["user:u1"] = [("1.2.3.4", now)]
        out = await svc.detect_brute_force(_db(), "1.2.3.4", "u1", success=True)
        assert out is None
        # Only u1's own: signing in must not wipe tries at anyone else.
        assert svc._login_attempts["1.2.3.4"] == [("u2", now), (None, now)]
        assert svc._login_attempts["user:u1"] == []

    async def test_under_threshold_is_none(self):
        svc = _svc()
        svc.thresholds.failed_logins_per_hour = 5
        out = await svc.detect_brute_force(_db(), "1.2.3.4", success=False)
        assert out is None

    async def test_reaching_threshold_alerts(self):
        svc = _svc()
        svc.thresholds.failed_logins_per_hour = 3
        db = _db()
        ip = "1.2.3.4"
        assert await svc.detect_brute_force(db, ip, success=False) is None  # 1
        assert await svc.detect_brute_force(db, ip, success=False) is None  # 2
        alert = await svc.detect_brute_force(db, ip, success=False)  # 3 >= 3
        assert alert is not None
        assert alert.alert_type.value == "brute_force"
        assert alert.details["failed_attempts"] == 3

    async def test_an_account_alert_does_not_print_the_members_id(self):
        # The description is shown on the Security Alerts screen as written;
        # the member is named there from the alert's user_id.
        svc = _svc()
        svc.thresholds.failed_logins_per_hour = 100
        svc.thresholds.failed_logins_per_user = 2
        db = _db()
        member = "8c1e0b6a-3f4d-4b8e-9a2c-5d7e1f0a9b3c"
        assert (
            await svc.detect_brute_force(db, "192.0.2.1", member, success=False) is None
        )
        alert = await svc.detect_brute_force(db, "192.0.2.2", member, success=False)
        assert alert is not None
        assert alert.user_id == member
        assert alert.description == "One member's account keeps failing to sign in"


class TestTrackerCaps:
    """PR #2128 Codex follow-up: hot-path batch eviction and the
    _external_endpoints set, both missed by the first cap-enforcement fix
    (commit 3b6b65e4).
    """

    async def test_dict_tracker_eviction_is_batched_not_one_at_a_time(self):
        """Once a dict tracker hits the cap, eviction must drop it to the
        batch target (90% of the cap) in one pass, not back to exactly the
        cap. One-at-a-time eviction (the pre-fix behavior) would leave the
        tracker sitting at `_MAX_TRACKING_KEYS` after this call; this test
        fails against that code because `len(...) == _MAX_TRACKING_KEYS`
        there, not `<=` the batch target.
        """
        svc = _svc()
        svc._MAX_TRACKING_KEYS = 100
        for i in range(101):
            svc._login_attempts[f"ip-{i}"] = [(None, datetime.now(timezone.utc))]

        svc._enforce_key_caps()

        target = int(svc._MAX_TRACKING_KEYS * svc._EVICTION_TARGET_RATIO)
        assert len(svc._login_attempts) == target

    async def test_sustained_churn_stays_bounded_and_sort_is_amortized(self):
        """Simulates the hot path: one new address per call, well past the
        cap. The tracker must never exceed the cap, and — the actual
        performance claim — the expensive sort must not run on every single
        call once the tracker is saturated; it should run roughly once per
        eviction batch (cap - target), not once per addition.
        """
        svc = _svc()
        svc._MAX_TRACKING_KEYS = 100
        target = int(svc._MAX_TRACKING_KEYS * svc._EVICTION_TARGET_RATIO)
        batch_size = svc._MAX_TRACKING_KEYS - target  # headroom per eviction

        sort_calls = 0
        real_sorted = sorted

        def counting_sorted(*args, **kwargs):
            nonlocal sort_calls
            sort_calls += 1
            return real_sorted(*args, **kwargs)

        total_calls = 500
        with mock.patch("app.services.security_monitoring.sorted", counting_sorted):
            for i in range(total_calls):
                svc._login_attempts[f"ip-{i}"] = [(None, datetime.now(timezone.utc))]
                svc._enforce_key_caps()
                assert len(svc._login_attempts) <= svc._MAX_TRACKING_KEYS

        # Growth past the cap is (total_calls - cap); each eviction pass
        # buys `batch_size` headroom, so the sort should run roughly that
        # many times, not once per call (500). A generous upper bound keeps
        # this from being timing-flaky while still failing hard against the
        # pre-fix one-key-at-a-time behavior (which sorts on every call once
        # saturated -> ~400 sorts here).
        expected_max_sorts = ((total_calls - svc._MAX_TRACKING_KEYS) // batch_size) + 5
        assert sort_calls <= expected_max_sorts, (
            f"sorted() ran {sort_calls} times for {total_calls} additions past "
            f"the cap; expected at most {expected_max_sorts} (batched eviction)"
        )

    async def test_external_endpoints_capped_by_enforce_key_caps(self):
        """`_external_endpoints` is a set, grown by detect_data_exfiltration,
        and must be bounded by the same `_enforce_key_caps()` call that
        method already makes on entry — not left to the dead
        `_evict_stale_tracking_keys` sweep path that nothing on this growth
        path ever invokes.
        """
        svc = _svc()
        svc._MAX_EXTERNAL_ENDPOINTS = 50
        for i in range(51):
            svc._external_endpoints.add(f"https://evil-{i}.example.com")

        svc._enforce_key_caps()

        target = int(svc._MAX_EXTERNAL_ENDPOINTS * svc._EVICTION_TARGET_RATIO)
        assert len(svc._external_endpoints) == target

    async def test_detect_data_exfiltration_caps_external_endpoints_on_its_own_growth_path(
        self,
    ):
        """End-to-end: calling detect_data_exfiltration itself, repeatedly,
        with distinct external destinations must not grow the set past its
        cap -- this is the actual production growth path (export endpoints,
        security_middleware.py), not a direct call to the enforcement
        helper.
        """
        svc = _svc()
        svc._MAX_EXTERNAL_ENDPOINTS = 20
        db = _db()

        for i in range(40):
            await svc.detect_data_exfiltration(
                db=db,
                user_id="u1",
                data_size_bytes=1024,
                endpoint="/api/v1/some/export",
                destination=f"https://evil-{i}.example.com",
                ip_address="203.0.113.5",
            )

        assert len(svc._external_endpoints) <= svc._MAX_EXTERNAL_ENDPOINTS


class TestReadBeforeEvictOrdering:
    """PR #2128 round 3 (Codex): the round-2 fix (commit 3b6b65e4) added an
    unconditional ``self._enforce_key_caps()`` call to the TOP of
    detect_session_hijack / detect_data_exfiltration -- BEFORE either method
    read its own tracker's prior entries for this exact key. If that key
    happened to be the coldest (least-recently-active) one in an
    over-the-cap tracker, the batch eviction deleted its history first, and
    the read that followed silently found nothing: a genuine hijack looked
    like a first-ever observation, a genuine cumulative transfer looked like
    a lone new one, and no alert fired. detect_brute_force has always had
    the same shape (enforce_key_caps ran before the ip/user append+filter),
    just never flagged.

    Each test below fills the relevant tracker past its cap with the victim
    key as the single oldest entry, then drives the call through the real
    method (not the eviction helper directly) and asserts the alert that
    should fire still does. Each test fails against commit df7438e0 (no
    alert -- the read finds an empty/reset history) and passes after the
    read-before-evict reordering.
    """

    async def test_brute_force_threshold_survives_batch_eviction_of_the_attacker_ip(
        self,
    ):
        svc = _svc()
        svc._MAX_TRACKING_KEYS = 10
        svc.thresholds.failed_logins_per_hour = 3

        attacker_ip = "203.0.113.9"
        now = datetime.now(timezone.utc)
        # Two prior failed attempts, both within the last hour, the most
        # recent of which is still older than every filler IP below.
        svc._login_attempts[attacker_ip] = [
            (None, now - timedelta(minutes=5)),
            (None, now - timedelta(minutes=3)),
        ]

        for i in range(20):
            svc._login_attempts[f"filler-ip-{i}"] = [(None, now)]

        assert len(svc._login_attempts) > svc._MAX_TRACKING_KEYS

        # Third failed attempt for the attacker IP -- should reach the
        # threshold of 3 (2 prior + this one).
        alert = await svc.detect_brute_force(_db(), attacker_ip, success=False)

        assert alert is not None, (
            "brute-force alert was skipped -- the attacker IP's prior failed "
            "attempts were evicted before detect_brute_force could count them"
        )
        assert alert.alert_type.value == "brute_force"
        assert alert.details["failed_attempts"] == 3

    async def test_data_exfiltration_cumulative_alert_survives_batch_eviction(self):
        svc = _svc()
        svc._MAX_TRACKING_KEYS = 10
        svc.thresholds.large_data_export_mb = 10  # cumulative alert at > 50MB/24h

        victim_user = "victim-user"
        now = datetime.now(timezone.utc)
        mb = 1024 * 1024
        # 45MB already transferred, most recent entry older than every
        # filler user below, so this is the batch-eviction target.
        svc._data_transfers[victim_user] = [
            (15 * mb, now - timedelta(minutes=10)),
            (15 * mb, now - timedelta(minutes=7)),
            (15 * mb, now - timedelta(minutes=5)),
        ]

        for i in range(20):
            svc._data_transfers[f"filler-user-{i}"] = [(1, now)]

        assert len(svc._data_transfers) > svc._MAX_TRACKING_KEYS

        # 10MB more -- alone it's not > the 10MB single-transfer threshold,
        # but 45 + 10 = 55MB is > the 50MB cumulative threshold.
        alert = await svc.detect_data_exfiltration(
            db=_db(),
            user_id=victim_user,
            data_size_bytes=10 * mb,
            endpoint="/api/v1/some/export",
            ip_address="203.0.113.5",
        )

        assert alert is not None, (
            "cumulative data-exfiltration alert was skipped -- the victim "
            "user's transfer history was evicted before it could be summed"
        )
        assert alert.alert_type.value == "data_exfiltration"
        assert alert.details["total_24h_mb"] == pytest.approx(55.0)

    async def test_rate_limit_alert_survives_batch_eviction_of_the_victim_ip(self):
        """PR #2132 round 4 (Codex): _check_rate_limit has the identical
        read-after-evict shape as the three methods above, missed by the
        round-3 fix because it evicts via ``_evict_stale_tracking_keys()``
        (not a direct ``_enforce_key_caps()`` call) at the very top of the
        method, before it reads/appends to ``self._api_calls[ip]``. If this
        ip is the coldest key in an over-the-cap tracker, batch eviction
        deletes its prior calls first, the subsequent append+filter reads
        from a fresh empty list, and the request is undercounted as call #1
        -- no rate-limit alert, even though it is really call #3 against a
        threshold of 2.
        """
        svc = _svc()
        svc._MAX_TRACKING_KEYS = 10
        svc.thresholds.api_calls_per_minute = 2

        victim_ip = "203.0.113.9"
        now = datetime.now(timezone.utc)
        # Two prior calls within the last minute, both older than every
        # filler ip below, so this ip is the batch-eviction target.
        svc._api_calls[victim_ip] = [
            now - timedelta(seconds=30),
            now - timedelta(seconds=20),
        ]

        for i in range(20):
            svc._api_calls[f"filler-ip-{i}"] = [datetime.now(timezone.utc)]

        assert len(svc._api_calls) > svc._MAX_TRACKING_KEYS

        # Third call for the victim ip -- should exceed the threshold of 2
        # (2 prior + this one = 3 > 2).
        alert = await svc._check_rate_limit(_db(), victim_ip, "u1")

        assert alert is not None, (
            "rate-limit alert was skipped -- the victim ip's prior calls "
            "were evicted before _check_rate_limit could count them"
        )
        assert alert.alert_type.value == "rate_limit_exceeded"
        assert alert.details["calls_per_minute"] == 3
        assert alert.details["threshold"] == 2


class TestWriteAfterEvictOrdering:
    """PR #2132 round 5 (Codex): the round-4 fix (read the current key's
    tracker entry into a local variable BEFORE calling _enforce_key_caps())
    correctly protects THAT call's own decision, but nothing re-inserted the
    current key's entry into the tracker AFTER eviction ran.

    **Confirmed exploitable, in commit 95db016b, in exactly one of the four
    methods: detect_session_hijack.** Its read (the prior IP/timestamp) and
    its write (this call's new IP/timestamp) are two separate steps, with
    eviction running in between and the write gated behind "no alert fired
    this call" via an early `return alert`. So when the hijack alert fires
    correctly (using the pre-eviction local copy), the method returns before
    ever writing this call's own contribution -- and if this session's key
    was also the batch-eviction target, the tracker is left holding NO entry
    at all for it. The next call from the same hijacked session finds no
    baseline, is scored as a first-ever observation, and the alert stream
    for an ongoing hijack goes silent after its first (correctly fired)
    alert. `test_hijack_detection.py` holds the sign-in tracker to the same rule.

    **Not reproducible the same way in `_check_rate_limit`,
    `detect_brute_force`, or `detect_data_exfiltration`.** In 95db016b all
    three already write this call's filtered window back to the dict in the
    same statement block that reads/appends it -- *before* calling
    `_enforce_key_caps()` -- so by the time eviction runs, this call's own
    key already carries the freshest timestamp in the tracker and cannot be
    among the "oldest N" keys eviction selects; it always survives its own
    call's eviction pass. Traced and confirmed empirically (see PR
    description / commit message): the three tests below for these methods
    pass unmodified against 95db016b too. The fix still moves their writes
    to run after `_enforce_key_caps()`, matching the read-old/write-new
    shape applied everywhere else -- not because 95db016b is broken here,
    but so the invariant ("the tracker always ends a call holding a live
    entry for the calling key") holds by construction rather than by an
    incidental ordering property that a future refactor (e.g. adding an
    early return, exactly what happened to detect_session_hijack) could
    silently break again. These three tests are regression guards against
    that future break, not reproductions of a currently-live bug.
    """

    async def test_brute_force_second_attempt_after_batch_eviction_still_counts(
        self,
    ):
        svc = _svc()
        svc._MAX_TRACKING_KEYS = 10
        svc.thresholds.failed_logins_per_hour = 3

        attacker_ip = "203.0.113.9"
        now = datetime.now(timezone.utc)
        svc._login_attempts[attacker_ip] = [
            (None, now - timedelta(minutes=5)),
            (None, now - timedelta(minutes=3)),
        ]

        for i in range(20):
            svc._login_attempts[f"filler-ip-{i}"] = [(None, now)]

        assert len(svc._login_attempts) > svc._MAX_TRACKING_KEYS

        # Call 1 (3rd failed attempt): attacker_ip is the batch-eviction
        # target; the alert correctly fires at the threshold of 3.
        alert1 = await svc.detect_brute_force(_db(), attacker_ip, success=False)
        assert alert1 is not None
        assert alert1.details["failed_attempts"] == 3
        assert len(svc._login_attempts) <= svc._MAX_TRACKING_KEYS

        # Call 2 (4th failed attempt, same attacker): asserts the count keeps
        # accumulating rather than resetting. Passes against 95db016b too --
        # detect_brute_force already writes attacker_ip's filtered window
        # back to the dict in the same statement block that reads it,
        # *before* calling _enforce_key_caps(), so this call's own entry is
        # always the freshest in the tracker and cannot be evicted by its
        # own call's eviction pass. Kept as a regression guard: the fix below
        # moves the write to run after cap enforcement so this holds by
        # construction, not by that ordering coincidence.
        alert2 = await svc.detect_brute_force(_db(), attacker_ip, success=False)
        assert alert2 is not None, (
            "brute-force alert did not fire on the second call -- the "
            "tracker lost the attacker ip's history after the first call's "
            "alert fired"
        )
        assert alert2.details["failed_attempts"] == 4

    async def test_data_exfiltration_second_transfer_after_batch_eviction_still_sums(
        self,
    ):
        svc = _svc()
        svc._MAX_TRACKING_KEYS = 10
        svc.thresholds.large_data_export_mb = 10

        victim_user = "victim-user"
        now = datetime.now(timezone.utc)
        mb = 1024 * 1024
        svc._data_transfers[victim_user] = [
            (15 * mb, now - timedelta(minutes=10)),
            (15 * mb, now - timedelta(minutes=7)),
            (15 * mb, now - timedelta(minutes=5)),
        ]

        for i in range(20):
            svc._data_transfers[f"filler-user-{i}"] = [(1, now)]

        assert len(svc._data_transfers) > svc._MAX_TRACKING_KEYS

        # Call 1: victim_user is the batch-eviction target. 45MB prior +
        # 10MB this call = 55MB, correctly over the 50MB cumulative
        # threshold -- the alert fires.
        alert1 = await svc.detect_data_exfiltration(
            db=_db(),
            user_id=victim_user,
            data_size_bytes=10 * mb,
            endpoint="/api/v1/some/export",
            ip_address="203.0.113.5",
        )
        assert alert1 is not None
        assert alert1.details["total_24h_mb"] == pytest.approx(55.0)
        assert len(svc._data_transfers) <= svc._MAX_TRACKING_KEYS

        # Call 2: another 10MB transfer from the same user, asserting the
        # 24h total keeps accumulating rather than resetting. Passes against
        # 95db016b too -- detect_data_exfiltration already writes
        # victim_user's filtered window back to the dict in the same
        # statement block that reads it, *before* calling
        # _enforce_key_caps(), so this call's own entry is always the
        # freshest in the tracker and cannot be evicted by its own call's
        # eviction pass. Kept as a regression guard: the fix below moves the
        # write to run after cap enforcement so this holds by construction,
        # not by that ordering coincidence.
        alert2 = await svc.detect_data_exfiltration(
            db=_db(),
            user_id=victim_user,
            data_size_bytes=10 * mb,
            endpoint="/api/v1/some/export",
            ip_address="203.0.113.5",
        )
        assert alert2 is not None, (
            "cumulative data-exfiltration alert did not fire on the second "
            "call -- the tracker lost the victim user's transfer history "
            "after the first call's alert fired"
        )
        assert alert2.details["total_24h_mb"] == pytest.approx(65.0)
        assert alert2.details["transfer_count"] == 5

    async def test_rate_limit_second_call_after_batch_eviction_still_counts(self):
        svc = _svc()
        svc._MAX_TRACKING_KEYS = 10
        svc.thresholds.api_calls_per_minute = 2

        victim_ip = "203.0.113.9"
        now = datetime.now(timezone.utc)
        svc._api_calls[victim_ip] = [
            now - timedelta(seconds=30),
            now - timedelta(seconds=20),
        ]

        for i in range(20):
            svc._api_calls[f"filler-ip-{i}"] = [datetime.now(timezone.utc)]

        assert len(svc._api_calls) > svc._MAX_TRACKING_KEYS

        # Call 1 (3rd call): victim_ip is the batch-eviction target. The
        # alert correctly fires: 3 calls > the threshold of 2.
        alert1 = await svc._check_rate_limit(_db(), victim_ip, "u1")
        assert alert1 is not None
        assert alert1.details["calls_per_minute"] == 3
        assert len(svc._api_calls) <= svc._MAX_TRACKING_KEYS

        # Call 2 (4th call, same ip), asserting the count keeps accumulating
        # rather than resetting. Passes against 95db016b too --
        # _check_rate_limit already writes victim_ip's filtered window back
        # to the dict in the same statement block that reads it, *before*
        # calling _evict_stale_tracking_keys() -> _enforce_key_caps(), so
        # this call's own entry is always the freshest in the tracker and
        # cannot be evicted by its own call's eviction pass. Kept as a
        # regression guard: the fix below moves the write to run after
        # eviction so this holds by construction, not by that ordering
        # coincidence.
        alert2 = await svc._check_rate_limit(_db(), victim_ip, "u1")
        assert alert2 is not None, (
            "rate-limit alert did not fire on the second call -- the "
            "tracker lost the victim ip's call history after the first "
            "call's alert fired"
        )
        assert alert2.details["calls_per_minute"] == 4
        assert alert2.details["threshold"] == 2


@pytest.mark.integration
@pytest.mark.asyncio
class TestAddAlertSavepointIsolation:
    """PR #2133 round 2 (Codex): a failure persisting a `SecurityAlertRecord`
    inside `_add_alert` was caught by its own `except Exception`, but that
    catch did nothing to undo the failure's effect on the caller's shared
    `AsyncSession`. Once a real `flush()` fails against the database (not
    merely a Python-level exception -- the DBAPI transaction itself is left
    needing a rollback), SQLAlchemy refuses every further operation on that
    Session, including `commit()`, until it is rolled back. Every caller of
    `detect_brute_force` (`login`, `mfa_login` in app/api/v1/endpoints/
    auth.py) unconditionally commits shortly afterward to persist
    `failed_login_attempts`/lockout state -- so a transient alert-write
    failure, though caught right here, surfaced as an unhandled 500 on the
    caller's own later commit instead of the endpoint's intended 401, and
    lost every side effect (failed_login_attempts, suspicious-IP recording)
    the caller had already staged in the same request.

    Reproduced with a REAL constraint violation against the real test
    database (SecurityAlertRecord.description is NOT NULL; the in-memory
    SecurityAlert dataclass does not enforce that at construction, so it can
    carry None through to the flush) rather than a mocked flush() raising a
    plain exception -- a mock never touches the DBAPI transaction, so it
    could not reproduce the actual "session needs rollback" state this bug
    depends on.

    Fixed by wrapping the write in `db.begin_nested()` (a SAVEPOINT), the
    same pattern `AuditLogger.create_log_entry` (app/core/audit.py) already
    uses: a failure there rolls back only the savepoint, leaving the outer
    session/transaction perfectly usable.
    """

    async def test_alert_write_failure_does_not_poison_the_callers_commit(
        self, db_session
    ):
        from sqlalchemy import select

        from app.models.security_alert import SecurityAlertRecord
        from app.models.user import Organization

        svc = _svc()
        alert = SecurityAlert(
            id="alert-savepoint-test",
            alert_type=AlertType.BRUTE_FORCE,
            threat_level=ThreatLevel.HIGH,
            timestamp=datetime.now(timezone.utc),
            # NOT NULL at the DB level; the dataclass has no runtime check,
            # so this reaches flush() and fails there, same as any other
            # transient write failure would.
            description=None,  # type: ignore[arg-type]
            source_ip="203.0.113.9",
            user_id=None,
        )

        # _add_alert must swallow the failure -- it already did, that isn't
        # new -- but the caller's session must remain usable afterward.
        await svc._add_alert(db_session, alert)

        # Stand in for the caller's own subsequent write (e.g.
        # failed_login_attempts) and its own unconditional commit. Before the
        # fix, this raises sqlalchemy.exc.PendingRollbackError because the
        # failed flush above left the whole session -- not just the alert
        # write -- needing a rollback.
        db_session.add(
            Organization(
                name="Savepoint Test Org",
                organization_type="fire_department",
                slug="savepoint-test-org",
                timezone="UTC",
            )
        )
        await db_session.commit()

        # And the alert write really was rolled back, not partially applied.
        result = await db_session.execute(
            select(SecurityAlertRecord).where(SecurityAlertRecord.id == alert.id)
        )
        assert result.scalar_one_or_none() is None


class TestReportPrivilegeEscalation:
    """The convenience wrapper wired into the role/permission grant ceilings."""

    async def test_reports_and_commits_on_blocked_attempt(self):
        from app.services import security_monitoring

        db = _db()
        db.commit = AsyncMock()
        db.execute = AsyncMock(
            return_value=MagicMock(
                scalar_one_or_none=MagicMock(return_value=None),
                scalars=MagicMock(return_value=[]),
            )
        )
        await security_monitoring.report_privilege_escalation_attempt(
            db, "user-1", "role:abc", "1.2.3.4"
        )
        # The audit row is committed to survive the caller's 403 rollback.
        db.commit.assert_awaited()

    async def test_never_raises_when_monitoring_fails(self):
        from app.services import security_monitoring

        db = _db()
        db.commit = AsyncMock(side_effect=RuntimeError("boom"))
        # Security monitoring must never break the request it observes.
        await security_monitoring.report_privilege_escalation_attempt(
            db, "user-1", "role:abc", None
        )


def test_every_detection_limit_is_read_by_a_detector():
    """A limit nothing compares against reads as protection that is not there."""
    source = Path(security_monitoring.__file__).read_text(encoding="utf-8")
    unread = [
        field.name
        for field in fields(security_monitoring.AnomalyThresholds)
        if f".{field.name}" not in source
    ]
    assert unread == []


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))
