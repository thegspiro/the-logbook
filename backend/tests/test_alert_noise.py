"""Which mistakes are only logged, and who is told about a critical alert.

Owner decision 2026-12-22: a mistyped password and one refused permission
change raise no alert, a pattern of either does, and a CRITICAL alert is
emailed at once rather than left for the weekly report.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy import select, text

from app.models.audit import AuditLog
from app.models.notification import NotificationLog
from app.models.security_alert import SecurityAlertRecord, ThreatLevel
from app.models.user import Organization
from app.services import critical_alert_notices as notices
from app.services import security_monitoring as monitoring
from app.services.email_service import EmailService
from app.services.security_monitoring import (
    SecurityMonitoringService,
    report_privilege_escalation_attempt,
)

STATION = "192.0.2.10"


@pytest.fixture
def monitor(monkeypatch):
    """A monitor whose alerts are collected, not stored."""
    monkeypatch.setattr(monitoring, "log_audit_event", AsyncMock())
    service = SecurityMonitoringService()
    service.filed = []

    async def add(_db, alert):
        repeat = alert.incident_key in {a.incident_key for a in service.filed}
        service.filed.append(alert)
        return monitoring.ALERT_STORED_REPEAT if repeat else monitoring.ALERT_STORED_NEW

    service._add_alert = add
    return service


def _db(signed_in=()):
    return SimpleNamespace(
        execute=AsyncMock(return_value=MagicMock(all=lambda: list(signed_in)))
    )


async def _fail(monitor, times, *, ip=STATION, user=None, db=None):
    for _ in range(times):
        await monitor.detect_brute_force(db or _db(), ip, user, success=False)


@pytest.mark.unit
class TestWrongPasswords:
    async def test_a_member_locked_out_by_typing_mistakes_is_no_alert(self, monitor):
        await _fail(monitor, 5, user="ana")
        await monitor.detect_brute_force(_db(), STATION, "ana", success=True)
        await _fail(monitor, 5, user="ana")
        assert monitor.filed == []

    async def test_a_station_of_members_who_each_mistype_is_no_alert(self, monitor):
        for i in range(15):
            await _fail(monitor, 1, user=f"m{i}")
            await monitor.detect_brute_force(_db(), STATION, f"m{i}", success=True)
        assert monitor.filed == []

    async def test_carrying_on_through_the_lockouts_is_one_incident(self, monitor):
        await _fail(monitor, 14, user="ana")
        assert monitor.filed == []
        await _fail(monitor, 5, user="ana")
        assert len({a.incident_key for a in monitor.filed}) == 1
        assert monitor.filed[0].user_id == "ana"
        assert monitoring.log_audit_event.await_count == 1

    async def test_one_address_trying_several_accounts_is_found_early(self, monitor):
        for i in range(4):
            await _fail(monitor, 1, user=f"m{i}")
        assert monitor.filed == []
        for i in range(4, 9):
            await _fail(monitor, 1, user=f"m{i}")
        # One incident however many members it reaches, and it names none.
        assert len({a.incident_key for a in monitor.filed}) == 1
        assert {a.user_id for a in monitor.filed} == {None}
        assert monitor.filed[-1].details["accounts_tried"] == 9

    async def test_members_who_then_got_in_through_another_worker_do_not_count(
        self, monitor
    ):
        later = datetime.now(timezone.utc) + timedelta(seconds=5)
        db = _db([(f"m{i}", later) for i in range(5)])
        for i in range(5):
            await _fail(monitor, 1, user=f"m{i}", db=db)
        assert monitor.filed == []

    async def test_signing_in_does_not_reset_guesses_at_other_accounts(self, monitor):
        for i in range(4):
            await _fail(monitor, 1, user=f"m{i}")
        await monitor.detect_brute_force(_db(), STATION, "attacker", success=True)
        await _fail(monitor, 1, user="m4")
        assert len(monitor.filed) == 1

    async def test_guessing_names_that_do_not_exist_is_found(self, monitor):
        await _fail(monitor, 19)
        assert monitor.filed == []
        await _fail(monitor, 1)
        assert monitor.filed[0].details["unknown_names_tried"] == 20

    async def test_one_account_tried_from_several_addresses_is_found(self, monitor):
        for i in range(3):
            await _fail(monitor, 2, ip=f"198.51.100.{i}", user="ana")
        assert [a.details["addresses_used"] for a in monitor.filed] == [3]

    async def test_wrong_codes_after_a_right_password_alert_sooner(self, monitor):
        for _ in range(7):
            await monitor.detect_brute_force(_db(), STATION, "ana", second_factor=True)
        assert monitor.filed == []
        await monitor.detect_brute_force(_db(), STATION, "ana", second_factor=True)
        assert monitor.filed[0].details["wrong_two_factor_codes"] == 8

    async def test_an_open_address_alert_does_not_hide_a_targeted_member(self, monitor):
        await _fail(monitor, 20)
        await _fail(monitor, 15, user="ana")
        assert {a.user_id for a in monitor.filed} == {None, "ana"}


@pytest.fixture
async def department(db_session):
    org_id, member_id, manager_id = (str(uuid.uuid4()) for _ in range(3))
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Alerts FD', 'fire_department', :slug, 'America/New_York')"
        ),
        {"id": org_id, "slug": f"alerts-{org_id[:8]}"},
    )
    for uid, name in ((member_id, "member"), (manager_id, "manager")):
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES (:id, :org, :name, "
                "'Test', 'Member', :email, 'x', 'active')"
            ),
            {
                "id": uid,
                "org": org_id,
                "name": f"{name}-{uid[:8]}",
                "email": f"{name}-{uid[:8]}@example.com",
            },
        )
    position = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, 'IT Manager', 'it_manager', '[]')"
        ),
        {"id": position, "org": org_id},
    )
    await db_session.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": manager_id, "p": position},
    )
    await db_session.flush()
    return SimpleNamespace(
        org=await db_session.get(Organization, org_id),
        id=org_id,
        member=member_id,
        manager=manager_id,
    )


async def _alerts(db, department):
    rows = await db.execute(
        select(SecurityAlertRecord)
        .where(SecurityAlertRecord.organization_id == department.id)
        .order_by(SecurityAlertRecord.timestamp)
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars())


@pytest.mark.integration
class TestRefusedPermissionChanges:
    async def _refuse(self, db, department, *targets):
        for target in targets:
            await report_privilege_escalation_attempt(
                db, department.member, target, STATION
            )

    async def test_one_refusal_is_audited_and_raises_nothing(
        self, db_session, department
    ):
        await self._refuse(db_session, department, "rank:chief")
        rows = (
            await db_session.execute(
                select(AuditLog).where(AuditLog.user_id == department.member)
            )
        ).scalars()
        assert [(r.event_type, r.event_data["target_resource"]) for r in rows] == [
            ("privilege_escalation_attempt", "rank:chief")
        ]
        assert await _alerts(db_session, department) == []

    async def test_trying_three_different_things_is_one_critical_alert(
        self, db_session, department
    ):
        await self._refuse(db_session, department, "role:a", "role:b", "role:c")
        await self._refuse(db_session, department, "role:d")
        (alert,) = await _alerts(db_session, department)
        assert alert.threat_level == ThreatLevel.CRITICAL
        assert alert.details["occurrences"] == 2
        assert alert.details["refused_changes"] == [
            "role:a",
            "role:b",
            "role:c",
            "role:d",
        ]

    async def test_the_same_refusal_alerts_at_the_fifth_try(
        self, db_session, department
    ):
        await self._refuse(db_session, department, *["role:a"] * 4)
        assert await _alerts(db_session, department) == []
        await self._refuse(db_session, department, "role:a")
        assert len(await _alerts(db_session, department)) == 1

    async def test_a_resolved_alert_is_not_reopened_by_one_mistake(
        self, db_session, department
    ):
        await self._refuse(db_session, department, "role:a", "role:b", "role:c")
        (alert,) = await _alerts(db_session, department)
        alert.resolved = True
        alert.resolved_at = datetime.now(timezone.utc) + timedelta(seconds=2)
        await db_session.flush()
        await self._refuse(db_session, department, "role:d")
        assert len(await _alerts(db_session, department)) == 1


@pytest.mark.integration
class TestCriticalAlertNotices:
    @pytest.fixture
    def mail(self, monkeypatch):
        send = AsyncMock(return_value=(1, 0))
        monkeypatch.setattr(EmailService, "send_email", send)
        return send

    async def _raise(self, db, department, **overrides):
        values = {
            "alert_type": "session_hijack",
            "threat_level": "critical",
            "timestamp": datetime.now(timezone.utc),
            "description": "Someone else may be using this member's sign-in",
            "source_ip": "198.51.100.20",
            "user_id": department.member,
            "organization_id": department.id,
            "details": {"incident_key": uuid.uuid4().hex, "occurrences": 1},
        }
        values.update(overrides)
        db.add(SecurityAlertRecord(id=str(uuid.uuid4()), **values))
        await db.flush()

    async def test_the_it_manager_is_told_once_by_email_and_bell(
        self, db_session, department, mail
    ):
        await self._raise(db_session, department)
        assert await notices.send_critical_alert_notices(db_session, department.org)
        assert not await notices.send_critical_alert_notices(
            db_session,
            department.org,
            now=datetime.now(timezone.utc) + timedelta(hours=2),
        )

        mail.assert_awaited_once()
        sent = mail.await_args.kwargs
        assert sent["to_emails"][0].startswith("manager-")
        assert "Someone else may be using a member" in sent["text_body"]
        # Email leaves the installation: no address and no member in it.
        assert "198.51.100.20" not in sent["html_body"] + sent["text_body"]
        bells = (
            await db_session.execute(
                select(NotificationLog.recipient_id).where(
                    NotificationLog.organization_id == department.id,
                    NotificationLog.category == notices.NOTICE_CATEGORY,
                )
            )
        ).scalars()
        assert list(bells) == [department.manager]

    @pytest.mark.parametrize(
        "overrides",
        [
            {"threat_level": "high"},
            {"acknowledged": True},
            {"resolved": True},
            # Filed before incidents were grouped.
            {"details": {}},
        ],
    )
    async def test_what_is_not_emailed(self, db_session, department, mail, overrides):
        await self._raise(db_session, department, **overrides)
        assert (
            await notices.send_critical_alert_notices(db_session, department.org) == 0
        )
        mail.assert_not_awaited()

    async def test_a_burst_is_one_message_now_and_one_after_the_gap(
        self, db_session, department, mail
    ):
        now = datetime.now(timezone.utc)
        await self._raise(db_session, department)
        await notices.send_critical_alert_notices(db_session, department.org, now=now)
        await self._raise(db_session, department)
        await self._raise(db_session, department)
        soon = now + timedelta(minutes=5)
        assert not await notices.send_critical_alert_notices(
            db_session, department.org, now=soon
        )
        later = now + timedelta(minutes=16)
        assert (
            await notices.send_critical_alert_notices(
                db_session, department.org, now=later
            )
            == 2
        )
        assert mail.await_count == 2
        assert mail.await_args.kwargs["subject"] == "2 critical security alerts"

    async def test_a_failed_send_is_retried_with_growing_gaps_then_given_up(
        self, db_session, department, mail
    ):
        mail.return_value = (0, 1)
        now = datetime.now(timezone.utc)
        await self._raise(db_session, department)
        for minute in range(0, 12 * 60):
            await notices.send_critical_alert_notices(
                db_session, department.org, now=now + timedelta(minutes=minute)
            )
        assert mail.await_count == notices.MAX_ATTEMPTS
        (alert,) = await _alerts(db_session, department)
        assert notices.NOTIFIED_AT not in alert.details
        bells = await db_session.execute(
            select(NotificationLog.id).where(
                NotificationLog.organization_id == department.id
            )
        )
        assert len(bells.all()) == 1

    async def test_stamping_keeps_a_count_made_while_the_email_was_going_out(
        self, db_session, department, mail
    ):
        await self._raise(db_session, department)

        async def count_meanwhile(*_args, **_kwargs):
            await db_session.execute(
                text(
                    "UPDATE security_alerts SET details = "
                    "JSON_SET(details, '$.occurrences', 7) WHERE organization_id = :o"
                ),
                {"o": department.id},
            )
            return 1, 0

        mail.side_effect = count_meanwhile
        await notices.send_critical_alert_notices(db_session, department.org)
        (alert,) = await _alerts(db_session, department)
        assert alert.details["occurrences"] == 7
        assert alert.details[notices.NOTIFIED_AT]
