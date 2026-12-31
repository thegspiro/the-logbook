"""The due rules of 2026-12-22 against stored records: the roster, missing
birthdays, the Chief's list, and the reminder of visits without an answer."""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from dateutil.relativedelta import relativedelta
from fastapi import HTTPException
from fastapi.exceptions import RequestValidationError
from sqlalchemy import func, select, text

from app.api.v1.endpoints import medical_screening as endpoints
from app.models.audit import AuditLog
from app.models.medical_screening import (
    ScreeningAwaitingReminderSend,
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.models.user import Organization, User
from app.schemas.medical_screening import (
    ScreeningBirthdaySet,
    ScreeningLongGapDecision,
    ScreeningRequirementCreate,
    ScreeningRequirementUpdate,
)
from app.services.medical_screening_service import MedicalScreeningService
from app.services.screening_awaiting_reminders import send_awaiting_reminders

pytestmark = pytest.mark.integration


def _uid() -> str:
    return str(uuid.uuid4())


def _today() -> date:
    # The test departments keep UTC; read as each test runs (pitfall #40).
    return datetime.now(timezone.utc).date()


async def _org(db) -> str:
    org_id = _uid()
    settings = {"modules": {"medical_screening": True, "_user_configured": True}}
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"dr-{org_id[:8]}", "settings": json.dumps(settings)},
    )
    return org_id


async def _member(db, org_id, first="Jordan", permissions=None, born=None) -> User:
    member = User(
        id=_uid(),
        organization_id=org_id,
        username=f"m-{_uid()[:8]}",
        first_name=first,
        last_name="Avery",
        email=f"{_uid()[:8]}@test.com",
        password_hash="x",
        status="active",
        date_of_birth=born,
    )
    db.add(member)
    await db.flush()
    if permissions:
        position_id = _uid()
        await db.execute(
            text(
                "INSERT INTO positions (id, organization_id, name, slug, permissions) "
                "VALUES (:id, :org, :slug, :slug, :permissions)"
            ),
            {
                "id": position_id,
                "org": org_id,
                "slug": f"p-{position_id[:8]}",
                "permissions": json.dumps(permissions),
            },
        )
        await db.execute(
            text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
            {"u": member.id, "p": position_id},
        )
    return member


async def _applicant(db, org_id) -> str:
    applicant_id = _uid()
    await db.execute(
        text(
            "INSERT INTO prospective_members (id, organization_id, first_name, "
            "last_name, email) VALUES (:id, :org, 'Jordan', 'Avery', :email)"
        ),
        {"id": applicant_id, "org": org_id, "email": f"{applicant_id[:8]}@test.com"},
    )
    return applicant_id


async def _requirement(db, org_id, **fields) -> ScreeningRequirement:
    values = dict(
        id=_uid(),
        organization_id=org_id,
        name="Annual Physical",
        screening_type=ScreeningType.PHYSICAL_EXAM,
        frequency_months=12,
        grace_period_days=0,
    )
    values.update(fields)
    requirement = ScreeningRequirement(**values)
    db.add(requirement)
    await db.flush()
    return requirement


async def _record(db, org_id, requirement, completed, status, **fields):
    record = ScreeningRecord(
        id=_uid(),
        organization_id=org_id,
        requirement_id=requirement.id,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        status=status,
        completed_date=completed,
        **fields,
    )
    db.add(record)
    await db.flush()
    await db.refresh(record)
    return record


def _caller(org_id, user_id=None):
    return SimpleNamespace(
        id=user_id or _uid(), organization_id=org_id, username="officer"
    )


def _far_month(visit: date) -> int:
    """A due month five months after ``visit``: 17 months to the next one."""
    return (visit.month + 4) % 12 + 1


class TestTheRequirement:
    async def test_the_rule_is_saved_and_a_later_frequency_is_checked_against_it(
        self, db_session
    ):
        org_id = await _org(db_session)
        service = MedicalScreeningService(db_session)
        requirement = await service.create_requirement(
            org_id,
            ScreeningRequirementCreate(
                name="Annual",
                screening_type="physical_exam",
                frequency_months=12,
                due_basis="calendar",
                due_month=6,
            ),
        )
        assert (requirement.due_month, requirement.due_day) == (6, None)

        with pytest.raises(RequestValidationError) as refused:
            await endpoints.update_requirement(
                str(requirement.id),
                ScreeningRequirementUpdate(frequency_months=18),
                db=db_session,
                current_user=_caller(org_id),
            )
        assert refused.value.errors()[0]["loc"] == ("body", "due_basis")

    async def test_going_back_to_the_last_visit_forgets_the_date(self, db_session):
        org_id = await _org(db_session)
        requirement = await _requirement(
            db_session, org_id, due_basis="calendar", due_month=6, due_day=15
        )
        await MedicalScreeningService(db_session).update_requirement(
            str(requirement.id),
            org_id,
            ScreeningRequirementUpdate(due_basis="after_visit"),
        )
        assert (requirement.due_month, requirement.due_day) == (None, None)


class TestTheRoster:
    async def test_an_on_time_visit_counts_and_is_listed_as_waiting(self, db_session):
        org_id = await _org(db_session)
        requirement = await _requirement(db_session, org_id)
        on_time = await _member(db_session, org_id, "Ontime")
        late = await _member(db_session, org_id, "Late")
        today = _today()
        for member, passed_days_ago in ((on_time, 380), (late, 500)):
            await _record(
                db_session,
                org_id,
                requirement,
                today - timedelta(days=passed_days_ago),
                ScreeningStatus.PASSED,
                user_id=member.id,
            )
            await _record(
                db_session,
                org_id,
                requirement,
                today - timedelta(days=40),
                ScreeningStatus.PENDING_REVIEW,
                user_id=member.id,
            )

        roster = await MedicalScreeningService(db_session).get_compliance_roster(
            org_id, standing="awaiting_result"
        )

        assert {row.subject_id: row.standing for row in roster.rows} == {
            str(on_time.id): "compliant",
            str(late.id): "not_compliant",
        }
        assert roster.awaiting_result == 2

    async def test_a_missing_birthday_is_flagged_and_the_clearance_stands(
        self, db_session
    ):
        org_id = await _org(db_session)
        requirement = await _requirement(db_session, org_id, due_basis="birth_month")
        member = await _member(db_session, org_id)
        await _record(
            db_session,
            org_id,
            requirement,
            _today() - timedelta(days=700),
            ScreeningStatus.PASSED,
            user_id=member.id,
        )
        service = MedicalScreeningService(db_session)

        (row,) = (
            await service.get_compliance_roster(org_id, standing="missing_birthday")
        ).rows
        assert row.standing == "compliant"

        await endpoints.set_missing_birthday(
            ScreeningBirthdaySet(
                user_id=str(member.id), date_of_birth=date(1990, 3, 28)
            ),
            db=db_session,
            current_user=_caller(org_id),
        )
        roster = await service.get_compliance_roster(org_id)
        assert roster.missing_birthday == 0
        assert roster.rows[0].standing == "not_compliant"


class TestAddingABirthday:
    async def _add(self, db, org_id, born=date(1990, 3, 28), **who):
        await endpoints.set_missing_birthday(
            ScreeningBirthdaySet(date_of_birth=born, **who),
            db=db,
            current_user=_caller(org_id),
        )

    async def test_an_applicant_too(self, db_session):
        org_id = await _org(db_session)
        applicant = await _applicant(db_session, org_id)
        await self._add(db_session, org_id, prospect_id=applicant)
        months = await MedicalScreeningService(db_session)._birth_months(
            org_id, [SimpleNamespace(due_basis="birth_month")]
        )
        assert months == {("prospect", applicant): 3}

    async def test_one_on_file_is_not_changed(self, db_session):
        org_id = await _org(db_session)
        member = await _member(db_session, org_id, born=date(1980, 1, 2))
        with pytest.raises(HTTPException) as refused:
            await self._add(db_session, org_id, user_id=str(member.id))
        assert refused.value.status_code == 400
        assert member.date_of_birth == date(1980, 1, 2)

    async def test_another_departments_member_is_not_found(self, db_session):
        member = await _member(db_session, await _org(db_session))
        with pytest.raises(HTTPException) as refused:
            await self._add(db_session, await _org(db_session), user_id=str(member.id))
        assert refused.value.status_code == 404
        assert member.date_of_birth is None

    async def test_a_future_date_is_refused(self, db_session):
        org_id = await _org(db_session)
        member = await _member(db_session, org_id)
        with pytest.raises(HTTPException) as refused:
            await self._add(db_session, org_id, born=_today(), user_id=str(member.id))
        assert refused.value.status_code == 400

    async def test_the_audit_entry_leaves_the_date_out(self, db_session):
        org_id = await _org(db_session)
        member = await _member(db_session, org_id)
        await self._add(db_session, org_id, user_id=str(member.id))
        entry = await db_session.scalar(
            select(AuditLog)
            .where(AuditLog.event_type == "medical_screening.birthday_added")
            .order_by(AuditLog.id.desc())
            .limit(1)
        )
        assert entry.event_data["user_id"] == str(member.id)
        assert "1990" not in json.dumps(entry.event_data)


class TestTheChiefsList:
    async def _entry(self, db, org_id, limit=None, **fields):
        visit = _today() - timedelta(days=30)
        requirement = await _requirement(
            db,
            org_id,
            due_basis="calendar",
            due_month=_far_month(visit),
            hard_limit_months=limit,
        )
        member = await _member(db, org_id)
        values = dict(user_id=member.id, prospect_id=await _applicant(db, org_id))
        values.update(fields)
        return await _record(
            db, org_id, requirement, visit, ScreeningStatus.PASSED, **values
        )

    async def test_allowing_and_withdrawing(self, db_session):
        org_id = await _org(db_session)
        entry = await self._entry(db_session, org_id)
        chief = await _member(db_session, org_id, "Robin")
        caller = _caller(org_id, str(chief.id))

        (waiting,) = await endpoints.get_long_gaps(db=db_session, current_user=caller)
        assert waiting.approved is False
        assert waiting.extended_due_date > waiting.standard_due_date
        status = await MedicalScreeningService(db_session).get_compliance_status(
            org_id, user_id=str(entry.user_id)
        )
        assert status.items[0].expiration_date == waiting.standard_due_date
        assert status.items[0].due_without_chief_approval == waiting.extended_due_date

        (allowed,) = await endpoints.decide_long_gap(
            waiting.record_id,
            ScreeningLongGapDecision(approved=True),
            db=db_session,
            current_user=caller,
        )
        assert allowed.approved is True
        assert allowed.approved_by_name == "Robin Avery"
        status = await MedicalScreeningService(db_session).get_compliance_status(
            org_id, user_id=str(entry.user_id)
        )
        assert status.items[0].expiration_date == waiting.extended_due_date
        assert status.items[0].due_without_chief_approval is None

        (withdrawn,) = await endpoints.decide_long_gap(
            waiting.record_id,
            ScreeningLongGapDecision(approved=False),
            db=db_session,
            current_user=caller,
        )
        assert withdrawn.approved is False

    async def test_a_retired_member_is_not_on_it(self, db_session):
        org_id = await _org(db_session)
        entry = await self._entry(db_session, org_id)
        caller = _caller(org_id)
        assert await endpoints.get_long_gaps(db=db_session, current_user=caller)
        member = await db_session.get(User, entry.user_id)
        member.retired_on = _today()
        await db_session.flush()
        assert (await endpoints.get_long_gaps(db=db_session, current_user=caller)) == []

    async def test_no_date_past_the_hard_limit_is_offered(self, db_session):
        org_id = await _org(db_session)
        entry = await self._entry(db_session, org_id, limit=14)
        caller = _caller(org_id)
        (gap,) = await endpoints.get_long_gaps(db=db_session, current_user=caller)
        limit = entry.completed_date + relativedelta(months=14)
        assert gap.extended_due_date == limit
        assert gap.standard_due_date < limit
        status = await MedicalScreeningService(db_session).get_compliance_status(
            org_id, user_id=str(entry.user_id)
        )
        assert status.items[0].due_without_chief_approval == limit

    async def test_nothing_to_allow_when_the_limit_comes_first(self, db_session):
        org_id = await _org(db_session)
        await self._entry(db_session, org_id, limit=12)
        assert (
            await endpoints.get_long_gaps(db=db_session, current_user=_caller(org_id))
            == []
        )

    async def test_a_members_own_annual_is_not_on_it(self, db_session):
        org_id = await _org(db_session)
        await self._entry(db_session, org_id, prospect_id=None)
        assert (
            await endpoints.get_long_gaps(db=db_session, current_user=_caller(org_id))
            == []
        )

    async def test_another_departments_record_is_not_found(self, db_session):
        entry = await self._entry(db_session, await _org(db_session))
        with pytest.raises(HTTPException) as refused:
            await endpoints.decide_long_gap(
                str(entry.id),
                ScreeningLongGapDecision(approved=True),
                db=db_session,
                current_user=_caller(await _org(db_session)),
            )
        assert refused.value.status_code == 404
        assert entry.long_gap_approved_at is None


class TestTheReminder:
    async def _waiting(self, db, org_id, days, first="Jordan"):
        requirement = await _requirement(db, org_id)
        member = await _member(db, org_id, first)
        return await _record(
            db,
            org_id,
            requirement,
            _today() - timedelta(days=days),
            ScreeningStatus.PENDING_REVIEW,
            user_id=member.id,
        )

    async def _run(self, db, org_id, result=(1, 0), today=None):
        org = await db.get(Organization, org_id)
        send = AsyncMock(return_value=result)
        with patch("app.services.email_service.EmailService.send_email", send):
            count = await send_awaiting_reminders(db, org, today)
        return count, send

    async def _sends(self, db, org_id):
        return await db.scalar(
            select(func.count())
            .select_from(ScreeningAwaitingReminderSend)
            .where(ScreeningAwaitingReminderSend.organization_id == org_id)
        )

    async def test_once_at_30_days_and_again_at_60(self, db_session):
        org_id = await _org(db_session)
        await _member(db_session, org_id, "Coord", ["medical_screening.manage"])
        await _member(db_session, org_id, "Viewer", ["medical_screening.view"])
        await self._waiting(db_session, org_id, 30)
        today = _today()

        count, send = await self._run(db_session, org_id, today=today)
        assert count == 1
        body = send.await_args.kwargs["html_body"]
        assert "Jordan Avery" in body
        assert "Annual Physical" not in body

        count, send = await self._run(db_session, org_id, today=today)
        assert count == 0
        send.assert_not_awaited()

        count, _ = await self._run(db_session, org_id, today=today + timedelta(days=30))
        assert count == 1

    async def test_not_before_30_days(self, db_session):
        org_id = await _org(db_session)
        await _member(db_session, org_id, "Coord", ["medical_screening.manage"])
        await self._waiting(db_session, org_id, 29)
        count, send = await self._run(db_session, org_id)
        assert count == 0
        send.assert_not_awaited()

    async def test_a_failed_send_is_tried_again(self, db_session):
        org_id = await _org(db_session)
        await _member(db_session, org_id, "Coord", ["medical_screening.manage"])
        await self._waiting(db_session, org_id, 31)
        count, _ = await self._run(db_session, org_id, result=(0, 1))
        assert count == 0
        assert await self._sends(db_session, org_id) == 0
        count, _ = await self._run(db_session, org_id)
        assert count == 1

    async def test_an_answered_visit_is_not_chased(self, db_session):
        org_id = await _org(db_session)
        await _member(db_session, org_id, "Coord", ["medical_screening.manage"])
        visit = await self._waiting(db_session, org_id, 45)
        visit.status = ScreeningStatus.PASSED
        await db_session.flush()
        count, _ = await self._run(db_session, org_id)
        assert count == 0
