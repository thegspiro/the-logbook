"""How a member in training starts not cleared, and what ends it.

Owner decision 2026-12-27: a new probationary member starts not cleared to
staff, and completing a training program the department chose clears them. Both
are the department's to change, and the member is emailed every time.
"""

import uuid
from unittest.mock import MagicMock, patch

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.organizations import update_clearance_settings
from app.api.v1.endpoints.users import create_member
from app.models.audit import AuditLog
from app.models.staffing_hold import HoldReason, HoldState, StaffingHold
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    ProgramRequirement,
    ProgramStructureType,
    RequirementFrequency,
    RequirementProgress,
    RequirementType,
    TrainingProgram,
    TrainingRequirement,
)
from app.models.user import Organization, Position, User, UserStatus
from app.schemas.organization import ClearanceSettings
from app.schemas.training_program import RequirementProgressUpdate
from app.schemas.user import AdminUserCreate
from app.services.clearance_policy import ClearancePolicy
from app.services.clearance_watch import watch_lapses
from app.services.email_service import EmailService
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.organization_service import OrganizationService
from app.services.staffing_clearance_service import StaffingClearanceService
from app.services.training_program_service import TrainingProgramService

pytestmark = pytest.mark.integration


@pytest.fixture
def sent(monkeypatch):
    messages = []

    async def send_email(self, to_emails, subject, html_body, **kwargs):
        messages.append({"to": to_emails, "subject": subject, "html": html_body})
        return 1, 0

    monkeypatch.setattr(EmailService, "send_email", send_email)
    return messages


async def _person(db, org, **fields) -> User:
    handle = uuid.uuid4().hex[:8]
    user = User(
        organization_id=org.id,
        username=f"u-{handle}",
        email=f"u-{handle}@example.org",
        first_name="Robin",
        last_name="Recruit",
        password_hash="x",
        status=UserStatus.ACTIVE,
        **{"member_class": "operational", "member_status": "regular", **fields},
    )
    db.add(user)
    await db.flush()
    return user


async def _department(db, **clearance):
    org = Organization(
        name="Recruit FD",
        slug=f"recruit-{uuid.uuid4().hex[:8]}",
        timezone="America/New_York",
        settings={"clearance": clearance} if clearance else {},
    )
    db.add(org)
    await db.flush()
    return org, await _person(db, org)


async def _program(db, org, name="Recruit School") -> TrainingProgram:
    program = TrainingProgram(
        organization_id=org.id,
        name=name,
        structure_type=ProgramStructureType.FLEXIBLE,
        active=True,
    )
    db.add(program)
    await db.flush()
    return program


async def _holds(db, user_id) -> list[StaffingHold]:
    return list(
        await db.scalars(
            select(StaffingHold).where(StaffingHold.user_id == str(user_id))
        )
    )


async def _cleared_emails(sent, user) -> list[str]:
    return [
        m["subject"]
        for m in sent
        if m["to"] == [user.email] and "clear" in m["subject"]
    ]


class TestAddMember:
    async def _add(self, db, org, officer, **fields):
        handle = uuid.uuid4().hex[:8]
        with patch(
            "app.api.v1.endpoints.users._request_origin",
            return_value={"ip_address": "203.0.113.5", "user_agent": "pytest"},
        ):
            return await create_member(
                user_data=AdminUserCreate(
                    username=f"new-{handle}",
                    email=f"new-{handle}@example.org",
                    first_name="New",
                    last_name="Member",
                    password="Corr3ct-Horse-Battery!",
                    send_welcome_email=False,
                    **{
                        "member_class": "operational",
                        "member_status": "probationary",
                        **fields,
                    },
                ),
                background_tasks=BackgroundTasks(),
                request=MagicMock(),
                db=db,
                current_user=officer,
            )

    async def test_a_probationary_member_starts_held_and_is_told(
        self, db_session, sent
    ):
        org, officer = await _department(db_session)
        created = await self._add(db_session, org, officer)

        assert created.starts_not_cleared is True
        (hold,) = await _holds(db_session, created.id)
        assert (hold.reason, hold.state) == (
            HoldReason.IN_TRAINING,
            HoldState.IN_EFFECT,
        )
        # Nobody decided it, so nobody is named as having done so.
        assert hold.confirmed_by is None
        (message,) = [m for m in sent if m["to"] == [created.email]]
        assert message["subject"] == "You are not cleared to staff yet"
        assert "An officer clears you when your training is complete" in message["html"]
        # audit.view is held by people who may not see why somebody is held,
        # and only one reason can hold a member from their first day.
        logged = await db_session.scalar(
            select(AuditLog).where(
                AuditLog.event_type == "user_created",
                AuditLog.event_data["new_user_id"].as_string() == str(created.id),
            )
        )
        assert logged is not None
        assert "clear" not in str(logged.event_data)

    async def test_the_email_names_the_program_route_when_there_is_one(
        self, db_session, sent
    ):
        org, officer = await _department(db_session)
        program = await _program(db_session, org)
        org.settings = {"clearance": {"clearing_program_ids": [str(program.id)]}}
        await db_session.flush()
        await self._add(db_session, org, officer)
        assert "clears you by itself" in sent[0]["html"]

    @pytest.mark.parametrize("deleted", [True, False], ids=["deleted", "inactive"])
    async def test_the_email_offers_no_program_that_cannot_be_taken(
        self, db_session, sent, deleted
    ):
        org, officer = await _department(db_session)
        program = await _program(db_session, org)
        org.settings = {"clearance": {"clearing_program_ids": [str(program.id)]}}
        if deleted:
            await db_session.delete(program)
        else:
            program.active = False
        await db_session.flush()
        await self._add(db_session, org, officer)
        assert "clears you by itself" not in sent[0]["html"]
        assert "An officer clears you when your training is complete" in sent[0]["html"]

    @pytest.mark.parametrize(
        ("clearance", "fields"),
        [
            ({"new_members_start_not_cleared": False}, {}),
            ({}, {"member_status": "regular"}),
            ({}, {"member_class": "administrative"}),
            ({}, {"already_serving": True}),
        ],
        ids=["switched off", "regular", "administrative", "existing roster"],
    )
    async def test_who_starts_cleared(self, db_session, sent, clearance, fields):
        org, officer = await _department(db_session, **clearance)
        created = await self._add(db_session, org, officer, **fields)
        assert created.starts_not_cleared is False
        assert await _holds(db_session, created.id) == []
        assert sent == []

    async def test_an_officer_cannot_add_the_same_reason_twice(self, db_session, sent):
        org, officer = await _department(db_session)
        created = await self._add(db_session, org, officer)
        with pytest.raises(ValueError, match="already not cleared"):
            await StaffingClearanceService(db_session).place_hold(
                str(org.id),
                str(created.id),
                HoldReason.IN_TRAINING,
                "Still in school",
                officer,
            )


class TestConversion:
    async def _convert(self, db, org, officer):
        service = MembershipPipelineService(db)
        prospect = await service.create_prospect(
            organization_id=str(org.id),
            data={
                "first_name": "Devon",
                "last_name": "Marsh",
                "email": f"devon-{uuid.uuid4().hex[:8]}@example.org",
            },
            created_by=str(officer.id),
        )
        return await service.transfer_to_membership(
            str(prospect.id),
            str(org.id),
            str(officer.id),
            member_class="operational",
            member_status="probationary",
        )

    async def test_an_applicant_who_joins_starts_held(self, db_session, sent):
        org, officer = await _department(db_session)
        result = await self._convert(db_session, org, officer)
        assert result["success"], result
        assert "start not cleared to staff" in result["message"]
        (hold,) = await _holds(db_session, result["user_id"])
        assert hold.reason == HoldReason.IN_TRAINING
        # Only once the member exists for good.
        assert "You are not cleared to staff yet" not in [m["subject"] for m in sent]
        await result["_tell_not_cleared"]()
        assert "You are not cleared to staff yet" in [m["subject"] for m in sent]

    async def test_they_are_told_even_after_a_failed_welcome_rolled_back(
        self, db_session, sent
    ):
        """A rollback expires the applicant the conversion was holding."""
        org, officer = await _department(db_session)
        result = await self._convert(db_session, org, officer)
        await db_session.commit()
        await db_session.rollback()
        db_session.expire_all()
        await result["_tell_not_cleared"]()
        assert "You are not cleared to staff yet" in [m["subject"] for m in sent]

    async def test_not_when_the_department_switched_it_off(self, db_session, sent):
        org, officer = await _department(
            db_session, new_members_start_not_cleared=False
        )
        result = await self._convert(db_session, org, officer)
        assert await _holds(db_session, result["user_id"]) == []
        assert "_tell_not_cleared" not in result


class TestCompletingTraining:
    async def _recruit(self, db, *, chosen=True):
        org, officer = await _department(db)
        program = await _program(db, org)
        if chosen:
            org.settings = {"clearance": {"clearing_program_ids": [str(program.id)]}}
        recruit = await _person(db, org, member_status="probationary")
        await StaffingClearanceService(db).start_new_member(recruit)
        enrollment = ProgramEnrollment(
            organization_id=org.id,
            user_id=recruit.id,
            program_id=program.id,
            status=EnrollmentStatus.ACTIVE,
        )
        db.add(enrollment)
        await db.commit()
        return org, officer, recruit, enrollment

    async def _complete(self, db, org, enrollment, officer):
        done, error, _ = await TrainingProgramService(db).complete_enrollment_manually(
            enrollment.id, org.id, "Graduated", completed_by=officer.id
        )
        assert error is None
        assert done is not None

    async def test_it_clears_the_member_and_tells_them(self, db_session, sent):
        org, officer, recruit, enrollment = await self._recruit(db_session)
        await self._complete(db_session, org, enrollment, officer)

        (hold,) = await _holds(db_session, recruit.id)
        assert (hold.state, hold.open_key) == (HoldState.ENDED, None)
        assert hold.end_note == "Completed Recruit School"
        assert await _cleared_emails(sent, recruit) == ["You are cleared to staff"]
        logged = await db_session.scalar(
            select(AuditLog).where(
                AuditLog.event_type == "member_clearance_confirmed",
                AuditLog.event_data["target_user_id"].as_string() == str(recruit.id),
            )
        )
        assert logged is not None
        # Nobody acted, so the department has to be named for its log to list it.
        assert logged.organization_id == str(org.id)
        assert set(logged.event_data) == {"target_user_id", "hold_id"}

    async def test_the_automatic_completion_clears_too(self, db_session, sent):
        org, _, recruit, enrollment = await self._recruit(db_session)
        await TrainingProgramService(db_session)._after_enrollment_completed(enrollment)
        (hold,) = await _holds(db_session, recruit.id)
        assert hold.state == HoldState.ENDED

    async def test_running_twice_tells_them_once(self, db_session, sent):
        org, _, recruit, enrollment = await self._recruit(db_session)
        service = TrainingProgramService(db_session)
        await service._after_enrollment_completed(enrollment)
        await service._after_enrollment_completed(enrollment)
        assert await _cleared_emails(sent, recruit) == ["You are cleared to staff"]

    async def test_a_program_nobody_chose_clears_nobody(self, db_session, sent):
        org, officer, recruit, enrollment = await self._recruit(
            db_session, chosen=False
        )
        await self._complete(db_session, org, enrollment, officer)
        (hold,) = await _holds(db_session, recruit.id)
        assert hold.state == HoldState.IN_EFFECT
        assert await _cleared_emails(sent, recruit) == []

    async def test_something_else_still_holds_them(self, db_session, sent):
        org, officer, recruit, enrollment = await self._recruit(db_session)
        await StaffingClearanceService(db_session).place_hold(
            str(org.id),
            str(recruit.id),
            HoldReason.OFFICER_DECISION,
            "See me",
            officer,
        )
        await db_session.commit()
        await self._complete(db_session, org, enrollment, officer)
        assert await _cleared_emails(sent, recruit) == [
            "You are still not cleared to staff"
        ]
        assert "An officer&#x27;s decision" in sent[-1]["html"]

    async def test_nobody_clears_themselves(self, db_session, sent):
        """An officer in training who marks their own program complete waits
        for another officer, who is told."""
        org, _, recruit, enrollment = await self._recruit(db_session)
        await self._complete(db_session, org, enrollment, recruit)
        (hold,) = await _holds(db_session, recruit.id)
        assert hold.state == HoldState.IN_EFFECT
        assert hold.fixed_at is not None
        assert await _cleared_emails(sent, recruit) == []

        # With no lapse switched on, the daily run still has this to say.
        with patch(
            "app.services.clearance_watch.send_waiting_for_officer",
            return_value=True,
        ) as told, patch(
            "app.api.dependencies.duty_holders", side_effect=lambda users, *_: users
        ):
            await watch_lapses(db_session, org)
        assert told.called

    async def _sign_off(self, db, org, enrollment, signers):
        """Each signer marks one required item complete; the last completes
        the program."""
        rows = []
        for _ in signers:
            requirement = TrainingRequirement(
                organization_id=org.id,
                name="Hose drill",
                requirement_type=RequirementType.SKILLS_EVALUATION,
                frequency=RequirementFrequency.ONE_TIME,
                active=True,
            )
            db.add(requirement)
            await db.flush()
            db.add(
                ProgramRequirement(
                    program_id=enrollment.program_id,
                    requirement_id=requirement.id,
                    is_required=True,
                )
            )
            row = RequirementProgress(
                enrollment_id=enrollment.id, requirement_id=requirement.id
            )
            db.add(row)
            rows.append(row)
        await db.commit()
        service = TrainingProgramService(db)
        for row, signer in zip(rows, signers):
            _, error = await service.update_requirement_progress(
                row.id,
                org.id,
                RequirementProgressUpdate(status="completed"),
                verified_by=signer.id,
                acting_user_id=signer.id,
                can_manage=True,
            )
            assert error is None
        await db.refresh(enrollment)
        assert enrollment.status == EnrollmentStatus.COMPLETED

    @pytest.mark.parametrize("own", ["last", "first"])
    async def test_nobody_signs_themselves_off_into_clearance(
        self, db_session, sent, own
    ):
        """The program completes by itself, on the strength of an item the
        member signed off for themselves."""
        org, officer, recruit, enrollment = await self._recruit(db_session)
        signers = [officer, recruit] if own == "last" else [recruit, officer]
        await self._sign_off(db_session, org, enrollment, signers)
        (hold,) = await _holds(db_session, recruit.id)
        assert hold.state == HoldState.IN_EFFECT
        assert hold.fixed_at is not None
        assert await _cleared_emails(sent, recruit) == []

    async def test_an_officers_sign_offs_clear_the_member(self, db_session, sent):
        org, officer, recruit, enrollment = await self._recruit(db_session)
        await self._sign_off(db_session, org, enrollment, [officer, officer])
        (hold,) = await _holds(db_session, recruit.id)
        assert hold.state == HoldState.ENDED


async def _hold_position(db, org, user, *permissions) -> Position:
    position = Position(
        organization_id=org.id,
        name="Officer",
        slug=f"officer-{uuid.uuid4().hex[:8]}",
        permissions=list(permissions),
    )
    db.add(position)
    await db.refresh(user, ["positions"])
    user.positions.append(position)
    await db.flush()
    return position


class TestSettings:
    async def test_only_who_confirms_clearance_may_choose_a_program(self, db_session):
        """Completing a chosen program ends a hold, so someone who may manage
        members and training but not confirm clearance could clear anybody by
        choosing a program of their own."""
        org, officer = await _department(db_session)
        first = await _program(db_session, org)
        second = await _program(db_session, org, "Quick School")
        position = await _hold_position(db_session, org, officer, "members.manage")

        async def choose(*programs, **more):
            return await update_clearance_settings(
                ClearanceSettings(
                    clearing_program_ids=[item.id for item in programs], **more
                ),
                db_session,
                officer,
            )

        with pytest.raises(HTTPException) as refused:
            await choose(first)
        assert refused.value.status_code == 403
        assert "confirms clearance" in refused.value.detail

        position.permissions = ["members.manage", "members.confirm_clearance"]
        await db_session.flush()
        await choose(first, second)

        # Taking one off clears nobody, and the rest can be saved beside it.
        position.permissions = ["members.manage"]
        await db_session.flush()
        saved = await choose(second, new_members_start_not_cleared=False)
        assert [str(item) for item in saved.clearing_program_ids] == [str(second.id)]
        assert saved.new_members_start_not_cleared is False
        with pytest.raises(HTTPException):
            await choose(first, second)

    async def test_the_general_settings_save_leaves_the_programs_alone(
        self, db_session
    ):
        """It asks for less than choosing a program does."""
        org, _ = await _department(db_session)
        await OrganizationService(db_session).update_organization_settings(
            org.id,
            {
                "clearance": {
                    "clearing_program_ids": [str(uuid.uuid4())],
                    "new_members_start_not_cleared": False,
                }
            },
        )
        await db_session.refresh(org)
        policy = ClearancePolicy.from_settings(org.settings)
        assert policy.clearing_program_ids == frozenset()
        assert policy.new_members_start_not_cleared is False

    async def test_saving_one_part_keeps_the_rest(self, db_session):
        org, officer = await _department(
            db_session, stops={"in_training": {"events": True}}
        )
        await _hold_position(db_session, org, officer, "members.confirm_clearance")
        program = await _program(db_session, org)
        saved = await update_clearance_settings(
            ClearanceSettings(clearing_program_ids=[program.id]), db_session, officer
        )
        assert [str(item) for item in saved.clearing_program_ids] == [str(program.id)]
        await db_session.refresh(org)
        policy = ClearancePolicy.from_settings(org.settings)
        assert policy.clearing_program_ids == {str(program.id)}
        assert policy.as_stops()["in_training"]["events"] is True
        assert policy.new_members_start_not_cleared is True

    async def test_another_departments_program_is_refused(self, db_session):
        other, _ = await _department(db_session)
        theirs = await _program(db_session, other)
        org, officer = await _department(db_session)
        await _hold_position(db_session, org, officer, "members.confirm_clearance")
        with pytest.raises(HTTPException) as refused:
            await update_clearance_settings(
                ClearanceSettings(clearing_program_ids=[theirs.id]), db_session, officer
            )
        assert refused.value.status_code == 400

    async def test_a_program_deleted_since_does_not_block_a_save(self, db_session):
        gone = str(uuid.uuid4())
        _, officer = await _department(db_session, clearing_program_ids=[gone])
        saved = await update_clearance_settings(
            ClearanceSettings(
                clearing_program_ids=[gone], new_members_start_not_cleared=False
            ),
            db_session,
            officer,
        )
        assert saved.new_members_start_not_cleared is False


def test_a_bad_stored_value_keeps_the_default():
    policy = ClearancePolicy.from_settings(
        {
            "clearance": {
                "new_members_start_not_cleared": "no",
                "clearing_program_ids": ["not-an-id", 7],
            }
        }
    )
    assert policy.new_members_start_not_cleared is True
    assert policy.as_settings()["clearing_program_ids"] == []
