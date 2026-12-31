"""Marking a Life member Retired, and bringing them back.

Owner decisions of 2026-12-27: a retired member keeps Life, still signs in and
is still told of meetings; takes no shifts and answers to no requirement; is
outside the quorum unless the department counts them; is judged by the voting
rules' Retired row; and comes back not cleared until they are in compliance.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError
from sqlalchemy import event, select, text, update

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import (
    member_retirement,
    member_status,
    staffing_clearance,
    users,
)
from app.core.database import get_db
from app.models.compliance_config import ComplianceConfig, ComplianceProfile
from app.models.minute import MeetingMinutes
from app.models.staffing_hold import (
    RETURNED_CAUSE,
    HoldReason,
    HoldState,
    StaffingHold,
)
from app.models.training import (
    AssignmentStatus,
    EnrollmentStatus,
    ProgramEnrollment,
    RequirementFrequency,
    RequirementType,
    Shift,
    ShiftAssignment,
    TrainingProgram,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, Position, User, UserStatus
from app.schemas.user import UserUpdate
from app.services.email_service import EmailService
from app.services.event_count_requirement_service import EventCountRequirementService
from app.services.member_audience import AudienceFilter, resolve_audience
from app.services.member_retirement_service import follow_returns
from app.services.member_service_history_service import MemberServiceHistoryService
from app.services.membership_tier_service import MembershipTierService, wait_start_for
from app.services.messaging_service import MessagingService
from app.services.quorum_service import QuorumService
from app.services.scheduling_service import SchedulingService
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.services.staffing_clearance_service import StaffingClearanceService
from app.services.struggling_member_service import StrugglingMemberService
from app.services.training_program_service import TrainingProgramService
from app.services.user_service import UserService
from app.services.voter_rules import member_row_keys
from app.utils.membership import membership_words


class _Bench:
    def __init__(self, db, org_id, client, people, sent):
        self.db = db
        self.org_id = org_id
        self.client = client
        self.people = people
        self.sent = sent
        self.ids = {name: str(user.id) for name, user in people.items()}
        self.emails = {name: user.email for name, user in people.items()}
        self.caller = people["chief"]

    async def retire(self, name="alice", **body):
        return await self.client.post(f"/users/{self.ids[name]}/retirement", json=body)

    async def back(self, name="alice"):
        return await self.client.delete(f"/users/{self.ids[name]}/retirement")

    async def member(self, name="alice") -> User:
        return await self.db.scalar(
            select(User)
            .where(User.id == self.ids[name])
            .execution_options(populate_existing=True)
        )

    async def holds(self, name="alice") -> list[StaffingHold]:
        return list(
            await self.db.scalars(
                select(StaffingHold)
                .where(StaffingHold.user_id == self.ids[name])
                .execution_options(populate_existing=True)
            )
        )

    async def clear(self, hold_id, name="alice"):
        return await self.client.post(
            f"/users/{self.ids[name]}/clearance/holds/{hold_id}/end", json={}
        )

    def mail(self, name="alice"):
        return [m for m in self.sent if m["to"] == [self.emails[name]]]

    async def cpr_required(self):
        self.db.add(
            TrainingRequirement(
                organization_id=self.org_id,
                name="CPR card",
                requirement_type=RequirementType.CERTIFICATION,
                frequency=RequirementFrequency.ONE_TIME,
                training_type=TrainingType.CERTIFICATION,
                applies_to_all=True,
                active=True,
            )
        )
        await self.db.commit()

    async def cpr_earned(self, name="alice"):
        today = date.today()
        self.db.add(
            TrainingRecord(
                organization_id=self.org_id,
                user_id=self.ids[name],
                course_name="CPR card",
                certification_number="C-1",
                training_type=TrainingType.CERTIFICATION,
                status=TrainingStatus.COMPLETED,
                completion_date=today - timedelta(days=3),
                expiration_date=today + timedelta(days=700),
                hours_completed=0,
            )
        )
        await self.db.commit()


@pytest.fixture
async def bench(db_session, monkeypatch):
    org_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) VALUES "
            "(:id, 'Retire FD', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"retire-{org_id[:8]}", "settings": json.dumps({})},
    )
    cast = {
        "chief": ("regular", ["members.confirm_clearance", "members.manage"]),
        "alice": ("life", []),
        "bob": ("regular", []),
    }
    people = {}
    for name, (standing, permissions) in cast.items():
        user = User(
            organization_id=org_id,
            username=f"{name}-{uuid.uuid4().hex[:6]}",
            first_name=name.title(),
            last_name="Member",
            email=f"{name}-{uuid.uuid4().hex[:6]}@example.org",
            password_hash="x",
            member_class="operational",
            member_status=standing,
            hire_date=date(2000, 1, 1),
        )
        user.positions = [
            Position(
                organization_id=org_id, name=name, slug=name, permissions=permissions
            )
        ]
        db_session.add(user)
        people[name] = user
    await db_session.commit()

    sent = []

    async def send_email(self, to_emails, subject, html_body, **kwargs):
        sent.append({"to": to_emails, "subject": subject, "html": html_body})
        return len(to_emails), 0

    monkeypatch.setattr(EmailService, "send_email", send_email)

    app = FastAPI()
    for module in (member_retirement, staffing_clearance, member_status, users):
        app.include_router(module.router, prefix="/users")

    async def session():
        yield db_session

    app.dependency_overrides[get_db] = session
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        result = _Bench(db_session, org_id, client, people, sent)

        async def signed_in():
            await db_session.commit()
            await db_session.refresh(result.caller)
            await db_session.refresh(result.caller, ["positions"])
            return result.caller

        app.dependency_overrides[get_current_user] = signed_in
        yield result


@pytest.mark.integration
class TestRetiring:
    async def test_they_keep_life_and_answer_to_nothing(self, bench):
        answer = await bench.retire(retired_on="2026-01-31")
        assert answer.status_code == 200, answer.text
        assert answer.json()["retired_on"] == "2026-01-31"
        member = await bench.member()
        assert (member.member_status, member.membership_type) == ("life", "life")
        assert member.retired_on == date(2026, 1, 31)
        recorded = member.retired_recorded_at.replace(tzinfo=timezone.utc)
        assert datetime.now(timezone.utc) - recorded < timedelta(minutes=5)
        assert (member.no_longer_rides, member.compliance_exempt) == (True, True)
        assert member.status == UserStatus.ACTIVE
        assert member.is_active
        [mail] = bench.mail()
        assert mail["subject"] == "You are now marked as Retired"
        assert "still a Life member" in mail["html"]

    async def test_they_come_off_shifts_that_have_not_started(self, bench):
        start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=3)
        shift = Shift(
            organization_id=bench.org_id,
            shift_date=start.date(),
            start_time=start,
            end_time=start + timedelta(hours=8),
            positions=[{"position": "firefighter", "required": True}],
        )
        bench.db.add(shift)
        await bench.db.flush()
        bench.db.add(
            ShiftAssignment(
                organization_id=bench.org_id,
                shift_id=shift.id,
                user_id=bench.ids["alice"],
                position="firefighter",
                assignment_status=AssignmentStatus.ASSIGNED,
            )
        )
        await bench.db.commit()
        answer = await bench.retire()
        assert answer.json()["shifts_released"] == 1
        assert "taken off your shifts" in bench.mail()[0]["html"]

    async def test_an_administrative_member_takes_no_seat_either(self, bench):
        await bench.db.execute(
            update(User)
            .where(User.id == bench.ids["alice"])
            .values(member_class="administrative")
        )
        start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=3)
        shift = Shift(
            organization_id=bench.org_id,
            shift_date=start.date(),
            start_time=start,
            end_time=start + timedelta(hours=8),
            positions=[
                {
                    "position": "clerk",
                    "required": True,
                    "allow_administrative_members": True,
                }
            ],
        )
        bench.db.add(shift)
        await bench.db.commit()
        shift_id = str(shift.id)

        async def seats():
            member = await bench.member()
            service = ShiftEligibilityService(bench.db)
            one = await service.get_eligible_positions(member, bench.org_id, shift_id)
            many = await service.get_eligible_positions_bulk(
                member, bench.org_id, [shift_id]
            )
            return one, many[shift_id]

        assert await seats() == (["clerk"], ["clerk"])
        await bench.retire()
        await bench.db.refresh(shift)
        assert await seats() == ([], [])
        placed, error = await SchedulingService(bench.db).create_assignment(
            bench.org_id,
            shift_id,
            {"user_id": bench.ids["alice"], "position": "clerk"},
            bench.ids["chief"],
        )
        assert (placed, error) == (None, SchedulingService.NO_LONGER_RIDES)

    async def test_the_roster_says_who_is_retired(self, bench):
        await bench.retire(retired_on="2026-01-31")
        rows = await UserService(bench.db).get_users_for_organization(bench.org_id)
        assert {str(r.id): r.retired_on for r in rows} == {
            bench.ids["alice"]: date(2026, 1, 31),
            bench.ids["bob"]: None,
            bench.ids["chief"]: None,
        }

    async def test_their_own_page_asks_no_event_requirement_of_them(self, bench):
        bench.db.add(
            ComplianceProfile(
                config=ComplianceConfig(organization_id=bench.org_id),
                name="Everyone",
                is_active=True,
                event_count_requirements=[
                    {
                        "id": str(uuid.uuid4()),
                        "name": "Meetings",
                        "event_types": ["business_meeting"],
                        "custom_categories": [],
                        "period": "year",
                        "required_count": 6,
                    }
                ],
            )
        )
        await bench.db.commit()
        service = EventCountRequirementService(bench.db)
        today = date.today()

        async def asked():
            alice = bench.ids["alice"]
            return (
                len(await service.member_progress(bench.org_id, alice)),
                len(await service.member_standings(bench.org_id, alice, today, today)),
            )

        assert await asked() == (1, 1)
        await bench.retire()
        assert await asked() == (0, 0)

    async def test_a_corrected_voting_start_goes_with_the_old_row(self, bench):
        """As on any change of member type, both on the way in and back."""

        async def correct():
            await bench.db.execute(
                update(User)
                .where(User.id == bench.ids["alice"])
                .values(
                    voting_wait_from=date(2001, 1, 1),
                    voting_wait_override_reason="Earlier service",
                )
            )
            await bench.db.commit()

        async def correction():
            member = await bench.member()
            return member.voting_wait_from, member.voting_wait_override_reason

        await correct()
        await bench.retire()
        assert await correction() == (None, None)
        await correct()
        await bench.back()
        assert await correction() == (None, None)

    async def test_only_a_life_member(self, bench):
        answer = await bench.retire("bob")
        assert answer.status_code == 400
        assert "Life member" in answer.json()["detail"]
        assert (await bench.member("bob")).retired_on is None

    async def test_a_tier_that_counts_as_life_will_do(self, bench):
        org = await bench.db.get(Organization, bench.org_id)
        org.settings = {
            "membership_tiers": {
                "tiers": [{"id": "elder", "name": "Elder", "ranks_as": "life"}]
            }
        }
        await bench.db.execute(
            update(User)
            .where(User.id == bench.ids["bob"])
            .values(member_status="elder", membership_type="elder")
        )
        await bench.db.commit()
        assert (await bench.retire("bob")).status_code == 200

    async def test_not_in_the_future_not_twice_and_not_yourself(self, bench):
        later = str(date.today() + timedelta(days=10))
        assert (await bench.retire(retired_on=later)).status_code == 400
        assert (await bench.retire()).status_code == 200
        assert (await bench.retire()).status_code == 400
        assert (await bench.retire("chief")).status_code == 400

    async def test_it_needs_the_permission(self, bench):
        bench.caller = bench.people["bob"]
        assert (await bench.retire()).status_code == 403
        assert (await bench.back()).status_code == 403

    async def test_another_departments_member_is_not_found(self, bench):
        bench.ids["alice"] = str(uuid.uuid4())
        assert (await bench.retire()).status_code == 404
        assert (await bench.back()).status_code == 404

    async def test_neither_box_comes_off_on_its_own(self, bench):
        await bench.retire()
        url = f"/users/{bench.ids['alice']}"
        riding = await bench.client.patch(
            f"{url}/profile", json={"no_longer_rides": False}
        )
        exempt = await bench.client.patch(
            f"{url}/compliance-exempt", json={"exempt": False}
        )
        for answer in (riding, exempt):
            assert answer.status_code == 400, answer.text
            assert "Retired" in answer.json()["detail"]
        member = await bench.member()
        assert (member.no_longer_rides, member.compliance_exempt) == (True, True)

    async def test_the_exemption_box_reads_the_member_as_they_are_now(self, bench):
        """Retired by another request after this one's session read them."""
        member = await bench.member()
        await bench.db.execute(
            text(
                "UPDATE users SET retired_on = :day, compliance_exempt = 1 "
                "WHERE id = :id"
            ),
            {"day": date.today(), "id": bench.ids["alice"]},
        )
        assert member.retired_on is None
        reads = []
        connection = (await bench.db.connection()).sync_connection

        def note(conn, cursor, statement, *rest):
            reads.append(statement)

        event.listen(connection, "before_cursor_execute", note)
        try:
            answer = await bench.client.patch(
                f"/users/{bench.ids['alice']}/compliance-exempt",
                json={"exempt": False},
            )
        finally:
            event.remove(connection, "before_cursor_execute", note)
        assert answer.status_code == 400, answer.text
        assert "marked Retired" in answer.json()["detail"]
        assert any("FROM users" in r and "FOR UPDATE" in r for r in reads)

    async def test_their_standing_stays_life_while_they_are_retired(self, bench):
        await bench.retire()
        url = f"/users/{bench.ids['alice']}"
        both = {"member_class": "operational", "member_status": "regular"}
        profile = await bench.client.patch(f"{url}/profile", json=both)
        tier = await bench.client.patch(
            f"{url}/membership-type", json={"membership_type": "active"}
        )
        for answer in (profile, tier):
            assert answer.status_code == 400, answer.text
            assert "Bring them back" in answer.json()["detail"]
        assert (await bench.member()).member_status == "life"

    async def test_the_ladder_leaves_them_where_they_are(self, bench):
        tiers = [
            {"id": "life", "name": "Life", "years_required": 0, "sort_order": 0},
            {"id": "elder", "name": "Elder", "years_required": 5, "sort_order": 1},
        ]
        org = await bench.db.get(Organization, bench.org_id)
        org.settings = {"membership_tiers": {"auto_advance": True, "tiers": tiers}}
        await bench.db.commit()
        await bench.retire()
        await MembershipTierService(bench.db).advance_all(
            bench.org_id, bench.ids["chief"]
        )
        assert (await bench.member()).member_status == "life"

        tiers[1]["requires_confirmation"] = True
        org.settings = {"membership_tiers": {"auto_advance": True, "tiers": tiers}}
        await bench.db.commit()
        service = MembershipTierService(bench.db)
        assert await service.list_awaiting_confirmation(bench.org_id) == []
        with pytest.raises(ValueError, match="marked Retired"):
            await service.confirm_tier(
                bench.org_id,
                bench.ids["alice"],
                "elder",
                date(2026, 1, 1),
                None,
                bench.people["chief"],
            )

    async def test_nor_when_they_retire_while_the_scan_is_running(
        self, bench, monkeypatch
    ):
        tiers = [
            {"id": "life", "name": "Life", "years_required": 0, "sort_order": 0},
            {"id": "elder", "name": "Elder", "years_required": 5, "sort_order": 1},
        ]
        org = await bench.db.get(Organization, bench.org_id)
        org.settings = {"membership_tiers": {"auto_advance": True, "tiers": tiers}}
        await bench.db.commit()
        read_stints = MemberServiceHistoryService.periods_by_user

        async def retired_meanwhile(self, *args):
            await bench.db.execute(
                text("UPDATE users SET retired_on = :day WHERE id = :id"),
                {"day": date.today(), "id": bench.ids["alice"]},
            )
            return await read_stints(self, *args)

        monkeypatch.setattr(
            MemberServiceHistoryService, "periods_by_user", retired_meanwhile
        )
        await MembershipTierService(bench.db).advance_all(
            bench.org_id, bench.ids["chief"]
        )
        member = await bench.member()
        assert (member.retired_on, member.member_status) == (date.today(), "life")

    async def test_an_open_program_stays_as_it_stood(self, bench):
        """No deadline warning, no falling-behind alert, no expiry or reset."""
        today = datetime.now(timezone.utc).date()
        await bench.retire()
        ids = {}
        for name, status, fields in (
            ("Late", "active", {"target_completion_date": today - timedelta(days=2)}),
            ("Soon", "active", {"target_completion_date": today + timedelta(days=5)}),
            (
                "Renew",
                "completed",
                {"next_recert_reset_at": today - timedelta(days=2)},
            ),
        ):
            program = TrainingProgram(
                organization_id=bench.org_id,
                name=name,
                recert_enabled=True,
                recert_interval_months=12,
            )
            bench.db.add(program)
            await bench.db.flush()
            for who in ("alice", "bob"):
                enrollment = ProgramEnrollment(
                    organization_id=bench.org_id,
                    user_id=bench.ids[who],
                    program_id=program.id,
                    status=EnrollmentStatus(status),
                    progress_percentage=10,
                    **fields,
                )
                bench.db.add(enrollment)
                await bench.db.flush()
                ids[(name, who)] = enrollment.id
        await bench.db.commit()
        bench.sent.clear()

        alerts = StrugglingMemberService(bench.db)
        programs = TrainingProgramService(bench.db)
        await alerts.send_deadline_warnings(bench.org_id)
        await alerts.detect_and_notify(bench.org_id)
        await programs.run_due_expirations(bench.org_id)
        await programs.run_due_recert_resets(bench.org_id)
        for key in ids:
            opened = await bench.db.get(ProgramEnrollment, ids[key])
            await programs.auto_expire_if_overdue(opened)
            await programs.auto_reset_if_due(opened)

        async def status(name, who):
            return await bench.db.scalar(
                select(ProgramEnrollment.status).where(
                    ProgramEnrollment.id == ids[(name, who)]
                )
            )

        assert bench.mail("alice") == []
        assert bench.mail("bob")
        assert await status("Late", "alice") == EnrollmentStatus.ACTIVE
        assert await status("Late", "bob") == EnrollmentStatus.EXPIRED
        assert await status("Renew", "alice") == EnrollmentStatus.COMPLETED
        assert await status("Renew", "bob") == EnrollmentStatus.ACTIVE

    async def test_a_call_for_volunteers_leaves_them_out(self, bench):
        await bench.retire()
        org = await bench.db.get(Organization, bench.org_id)

        async def reached(*statuses):
            audience = await resolve_audience(
                bench.db, org, bench.org_id, AudienceFilter(member_statuses=statuses)
            )
            return bench.emails["alice"] in audience.emails

        assert not await reached()
        assert not await reached("life")
        assert await reached("retired")

    async def test_a_message_to_retired_members_reaches_them(self, bench):
        await bench.retire()
        service = MessagingService(bench.db)
        message = SimpleNamespace(target_type="statuses", target_statuses=["retired"])

        def reached(member):
            roles, names, account, standing = service._user_targeting_context(
                member, {}
            )
            return service._is_targeted(
                message, str(member.id), roles, names, account, standing
            )

        alice = await bench.member()
        await bench.db.refresh(alice, ["positions"])
        assert reached(alice)
        await bench.db.refresh(bench.people["bob"], ["positions"])
        assert not reached(bench.people["bob"])

    async def test_a_waiting_warning_is_closed(self, bench):
        bench.db.add(
            StaffingHold(
                organization_id=bench.org_id,
                user_id=bench.ids["alice"],
                reason=HoldReason.OUT_OF_COMPLIANCE,
                state=HoldState.WARNED,
                cause="requirement:x",
                open_key="alice-open",
            )
        )
        await bench.db.commit()
        await bench.retire()
        [hold] = await bench.holds()
        assert (hold.state, hold.open_key) == (HoldState.ENDED, None)

    async def test_they_have_no_clearance_and_no_event_requirement(self, bench):
        before = await EventCountRequirementService(bench.db)._current_members(
            bench.org_id
        )
        await bench.retire()
        after = await EventCountRequirementService(bench.db)._current_members(
            bench.org_id
        )
        assert {str(u.id) for u in before} - {str(u.id) for u in after} == {
            bench.ids["alice"]
        }
        clearance = await StaffingClearanceService(bench.db).on_day(
            bench.org_id, await bench.member(), date.today()
        )
        assert clearance.applies is False


@pytest.mark.integration
class TestComingBack:
    async def test_they_start_not_cleared_and_are_told(self, bench):
        await bench.retire()
        bench.sent.clear()
        answer = await bench.back()
        assert answer.status_code == 200, answer.text
        body = answer.json()
        assert (body["retired_on"], body["no_longer_rides"]) == (None, False)
        assert body["compliance_exempt"] is False
        [hold] = await bench.holds()
        assert (hold.state, hold.cause) == (HoldState.IN_EFFECT, RETURNED_CAUSE)
        [mail] = bench.mail()
        assert "brought you back from Retired" in mail["html"]
        assert "marked you as not cleared" not in mail["html"]

    async def test_they_can_retire_and_come_back_again(self, bench):
        """Retired a second time before anyone cleared them, their first
        return is closed, or it would refuse the next one."""
        await bench.retire()
        await bench.back()
        assert (await bench.retire()).status_code == 200
        [first] = await bench.holds()
        assert first.state == HoldState.ENDED
        answer = await bench.back()
        assert answer.status_code == 200, answer.text
        states = sorted(hold.state.value for hold in await bench.holds())
        assert states == ["ended", "in_effect"]

    async def test_not_cleared_until_they_are_in_compliance(self, bench):
        await bench.cpr_required()
        await bench.retire()
        await bench.back()
        hold_id = str((await bench.holds())[0].id)

        refused = await bench.clear(hold_id)
        assert refused.status_code == 400
        assert "CPR card" in refused.json()["detail"]
        assert (await bench.holds())[0].state is HoldState.IN_EFFECT

        await bench.cpr_earned()
        cleared = await bench.clear(hold_id)
        assert cleared.status_code == 200, cleared.text
        assert cleared.json()["clearance"]["cleared"] is True

    async def test_the_daily_run_notices_and_takes_it_back(self, bench):
        await bench.cpr_required()
        await bench.retire()
        await bench.back()
        org = await bench.db.get(Organization, bench.org_id)
        await follow_returns(bench.db, org)
        assert (await bench.holds())[0].fixed_at is None

        await bench.cpr_earned()
        await follow_returns(bench.db, org)
        first = (await bench.holds())[0].fixed_at
        await follow_returns(bench.db, org)
        assert first is not None
        assert (await bench.holds())[0].fixed_at == first

        await bench.db.execute(
            update(TrainingRecord)
            .where(TrainingRecord.organization_id == bench.org_id)
            .values(expiration_date=date.today() - timedelta(days=1))
        )
        await bench.db.commit()
        await follow_returns(bench.db, org)
        assert (await bench.holds())[0].fixed_at is None

    async def test_an_administrative_member_has_no_clearance_to_lose(self, bench):
        await bench.db.execute(
            update(User)
            .where(User.id == bench.ids["alice"])
            .values(member_class="administrative", membership_type="administrative")
        )
        await bench.db.commit()
        await bench.retire()
        bench.sent.clear()
        assert (await bench.back()).status_code == 200
        assert await bench.holds() == []
        assert bench.mail()[0]["subject"] == "You are no longer marked as Retired"

    async def test_nobody_brings_themselves_back(self, bench):
        await bench.db.execute(
            update(User)
            .where(User.id == bench.ids["chief"])
            .values(retired_on=date(2026, 1, 1))
        )
        await bench.db.commit()
        assert (await bench.back("chief")).status_code == 400


@pytest.mark.integration
class TestQuorum:
    async def _measure(self, bench, *, days_from_now=1, **minutes_settings):
        org = await bench.db.get(Organization, bench.org_id)
        org.settings = {"minutes": minutes_settings}
        minutes = MeetingMinutes(
            organization_id=bench.org_id,
            title="Monthly",
            meeting_date=datetime.now(timezone.utc) + timedelta(days=days_from_now),
            created_by=bench.ids["chief"],
            quorum_type="percentage",
            quorum_threshold=50.0,
            attendees=[
                {"user_id": bench.ids["alice"], "name": "Alice", "status": "present"},
                {"user_id": bench.ids["bob"], "name": "Bob", "status": "present"},
                {"user_id": None, "name": "Former", "status": "present"},
            ],
        )
        bench.db.add(minutes)
        await bench.db.commit()
        return await QuorumService(bench.db).calculate_quorum(
            str(minutes.id), bench.org_id
        )

    async def test_retired_members_are_on_neither_side(self, bench):
        await bench.retire()
        _met, present, required, basis = await self._measure(bench)
        assert (present, required) == (2, 1)
        assert "50% of 2 active members" in basis

    async def test_a_meeting_before_they_were_marked_still_counts_them(self, bench):
        """Whatever date the officer enters."""
        await bench.retire(retired_on="2020-01-01")
        _met, present, required, basis = await self._measure(bench, days_from_now=-1)
        assert (present, required) == (3, 2)
        assert "50% of 3 active members" in basis

    async def test_a_meeting_while_they_were_retired_stays_without_them(self, bench):
        await bench.retire()
        await bench.db.execute(
            update(User)
            .where(User.id == bench.ids["alice"])
            .values(retired_recorded_at=datetime.now(timezone.utc) - timedelta(days=9))
        )
        await bench.back()
        _met, present, required, _basis = await self._measure(bench, days_from_now=-1)
        assert (present, required) == (2, 1)
        _met, present, required, _basis = await self._measure(bench, days_from_now=1)
        assert (present, required) == (3, 2)

    async def test_unless_the_department_counts_them(self, bench):
        await bench.retire()
        _met, present, required, basis = await self._measure(
            bench, quorum_counts_retired=True
        )
        assert (present, required) == (3, 2)
        assert "50% of 3 active members" in basis
        assert "retired members counted" in basis


@pytest.mark.unit
class TestVoting:
    def _member(self, **over):
        fields = {
            "member_class": "operational",
            "member_status": "life",
            "membership_type": "life",
            "retired_on": date(2026, 5, 1),
            "retired_recorded_at": datetime(2026, 5, 4, 12, tzinfo=timezone.utc),
            "member_status_since": datetime(2010, 1, 1, tzinfo=timezone.utc),
            **over,
        }
        return SimpleNamespace(**fields)

    def test_the_retired_row_judges_them(self):
        types = {"life": {}, "retired": {}, "administrative": {}}
        assert member_row_keys(self._member(), types, {}) == ["retired"]
        assert member_row_keys(self._member(retired_on=None), types, {}) == ["life"]
        office = self._member(member_class="administrative")
        assert member_row_keys(office, types, {}) == ["retired", "administrative"]

    def test_rules_that_name_member_types_know_both_words(self):
        assert membership_words(self._member()) == {"life", "retired"}
        assert membership_words(self._member(retired_on=None)) == {"life"}

    def test_a_wait_counts_from_the_day_it_was_recorded(self):
        # Not from ``retired_on``: whoever marks them chooses that day, and
        # shortening a wait takes elections.manage.
        start = wait_start_for(
            self._member(),
            [],
            ZoneInfo("UTC"),
            by_class=False,
            counted_from="type",
        )
        assert start == date(2026, 5, 4)


@pytest.mark.unit
class TestRetiredIsNotAStanding:
    def test_a_profile_save_cannot_choose_it(self):
        with pytest.raises(ValidationError, match="not a membership status"):
            UserUpdate(member_status="retired")

    def test_nor_can_a_tier_change(self):
        with pytest.raises(ValidationError, match="not a membership status"):
            member_status.MembershipTypeChangeRequest(membership_type="Retired")
