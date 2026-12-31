"""
Compliance settings, certificate alerts and reports: the defects the full
application review of 2026-12-23 found in this area.
"""

import csv
import io
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import BackgroundTasks
from pydantic import ValidationError

from app.schemas.compliance_config import (
    AdminHoursRequirementItem,
    ComplianceConfigCreate,
    ComplianceConfigUpdate,
    ComplianceReportGenerate,
)
from app.schemas.training import TrainingRecordUpdate
from app.services import cert_alert_service as alerts
from app.services import email_templates_monthly_training as tpl
from app.services.cert_alert_service import CertAlertService, run_daily_cert_alerts
from app.services.monthly_training_report import MemberMonth, MonthlyReport
from app.services.training_compliance import MemberCompliance, RequirementEvaluation
from app.utils.csv_export import UTF8_BOM
from tests.clearance_support import _nobody_warned_today

__all__ = ["_nobody_warned_today"]

AS_OF = date(2026, 11, 30)


@pytest.mark.unit
class TestSettingsAcceptOnlyWhatIsRead:
    @pytest.mark.parametrize("schema", [ComplianceConfigCreate, ComplianceConfigUpdate])
    @pytest.mark.parametrize(
        "field", ["threshold_type", "auto_report_frequency"], ids=str
    )
    def test_an_unknown_choice_is_refused(self, schema, field):
        with pytest.raises(ValidationError, match="Input should be"):
            schema(**{field: "fortnightly"})

    def test_the_offered_choices_are_accepted(self):
        for frequency in ("none", "monthly", "quarterly", "yearly"):
            saved = ComplianceConfigUpdate(auto_report_frequency=frequency)
            assert saved.auto_report_frequency == frequency
        for threshold in ("percentage", "all_required"):
            saved = ComplianceConfigUpdate(threshold_type=threshold)
            assert saved.threshold_type == threshold

    def test_admin_hours_are_owed_per_year_or_per_quarter(self):
        with pytest.raises(ValidationError, match="Input should be"):
            AdminHoursRequirementItem(
                category_id="c1", required_hours=5, frequency="biannual"
            )

    @pytest.mark.parametrize("schema", [ComplianceConfigCreate, ComplianceConfigUpdate])
    def test_a_recipient_must_be_an_email_address(self, schema):
        with pytest.raises(ValidationError, match="valid email address"):
            schema(report_email_recipients=["chief@example.org", "the chief"])

    def test_an_extra_report_recipient_must_be_an_email_address(self):
        with pytest.raises(ValidationError, match="valid email address"):
            ComplianceReportGenerate(
                report_type="annual", year=2026, additional_recipients=["chief"]
            )


def _result(one=None, many=()):
    result = MagicMock()
    result.scalar_one_or_none.return_value = one
    result.scalars.return_value.all.return_value = list(many)
    return result


def _alert_org(config):
    return SimpleNamespace(
        id=str(uuid.uuid4()), settings={"cert_alert_config": config}, timezone="UTC"
    )


@pytest.fixture
def alert_run(monkeypatch):
    """Certificate alerts for one record, with mail and the bell recorded."""
    send_email = AsyncMock(return_value=(1, None))
    bell = AsyncMock()
    monkeypatch.setattr(alerts, "lock_organization_scope", AsyncMock())
    monkeypatch.setattr(
        alerts, "EmailService", lambda _org: SimpleNamespace(send_email=send_email)
    )
    monkeypatch.setattr(
        alerts, "wrap_email_body", lambda _org, _title, body, **_kwargs: body
    )
    template = SimpleNamespace(
        is_switched_off=AsyncMock(return_value=False),
        render_stored_or_default=AsyncMock(return_value=("Subject", "html", "text")),
    )
    monkeypatch.setattr(alerts, "EmailTemplateService", lambda _db: template)
    monkeypatch.setattr(
        "app.services.organization_service.OrganizationService.get_enabled_modules",
        AsyncMock(return_value=SimpleNamespace(enabled_modules=["training"])),
    )
    monkeypatch.setattr(CertAlertService, "_log_in_app_notification", bell)

    async def run(days_until, member_email, officer_emails):
        officers = [
            SimpleNamespace(id=f"o{i}", email=email, roles=[SimpleNamespace(slug=slug)])
            for i, (slug, email) in enumerate(officer_emails)
        ]
        monkeypatch.setattr(
            CertAlertService,
            "_get_officers_with_roles",
            AsyncMock(
                side_effect=lambda _org, slugs: [
                    o for o in officers if o.roles[0].slug in slugs
                ]
            ),
        )
        org = _alert_org({"enabled": True})
        today = datetime.now(timezone.utc).date()
        record = SimpleNamespace(
            id="rec-1",
            user_id="u1",
            course_name="CPR",
            certification_number=None,
            issuing_agency=None,
            expiration_date=today + timedelta(days=days_until),
            alert_90_sent_at=None,
            alert_60_sent_at=None,
            alert_30_sent_at=None,
            alert_7_sent_at=None,
            expiry_alert_in_app_tier=None,
            expiry_alert_email_attempts=0,
            escalation_sent_at=None,
            escalation_in_app_sent_at=None,
            escalation_email_attempts=0,
        )
        member = SimpleNamespace(
            id="u1",
            first_name="Jane",
            preferred_name=None,
            display_name="Jane Smith",
            email=member_email,
            personal_email=None,
            notification_preferences=None,
        )
        expiring, expired = ([record], []) if days_until >= 0 else ([], [record])
        db = MagicMock()
        db.commit = AsyncMock()
        scripted = [
            _result(one=org),
            _result(),
            _result(one=org),
            _result(many=expiring),
            *([_result(one=member), _result()] if expiring else []),
            *([_result(many=expired), _result(one=member)] if expired else []),
        ]
        db.execute = AsyncMock(side_effect=scripted)
        outcome = await CertAlertService(db).process_alerts(org.id)
        return SimpleNamespace(
            outcome=outcome, record=record, send_email=send_email, bell=bell
        )

    return run


@pytest.mark.unit
@pytest.mark.usefixtures("_nobody_warned_today")
class TestCertificateAlerts:
    async def test_one_day_ago_reads_in_the_singular(self, alert_run):
        ran = await alert_run(-1, None, [("training_officer", "to@example.org")])

        messages = [c.kwargs["message"] for c in ran.bell.await_args_list]
        assert messages
        assert all("(1 day ago)" in m for m in messages)
        assert "(1 day ago)" in ran.send_email.await_args.kwargs["text_body"]

    async def test_officers_are_emailed_when_the_member_gets_none(self, alert_run):
        ran = await alert_run(
            7,
            None,
            [
                ("training_officer", "to@example.org"),
                ("compliance_officer", "co@example.org"),
            ],
        )

        sent = ran.send_email.await_args.kwargs
        assert sent["to_emails"] == ["to@example.org"]
        assert sent["cc_emails"] == ["co@example.org"]
        assert ran.outcome["alerts_sent"] == 1

    async def test_an_early_reminder_with_no_member_address_emails_nobody(
        self, alert_run
    ):
        ran = await alert_run(90, None, [("training_officer", "to@example.org")])

        ran.send_email.assert_not_awaited()
        assert ran.record.alert_90_sent_at is not None

    @pytest.mark.parametrize("stored", [None, [], "on"])
    async def test_malformed_settings_do_not_stop_the_daily_run(
        self, stored, monkeypatch
    ):
        good = _alert_org({"enabled": True})
        db = MagicMock()
        db.execute = AsyncMock(return_value=_result(many=[_alert_org(stored), good]))
        ran = AsyncMock(return_value={"alerts_sent": 1})
        monkeypatch.setattr(CertAlertService, "process_alerts", ran)

        totals = await run_daily_cert_alerts(db)

        assert totals["orgs_processed"] == 1
        assert [str(c.args[0]) for c in ran.await_args_list] == [good.id]

    @pytest.mark.parametrize("stored", [None, [], "on"])
    async def test_malformed_settings_read_as_off(self, stored):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_result(one=_alert_org(stored)))

        assert not (await CertAlertService(db).get_alert_config("o")).get("enabled")


def _month(standing, *evaluations):
    member = SimpleNamespace(
        id=str(uuid.uuid4()), first_name="Dee", last_name="Out", preferred_name=None
    )
    return MemberMonth(
        graded=MemberCompliance(member, standing, None, tuple(evaluations)),
        lapses=(),
        expiring=(),
        hours_logged=0.0,
        sessions_logged=(),
    )


def _officer_report(*months):
    report = MonthlyReport(
        organization_id="org-1",
        period="2026-11",
        as_of=AS_OF,
        next_as_of=date(2026, 12, 31),
        members=tuple(months),
    )
    sections = tpl.officer_sections(report, frozenset())
    org = SimpleNamespace(id="org-1", name="Dept")
    return sections, tpl.render_officer_report(
        org, sections, report, "https://logbook.example.org"
    )


@pytest.mark.unit
class TestOfficerMonthlyReport:
    def _cert(self, expires):
        return (
            SimpleNamespace(id=str(uuid.uuid4()), name="CPR", escalate_after_days=None),
            RequirementEvaluation(status="completed", expiry_date=expires),
        )

    def test_a_member_already_out_is_still_listed_as_expiring(self):
        sections, rendered = _officer_report(
            _month("non_compliant", self._cert("2026-12-15"))
        )

        assert [e[2] for e in sections.expiring_before_next] == [date(2026, 12, 15)]
        assert "Expiring by December 31, 2026: 1" in rendered.text

    def test_a_certificate_on_its_last_day_is_listed(self):
        """Valid on the report's date, so no lapse is dated yet, and lapsed
        by the time the next report could mention it."""
        sections, _rendered = _officer_report(
            _month("compliant", self._cert(AS_OF.isoformat()))
        )

        assert [e[2] for e in sections.expiring_before_next] == [AS_OF]

    def test_an_at_risk_member_is_not_reported_as_in_compliance(self):
        _sections, rendered = _officer_report(_month("at_risk"), _month("compliant"))

        assert "Every graded member is in compliance." not in rendered.text
        line = "No member is out of compliance. 1 member is at risk."
        assert line in rendered.text
        assert line in rendered.body_html

    def test_everyone_in_compliance_says_so(self):
        _sections, rendered = _officer_report(_month("compliant"))

        assert "Every graded member is in compliance." in rendered.text


@pytest.mark.unit
class TestAnnualReport:
    async def test_the_csv_names_the_standing_and_the_former_members(self, monkeypatch):
        from app.api.v1.endpoints import compliance_officer as endpoint

        monkeypatch.setattr(
            endpoint.AnnualComplianceReportService,
            "generate_annual_report",
            AsyncMock(
                return_value={
                    "member_compliance": [
                        {"name": "A", "status": "at_risk", "former": False},
                        {"name": "B", "status": "not_applicable", "former": True},
                        {"name": "C", "status": "non_compliant"},
                        {"name": "D", "status": "compliant"},
                        {"name": "E", "status": "exempt"},
                    ]
                }
            ),
        )

        response = await endpoint.export_annual_report(
            endpoint.AnnualReportExportRequest(year=2026),
            db=MagicMock(),
            current_user=SimpleNamespace(organization_id="org-1"),
        )
        chunks = [chunk async for chunk in response.body_iterator]
        rows = list(csv.DictReader(io.StringIO("".join(chunks).removeprefix(UTF8_BOM))))

        assert [(r["Name"], r["Status"], r["Former Member"]) for r in rows] == [
            ("A", "At risk", "No"),
            ("B", "Not applicable", "Yes"),
            ("C", "Non-compliant", "No"),
            ("D", "Compliant", "No"),
            ("E", "Exempt", "No"),
        ]


async def _department(db_session):
    from app.models.user import Organization

    org = Organization(
        id=str(uuid.uuid4()),
        name="Review",
        slug=f"rv-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _person(db_session, org, status="active"):
    from app.models.user import User, UserStatus

    handle = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"{handle}@review.test",
        first_name="Dana",
        last_name="Reyes",
        password_hash="x",
        status=UserStatus(status),
    )
    db_session.add(user)
    await db_session.flush()
    return user


@pytest.mark.integration
class TestReportFiguresFromTheDatabase:
    async def test_instructors_are_people_with_a_current_qualification(
        self, db_session
    ):
        from app.models.training import InstructorQualification
        from app.services.compliance_officer_service import (
            AnnualComplianceReportService,
        )

        org = await _department(db_session)
        two_current = await _person(db_session, org)
        lapsed = await _person(db_session, org)
        left = await _person(db_session, org, status="deceased")
        today = date(2026, 6, 15)

        def qualification(user, expires, active=True):
            return InstructorQualification(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=user.id,
                qualification_type="instructor",
                expiration_date=expires,
                active=active,
            )

        db_session.add_all(
            [
                qualification(two_current, None),
                qualification(two_current, date(2026, 7, 1)),
                qualification(two_current, None, active=False),
                qualification(lapsed, date(2026, 6, 14)),
                qualification(left, None),
            ]
        )
        await db_session.flush()

        summary = await AnnualComplianceReportService(
            db_session
        )._get_instructor_summary(str(org.id), today)

        assert summary["active_instructors"] == 1
        assert summary["active_qualifications"] == 2
        assert summary["expiring_qualifications"] == 1

    async def test_contributed_hours_categories_add_up_to_the_total(self, db_session):
        from app.models.admin_hours import (
            AdminHoursCategory,
            AdminHoursEntry,
            AdminHoursEntryStatus,
        )
        from app.services.compliance_officer_service import ContributedHoursService

        org = await _department(db_session)
        members = [await _person(db_session, org) for _ in range(2)]
        categories = [
            AdminHoursCategory(
                id=str(uuid.uuid4()), organization_id=org.id, name=f"Category {n}"
            )
            for n in range(2)
        ]
        db_session.add_all(categories)
        await db_session.flush()
        start = datetime(2026, 3, 2, 12, tzinfo=timezone.utc)
        for member in members:
            for category in categories:
                db_session.add(
                    AdminHoursEntry(
                        id=str(uuid.uuid4()),
                        organization_id=org.id,
                        user_id=member.id,
                        category_id=category.id,
                        clock_in_at=start,
                        clock_out_at=start + timedelta(minutes=70),
                        # 1.17 h: a quarter-hour figure of 1.25 on its own,
                        # 2.25 for two pooled.
                        duration_minutes=70,
                        status=AdminHoursEntryStatus.APPROVED,
                    )
                )
        await db_session.flush()

        report = await ContributedHoursService(db_session).get_contributed_hours(
            str(org.id), 2026
        )

        assert [m["admin_hours"] for m in report["members"]] == [2.5, 2.5]
        assert [c["hours"] for c in report["admin_hours_by_category"]] == [2.5, 2.5]
        assert [c["entries"] for c in report["admin_hours_by_category"]] == [2, 2]
        assert report["total_admin_hours"] == 5.0


@pytest.mark.integration
class TestRemindersFollowACorrectedExpiry:
    """A record keeps one stamp per reminder. Correcting the expiry date left
    the old date's stamps in place, so the new date was never reminded about."""

    async def _correct(self, db_session, monkeypatch, **changes):
        from app.api.v1.endpoints import training as endpoints
        from app.models.training import TrainingRecord, TrainingStatus, TrainingType

        monkeypatch.setattr(endpoints, "log_audit_event", AsyncMock())
        org = await _department(db_session)
        member = await _person(db_session, org)
        officer = await _person(db_session, org)
        sent = datetime(2026, 1, 5, tzinfo=timezone.utc)
        record = TrainingRecord(
            organization_id=org.id,
            user_id=member.id,
            course_name="CPR",
            training_type=TrainingType.CERTIFICATION,
            status=TrainingStatus.COMPLETED,
            completion_date=date(2024, 1, 1),
            expiration_date=date(2026, 1, 1),
            hours_completed=4,
            alert_90_sent_at=sent,
            alert_60_sent_at=sent,
            alert_30_sent_at=sent,
            alert_7_sent_at=sent,
            escalation_sent_at=sent,
            escalation_in_app_sent_at=sent,
            escalation_email_attempts=4,
            expiry_alert_in_app_tier=7,
            expiry_alert_email_attempts=2,
        )
        db_session.add(record)
        await db_session.flush()

        await endpoints.update_record(
            uuid.UUID(record.id),
            TrainingRecordUpdate(**changes),
            BackgroundTasks(),
            None,
            db_session,
            SimpleNamespace(
                id=officer.id, organization_id=org.id, username=officer.username
            ),
        )
        await db_session.refresh(record)
        return [
            record.alert_90_sent_at,
            record.alert_60_sent_at,
            record.alert_30_sent_at,
            record.alert_7_sent_at,
            record.escalation_sent_at,
            record.escalation_in_app_sent_at,
            record.escalation_email_attempts or None,
            record.expiry_alert_in_app_tier,
            record.expiry_alert_email_attempts or None,
        ]

    async def test_a_new_date_starts_the_reminders_again(self, db_session, monkeypatch):
        stamps = await self._correct(
            db_session, monkeypatch, expiration_date=date(2028, 1, 1)
        )

        assert stamps == [None] * 9

    async def test_the_same_date_leaves_them_sent(self, db_session, monkeypatch):
        stamps = await self._correct(
            db_session,
            monkeypatch,
            expiration_date=date(2026, 1, 1),
            hours_completed=5,
        )

        assert None not in stamps
