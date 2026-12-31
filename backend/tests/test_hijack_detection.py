"""When one sign-in counts as shared, and how often that is reported.

Owner decision 2026-12-22: twenty requests after a VPN was switched on filed
twenty CRITICAL alerts. An incident is now one alert, a plain network switch is
only audited, and CRITICAL needs a different browser or both addresses staying
in use.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy import select, text

from app.models.audit import AuditLog
from app.models.security_alert import SecurityAlertRecord
from app.models.user import Session as UserSession
from app.services.security_monitoring import (
    ALERT_STORED_NEW,
    ALERT_STORED_REPEAT,
    AlertType,
    SecurityAlert,
    SecurityMonitoringService,
    ThreatLevel,
)
from app.services.sign_in_tracker import (
    MAX_ADDRESSES,
    REASON_BOTH_ADDRESSES_IN_USE,
    REASON_DIFFERENT_BROWSER,
    SignInTracker,
    network_key,
)
from app.utils.user_agent import classify_user_agent

IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
)
IPHONE_UPDATED = IPHONE.replace("18_0", "18_1").replace("18.0", "18.1")
WINDOWS = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
HOME = "2001:db8:1:1::10"
VPN = "192.0.2.10"
OTHER = "198.51.100.20"
START = datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)


def _at(seconds: float) -> datetime:
    return START + timedelta(seconds=seconds)


def _tracker() -> SignInTracker:
    tracker = SignInTracker(network_key(HOME), classify_user_agent(IPHONE), START)
    tracker.observe(HOME, IPHONE, START)
    return tracker


@pytest.mark.unit
class TestWhatCountsAsEvidence:
    def test_twenty_requests_after_one_switch_are_no_evidence(self):
        tracker = _tracker()
        seen = [tracker.observe(VPN, IPHONE, _at(1 + i * 0.02)) for i in range(20)]
        assert [o.suspect_ip for o in seen] == [None] * 20
        # Logged once, on arrival.
        assert [o.new_address for o in seen] == [True] + [False] * 19
        assert seen[0].previous_ip == HOME

    def test_vpn_on_then_off_is_no_evidence(self):
        tracker = _tracker()
        assert tracker.observe(VPN, IPHONE, _at(60)).suspect_ip is None
        assert tracker.observe(HOME, IPHONE, _at(120)).suspect_ip is None

    def test_a_different_browser_at_another_address_is_evidence_at_once(self):
        seen = _tracker().observe(OTHER, WINDOWS, _at(1))
        assert seen.suspect_ip == OTHER
        assert seen.established_ip == HOME
        assert seen.reasons == (REASON_DIFFERENT_BROWSER,)

    def test_a_different_browser_is_evidence_after_an_idle_gap(self):
        # The old check ignored any change after five quiet minutes.
        seen = _tracker().observe(OTHER, WINDOWS, _at(3600))
        assert seen.suspect_ip == OTHER

    def test_a_browser_update_is_not_a_different_browser(self):
        assert _tracker().observe(VPN, IPHONE_UPDATED, _at(1)).suspect_ip is None

    def test_a_different_browser_at_the_sign_in_address_is_not_evidence(self):
        # "Request desktop site" does this on the member's own phone.
        assert _tracker().observe(HOME, WINDOWS, _at(1)).suspect_ip is None

    def test_two_people_taking_turns_are_found_and_the_newcomer_is_named(self):
        tracker = _tracker()
        found = None
        for i in range(1, 7):
            ip = OTHER if i % 2 else HOME
            seen = tracker.observe(ip, IPHONE, _at(i * 20))
            found = found or (seen if seen.suspect_ip else None)
        assert found is not None
        assert found.suspect_ip == OTHER
        assert found.established_ip == HOME
        assert found.reasons == (REASON_BOTH_ADDRESSES_IN_USE,)

    def test_two_people_alternating_every_second_are_found(self):
        tracker = _tracker()
        seen = [
            tracker.observe(OTHER if i % 2 else HOME, IPHONE, _at(i))
            for i in range(1, 60)
        ]
        assert any(o.suspect_ip == OTHER for o in seen)

    def test_connections_straddling_a_switch_are_one_move(self):
        tracker = _tracker()
        # Sockets on the old path keep answering for a few seconds.
        for i in range(20):
            ip = HOME if i % 2 else VPN
            assert tracker.observe(ip, IPHONE, _at(60 + i * 0.4)).suspect_ip is None
        # And again on the way back, when both addresses are already known.
        for i in range(20):
            ip = VPN if i % 2 else HOME
            assert tracker.observe(ip, IPHONE, _at(200 + i * 0.4)).suspect_ip is None

    def test_a_slow_request_from_the_old_address_is_not_a_return(self):
        tracker = _tracker()
        tracker.observe(VPN, IPHONE, _at(30))
        late = tracker.observe(HOME, IPHONE, _at(5))
        assert late.suspect_ip is None
        assert tracker.current_network == network_key(VPN)
        assert tracker.returns == []

    def test_returns_spread_over_a_day_are_no_evidence(self):
        tracker = _tracker()
        for i in range(1, 20):
            ip = VPN if i % 2 else HOME
            assert tracker.observe(ip, IPHONE, _at(i * 1800)).suspect_ip is None

    def test_an_ipv6_address_changing_inside_its_network_is_not_a_move(self):
        seen = _tracker().observe("2001:db8:1:1:ffff::9", IPHONE, _at(5))
        assert not seen.new_address
        assert _tracker().observe("2001:db8:1:2::9", IPHONE, _at(5)).new_address

    def test_ipv4_written_as_ipv6_is_the_same_address(self):
        assert network_key("::ffff:192.0.2.10") == network_key("192.0.2.10")
        assert network_key("192.0.2.10") != network_key("192.0.2.11")
        assert network_key("unknown") == "unknown"

    def test_the_addresses_kept_are_bounded(self):
        tracker = _tracker()
        for i in range(MAX_ADDRESSES * 3):
            tracker.observe(f"203.0.113.{i}", IPHONE, _at(i * 60))
        assert len(tracker.addresses) == MAX_ADDRESSES


def _mock_db() -> MagicMock:
    found_nothing = MagicMock()
    found_nothing.scalar_one_or_none.return_value = None
    db = MagicMock()
    db.execute = AsyncMock(return_value=found_nothing)
    db.flush = AsyncMock()
    return db


async def _detect(svc, db, ip, *, ua=IPHONE, at=None, session_id="s1", user_id="u1"):
    return await svc.detect_session_hijack(
        db,
        session_id=session_id,
        current_ip=ip,
        user_agent=ua,
        user_id=user_id,
        sign_in_ip=HOME,
        sign_in_user_agent=IPHONE,
        observed_at=at or datetime.now(timezone.utc),
    )


@pytest.mark.unit
class TestDetectorState:
    @pytest.fixture(autouse=True)
    def _audit(self, monkeypatch):
        self.audit = AsyncMock()
        monkeypatch.setattr(
            "app.services.security_monitoring.log_audit_event", self.audit
        )

    async def test_the_browser_recorded_at_sign_in_is_what_is_compared(self):
        # Nothing in memory, as after a restart: the first request seen is the
        # thief's, and must not become the browser everyone else is judged by.
        alert = await _detect(
            SecurityMonitoringService(), _mock_db(), OTHER, ua=WINDOWS
        )
        assert alert is not None
        assert alert.threat_level == ThreatLevel.CRITICAL
        assert alert.source_ip == OTHER
        assert alert.details["previous_ip"] == HOME
        assert alert.details["sign_in_browser"] == "Safari on iOS (mobile)"
        assert alert.details["current_browser"] == "Chrome on Windows (desktop)"

    async def test_a_plain_switch_is_audited_once_and_not_alerted(self):
        svc, db = SecurityMonitoringService(), _mock_db()
        await _detect(svc, db, HOME, at=_at(0))
        for i in range(20):
            assert await _detect(svc, db, VPN, at=_at(1 + i)) is None
        assert self.audit.await_count == 1
        kwargs = self.audit.await_args.kwargs
        assert kwargs["event_type"] == "session_network_changed"
        assert kwargs["severity"] == "info"
        assert kwargs["event_data"]["previous_ip"] == HOME
        assert kwargs["event_data"]["current_ip"] == VPN

    async def test_other_devices_are_separate_sign_ins(self):
        svc, db = SecurityMonitoringService(), _mock_db()
        for i in range(30):
            for sid, ip in (("phone", HOME), ("tablet", VPN), ("laptop", OTHER)):
                assert await _detect(svc, db, ip, at=_at(i), session_id=sid) is None

    async def test_history_survives_the_eviction_its_own_call_triggers(self):
        svc, db = SecurityMonitoringService(), _mock_db()
        svc._MAX_TRACKING_KEYS = 10
        await _detect(svc, db, HOME, at=_at(0), session_id="victim")
        for i in range(20):
            svc._sign_ins[f"session:filler-{i}"] = SignInTracker(
                "x", classify_user_agent(IPHONE), _at(500)
            )
        await _detect(svc, db, VPN, at=_at(1), session_id="victim")
        tracker = svc._sign_ins["session:victim"]
        assert set(tracker.addresses) == {network_key(HOME), network_key(VPN)}
        assert len(svc._sign_ins) <= svc._MAX_TRACKING_KEYS

    async def test_parallel_requests_do_not_lose_each_others_addresses(self):
        svc, db = SecurityMonitoringService(), _mock_db()
        await _detect(svc, db, HOME, at=_at(0))

        async def slow(*_args, **_kwargs):
            await asyncio.sleep(0)

        self.audit.side_effect = slow
        await asyncio.gather(
            _detect(svc, db, VPN, at=_at(1)), _detect(svc, db, OTHER, at=_at(2))
        )
        assert len(svc._sign_ins["session:s1"].addresses) == 3


async def _member(db) -> SimpleNamespace:
    org_id, user_id, session_id = (str(uuid.uuid4()) for _ in range(3))
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Hijack FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"hijack-{org_id[:8]}"},
    )
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES "
            "(:id, :org, :un, 'Pat', 'Member', :em, 'x', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"m-{user_id[:8]}",
            "em": f"{user_id[:8]}@test.com",
        },
    )
    db.add(
        UserSession(
            id=session_id,
            user_id=user_id,
            token=uuid.uuid4().hex,
            ip_address=HOME,
            user_agent=IPHONE,
            expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
        )
    )
    await db.flush()
    return SimpleNamespace(id=user_id, organization_id=org_id, session_id=session_id)


async def _alerts(db, org_id) -> list[SecurityAlertRecord]:
    return list(
        (
            await db.execute(
                select(SecurityAlertRecord)
                .where(SecurityAlertRecord.organization_id == org_id)
                .order_by(SecurityAlertRecord.timestamp)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )


@pytest.mark.integration
class TestOneAlertPerIncident:
    async def test_repeats_are_counted_on_the_open_alert(self, db_session):
        member, svc = await _member(db_session), SecurityMonitoringService()

        async def hit(ip, **kw):
            return await _detect(
                svc,
                db_session,
                ip,
                session_id=member.session_id,
                user_id=member.id,
                **kw,
            )

        assert await hit(OTHER, ua=WINDOWS) is not None
        for _ in range(19):
            assert await hit(OTHER, ua=WINDOWS) is None

        (row,) = await _alerts(db_session, member.organization_id)
        assert row.details["occurrences"] == 20
        assert row.details["last_seen_at"]
        assert row.details["reasons"] == [REASON_DIFFERENT_BROWSER]
        audited = (
            (
                await db_session.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == "session_hijack_suspected",
                        AuditLog.user_id == member.id,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(audited) == 1

    async def test_a_second_address_and_a_second_member_are_not_hidden(
        self, db_session
    ):
        svc = SecurityMonitoringService()
        first, second = await _member(db_session), await _member(db_session)
        for member, ip in ((first, OTHER), (first, VPN), (second, OTHER)):
            assert (
                await _detect(
                    svc,
                    db_session,
                    ip,
                    ua=WINDOWS,
                    session_id=member.session_id,
                    user_id=member.id,
                )
                is not None
            )
        assert len(await _alerts(db_session, first.organization_id)) == 2
        assert len(await _alerts(db_session, second.organization_id)) == 1

    async def test_fresh_evidence_after_resolving_files_a_new_alert(self, db_session):
        member, svc = await _member(db_session), SecurityMonitoringService()
        kw = dict(session_id=member.session_id, user_id=member.id)
        await _detect(svc, db_session, OTHER, ua=WINDOWS, **kw)
        (row,) = await _alerts(db_session, member.organization_id)
        await svc.resolve_alert(row.id, member.organization_id, db_session, "chief")
        assert await _detect(svc, db_session, OTHER, ua=WINDOWS, **kw) is not None
        rows = await _alerts(db_session, member.organization_id)
        assert sorted(r.resolved for r in rows) == [False, True]

    async def test_a_resolved_alert_is_not_reopened_by_ordinary_requests(
        self, db_session
    ):
        member, svc = await _member(db_session), SecurityMonitoringService()
        kw = dict(session_id=member.session_id, user_id=member.id)
        for i in range(8):
            ip = OTHER if i % 2 else HOME
            await _detect(svc, db_session, ip, at=_at(i * 20), **kw)
        # An ordinary request from the suspect address counts on the alert.
        (row,) = await _alerts(db_session, member.organization_id)
        before = row.details["occurrences"]
        await _detect(svc, db_session, OTHER, at=_at(141), **kw)
        (row,) = await _alerts(db_session, member.organization_id)
        assert row.details["occurrences"] == before + 1

        await svc.resolve_alert(row.id, member.organization_id, db_session, "chief")
        for i in range(5):
            await _detect(svc, db_session, OTHER, at=_at(142 + i), **kw)
        assert len(await _alerts(db_session, member.organization_id)) == 1

    async def test_a_second_reason_is_added_to_the_open_alert(self, db_session):
        member, svc = await _member(db_session), SecurityMonitoringService()
        kw = dict(session_id=member.session_id, user_id=member.id)
        await _detect(svc, db_session, HOME, at=_at(0), **kw)
        for i in range(1, 8):
            ip = OTHER if i % 2 else HOME
            await _detect(svc, db_session, ip, at=_at(i * 20), **kw)
        again = await _detect(svc, db_session, OTHER, ua=WINDOWS, at=_at(141), **kw)
        assert again is not None
        (row,) = await _alerts(db_session, member.organization_id)
        assert set(row.details["reasons"]) == {
            REASON_BOTH_ADDRESSES_IN_USE,
            REASON_DIFFERENT_BROWSER,
        }
        assert "different browser" in row.description
        assert "same time" in row.description

    async def test_brute_force_repeats_share_one_alert_per_account(self, db_session):
        svc = SecurityMonitoringService()
        first, second = await _member(db_session), await _member(db_session)
        for member in (first, second):
            for i in range(12):
                await svc.detect_brute_force(
                    db_session,
                    f"203.0.113.{i}",
                    member.id,
                    organization_id=member.organization_id,
                )
        for member in (first, second):
            (row,) = await _alerts(db_session, member.organization_id)
            assert row.details["failed_attempts"] == 12
            assert row.details["occurrences"] == 7  # from the sixth: several addresses

    async def test_a_broken_chain_is_one_alert_that_shows_the_latest_errors(
        self, db_session
    ):
        svc = SecurityMonitoringService()
        member = await _member(db_session)
        bad = {"verified": False, "total_checked": 5, "errors": [{"log_id": 1}]}
        worse = {**bad, "errors": [{"log_id": 1}, {"log_id": 2}]}

        async def org(*_a):
            return member.organization_id

        svc._resolve_alert_organization = org  # type: ignore[method-assign]
        await svc.report_log_tampering(db_session, bad)
        await svc.report_log_tampering(db_session, worse)
        await svc.report_log_tampering(db_session, {**bad, "verified": True})
        (row,) = await _alerts(db_session, member.organization_id)
        assert len(row.details["errors"]) == 2
        assert row.details["occurrences"] == 2

    async def test_an_alert_without_a_key_is_never_merged(self, db_session):
        svc = SecurityMonitoringService()

        def alert(key):
            return SecurityAlert(
                id=uuid.uuid4().hex,
                alert_type=AlertType.ANOMALY_DETECTED,
                threat_level=ThreatLevel.LOW,
                timestamp=datetime.now(timezone.utc),
                description="x",
                incident_key=key,
            )

        assert await svc._add_alert(db_session, alert(None)) == ALERT_STORED_NEW
        assert await svc._add_alert(db_session, alert(None)) == ALERT_STORED_NEW
        assert await svc._add_alert(db_session, alert("k1")) == ALERT_STORED_NEW
        assert await svc._add_alert(db_session, alert("k1")) == ALERT_STORED_REPEAT


@pytest.mark.integration
class TestStatusReadsRaiseNothing:
    async def test_status_reports_a_broken_chain_without_an_alert(
        self, db_session, monkeypatch
    ):
        broken = {"verified": False, "total_checked": 3, "errors": [{"log_id": 1}]}
        verify = AsyncMock(return_value=broken)
        monkeypatch.setattr(
            "app.services.security_monitoring.verify_audit_log_integrity", verify
        )
        member, svc = await _member(db_session), SecurityMonitoringService()
        svc._add_alert = AsyncMock()  # type: ignore[method-assign]
        status = await svc.get_security_status(db_session, member.organization_id)
        assert status["status"] == "alert"
        assert status["log_integrity"]["verified"] is False
        svc._add_alert.assert_not_awaited()

    async def test_the_window_starts_at_the_newest_rows(self, db_session):
        from app.core.audit import log_audit_event, recent_window_start

        for i in range(5):
            await log_audit_event(
                db=db_session,
                event_type=f"window-{i}",
                event_category="security",
                severity="info",
                event_data={},
            )
        await db_session.flush()
        ids = list(
            (await db_session.execute(select(AuditLog.id).order_by(AuditLog.id.desc())))
            .scalars()
            .all()
        )
        assert await recent_window_start(db_session, 2) == ids[1]
        # Everything fits: no bound, so the start of the chain is checked too.
        assert await recent_window_start(db_session, len(ids)) is None
        assert await recent_window_start(db_session, len(ids) + 10) is None


@pytest.mark.integration
class TestSignInIdentity:
    async def test_a_token_names_its_session_row(self, db_session):
        from app.core.security import create_access_token, hash_data_sha256
        from app.services.auth_service import AuthService

        member = await _member(db_session)
        row = await db_session.get(UserSession, member.session_id)
        token = create_access_token({"sub": member.id, "username": "m"})
        row.token = hash_data_sha256(token)
        row.last_activity = row.created_at = datetime.now(timezone.utc)
        await db_session.flush()
        service = AuthService(db_session)
        assert await service.get_user_from_token("not-a-token") is None
        assert service.sign_in is None
        assert await service.get_user_from_token(token) is not None
        # Signed in with a password, not through a provider or at a station.
        assert service.sign_in == (member.session_id, HOME, IPHONE, None, None)
