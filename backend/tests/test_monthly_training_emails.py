"""The monthly training emails, sent from the daily task.

Sent in the first week of the month for the month before; each email is
claimed in ``monthly_training_email_sends`` before it is sent, so a second run
sends nothing and a reported failure is retried the next day. The officer's
"back in compliance" list comes from last month's snapshot of who was out.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import insert, select

from app.services import monthly_training_emails as monthly
from app.services.monthly_training_report import Lapse, MemberMonth, MonthlyReport
from app.services.training_compliance import MemberCompliance, RequirementEvaluation

FIRST = date(2026, 12, 1)
AS_OF = date(2026, 11, 30)


class _Mailer:
    def __init__(self):
        self.sends: list[dict] = []
        self.fail_next = 0

    def factory(self, organization=None):
        mailer = self

        class _Service:
            async def send_email(self, to_emails, subject, html_body, **kwargs):
                if mailer.fail_next:
                    mailer.fail_next -= 1
                    return 0, len(to_emails)
                mailer.sends.append(
                    {
                        "to": list(to_emails),
                        "subject": subject,
                        "html": html_body,
                        "text": kwargs.get("text_body") or "",
                        "template_type": kwargs.get("template_type"),
                    }
                )
                return len(to_emails), 0

        return _Service()


@pytest.fixture
def mailer(monkeypatch):
    recorder = _Mailer()
    monkeypatch.setattr("app.services.email_service.EmailService", recorder.factory)
    return recorder


def _today(monkeypatch, day):
    monkeypatch.setattr(monthly, "org_today", lambda _org: day)


async def _department(db, *, monthly_emails=None):
    from app.models.compliance_config import ComplianceConfig
    from app.models.user import Organization

    org = Organization(
        id=str(uuid.uuid4()),
        name="Monthly Send Department",
        slug=f"msend-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    db.add(
        ComplianceConfig(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            monthly_emails=(
                monthly_emails
                if monthly_emails is not None
                else {
                    "member_summary": {"enabled": True},
                    "officer_report": {"enabled": True},
                    "chief_escalation": {"enabled": True},
                }
            ),
        )
    )
    await db.flush()
    return org


async def _user(db, org, first, last, *, prefs=None, positions=()):
    from app.models.user import Position, User, UserStatus, user_positions

    handle = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"u-{handle}",
        email=f"{handle}@msend.test",
        first_name=first,
        last_name=last,
        password_hash="x",
        status=UserStatus.ACTIVE,
        hire_date=date(2015, 1, 1),
        notification_preferences=prefs,
    )
    db.add(user)
    await db.flush()
    for slug in positions:
        position = (
            await db.execute(
                select(Position).where(
                    Position.organization_id == org.id, Position.slug == slug
                )
            )
        ).scalar_one_or_none()
        if position is None:
            position = Position(organization_id=org.id, name=slug, slug=slug)
            db.add(position)
            await db.flush()
        await db.execute(
            insert(user_positions).values(user_id=user.id, position_id=position.id)
        )
    await db.flush()
    return user


def _req(name="EMT certification", limit=30):
    return SimpleNamespace(id=str(uuid.uuid4()), name=name, escalate_after_days=limit)


def _month(member, *, standing="compliant", lapses=()):
    evaluations = [(lapse.requirement, lapse.evaluation) for lapse in lapses]
    return MemberMonth(
        graded=MemberCompliance(member, standing, None, tuple(evaluations)),
        lapses=tuple(lapses),
        expiring=(),
        hours_logged=0.0,
        sessions_logged=(),
    )


def _out(member, since=date(2026, 9, 1)):
    req = _req()
    return _month(
        member,
        standing="non_compliant",
        lapses=[Lapse(req, RequirementEvaluation(status="pending"), since, False)],
    )


def _stub_report(monkeypatch, *months_or_fn):
    """Replace the graded month; a callable is called with each run's org."""

    async def build(db, org, today, *, expiring_within_days, persist=True):
        months = months_or_fn
        if len(months_or_fn) == 1 and callable(months_or_fn[0]):
            months = months_or_fn[0]()
        return MonthlyReport(
            organization_id=str(org.id),
            period=f"{AS_OF.year:04d}-{AS_OF.month:02d}",
            as_of=AS_OF,
            next_as_of=date(2026, 12, 31),
            members=tuple(months),
        )

    monkeypatch.setattr(monthly, "build_monthly_report", build)


def _kinds(mailer):
    return sorted(s["template_type"] for s in mailer.sends)


@pytest.mark.integration
class TestTheSend:
    async def test_sends_each_enabled_kind_on_the_first(
        self, db_session, mailer, monkeypatch
    ):
        org = await _department(db_session)
        member = await _user(db_session, org, "Dana", "Reyes")
        officer = await _user(
            db_session, org, "Toni", "Officer", positions=["training_officer"]
        )
        chief = await _user(db_session, org, "Cal", "Chief", positions=["chief"])
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _out(member), _month(officer), _month(chief))

        sent = await monthly.send_monthly_training_emails(db_session, org)

        assert sent == 5  # three summaries, one officer report, one escalation
        by_kind = {}
        for send in mailer.sends:
            by_kind.setdefault(send["template_type"], []).append(send["to"][0])
        assert sorted(by_kind["monthly_training_summary"]) == sorted(
            [member.email, officer.email, chief.email]
        )
        assert by_kind["training_officer_monthly_report"] == [officer.email]
        assert by_kind["chief_training_escalation"] == [chief.email]

    async def test_second_run_sends_nothing(self, db_session, mailer, monkeypatch):
        org = await _department(db_session)
        member = await _user(db_session, org, "Dana", "Reyes")
        await _user(db_session, org, "Toni", "Officer", positions=["training_officer"])
        await _user(db_session, org, "Cal", "Chief", positions=["chief"])
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _out(member))

        first = await monthly.send_monthly_training_emails(db_session, org)
        _today(monkeypatch, FIRST + timedelta(days=1))
        second = await monthly.send_monthly_training_emails(db_session, org)

        assert first == 3
        assert second == 0
        assert len(mailer.sends) == 3

    async def test_one_email_per_kind_for_a_member_in_two_positions(
        self, db_session, mailer, monkeypatch
    ):
        org = await _department(
            db_session,
            monthly_emails={
                "member_summary": {"enabled": False},
                "officer_report": {
                    "enabled": True,
                    "positions": ["training_officer", "captain"],
                },
                "chief_escalation": {"enabled": False},
            },
        )
        both = await _user(
            db_session, org, "Bo", "Both", positions=["training_officer", "captain"]
        )
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _month(both))

        assert await monthly.send_monthly_training_emails(db_session, org) == 1
        assert [s["to"] for s in mailer.sends] == [[both.email]]

    async def test_opted_out_member_skipped_unless_required(
        self, db_session, mailer, monkeypatch
    ):
        org = await _department(
            db_session,
            monthly_emails={
                "member_summary": {"enabled": True},
                "officer_report": {"enabled": False},
                "chief_escalation": {"enabled": False},
            },
        )
        prefs = {"email_kinds": {"monthly_training_summary": False}}
        opted_out = await _user(db_session, org, "Opal", "Out", prefs=prefs)
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _month(opted_out))

        from app.services.email_policy import EmailKind, member_receives_email

        # The preference shape this test relies on really is an opt-out.
        assert not member_receives_email(
            prefs, EmailKind.MONTHLY_TRAINING_SUMMARY, frozenset()
        )
        assert await monthly.send_monthly_training_emails(db_session, org) == 0

        org.settings = {
            "email_policy": {"required_kinds": ["monthly_training_summary"]}
        }
        await db_session.flush()
        assert await monthly.send_monthly_training_emails(db_session, org) == 1
        assert [s["to"] for s in mailer.sends] == [[opted_out.email]]

    async def test_failed_send_is_retried_next_run(
        self, db_session, mailer, monkeypatch
    ):
        org = await _department(
            db_session,
            monthly_emails={
                "member_summary": {"enabled": True},
                "officer_report": {"enabled": False},
                "chief_escalation": {"enabled": False},
            },
        )
        member = await _user(db_session, org, "Dana", "Reyes")
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _month(member))
        mailer.fail_next = 1

        assert await monthly.send_monthly_training_emails(db_session, org) == 0
        _today(monkeypatch, FIRST + timedelta(days=1))
        assert await monthly.send_monthly_training_emails(db_session, org) == 1

        from app.models.compliance_config import MonthlyTrainingEmailSend

        rows = (
            (
                await db_session.execute(
                    select(MonthlyTrainingEmailSend).where(
                        MonthlyTrainingEmailSend.organization_id == org.id,
                        MonthlyTrainingEmailSend.kind == monthly.KIND_MEMBER,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert [(r.status, r.period, r.recipient_key) for r in rows] == [
            ("sent", "2026-11", str(member.id))
        ]
        assert rows[0].sent_at is not None

    async def test_nothing_after_the_seventh(self, db_session, mailer, monkeypatch):
        org = await _department(db_session)
        member = await _user(db_session, org, "Dana", "Reyes")
        _stub_report(monkeypatch, _month(member))
        _today(monkeypatch, date(2026, 12, 8))
        assert await monthly.send_monthly_training_emails(db_session, org) == 0
        _today(monkeypatch, date(2026, 12, 7))
        assert await monthly.send_monthly_training_emails(db_session, org) == 1
        assert len(mailer.sends) == 1

    async def test_disabled_kinds_send_nothing(self, db_session, mailer, monkeypatch):
        org = await _department(
            db_session,
            monthly_emails={
                "member_summary": {"enabled": False},
                "officer_report": {"enabled": False},
                "chief_escalation": {"enabled": False},
            },
        )
        member = await _user(db_session, org, "Dana", "Reyes", positions=["chief"])
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _out(member))
        assert await monthly.send_monthly_training_emails(db_session, org) == 0
        assert mailer.sends == []

    async def test_no_config_sends_nothing(self, db_session, mailer, monkeypatch):
        from app.models.user import Organization

        org = Organization(
            id=str(uuid.uuid4()),
            name="No Config",
            slug=f"nocfg-{uuid.uuid4().hex[:8]}",
            timezone="UTC",
        )
        db_session.add(org)
        await db_session.flush()
        _today(monkeypatch, FIRST)
        assert await monthly.send_monthly_training_emails(db_session, org) == 0

    async def test_no_chief_email_in_a_quiet_month(
        self, db_session, mailer, monkeypatch
    ):
        org = await _department(db_session)
        member = await _user(db_session, org, "Dana", "Reyes", positions=["chief"])
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _month(member))
        await monthly.send_monthly_training_emails(db_session, org)
        assert "chief_training_escalation" not in _kinds(mailer)

    async def test_officer_report_lists_back_in_compliance_next_month(
        self, db_session, mailer, monkeypatch
    ):
        org = await _department(
            db_session,
            monthly_emails={
                "member_summary": {"enabled": False},
                "officer_report": {"enabled": True},
                "chief_escalation": {"enabled": False},
            },
        )
        member = await _user(db_session, org, "Kim", "Back")
        await _user(db_session, org, "Toni", "Officer", positions=["training_officer"])
        state = {"out": True}

        def months():
            return [_out(member) if state["out"] else _month(member)]

        async def build(db, org_, today, *, expiring_within_days, persist=True):
            from app.services.monthly_training_report import period_for

            period, as_of, next_as_of = period_for(today)
            return MonthlyReport(
                str(org_.id), period, as_of, next_as_of, tuple(months())
            )

        monkeypatch.setattr(monthly, "build_monthly_report", build)

        _today(monkeypatch, FIRST)
        await monthly.send_monthly_training_emails(db_session, org)
        assert "Back in compliance since" not in mailer.sends[-1]["text"]

        state["out"] = False
        _today(monkeypatch, date(2027, 1, 1))
        await monthly.send_monthly_training_emails(db_session, org)
        assert "Back in compliance since November: Kim Back" in mailer.sends[-1]["text"]

        from app.models.compliance_config import MonthlyTrainingEmailSend

        snapshots = (
            (
                await db_session.execute(
                    select(MonthlyTrainingEmailSend)
                    .where(
                        MonthlyTrainingEmailSend.organization_id == org.id,
                        MonthlyTrainingEmailSend.kind == monthly.KIND_OFFICER_SNAPSHOT,
                    )
                    .order_by(MonthlyTrainingEmailSend.period)
                )
            )
            .scalars()
            .all()
        )
        assert [(s.period, s.recipient_key, s.summary) for s in snapshots] == [
            ("2026-11", "org", {"out_ids": [str(member.id)]}),
            ("2026-12", "org", {"out_ids": []}),
        ]

    async def test_end_to_end_with_the_shared_evaluator(
        self, db_session, mailer, monkeypatch
    ):
        from app.models.training import (
            RequirementFrequency,
            RequirementType,
            TrainingRecord,
            TrainingRequirement,
            TrainingStatus,
            TrainingType,
        )

        org = await _department(db_session)
        member = await _user(db_session, org, "Sam", "Ortiz")
        await _user(db_session, org, "Cal", "Chief", positions=["chief"])
        req = TrainingRequirement(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name="EMT Certification",
            requirement_type=RequirementType.CERTIFICATION,
            frequency=RequirementFrequency.ONE_TIME,
            training_type=TrainingType.CERTIFICATION,
            applies_to_all=True,
            active=True,
            escalate_after_days=30,
        )
        db_session.add(req)
        # Out from the day after, so 60 days by the end of the month.
        expired_on = AS_OF - timedelta(days=61)
        db_session.add(
            TrainingRecord(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=member.id,
                course_name="EMT",
                certification_number="EMT-1",
                training_type=TrainingType.CERTIFICATION,
                status=TrainingStatus.COMPLETED,
                completion_date=expired_on - timedelta(days=700),
                expiration_date=expired_on,
                hours_completed=0,
            )
        )
        await db_session.flush()
        _today(monkeypatch, FIRST)

        await monthly.send_monthly_training_emails(db_session, org)

        chief_sends = [
            s for s in mailer.sends if s["template_type"] == "chief_training_escalation"
        ]
        assert len(chief_sends) == 1
        text = chief_sends[0]["text"]
        assert "Past the limit" in text
        assert "Sam Ortiz: EMT Certification" in text
        assert "60 days" in text


@pytest.mark.unit
def test_the_task_is_registered_daily():
    from app.services.scheduled_tasks import (
        SCHEDULE,
        TASK_INTERVALS_SECONDS,
        TASK_RUNNERS,
        run_monthly_training_emails,
    )

    assert SCHEDULE["monthly_training_emails"]["frequency"] == "daily"
    assert SCHEDULE["monthly_training_emails"]["cron"] == "15 9 * * *"
    assert TASK_RUNNERS["monthly_training_emails"] is run_monthly_training_emails
    assert TASK_INTERVALS_SECONDS["monthly_training_emails"] == 86400


@pytest.mark.integration
class TestReviewFixes:
    async def test_lapse_clock_starts_while_every_email_is_off(
        self, db_session, mailer, monkeypatch
    ):
        # The spec starts a dateless lapse's clock at deployment, so a
        # department that turns the chief's email on in March sees the true
        # days out, not a clock started that month.
        from app.models.training import (
            DueDateType,
            RequirementFrequency,
            RequirementType,
            TrainingRequirement,
            TrainingUnmetSince,
        )

        org = await _department(
            db_session,
            monthly_emails={
                "member_summary": {"enabled": False},
                "officer_report": {"enabled": False},
                "chief_escalation": {"enabled": False},
            },
        )
        member = await _user(db_session, org, "Sam", "Ortiz")
        db_session.add(
            TrainingRequirement(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                name="Rolling Hours",
                requirement_type=RequirementType.HOURS,
                required_hours=400.0,
                frequency=RequirementFrequency.ANNUAL,
                due_date_type=DueDateType.ROLLING,
                rolling_period_months=12,
                applies_to_all=True,
                active=True,
            )
        )
        await db_session.flush()
        _today(monkeypatch, FIRST)

        assert await monthly.send_monthly_training_emails(db_session, org) == 0

        rows = (
            (
                await db_session.execute(
                    select(TrainingUnmetSince).where(
                        TrainingUnmetSince.organization_id == org.id
                    )
                )
            )
            .scalars()
            .all()
        )
        assert [(r.user_id, r.unmet_since) for r in rows] == [(member.id, AS_OF)]
        assert mailer.sends == []

    async def test_a_lost_race_leaves_other_departments_usable(
        self, db_session, mailer, monkeypatch
    ):
        from app.models.compliance_config import MonthlyTrainingEmailSend

        only_members = {
            "member_summary": {"enabled": True},
            "officer_report": {"enabled": False},
            "chief_escalation": {"enabled": False},
        }
        first = await _department(db_session, monthly_emails=only_members)
        second = await _department(db_session, monthly_emails=only_members)
        loser = await _user(db_session, first, "Lou", "Loser")
        winner = await _user(db_session, second, "Wyn", "Winner")
        # Another runner claimed the first department's email between this
        # run's check and its insert.
        db_session.add(
            MonthlyTrainingEmailSend(
                organization_id=first.id,
                kind=monthly.KIND_MEMBER,
                period="2026-11",
                recipient_key=str(loser.id),
            )
        )
        await db_session.flush()

        async def nothing_claimed(db, org_id, period):
            return set()

        monkeypatch.setattr(monthly, "_already_claimed", nothing_claimed)
        _today(monkeypatch, FIRST)
        months = {first.id: [_month(loser)], second.id: [_month(winner)]}

        async def build(db, org, today, *, expiring_within_days, persist=True):
            return MonthlyReport(
                str(org.id), "2026-11", AS_OF, date(2026, 12, 31), tuple(months[org.id])
            )

        monkeypatch.setattr(monthly, "build_monthly_report", build)

        assert await monthly.send_monthly_training_emails(db_session, first) == 0
        # Reading the second department after the first lost its race.
        assert await monthly.send_monthly_training_emails(db_session, second) == 1
        assert [s["to"] for s in mailer.sends] == [[winner.email]]


@pytest.fixture
def warnings_logged():
    from loguru import logger

    messages: list[str] = []
    sink_id = logger.add(lambda m: messages.append(str(m)), level="WARNING")
    try:
        yield messages
    finally:
        logger.remove(sink_id)


@pytest.mark.integration
class TestARecipientPositionNobodyHolds:
    """An officer report or escalation addressed to positions nobody holds
    reaches no one. That is a setting to fix, so it is said in the log rather
    than passing for a quiet month."""

    async def test_an_empty_position_is_logged_per_kind(
        self, db_session, mailer, monkeypatch, warnings_logged
    ):
        org = await _department(db_session)
        member = await _user(db_session, org, "Dana", "Reyes")
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _out(member))

        assert await monthly.send_monthly_training_emails(db_session, org) == 1

        officer = [m for m in warnings_logged if "officer_report" in m]
        chief = [m for m in warnings_logged if "chief_escalation" in m]
        assert len(officer) == 1
        assert len(chief) == 1
        assert "training_officer" in officer[0]
        assert org.id in officer[0]
        assert "chief" in chief[0]
        assert "no current holder" in officer[0]

    async def test_a_holder_without_an_email_counts_as_nobody(
        self, db_session, mailer, monkeypatch, warnings_logged
    ):
        org = await _department(db_session)
        member = await _user(db_session, org, "Dana", "Reyes")
        officer = await _user(
            db_session, org, "Toni", "Officer", positions=["training_officer"]
        )
        officer.email = ""
        await db_session.flush()
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _out(member))

        await monthly.send_monthly_training_emails(db_session, org)

        assert [m for m in warnings_logged if "officer_report" in m]

    async def test_no_warning_when_each_position_is_held(
        self, db_session, mailer, monkeypatch, warnings_logged
    ):
        org = await _department(db_session)
        member = await _user(db_session, org, "Dana", "Reyes")
        await _user(db_session, org, "Toni", "Officer", positions=["training_officer"])
        await _user(db_session, org, "Cal", "Chief", positions=["chief"])
        _today(monkeypatch, FIRST)
        _stub_report(monkeypatch, _out(member))

        await monthly.send_monthly_training_emails(db_session, org)

        assert not [m for m in warnings_logged if "no current holder" in m]


@pytest.mark.integration
class TestThePickerCanSeeAnEmptyPosition:
    """The settings screen marks a recipient position nobody would receive the
    email through, so the department learns it there and not from the log.
    The count is the one the send uses: current members with an email."""

    async def test_positions_carry_their_holder_count_and_offices(self, db_session):
        from app.models.user import UserStatus
        from app.services.compliance_config_service import ComplianceConfigService

        org = await _department(db_session)
        await _user(db_session, org, "Toni", "Officer", positions=["training_officer"])
        await _user(
            db_session, org, "Pat", "Second", positions=["training_officer", "captain"]
        )
        retired = await _user(db_session, org, "Cal", "Chief", positions=["fire_chief"])
        retired.status = UserStatus.DECEASED
        no_email = await _user(db_session, org, "Ann", "Nomail", positions=["captain"])
        no_email.email = ""
        await db_session.flush()

        out = await ComplianceConfigService(db_session).get_available_positions(org.id)
        by_slug = {p["slug"]: p for p in out}
        assert set(by_slug) == {"training_officer", "captain", "fire_chief"}
        assert by_slug["training_officer"]["holders"] == 2
        assert by_slug["captain"]["holders"] == 1
        assert by_slug["fire_chief"]["holders"] == 0
        assert by_slug["fire_chief"]["offices"] == ["chief"]
        assert by_slug["training_officer"]["offices"] == ["training_officer"]
        assert by_slug["captain"]["offices"] == []
        assert set(by_slug["captain"]) == {"id", "name", "slug", "holders", "offices"}
