"""Previewing a monthly training email from the settings screen.

A preview goes to the person asking and nobody else, is marked "[Preview]",
and leaves no trace in the send log or the lapse dates — a preview on the 3rd
must not stop the real email going out, nor date anyone's lapse.
"""

import uuid
from datetime import date, timedelta

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select

from app.api.dependencies import PermissionChecker
from app.api.v1.endpoints import compliance_config as endpoints
from app.schemas.compliance_config import MonthlyEmailPreviewRequest
from app.services import monthly_training_emails as monthly
from tests.test_monthly_training_emails import _department, _Mailer, _user

FIRST = date(2026, 12, 1)


@pytest.fixture
def mailer(monkeypatch):
    recorder = _Mailer()
    monkeypatch.setattr("app.services.email_service.EmailService", recorder.factory)
    monkeypatch.setattr(monthly, "org_today", lambda _org: FIRST)
    return recorder


async def _unmet_requirement(db, org, name="Annual Hours", **fields):
    from app.models.training import (
        DueDateType,
        RequirementFrequency,
        RequirementType,
        TrainingRequirement,
    )

    values = {
        "name": name,
        "requirement_type": RequirementType.HOURS,
        "required_hours": 400.0,
        "frequency": RequirementFrequency.ANNUAL,
        "due_date_type": DueDateType.ROLLING,
        "rolling_period_months": 12,
        "applies_to_all": True,
        "active": True,
    }
    values.update(fields)
    req = TrainingRequirement(id=str(uuid.uuid4()), organization_id=org.id, **values)
    db.add(req)
    await db.flush()
    return req


async def _count(db, model, org_id):
    return (
        await db.execute(
            select(func.count())
            .select_from(model)
            .where(model.organization_id == org_id)
        )
    ).scalar_one()


@pytest.mark.integration
class TestThePreview:
    async def test_member_summary_goes_to_the_caller_only(self, db_session, mailer):
        from app.models.compliance_config import MonthlyTrainingEmailSend
        from app.models.training import TrainingUnmetSince

        org = await _department(db_session)
        caller = await _user(db_session, org, "Ada", "Admin")
        await _user(db_session, org, "Dana", "Reyes")
        await _unmet_requirement(db_session, org)

        sent, detail = await monthly.send_preview(
            db_session, org, caller, monthly.KIND_MEMBER
        )

        assert sent is True
        assert caller.email in detail
        assert [s["to"] for s in mailer.sends] == [[caller.email]]
        assert mailer.sends[0]["subject"].startswith("[Preview] ")
        assert "Hi Ada" in mailer.sends[0]["text"]
        assert await _count(db_session, MonthlyTrainingEmailSend, org.id) == 0
        assert await _count(db_session, TrainingUnmetSince, org.id) == 0

    async def test_officer_report_is_sent_to_the_caller_whatever_their_position(
        self, db_session, mailer
    ):
        org = await _department(db_session)
        caller = await _user(db_session, org, "Ada", "Admin")
        await _user(db_session, org, "Toni", "Officer", positions=["training_officer"])

        sent, _detail = await monthly.send_preview(
            db_session, org, caller, monthly.KIND_OFFICER
        )

        assert sent is True
        assert [s["to"] for s in mailer.sends] == [[caller.email]]
        assert mailer.sends[0]["template_type"] == "training_officer_monthly_report"

    async def test_chief_preview_with_nothing_to_escalate_sends_nothing(
        self, db_session, mailer
    ):
        org = await _department(db_session)
        caller = await _user(db_session, org, "Ada", "Admin")

        sent, detail = await monthly.send_preview(
            db_session, org, caller, monthly.KIND_CHIEF
        )

        assert sent is False
        assert detail == "Nobody would be on this month's escalation."
        assert mailer.sends == []

    async def test_a_caller_with_no_email_is_told_so(self, db_session, mailer):
        org = await _department(db_session)
        caller = await _user(db_session, org, "Ada", "Admin")
        caller.email = ""  # NOT NULL in the table, but blank is storable

        sent, detail = await monthly.send_preview(
            db_session, org, caller, monthly.KIND_OFFICER
        )

        assert sent is False
        assert "email address" in detail
        assert mailer.sends == []

    async def test_a_failed_send_is_reported(self, db_session, mailer):
        org = await _department(db_session)
        caller = await _user(db_session, org, "Ada", "Admin")
        mailer.fail_next = 1

        sent, _detail = await monthly.send_preview(
            db_session, org, caller, monthly.KIND_OFFICER
        )

        assert sent is False

    async def test_preview_does_not_block_the_real_send(self, db_session, mailer):
        org = await _department(db_session)
        caller = await _user(db_session, org, "Ada", "Admin")
        await _unmet_requirement(db_session, org)
        await monthly.send_preview(db_session, org, caller, monthly.KIND_MEMBER)
        assert await monthly.send_monthly_training_emails(db_session, org) == 1
        assert len(mailer.sends) == 2
        # The real send does date the lapse the preview left alone.
        from app.models.training import TrainingUnmetSince

        assert await _count(db_session, TrainingUnmetSince, org.id) == 1


@pytest.mark.unit
class TestTheRoute:
    def test_unknown_kind_is_rejected(self):
        # FastAPI answers a body that fails its schema with 422.
        with pytest.raises(ValidationError):
            MonthlyEmailPreviewRequest(kind="everyone")
        assert MonthlyEmailPreviewRequest(kind="chief_escalation").kind == (
            "chief_escalation"
        )

    def test_only_settings_editors_may_preview(self):
        route = next(
            r
            for r in endpoints.router.routes
            if getattr(r, "path", "") == "/monthly-emails/preview"
            and "POST" in r.methods
        )
        checkers = [
            d.call
            for d in route.dependant.dependencies
            if isinstance(d.call, PermissionChecker)
        ]
        assert [c.required_permissions for c in checkers] == [
            ["settings.manage", "compliance.manage"]
        ]


def test_preview_period_matches_the_real_send():
    assert monthly.period_for(FIRST)[1] == FIRST - timedelta(days=1)


def _caller(*permissions):
    from types import SimpleNamespace

    return SimpleNamespace(
        id="user-1",
        username="admin",
        organization_id="org-1",
        positions=[SimpleNamespace(permissions=list(permissions))],
        rank=None,
    )


@pytest.mark.unit
class TestWhoMayPreviewTheNamedReports:
    """The officer report and chief's escalation name members and their
    compliance, which the compliance matrix shows only with training.manage.
    A settings editor without it may preview their own summary, not those
    (owner decision 2026-12-10)."""

    @pytest.mark.parametrize("kind", ["officer_report", "chief_escalation"])
    async def test_a_settings_editor_without_training_manage_is_refused(
        self, monkeypatch, kind
    ):
        from unittest.mock import AsyncMock

        from fastapi import HTTPException

        send = AsyncMock(return_value=(True, "sent"))
        monkeypatch.setattr(endpoints, "send_preview", send)
        with pytest.raises(HTTPException) as caught:
            await endpoints.preview_monthly_training_email(
                MonthlyEmailPreviewRequest(kind=kind),
                request=object(),
                db=AsyncMock(),
                current_user=_caller("settings.manage"),
            )
        assert caught.value.status_code == 403
        assert "training.manage" in caught.value.detail
        send.assert_not_awaited()

    @pytest.mark.parametrize(
        ("kind", "permissions"),
        [
            ("member_summary", ("settings.manage",)),
            ("officer_report", ("compliance.manage", "training.manage")),
            ("chief_escalation", ("settings.manage", "training.*")),
        ],
    )
    async def test_the_rest_reach_the_preview(self, monkeypatch, kind, permissions):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock

        send = AsyncMock(return_value=(True, "sent"))
        monkeypatch.setattr(endpoints, "send_preview", send)
        monkeypatch.setattr(endpoints, "log_audit_event", AsyncMock())
        monkeypatch.setattr(endpoints, "check_rate_limit", AsyncMock())
        org_service = MagicMock()
        org_service.get_organization = AsyncMock(return_value=SimpleNamespace(id="o"))
        monkeypatch.setattr(endpoints, "OrganizationService", lambda _db: org_service)

        response = await endpoints.preview_monthly_training_email(
            MonthlyEmailPreviewRequest(kind=kind),
            request=object(),
            db=AsyncMock(),
            current_user=_caller(*permissions),
        )
        assert response.sent is True
        send.assert_awaited_once()


@pytest.mark.unit
class TestThePreviewIsRateLimited:
    """Each preview sends an email; the settings screen's button must not be
    a way to mail the department's address at the caller as fast as they can
    click. Twenty an hour per member covers checking each kind after several
    rounds of changes, counted once wherever the member signs in from, so a
    second network does not bring a second twenty."""

    async def test_a_preview_spends_the_callers_own_allowance(self, monkeypatch):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock

        calls = []

        async def spy(request, **kwargs):
            calls.append((request, kwargs))

        monkeypatch.setattr(endpoints, "check_rate_limit", spy)
        monkeypatch.setattr(
            endpoints, "send_preview", AsyncMock(return_value=(True, "sent"))
        )
        monkeypatch.setattr(endpoints, "log_audit_event", AsyncMock())
        org_service = MagicMock()
        org_service.get_organization = AsyncMock(return_value=SimpleNamespace(id="o"))
        monkeypatch.setattr(endpoints, "OrganizationService", lambda _db: org_service)
        caller = _caller("settings.manage")
        request = object()

        await endpoints.preview_monthly_training_email(
            MonthlyEmailPreviewRequest(kind="member_summary"),
            request=request,
            db=AsyncMock(),
            current_user=caller,
        )

        assert calls == [
            (
                request,
                {
                    "max_requests": 20,
                    "window_seconds": 3600,
                    "lockout_seconds": 0,
                    "scope": "monthly_training_email_preview",
                    "account": str(caller.id),
                    "across_addresses": True,
                },
            )
        ]

    async def test_a_refused_preview_spends_nothing(self, monkeypatch):
        from unittest.mock import AsyncMock

        from fastapi import HTTPException

        spy = AsyncMock()
        monkeypatch.setattr(endpoints, "check_rate_limit", spy)
        with pytest.raises(HTTPException):
            await endpoints.preview_monthly_training_email(
                MonthlyEmailPreviewRequest(kind="officer_report"),
                request=object(),
                db=AsyncMock(),
                current_user=_caller("settings.manage"),
            )
        spy.assert_not_awaited()

    async def test_over_the_allowance_nothing_is_sent(self, monkeypatch):
        from unittest.mock import AsyncMock

        from fastapi import HTTPException

        async def limited(request, **kwargs):
            raise HTTPException(status_code=429, detail="Too many requests")

        send = AsyncMock(return_value=(True, "sent"))
        monkeypatch.setattr(endpoints, "check_rate_limit", limited)
        monkeypatch.setattr(endpoints, "send_preview", send)
        with pytest.raises(HTTPException) as caught:
            await endpoints.preview_monthly_training_email(
                MonthlyEmailPreviewRequest(kind="member_summary"),
                request=object(),
                db=AsyncMock(),
                current_user=_caller("settings.manage"),
            )
        assert caught.value.status_code == 429
        send.assert_not_awaited()
