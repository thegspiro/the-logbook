"""Cleared for duty, standards to adopt from, and what members see (2026-12-14).

Owner decisions:

* only requirements marked ``required_for_duty`` decide whether a member is
  cleared for duty, graded the same way as everywhere else, grace included;
* NFPA 1582 ships as a library a department adopts components from, once;
* each department chooses what members see of their own screenings:
  the determination only, their standing (the default), or the full record.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text

from app.api.v1.endpoints import medical_screening as ep
from app.core.utils import MAX_ERROR_DETAIL_LENGTH
from app.models.audit import AuditLog
from app.models.medical_screening import (
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.models.user import Organization, Position
from app.schemas.medical_screening import (
    MedicalScreeningSettings,
    MyAppointmentSet,
    ScreeningRequirementCreate,
)
from app.services.medical_screening_service import (
    MedicalScreeningService,
    deciding_records,
)
from app.services.organization_service import OrganizationService
from app.services.screening_member_view import get_member_view, set_member_view
from app.services.screening_self_service import ScreeningSelfService
from app.services.screening_standards import (
    NFPA_1582,
    StandardAdoptionConflict,
    adopt_components,
)

pytestmark = pytest.mark.integration


def _uid() -> str:
    return str(uuid.uuid4())


def _today() -> date:
    # The test departments keep UTC; read as each test runs (pitfall #40).
    return datetime.now(timezone.utc).date()


async def _org(db, extra_settings=None) -> str:
    org_id = _uid()
    settings = {"modules": {"medical_screening": True, "_user_configured": True}}
    settings.update(extra_settings or {})
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"dc-{org_id[:8]}", "settings": json.dumps(settings)},
    )
    return org_id


async def _member(db, org_id) -> str:
    member_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Jordan', 'Avery', :em, 'x', 'active')"
        ),
        {
            "id": member_id,
            "org": org_id,
            "un": f"m-{member_id[:8]}",
            "em": f"m-{member_id[:8]}@test.com",
        },
    )
    return member_id


async def _requirement(
    db, org_id, name="Annual Physical", duty=True, roles=None, grace=0
) -> ScreeningRequirement:
    requirement = ScreeningRequirement(
        id=_uid(),
        organization_id=org_id,
        name=name,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        frequency_months=12,
        applies_to_roles=roles,
        grace_period_days=grace,
        required_for_duty=duty,
    )
    db.add(requirement)
    await db.flush()
    return requirement


async def _passed(
    db,
    org_id,
    member_id,
    requirement,
    completed: date,
    status=ScreeningStatus.PASSED,
    **fields,
):
    record = ScreeningRecord(
        id=_uid(),
        organization_id=org_id,
        user_id=member_id,
        requirement_id=requirement.id,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        status=status,
        completed_date=completed,
        **fields,
    )
    db.add(record)
    await db.flush()
    # created_at is a server default. MariaDB returns it from the INSERT;
    # MySQL 8 has no RETURNING, so it stays expired, and the synchronous
    # deciding_records() reading it would attempt IO outside the event loop.
    await db.refresh(record)
    return record


async def _give_position(db, org_id, member_id, slug):
    position = Position(
        id=_uid(),
        organization_id=org_id,
        name=slug.replace("_", " ").title(),
        slug=slug,
        permissions=[],
        created_at=datetime.now(timezone.utc),
    )
    db.add(position)
    await db.flush()
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": member_id, "p": position.id},
    )


def _caller(org_id, member_id):
    return SimpleNamespace(
        id=member_id,
        organization_id=org_id,
        username="member",
        positions=[],
        roles=[],
        rank=None,
    )


async def _clearance(db, org_id, member_id, as_of=None):
    states = await MedicalScreeningService(db).duty_clearance(
        org_id, [member_id], as_of=as_of
    )
    return states.get(member_id)


class TestDutyClearance:
    async def test_no_duty_requirement_is_not_applicable_not_cleared(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _requirement(db_session, org, duty=False)

        assert await _clearance(db_session, org, member) == "not_applicable"

    async def test_an_unmet_duty_requirement_is_not_cleared(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _requirement(db_session, org)

        assert await _clearance(db_session, org, member) == "not_cleared"

    async def test_a_met_duty_requirement_is_cleared(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org)
        await _passed(db_session, org, member, physical, _today() - timedelta(days=10))

        assert await _clearance(db_session, org, member) == "cleared"

    async def test_a_members_own_entry_does_not_clear_them(self, db_session):
        """Not even over the failed result it was entered to replace."""
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org)
        await _passed(
            db_session,
            org,
            member,
            physical,
            _today() - timedelta(days=20),
            status=ScreeningStatus.FAILED,
        )
        await _passed(
            db_session,
            org,
            member,
            physical,
            _today() - timedelta(days=2),
            self_recorded=True,
        )

        assert await _clearance(db_session, org, member) == "not_cleared"

    async def test_their_entry_clears_them_once_reviewed(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org)
        entry = await _passed(
            db_session,
            org,
            member,
            physical,
            _today() - timedelta(days=2),
            self_recorded=True,
        )
        entry.self_recorded = False
        await db_session.flush()

        assert await _clearance(db_session, org, member) == "cleared"

    async def test_an_unmet_requirement_not_for_duty_does_not_count(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org)
        await _passed(db_session, org, member, physical, _today() - timedelta(days=10))
        await _requirement(db_session, org, name="Psychological", duty=False)

        assert await _clearance(db_session, org, member) == "cleared"

    async def test_inside_the_grace_period_is_cleared(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org, grace=30)
        # Due ten days ago, inside a 30-day grace period.
        await _passed(
            db_session,
            org,
            member,
            physical,
            _today() - timedelta(days=400),
            expiration_date=_today() - timedelta(days=10),
        )

        assert await _clearance(db_session, org, member) == "cleared"

    async def test_past_the_grace_period_is_not_cleared(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org, grace=5)
        await _passed(
            db_session,
            org,
            member,
            physical,
            _today() - timedelta(days=400),
            expiration_date=_today() - timedelta(days=10),
        )

        assert await _clearance(db_session, org, member) == "not_cleared"

    async def test_graded_on_a_later_date_it_lapses(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org)
        await _passed(
            db_session,
            org,
            member,
            physical,
            _today() - timedelta(days=300),
            expiration_date=_today() + timedelta(days=5),
        )

        assert await _clearance(db_session, org, member) == "cleared"
        later = _today() + timedelta(days=6)
        assert await _clearance(db_session, org, member, as_of=later) == "not_cleared"

    async def test_a_pass_dated_after_the_day_does_not_clear_yet(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org)
        exam_day = _today() + timedelta(days=7)
        await _passed(db_session, org, member, physical, exam_day)

        assert await _clearance(db_session, org, member) == "not_cleared"
        assert await _clearance(db_session, org, member, as_of=exam_day) == "cleared"

    async def test_a_failure_dated_after_the_day_does_not_supersede_yet(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org)
        await _passed(db_session, org, member, physical, _today() - timedelta(days=30))
        retest_day = _today() + timedelta(days=7)
        await _passed(
            db_session,
            org,
            member,
            physical,
            retest_day,
            status=ScreeningStatus.FAILED,
        )

        assert await _clearance(db_session, org, member) == "cleared"
        assert (
            await _clearance(db_session, org, member, as_of=retest_day) == "not_cleared"
        )

    async def test_the_expiring_list_picks_the_result_in_effect_that_day(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        physical = await _requirement(db_session, org)
        current = await _passed(
            db_session, org, member, physical, _today() - timedelta(days=30)
        )
        upcoming = await _passed(
            db_session, org, member, physical, _today() + timedelta(days=7)
        )

        today = deciding_records([current, upcoming], as_of=_today())
        next_week = deciding_records(
            [current, upcoming], as_of=_today() + timedelta(days=7)
        )

        assert [r.id for r in today.values()] == [current.id]
        assert [r.id for r in next_week.values()] == [upcoming.id]

    async def test_a_duty_requirement_for_another_position_does_not_apply(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _give_position(db_session, org, member, "driver")
        await _requirement(db_session, org, roles=["interior_firefighter"])

        assert await _clearance(db_session, org, member) == "not_applicable"

    async def test_a_duty_requirement_for_their_position_applies(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _give_position(db_session, org, member, "interior_firefighter")
        await _requirement(db_session, org, roles=["interior_firefighter"])

        assert await _clearance(db_session, org, member) == "not_cleared"

    async def test_a_member_of_another_department_gets_no_answer(self, db_session):
        org = await _org(db_session)
        other = await _org(db_session)
        outsider = await _member(db_session, other)
        await _requirement(db_session, org)

        states = await MedicalScreeningService(db_session).duty_clearance(
            org, [outsider]
        )

        assert states == {}


class TestRequirementFields:
    async def test_create_stores_the_duty_flag_and_reference(self, db_session):
        org = await _org(db_session)

        requirement = await MedicalScreeningService(db_session).create_requirement(
            org,
            ScreeningRequirementCreate(
                name="State physical",
                screening_type="physical_exam",
                required_for_duty=True,
                standard_reference="  State code 27-23  ",
            ),
        )

        assert requirement.required_for_duty is True
        assert requirement.standard_reference == "State code 27-23"
        assert requirement.standard_component_key is None

    async def test_a_blank_reference_is_stored_as_null(self, db_session):
        org = await _org(db_session)

        requirement = await MedicalScreeningService(db_session).create_requirement(
            org,
            ScreeningRequirementCreate(
                name="Physical", screening_type="physical_exam", standard_reference=" "
            ),
        )

        assert requirement.standard_reference is None
        assert requirement.required_for_duty is False


class TestAdoptingAStandard:
    async def test_creates_the_chosen_components_labelled_with_the_standard(
        self, db_session
    ):
        org = await _org(db_session)

        created, skipped = await adopt_components(
            db_session,
            org,
            NFPA_1582,
            [("nfpa1582.physical_exam", True), ("nfpa1582.hearing", False)],
        )

        assert skipped == []
        by_key = {r.standard_component_key: r for r in created}
        assert set(by_key) == {"nfpa1582.physical_exam", "nfpa1582.hearing"}
        exam = by_key["nfpa1582.physical_exam"]
        assert exam.name == "Physical examination"
        assert exam.standard_reference == "NFPA 1582"
        assert exam.required_for_duty is True
        assert exam.frequency_months == 12
        assert by_key["nfpa1582.hearing"].required_for_duty is False

    async def test_adopting_again_skips_what_is_already_there(self, db_session):
        org = await _org(db_session)
        await adopt_components(
            db_session, org, NFPA_1582, [("nfpa1582.physical_exam", True)]
        )

        created, skipped = await adopt_components(
            db_session,
            org,
            NFPA_1582,
            [("nfpa1582.physical_exam", False), ("nfpa1582.vision", False)],
        )

        assert [r.standard_component_key for r in created] == ["nfpa1582.vision"]
        assert skipped == ["nfpa1582.physical_exam"]
        count = (
            await db_session.execute(
                select(ScreeningRequirement).where(
                    ScreeningRequirement.organization_id == org,
                    ScreeningRequirement.standard_component_key
                    == "nfpa1582.physical_exam",
                )
            )
        ).all()
        assert len(count) == 1

    async def test_another_department_adopts_independently(self, db_session):
        first = await _org(db_session)
        second = await _org(db_session)
        await adopt_components(
            db_session, first, NFPA_1582, [("nfpa1582.physical_exam", True)]
        )

        created, skipped = await adopt_components(
            db_session, second, NFPA_1582, [("nfpa1582.physical_exam", True)]
        )

        assert len(created) == 1
        assert skipped == []

    async def test_an_unknown_component_creates_nothing(self, db_session):
        org = await _org(db_session)

        with pytest.raises(ValueError, match="has no component made_up"):
            await adopt_components(
                db_session,
                org,
                NFPA_1582,
                [("nfpa1582.physical_exam", True), ("made_up", False)],
            )

        rows = (
            await db_session.execute(
                select(ScreeningRequirement).where(
                    ScreeningRequirement.organization_id == org
                )
            )
        ).all()
        assert rows == []

    async def test_many_unknown_components_still_fit_the_refusal(self, db_session):
        # The keys come from the request; joined whole, enough of them run past
        # the detail cap and the client is told only "An unexpected error".
        org = await _org(db_session)
        made_up = [(f"made_up_component_{n:03d}", False) for n in range(40)]

        with pytest.raises(ValueError, match="has no component") as refused:
            await adopt_components(db_session, org, NFPA_1582, made_up)

        assert len(str(refused.value)) <= MAX_ERROR_DETAIL_LENGTH
        assert str(refused.value).endswith("more")

    async def test_a_concurrent_adoption_is_a_conflict(self, db_session):
        org = await _org(db_session)
        # The row another officer's request committed between our read of
        # what is adopted and our insert.
        db_session.add(
            ScreeningRequirement(
                id=_uid(),
                organization_id=org,
                name="Physical examination",
                screening_type=ScreeningType.PHYSICAL_EXAM,
                standard_component_key="nfpa1582.physical_exam",
            )
        )
        await db_session.flush()

        async def nothing_adopted(_db, _org_id):
            return {}

        import app.services.screening_standards as standards

        original = standards.adopted_components
        standards.adopted_components = nothing_adopted
        try:
            with pytest.raises(StandardAdoptionConflict):
                await adopt_components(
                    db_session, org, NFPA_1582, [("nfpa1582.physical_exam", True)]
                )
        finally:
            standards.adopted_components = original

    async def test_the_list_marks_what_this_department_adopted(self, db_session):
        org = await _org(db_session)
        created, _ = await adopt_components(
            db_session, org, NFPA_1582, [("nfpa1582.ecg", False)]
        )

        standards = await ep.list_standards(
            db=db_session, current_user=_caller(org, _uid())
        )

        (nfpa,) = standards
        adopted = {
            c.key: c.adopted_requirement_id
            for c in nfpa.components
            if c.adopted_requirement_id
        }
        assert adopted == {"nfpa1582.ecg": created[0].id}


class TestTheMemberViewSetting:
    async def test_defaults_to_standing(self, db_session):
        org = await _org(db_session)

        assert await get_member_view(db_session, org) == "standing"

    async def test_an_unreadable_value_reads_as_the_default(self, db_session):
        org = await _org(db_session, {"medical_screening": {"member_view": "all"}})

        assert await get_member_view(db_session, org) == "standing"

    async def test_saving_keeps_the_other_settings(self, db_session):
        org = await _org(db_session)

        await set_member_view(db_session, org, "full")

        stored = (
            await db_session.execute(
                select(Organization.settings).where(Organization.id == org)
            )
        ).scalar_one()
        assert stored["medical_screening"] == {"member_view": "full"}
        assert stored["modules"]["medical_screening"] is True

    async def test_an_unknown_view_is_refused(self, db_session):
        org = await _org(db_session)

        with pytest.raises(ValueError, match="Unknown member view"):
            await set_member_view(db_session, org, "everything")

    async def test_organization_settings_cannot_set_it(self, db_session):
        # The member view has its own endpoint behind medical_screening.manage;
        # the general settings route accepts extra keys and must not be a way
        # around that permission.
        org = await _org(db_session)

        await OrganizationService(db_session).update_organization_settings(
            org, {"medical_screening": {"member_view": "full"}}
        )

        assert await get_member_view(db_session, org) == "standing"

    async def test_the_settings_endpoint_round_trips(self, db_session):
        org = await _org(db_session)
        caller = _caller(org, _uid())

        await ep.update_settings(
            MedicalScreeningSettings(member_view="determination"),
            db=db_session,
            current_user=caller,
        )

        got = await ep.get_settings(db=db_session, current_user=caller)
        assert got.member_view == "determination"


class TestWhatTheMemberSees:
    async def _scene(self, db, view):
        org = await _org(db, {"medical_screening": {"member_view": view}})
        member = await _member(db, org)
        physical = await _requirement(db, org)
        await _passed(
            db,
            org,
            member,
            physical,
            _today() - timedelta(days=10),
            provider_name="Dr. Example",
            result_summary="Fit for full duty",
        )
        await _requirement(db, org, name="Psychological", duty=False)
        return org, member

    async def test_determination_lists_nothing_but_the_determination(self, db_session):
        org, member = await self._scene(db_session, "determination")

        mine = await ScreeningSelfService(db_session).list_mine(org, member)

        assert mine.member_view == "determination"
        assert mine.duty_clearance == "cleared"
        assert mine.items == []

    async def test_determination_reports_no_counts(self, db_session):
        org, member = await self._scene(db_session, "determination")

        summary = await MedicalScreeningService(db_session).get_my_compliance_summary(
            org, member
        )

        assert summary.duty_clearance == "cleared"
        assert summary.total_requirements is None
        assert summary.non_compliant_count is None
        assert summary.is_fully_compliant is None
        assert summary.days_until_next_expiration is None

    async def test_determination_refuses_booking_their_own(self, db_session):
        org, member = await self._scene(db_session, "determination")
        physical = (
            await db_session.execute(
                select(ScreeningRequirement).where(
                    ScreeningRequirement.organization_id == org,
                    ScreeningRequirement.name == "Annual Physical",
                )
            )
        ).scalar_one()

        with pytest.raises(HTTPException) as refused:
            await ep.set_my_appointment(
                physical.id,
                MyAppointmentSet(scheduled_date=_today() + timedelta(days=3)),
                db=db_session,
                current_user=_caller(org, member),
            )

        assert refused.value.status_code == 403

    async def test_standing_is_the_page_as_before(self, db_session):
        org, member = await self._scene(db_session, "standing")

        mine = await ScreeningSelfService(db_session).list_mine(org, member)
        summary = await MedicalScreeningService(db_session).get_my_compliance_summary(
            org, member
        )

        assert mine.member_view == "standing"
        assert sorted(i.requirement_name for i in mine.items) == [
            "Annual Physical",
            "Psychological",
        ]
        assert summary.total_requirements == 2
        assert summary.non_compliant_count == 1
        assert summary.duty_clearance == "cleared"

    async def test_standing_does_not_open_their_records(self, db_session):
        org, member = await self._scene(db_session, "standing")

        with pytest.raises(HTTPException) as refused:
            await ep.list_my_records(db=db_session, current_user=_caller(org, member))

        assert refused.value.status_code == 403

    async def test_full_opens_their_own_records_with_detail(self, db_session):
        org, member = await self._scene(db_session, "full")
        someone_else = await _member(db_session, org)
        physical = (
            await db_session.execute(
                select(ScreeningRequirement).where(
                    ScreeningRequirement.organization_id == org,
                    ScreeningRequirement.name == "Annual Physical",
                )
            )
        ).scalar_one()
        await _passed(
            db_session,
            org,
            someone_else,
            physical,
            _today(),
            result_summary="Another member's result",
        )

        records = await ep.list_my_records(
            db=db_session, current_user=_caller(org, member)
        )

        assert [(r.user_id, r.result_summary, r.provider_name) for r in records] == [
            (member, "Fit for full duty", "Dr. Example")
        ]

    async def test_opening_their_records_is_audited(self, db_session):
        org, member = await self._scene(db_session, "full")

        await ep.list_my_records(db=db_session, current_user=_caller(org, member))

        events = (
            (
                await db_session.execute(
                    select(AuditLog).where(
                        AuditLog.user_id == member,
                        AuditLog.event_type == "medical_screening.my_records_viewed",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(events) == 1
        assert events[0].event_data["record_count"] == 1
