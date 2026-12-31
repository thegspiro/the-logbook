"""Follow-up owed after a screening, and the hard limit, against stored records.

Owner decisions of 2026-12-30: a member stays cleared while follow-up is worked
on; what is needed is told to them and to medical staff only; and a clearance
ends at the department's hard limit whatever is still open.
"""

import json
from datetime import date, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from dateutil.relativedelta import relativedelta
from fastapi.exceptions import RequestValidationError
from sqlalchemy import select, text

from app.api.v1.endpoints import medical_screening as endpoints
from app.models.audit import AuditLog
from app.models.medical_screening import ScreeningRecord, ScreeningStatus
from app.models.user import Organization
from app.schemas.medical_screening import (
    ScreeningRecordCreate,
    ScreeningRecordUpdate,
    ScreeningRequirementUpdate,
)
from app.services.medical_screening_service import MedicalScreeningService
from app.services.screening_awaiting_reminders import send_awaiting_reminders
from app.services.screening_self_service import ScreeningSelfService
from tests.test_screening_due_rules_db import (
    _member,
    _org,
    _record,
    _requirement,
    _today,
)

pytestmark = pytest.mark.integration

NEED = "Cardiology report from Dr. Reyes"


@pytest.fixture
def outbox():
    send = AsyncMock(return_value=(1, 0))
    with patch("app.services.email_service.EmailService.send_email", send):
        yield send


def _mail(outbox, member):
    return [
        call.kwargs
        for call in outbox.await_args_list
        if call.kwargs["to_emails"] == [member.email]
    ]


class Dept:
    def __init__(self, db, org_id, coordinator, member, requirement):
        self.db = db
        self.org_id = org_id
        self.coordinator = coordinator
        self.member = member
        self.requirement = requirement
        self.service = MedicalScreeningService(db)

    async def cleared(self, days_ago: int) -> ScreeningRecord:
        return await _record(
            self.db,
            self.org_id,
            self.requirement,
            _today() - timedelta(days=days_ago),
            ScreeningStatus.PASSED,
            user_id=self.member.id,
        )

    async def waiting(self, days_ago: int, **fields) -> ScreeningRecord:
        return await _record(
            self.db,
            self.org_id,
            self.requirement,
            _today() - timedelta(days=days_ago),
            ScreeningStatus.PENDING_REVIEW,
            user_id=self.member.id,
            **fields,
        )

    async def clearance(self, day: date) -> str:
        states = await self.service.duty_clearance(
            self.org_id, [self.member.id], as_of=day
        )
        return states[self.member.id]

    async def remind(self, day: date) -> int:
        org = await self.db.get(Organization, self.org_id)
        return await send_awaiting_reminders(self.db, org, day)


@pytest.fixture
async def dept(db_session):
    org_id = await _org(db_session)
    coordinator = await _member(
        db_session, org_id, "Coord", ["medical_screening.manage"]
    )
    member = await _member(db_session, org_id, "Riley")
    requirement = await _requirement(
        db_session, org_id, required_for_duty=True, hard_limit_months=15
    )
    return Dept(db_session, org_id, coordinator, member, requirement)


class TestClearance:
    async def test_follow_up_keeps_them_riding_until_the_hard_limit(self, dept):
        cleared = await dept.cleared(300)
        await dept.waiting(10, follow_up_needed=NEED, follow_up_due=_today())
        limit = (
            (
                await dept.service.get_compliance_status(
                    dept.org_id, user_id=dept.member.id
                )
            )
            .items[0]
            .hard_limit_on
        )
        assert limit > cleared.completed_date
        assert await dept.clearance(_today()) == "cleared"
        assert await dept.clearance(limit) == "cleared"
        assert await dept.clearance(limit + timedelta(days=1)) == "not_cleared"

    async def test_a_limit_shorter_than_the_frequency_is_refused(self, dept):
        with pytest.raises(RequestValidationError) as refused:
            await endpoints.update_requirement(
                dept.requirement.id,
                ScreeningRequirementUpdate(frequency_months=24),
                db=dept.db,
                current_user=dept.coordinator,
            )
        assert refused.value.errors()[0]["loc"] == ("body", "hard_limit_months")

    async def test_clearing_the_limit_is_saved(self, dept):
        await dept.service.update_requirement(
            dept.requirement.id,
            dept.org_id,
            ScreeningRequirementUpdate(hard_limit_months=None, frequency_months=24),
        )
        assert dept.requirement.hard_limit_months is None

    async def test_waiting_is_not_forecast_as_another_visit_at_the_limit(self, dept):
        await dept.cleared(300)
        await dept.waiting(10)
        visits = await dept.service.expected_visits(
            dept.org_id, _today(), _today() + timedelta(days=300)
        )
        # The coordinator's own, never had: due now. None for the one waiting.
        assert [v.visit_on for v in visits] == [_today()]

    async def test_the_forecast_keeps_to_the_limit_after_each_visit(self, dept):
        # Asked for once, but void a year after each clearance.
        dept.requirement.frequency_months = None
        dept.requirement.hard_limit_months = 12
        cleared = await dept.cleared(300)
        await dept.db.flush()
        visits = await dept.service.expected_visits(
            dept.org_id, _today() + timedelta(days=1), _today() + timedelta(days=700)
        )
        first = cleared.completed_date + relativedelta(months=12)
        due = {v.visit_on for v in visits}
        assert {first, first + relativedelta(months=12)} <= due


class TestWhoSeesWhat:
    async def test_the_roster_lists_it_and_says_nothing_of_what(self, dept):
        await dept.cleared(300)
        visit = await dept.waiting(10, follow_up_needed=NEED)
        roster = await dept.service.get_compliance_roster(
            dept.org_id, standing="follow_up"
        )
        assert [row.subject_id for row in roster.rows] == [dept.member.id]
        assert roster.follow_up == 1
        summary = await dept.service.get_compliance_status(
            dept.org_id, user_id=dept.member.id
        )
        assert summary.items[0].follow_up_record_id == visit.id
        assert NEED not in summary.model_dump_json()
        assert endpoints._record_response(visit, False).follow_up_needed is None
        assert endpoints._record_response(visit, True).follow_up_needed == NEED

    async def test_it_is_encrypted_at_rest(self, dept):
        visit = await dept.waiting(10, follow_up_needed=NEED)
        stored = await dept.db.scalar(
            text("SELECT follow_up_needed FROM screening_records WHERE id = :id"),
            {"id": visit.id},
        )
        assert stored
        assert "Reyes" not in stored

    async def test_the_member_reads_their_own(self, dept):
        await dept.cleared(300)
        await dept.waiting(10, follow_up_needed=NEED, follow_up_due=_today())
        mine = await ScreeningSelfService(dept.db).list_mine(
            dept.org_id, dept.member.id
        )
        assert mine.items[0].follow_up_needed == NEED
        assert mine.items[0].follow_up_due == _today()
        assert mine.items[0].is_compliant

    async def test_reading_it_on_their_own_page_is_audited(self, dept):
        def opened():
            return select(AuditLog.event_data).where(
                AuditLog.event_type == "medical_screening.my_follow_up_viewed"
            )

        await dept.cleared(300)
        visit = await dept.waiting(10)
        await endpoints.list_my_screenings(dept.db, dept.member)
        assert (await dept.db.execute(opened())).scalars().all() == []
        visit.follow_up_needed = NEED
        await dept.db.flush()
        page = await endpoints.list_my_screenings(dept.db, dept.member)
        assert page.items[0].follow_up_needed == NEED
        (event,) = (await dept.db.execute(opened())).scalars().all()
        assert event["subject_user_ids"] == [dept.member.id]
        assert event["requirement_ids"] == [dept.requirement.id]
        assert "Reyes" not in json.dumps(event)


class TestSaving:
    async def _create(self, dept, **fields):
        await dept.db.refresh(dept.coordinator, ["positions"])
        values = {
            "requirement_id": dept.requirement.id,
            "completed_date": _today(),
            **fields,
        }
        return await endpoints.create_record(
            ScreeningRecordCreate(
                user_id=dept.member.id,
                screening_type="physical_exam",
                status="pending_review",
                follow_up_needed=NEED,
                **values,
            ),
            db=dept.db,
            current_user=dept.coordinator,
        )

    async def _update(self, dept, record_id, **fields):
        await dept.db.refresh(dept.coordinator, ["positions"])
        return await endpoints.update_record(
            record_id,
            ScreeningRecordUpdate(**fields),
            db=dept.db,
            current_user=dept.coordinator,
        )

    async def test_the_member_is_emailed_once_without_the_detail(self, dept, outbox):
        saved = await self._create(dept, follow_up_due=_today() + timedelta(days=5))
        (mail,) = _mail(outbox, dept.member)
        for part in ("subject", "html_body", "text_body"):
            assert "Reyes" not in mail[part]
            assert "Annual Physical" not in mail[part]

        # An edit that leaves it alone, and the next run, say nothing more.
        await self._update(dept, saved.id, notes="Called the clinic")
        await dept.remind(_today())
        assert len(_mail(outbox, dept.member)) == 1

        await self._update(dept, saved.id, follow_up_needed="Sleep study")
        assert len(_mail(outbox, dept.member)) == 2

    async def test_not_when_the_box_is_cleared(self, dept, outbox):
        await self._create(dept, notify_follow_up=False)
        assert _mail(outbox, dept.member) == []

    async def test_a_date_needs_the_words(self, dept, outbox):
        saved = await self._create(dept, follow_up_due=_today())
        with pytest.raises(endpoints.HTTPException) as refused:
            await self._update(dept, saved.id, follow_up_needed="  ")
        assert refused.value.status_code == 400

    @pytest.mark.parametrize("missing", ["requirement_id", "completed_date"])
    async def test_it_needs_what_the_members_page_reads_it_by(
        self, dept, outbox, missing
    ):
        with pytest.raises(endpoints.HTTPException) as refused:
            await self._create(dept, **{missing: None})
        assert refused.value.status_code == 400
        assert _mail(outbox, dept.member) == []

    async def test_a_record_its_requirement_was_deleted_from_can_be_edited(
        self, dept, outbox
    ):
        saved = await self._create(dept)
        await dept.service.delete_requirement(dept.requirement.id, dept.org_id)
        edited = await self._update(
            dept, saved.id, requirement_id=None, follow_up_needed=NEED, notes="Called"
        )
        assert edited.notes == "Called"

    async def test_no_email_for_what_a_later_result_replaced(self, dept, outbox):
        await dept.cleared(5)
        await self._create(dept, completed_date=_today() - timedelta(days=40))
        assert _mail(outbox, dept.member) == []

    async def test_the_audit_log_does_not_say_what(self, dept, outbox):
        await self._create(dept)
        rows = (await dept.db.execute(select(AuditLog.event_data))).scalars().all()
        assert "Reyes" not in json.dumps(rows, default=str)


class TestReminders:
    async def test_the_hard_limit_warns_both_at_30_and_7_days(self, dept, outbox):
        await dept.cleared(300)
        await dept.waiting(10)
        limit = (
            (
                await dept.service.get_compliance_status(
                    dept.org_id, user_id=dept.member.id
                )
            )
            .items[0]
            .hard_limit_on
        )
        for days_left, mails in ((31, 0), (30, 1), (30, 1), (20, 1), (7, 2)):
            await dept.remind(limit - timedelta(days=days_left))
            assert len(_mail(outbox, dept.member)) == mails, days_left
        assert "Riley Avery: cleared until" in "".join(
            mail["html_body"] for mail in _mail(outbox, dept.coordinator)
        )

    @pytest.mark.parametrize("retired", [False, True])
    async def test_nobody_is_reminded_about_a_retired_member(
        self, dept, outbox, retired
    ):
        await dept.waiting(40, follow_up_needed=NEED, follow_up_due=_today())
        if retired:
            dept.member.retired_on = _today() - timedelta(days=1)
            await dept.db.flush()
        await dept.remind(_today())
        sent = 0 if retired else 1
        assert len(_mail(outbox, dept.member)) == sent
        assert len(_mail(outbox, dept.coordinator)) == sent

    async def test_the_booking_reminder_does_not_go_to_someone_waiting(self, dept):
        await dept.cleared(420)
        await dept.waiting(60)
        assert (
            await dept.service.get_reminder_candidates(dept.org_id, _today(), 90) == []
        )
        assert await dept.service.get_expiring_soon(dept.org_id, days=90)

    async def test_nor_when_the_limit_only_cuts_the_grace_period(self, dept):
        dept.requirement.hard_limit_months = 12
        dept.requirement.grace_period_days = 60
        await dept.cleared(330)
        # Due two weeks before the limit that ends the grace period.
        visit = await dept.waiting(10)
        visit.expiration_date = _today() + timedelta(days=20)
        await dept.db.flush()
        assert (
            await dept.service.get_reminder_candidates(dept.org_id, _today(), 90) == []
        )

    async def test_a_visit_they_marked_done_is_not_called_clearance(self, dept, outbox):
        await dept.cleared(430)
        await dept.waiting(66, self_recorded=True)
        await dept.remind(_today())
        (mail,) = _mail(outbox, dept.member)
        assert "does not count toward your clearance for duty" in mail["text_body"]
        assert "current clearance ends" not in mail["text_body"]
        assert "Riley Avery: up to date until" in "".join(
            sent["text_body"] for sent in _mail(outbox, dept.coordinator)
        )

    async def test_follow_up_reminds_before_and_on_its_date(self, dept, outbox):
        await dept.cleared(300)
        due = _today() + timedelta(days=20)
        await dept.waiting(5, follow_up_needed=NEED, follow_up_due=due)
        for day, member, coordinator in (
            (due - timedelta(days=8), 0, 0),
            (due - timedelta(days=7), 1, 0),
            (due - timedelta(days=1), 1, 0),
            (due, 2, 1),
            (due + timedelta(days=1), 2, 1),
        ):
            await dept.remind(day)
            assert len(_mail(outbox, dept.member)) == member, day
            assert len(_mail(outbox, dept.coordinator)) == coordinator, day
        assert all(
            "Reyes" not in call.kwargs["html_body"] for call in outbox.await_args_list
        )

    async def test_a_coordinators_own_follow_up_is_not_lost_to_their_list(
        self, dept, outbox
    ):
        # Told of their own limit as the coordinator, so not twice; the
        # follow-up, which only the member hears of early, still goes that day.
        for days_ago, status, fields in (
            (430, ScreeningStatus.PASSED, {}),
            (
                66,
                ScreeningStatus.PENDING_REVIEW,
                {
                    "follow_up_needed": NEED,
                    "follow_up_due": _today() + timedelta(days=5),
                },
            ),
        ):
            await _record(
                dept.db,
                dept.org_id,
                dept.requirement,
                _today() - timedelta(days=days_ago),
                status,
                user_id=dept.coordinator.id,
                **fields,
            )
        await dept.remind(_today())
        mails = _mail(outbox, dept.coordinator)
        assert len(mails) == 2
        assert "still needs something from you" in mails[1]["text_body"]

    async def test_moving_the_date_reminds_again(self, dept, outbox):
        due = _today() + timedelta(days=3)
        visit = await dept.waiting(5, follow_up_needed=NEED, follow_up_due=due)
        await dept.remind(_today())
        visit.follow_up_due = due + timedelta(days=30)
        await dept.db.flush()
        await dept.remind(_today())
        assert len(_mail(outbox, dept.member)) == 1
        await dept.remind(due + timedelta(days=25))
        assert len(_mail(outbox, dept.member)) == 2

    async def test_a_department_showing_only_the_determination(self, dept, outbox):
        org = await dept.db.get(Organization, dept.org_id)
        org.settings = {
            **org.settings,
            "medical_screening": {"member_view": "determination"},
        }
        await dept.waiting(5, follow_up_needed=NEED, follow_up_due=_today())
        await dept.remind(_today())
        (mail,) = _mail(outbox, dept.member)
        assert "Contact your medical officer" in mail["html_body"]


class TestARetiredMember:
    """Marked Retired, a Life member answers to no screening requirement."""

    async def _standing(self, dept):
        service, org_id, day = dept.service, dept.org_id, _today()
        roster = await service.get_compliance_roster(org_id)
        page = await ScreeningSelfService(dept.db).list_mine(org_id, dept.member.id)
        visits = await service.expected_visits(org_id, day, day + timedelta(days=400))
        return {
            "clearance": await dept.clearance(day),
            "row": next(
                row.standing
                for row in roster.rows
                if row.subject_id == str(dept.member.id)
            ),
            "page": len(page.items),
            "due soon": len(await service.get_expiring_soon(org_id, days=90)),
            "waiting": len(await service.open_visits(org_id, day)),
            "visits": len(visits),
        }

    async def test_is_graded_on_none_and_keeps_their_records(self, dept):
        await dept.cleared(300)
        await dept.waiting(10, follow_up_needed=NEED, follow_up_due=_today())
        before = await self._standing(dept)
        assert before["row"] != "not_applicable"
        assert before["clearance"] == "cleared"
        assert before["page"] == before["waiting"] == 1

        # The coordinator, never screened, is a due visit of their own.
        theirs = before["visits"]
        dept.member.retired_on = _today()
        await dept.db.flush()
        after = await self._standing(dept)
        assert 0 < after.pop("visits") < theirs
        assert after == {
            "clearance": "not_applicable",
            "row": "not_applicable",
            "page": 0,
            "due soon": 0,
            "waiting": 0,
        }
        records = await dept.service.list_records(
            dept.org_id, user_id=str(dept.member.id)
        )
        assert len(records) == 2

    async def test_a_lapsing_physical_is_no_longer_listed(self, dept):
        await dept.cleared(340)
        assert await dept.service.get_expiring_soon(dept.org_id, days=90)
        dept.member.retired_on = _today()
        await dept.db.flush()
        assert await dept.service.get_expiring_soon(dept.org_id, days=90) == []
