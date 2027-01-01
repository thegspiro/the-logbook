"""A training shift: a trainee's seat beside the driver's or the officer's.

Owner decisions of 2026-12-10:

* a shift becomes a training shift by gaining training seats, kept apart from
  the crew's own seats, so a trainee never reads as the qualified member and
  is never counted toward the crew or its minimum staffing;
* a member with an *active* enrollment in a program for the seat may take its
  training seat — by signing up or by being assigned — and nobody else may,
  with no officer override;
* a shift that is already filled is converted in one step: the member is
  moved into the training seat, their assignment kept, and the seat they held
  is open again.

And of 2026-12-22: nobody rides without a seat. A trainee uses a spare seat on
the apparatus, or the crew seat an officer gives up to them, and counts toward
the crew only when cleared for that seat themselves.
"""

import importlib.util
import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.operational_rank import OperationalRank
from app.models.qualification import MemberQualification
from app.models.training import (
    BasicApparatus,
    EnrollmentStatus,
    ProgramEnrollment,
    Shift,
    ShiftAssignment,
    TrainingProgram,
)
from app.models.user import User
from app.services.scheduling_service import SchedulingService, SignupActor
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.utils.positions import (
    UnknownSeatError,
    crew_slots_left,
    given_up_seats,
    normalize_training_positions,
    position_label,
    training_seat_base,
    training_seat_token,
    training_seat_tokens,
)

# Everybody is cleared for firefighter and nothing else. The driver's and the
# officer's seats are reached only through a program.
OPEN_POSITIONS = ["firefighter"]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.mark.unit
class TestTheTrainingSeatToken:
    def test_a_seat_and_its_training_seat_are_different_tokens(self):
        assert training_seat_token("driver") == "training:driver"
        assert training_seat_token("Driver") == "training:driver"
        assert training_seat_base("training:driver") == "driver"
        assert training_seat_base("TRAINING:Driver") == "driver"

    def test_an_ordinary_seat_has_no_base(self):
        assert training_seat_base("driver") is None
        assert training_seat_base("") is None
        assert training_seat_base(None) is None

    def test_there_is_no_training_seat_for_a_training_seat(self):
        assert training_seat_token("training:driver") == ""
        assert normalize_training_positions(["training:driver"]) == []

    def test_a_departments_own_seat_keeps_its_spelling(self):
        assert training_seat_token("Rescue Tech") == "training:Rescue Tech"
        assert training_seat_base("training:Rescue Tech") == "Rescue Tech"

    def test_the_stored_list_has_one_shape(self):
        assert normalize_training_positions(
            ["Driver", {"position": "officer"}, {"position": ""}, 7, None]
        ) == [{"position": "driver"}, {"position": "officer"}]
        assert normalize_training_positions(None) == []
        assert normalize_training_positions({"position": "driver"}) == []

    def test_one_token_per_seat(self):
        assert training_seat_tokens(["driver", "driver", "officer"]) == [
            "training:driver",
            "training:driver",
            "training:officer",
        ]

    def test_the_label_says_it_is_a_training_seat(self):
        assert position_label("training:driver") == "Driving Candidate"
        assert position_label("training:officer") == "Officer Candidate"
        assert (
            position_label("training:rescue_tech", {"rescue_tech": "Rescue Technician"})
            == "Rescue Technician Candidate"
        )


@pytest.fixture
async def dept(db_session: AsyncSession):
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, :name, 'fire_department', :slug, :tz, :settings)"
        ),
        {
            "id": org_id,
            "name": "Training FD",
            "slug": f"training-{org_id[:8]}",
            "tz": "America/New_York",
            "settings": json.dumps({"scheduling": {"open_positions": OPEN_POSITIONS}}),
        },
    )
    users = {}
    for name in ("chief", "dana", "cody", "cara", "fern", "olive", "held"):
        uid = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES "
                "(:id, :org, :un, 'Test', 'User', :em, 'hashed', 'active')"
            ),
            {
                "id": uid,
                "org": org_id,
                "un": f"{name}-{uid[:6]}",
                "em": f"{name}-{uid[:6]}@t.com",
            },
        )
        users[name] = uid

    programs = {}
    for key, target in (("driver", "driver_candidate"), ("officer", "officer")):
        program = TrainingProgram(
            id=_uid(),
            organization_id=org_id,
            name=f"{key.title()} program",
            target_position=target,
        )
        db_session.add(program)
        programs[key] = program.id
    await db_session.flush()

    for name, program, status in (
        # Dana finished the driver program: a qualified driver.
        ("dana", "driver", EnrollmentStatus.COMPLETED),
        # Cody and Cara are driver candidates; Olive is an officer candidate.
        ("cody", "driver", EnrollmentStatus.ACTIVE),
        ("cara", "driver", EnrollmentStatus.ACTIVE),
        ("olive", "officer", EnrollmentStatus.ACTIVE),
        # Held's enrollment is paused, so it grants nothing.
        ("held", "driver", EnrollmentStatus.ON_HOLD),
    ):
        db_session.add(
            ProgramEnrollment(
                id=_uid(),
                organization_id=org_id,
                user_id=users[name],
                program_id=programs[program],
                status=status,
            )
        )
    await db_session.flush()
    return SimpleNamespace(org=org_id, users=users, programs=programs)


async def _shift(svc, dept, *, positions=None, min_staffing=None, days=3):
    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=days)
    data = {
        "shift_date": start.date(),
        "start_time": start,
        "end_time": start + timedelta(hours=12),
    }
    if positions is not None:
        data["positions"] = [{"position": p, "required": True} for p in positions]
    if min_staffing is not None:
        data["min_staffing"] = min_staffing
    shift, err = await svc.create_shift(
        uuid.UUID(dept.org), data, uuid.UUID(dept.users["chief"])
    )
    assert err is None, err
    return shift


async def _training_shift(svc, dept, seats=("driver",), **kwargs):
    shift = await _shift(svc, dept, **kwargs)
    shift, err = await svc.set_training_seats(shift.id, dept.org, list(seats))
    assert err is None, err
    return shift


async def _sign_up(svc, dept, shift, name, position):
    return await svc.create_assignment(
        uuid.UUID(dept.org),
        uuid.UUID(shift.id),
        {"user_id": dept.users[name], "position": position},
        uuid.UUID(dept.users[name]),
        self_signup=True,
    )


async def _assign(svc, dept, shift, name, position, **kwargs):
    return await svc.create_assignment(
        uuid.UUID(dept.org),
        uuid.UUID(shift.id),
        {"user_id": dept.users[name], "position": position},
        uuid.UUID(dept.users["chief"]),
        actor=SignupActor.MANAGER,
        **kwargs,
    )


async def _eligible(db_session, dept, name, shift):
    user = await db_session.get(User, dept.users[name])
    return await ShiftEligibilityService(db_session).get_eligible_positions(
        user, dept.org, str(shift.id)
    )


async def _open(svc, dept, shift):
    return (await svc.open_positions_by_shift(dept.org, [shift]))[str(shift.id)]


CREW = ["officer", "driver", "firefighter"]


@pytest.mark.integration
class TestMakingAShiftATrainingShift:
    async def test_an_ordinary_shift_has_no_training_seat_to_take(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW)

        assert await _eligible(db_session, dept, "cody", shift) == ["firefighter"]
        with pytest.raises(UnknownSeatError):
            await _sign_up(svc, dept, shift, "cody", "training:driver")

    async def test_training_seats_are_kept_apart_from_the_crews(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(
            svc, dept, seats=["Driver", "officer"], positions=CREW
        )

        assert shift.training_positions == [
            {"position": "driver"},
            {"position": "officer"},
        ]
        assert [slot["position"] for slot in shift.positions] == CREW

    async def test_the_response_names_each_seat_and_its_token(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        enriched = svc._enrich_shift_dict(
            {c.key: getattr(shift, c.key) for c in Shift.__table__.columns}, {}
        )
        assert enriched["training_positions"] == [
            {"position": "driver", "seat": "training:driver", "in_place_of": None}
        ]

    async def test_an_empty_list_makes_it_an_ordinary_shift_again(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        shift, err = await svc.set_training_seats(shift.id, dept.org, [])
        assert err is None
        assert shift.training_positions is None

    async def test_a_seat_nobody_defined_is_refused(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW)

        with pytest.raises(UnknownSeatError):
            await svc.set_training_seats(shift.id, dept.org, ["helmsman"])
        await db_session.refresh(shift)
        assert shift.training_positions is None

    async def test_a_finalized_shift_is_not_changed(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW)
        await db_session.execute(
            text("UPDATE shifts SET is_finalized = 1 WHERE id = :id"),
            {"id": shift.id},
        )
        await db_session.commit()

        result, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])
        assert result is None
        assert err == "Shift was finalized"

    async def test_a_seat_somebody_holds_cannot_be_taken_away(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        seated, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        result, err = await svc.set_training_seats(shift.id, dept.org, [])
        assert result is None
        assert "Driving Candidate seat is taken" in err

        ok, err = await svc.delete_assignment(uuid.UUID(seated.id), dept.org)
        assert ok, err
        shift, err = await svc.set_training_seats(shift.id, dept.org, [])
        assert err is None
        assert shift.training_positions is None


@pytest.mark.integration
class TestWhoMayTakeATrainingSeat:
    async def test_a_candidate_is_offered_the_training_seat_and_not_the_real_one(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(
            svc, dept, seats=["driver", "officer"], positions=CREW
        )

        assert await _eligible(db_session, dept, "cody", shift) == [
            "firefighter",
            "training:driver",
        ]
        assert await _eligible(db_session, dept, "olive", shift) == [
            "firefighter",
            "training:officer",
        ]

    async def test_a_qualified_member_and_a_bystander_are_not_offered_it(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        assert await _eligible(db_session, dept, "dana", shift) == [
            "driver",
            "firefighter",
        ]
        assert await _eligible(db_session, dept, "fern", shift) == ["firefighter"]

    async def test_a_paused_enrollment_grants_nothing(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        assert await _eligible(db_session, dept, "held", shift) == ["firefighter"]

    async def test_the_bulk_answer_agrees(self, db_session, dept):
        svc = SchedulingService(db_session)
        training = await _training_shift(svc, dept, positions=CREW)
        ordinary = await _shift(svc, dept, positions=CREW, days=5)
        user = await db_session.get(User, dept.users["cody"])

        answers = await ShiftEligibilityService(db_session).get_eligible_positions_bulk(
            user, dept.org, [str(training.id), str(ordinary.id)]
        )
        assert answers == {
            str(training.id): ["firefighter", "training:driver"],
            str(ordinary.id): ["firefighter"],
        }

    async def test_a_candidate_signs_up_and_the_slot_is_linked_to_their_program(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        seated, err = await _sign_up(svc, dept, shift, "cody", "Training:Driver")
        assert err is None, err
        assert seated.position == "training:driver"
        assert seated.is_training is True
        assert seated.training_program_id == dept.programs["driver"]

    async def test_a_candidate_still_cannot_take_the_real_seat(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        # Refused twice over: not a driver, and the seat beside a training
        # seat is a designated trainer's. The trainer rule answers first.
        seated, err = await _sign_up(svc, dept, shift, "cody", "driver")
        assert seated is None
        assert "designated Driver/Operator trainer" in err

    async def test_a_member_outside_the_program_is_refused_even_by_override(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        for override in (None, True):
            seated, err = await _assign(
                svc, dept, shift, "fern", "training:driver", seat_override=override
            )
            assert seated is None
            assert err == (
                "Member is not enrolled in an active training program for the "
                "Driver/Operator seat, so they cannot take its training seat"
            )
        assert svc.last_assignment_overrode_seat is False

    async def test_one_member_per_training_seat(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        seated, err = await _assign(svc, dept, shift, "cara", "training:driver")
        assert seated is None
        assert err == "Position was filled after this request was submitted"

    async def test_an_officer_trainee_is_never_made_the_shift_officer(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, seats=["officer"], positions=CREW)

        seated, err = await _assign(svc, dept, shift, "olive", "training:officer")
        assert err is None, err
        await db_session.refresh(shift)
        assert shift.shift_officer_id is None


@pytest.mark.integration
class TestATraineeIsNotCountedInTheCrew:
    async def test_the_real_seat_stays_open_and_required(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=["driver"])
        before = await _open(svc, dept, shift)
        assert before.positions == {"driver"}
        assert before.training == {"training:driver"}

        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        after = await _open(svc, dept, shift)
        assert after.positions == {"driver"}
        assert after.training == set()
        still_short = await svc.filter_shifts_with_open_positions(dept.org, [shift])
        assert [s.id for s in still_short] == [shift.id]

        seated, err = await _assign(svc, dept, shift, "dana", "driver")
        assert err is None, err
        assert await svc.filter_shifts_with_open_positions(dept.org, [shift]) == []

    async def test_a_headcount_shift_does_not_count_the_trainee(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, min_staffing=1)
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        assert (await _open(svc, dept, shift)).unnamed_headroom is True
        still_short = await svc.filter_shifts_with_open_positions(dept.org, [shift])
        assert [s.id for s in still_short] == [shift.id]

        # The one crew seat is still there for a member to claim...
        seated, err = await _sign_up(svc, dept, shift, "fern", "firefighter")
        assert err is None, err
        # ...and once it is taken the crew is full, trainee or no trainee.
        assert (await _open(svc, dept, shift)).unnamed_headroom is False
        late, err = await _sign_up(svc, dept, shift, "dana", "firefighter")
        assert late is None
        assert err == "The last seat on this shift was just claimed"

    async def test_a_full_crew_does_not_close_the_training_seat(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, min_staffing=1)
        _, err = await _sign_up(svc, dept, shift, "fern", "firefighter")
        assert err is None, err

        seated, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        assert seated.position == "training:driver"

    async def test_the_open_shift_board_offers_it_to_the_candidate_only(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=["firefighter"])
        _, err = await _sign_up(svc, dept, shift, "fern", "firefighter")
        assert err is None, err
        window = (shift.shift_date - timedelta(days=1), shift.shift_date)

        async def board(name):
            user = await db_session.get(User, dept.users[name])
            return [
                s.id for s in await svc.get_claimable_shifts(user, dept.org, *window)
            ]

        assert await board("cody") == [shift.id]
        assert await board("dana") == []

        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        assert await board("cara") == []


@pytest.mark.integration
class TestWhatTheReviewFound:
    """Each of these was a hole in the first version, found in review."""

    async def test_the_report_is_filed_against_the_seats_own_program(
        self, db_session, dept
    ):
        # Cody is enrolled in both programs. Picking the officer program on the
        # form for a driver training seat must not file the shift against it.
        db_session.add(
            ProgramEnrollment(
                id=_uid(),
                organization_id=dept.org,
                user_id=dept.users["cody"],
                program_id=dept.programs["officer"],
                status=EnrollmentStatus.ACTIVE,
            )
        )
        await db_session.flush()
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        seated, err = await svc.create_assignment(
            uuid.UUID(dept.org),
            uuid.UUID(shift.id),
            {
                "user_id": dept.users["cody"],
                "position": "training:driver",
                "training_program_id": dept.programs["officer"],
            },
            uuid.UUID(dept.users["chief"]),
            actor=SignupActor.MANAGER,
        )

        assert err is None, err
        assert seated.training_program_id == dept.programs["driver"]

    async def test_a_waived_qualification_does_not_waive_enrollment(
        self, db_session, dept
    ):
        # An exchange a reviewer approved over a qualification problem skips
        # the eligibility branch. The training seat still needs the program.
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        refused = await svc._validate_assignment_candidate(
            dept.org,
            shift,
            dept.users["fern"],
            "training:driver",
            enforce_position_eligibility=False,
        )
        allowed = await svc._validate_assignment_candidate(
            dept.org,
            shift,
            dept.users["cody"],
            "training:driver",
            enforce_position_eligibility=False,
        )

        assert refused is not None
        assert "not enrolled" in refused
        assert allowed is None

    async def test_a_crew_seat_named_like_a_training_seat_is_not_granted(
        self, db_session, dept
    ):
        # The department named a crew seat "training:driver". On this shift
        # the token is that crew seat, so an enrollment must not open it.
        svc = SchedulingService(db_session)
        shift = await _training_shift(
            svc, dept, positions=["training:driver", "firefighter"]
        )

        assert "training:driver" not in await _eligible(db_session, dept, "cody", shift)

    async def test_the_shift_list_counts_the_crew_not_the_trainee(
        self, db_session, dept
    ):
        from app.api.v1.endpoints.scheduling import _enrich_shifts

        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=["driver", "firefighter"])
        _, err = await _sign_up(svc, dept, shift, "fern", "firefighter")
        assert err is None, err
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        (listed,) = await _enrich_shifts(svc, dept.org, [shift])

        # One of two crew seats is filled; the trainee is listed, not counted.
        assert listed["attendee_count"] == 1
        assert sorted(seat["position"] for seat in listed["roster"]) == [
            "firefighter",
            "training:driver",
        ]


async def _grant(db_session, dept, name, code, expires_on=None):
    db_session.add(
        MemberQualification(
            id=_uid(),
            organization_id=dept.org,
            user_id=dept.users[name],
            qualification_code=code,
            expires_on=expires_on,
        )
    )
    await db_session.flush()


@pytest.mark.integration
class TestTheTrainerSeat:
    """Beside a training seat, the real seat is a designated trainer's.

    Owner decisions, 2026-12-10: only a member holding the trainer card may
    put themselves in that seat; the trainee may be seated first and the shift
    says a trainer is needed; an officer may seat a non-trainer anyway.
    2026-12-11: the seat is the trainer's from the moment the training seat is
    added, not from the moment a trainee takes it.
    """

    async def test_the_trainer_card_includes_the_seat(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW)
        assert "driver" not in await _eligible(db_session, dept, "fern", shift)

        await _grant(db_session, dept, "fern", "driver_trainer")

        assert "driver" in await _eligible(db_session, dept, "fern", shift)

    async def test_a_driver_without_the_card_cannot_take_the_seat_beside_a_trainee(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        seated, err = await _sign_up(svc, dept, shift, "dana", "driver")

        assert seated is None
        assert "designated Driver/Operator trainer" in err

    async def test_a_trainer_can(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        await _grant(db_session, dept, "fern", "driver_trainer")

        seated, err = await _sign_up(svc, dept, shift, "fern", "driver")

        assert err is None, err
        assert seated.position == "driver"

    async def test_the_seat_is_the_trainers_before_any_trainee_signs_up(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        seated, err = await _sign_up(svc, dept, shift, "dana", "driver")

        assert seated is None
        assert "has a Driver/Operator training seat" in err
        assert "designated Driver/Operator trainer" in err

    async def test_the_seat_is_ordinary_on_a_shift_with_no_training_seat(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW)

        seated, err = await _sign_up(svc, dept, shift, "dana", "driver")

        assert err is None, err
        assert seated.position == "driver"

    async def test_a_training_seat_for_one_seat_leaves_the_others_ordinary(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, seats=("officer",), positions=CREW)

        seated, err = await _sign_up(svc, dept, shift, "dana", "driver")

        assert err is None, err

    async def test_a_driver_seated_before_the_training_seat_was_added_keeps_the_seat(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW)
        seated, err = await _sign_up(svc, dept, shift, "dana", "driver")
        assert err is None, err

        shift, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])

        assert err is None, err
        status = await svc.training_trainer_status(dept.org, [shift])
        assert status == {str(shift.id): {"driver": None}}

    async def test_an_officer_may_seat_a_driver_who_is_not_a_trainer(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        seated, err = await _assign(svc, dept, shift, "dana", "driver")

        assert err is None, err
        # Seated, and the shift still says its trainer is missing.
        status = await svc.training_trainer_status(dept.org, [shift])
        assert status == {str(shift.id): {"driver": None}}

    async def test_a_lapsed_card_makes_nobody_a_trainer(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        await _grant(
            db_session,
            dept,
            "dana",
            "driver_trainer",
            expires_on=shift.shift_date - timedelta(days=1),
        )

        seated, err = await _sign_up(svc, dept, shift, "dana", "driver")

        assert seated is None
        assert "designated Driver/Operator trainer" in err

    async def test_the_officer_seat_follows_the_same_rule(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, seats=("officer",), positions=CREW)
        _, err = await _sign_up(svc, dept, shift, "olive", "training:officer")
        assert err is None, err
        # Both may hold the officer seat; only Fern is a trainer.
        await _grant(db_session, dept, "dana", "officer_in_charge")
        await _grant(db_session, dept, "fern", "officer_trainer")

        refused, err = await _sign_up(svc, dept, shift, "dana", "officer")
        assert refused is None
        assert "designated Officer trainer" in err

        seated, err = await _sign_up(svc, dept, shift, "fern", "officer")
        assert err is None, err

    async def test_the_shift_says_who_the_trainer_is_or_that_one_is_needed(
        self, db_session, dept
    ):
        from app.api.v1.endpoints.scheduling import _enrich_shifts

        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        async def driver_seat():
            (listed,) = await _enrich_shifts(svc, dept.org, [shift])
            (seat,) = listed["training_positions"]
            return seat.get("trainer_needed", False), seat.get("trainer_user_id")

        # Needed from the moment the training seat exists, trainee or not.
        assert await driver_seat() == (True, None)

        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        assert await driver_seat() == (True, None)

        await _grant(db_session, dept, "fern", "driver_trainer")
        _, err = await _sign_up(svc, dept, shift, "fern", "driver")
        assert err is None, err
        assert await driver_seat() == (False, dept.users["fern"])

    async def test_the_signup_offer_leaves_the_seat_out_for_a_non_trainer(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        await _grant(db_session, dept, "fern", "driver_trainer")

        dana = await svc.trainer_gated_seats(dept.users["dana"], dept.org, [shift])
        fern = await svc.trainer_gated_seats(dept.users["fern"], dept.org, [shift])

        assert dana == {str(shift.id): {"driver"}}
        assert fern == {}

    async def test_the_signup_offer_leaves_the_seat_out_with_no_trainee_aboard(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        dana = await svc.trainer_gated_seats(dept.users["dana"], dept.org, [shift])

        assert dana == {str(shift.id): {"driver"}}

    async def test_a_shift_with_no_training_seat_reads_no_settings(
        self, db_session, dept, monkeypatch
    ):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW)

        async def boom(*_args, **_kwargs):
            raise AssertionError("no training seat, so nothing to look up")

        monkeypatch.setattr("app.services.scheduling_service.load_trainer_cards", boom)

        assert await svc._trainer_seats(dept.org, [shift]) == {}

    async def test_open_shifts_leave_out_a_shift_whose_only_opening_is_the_trainers(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=["driver"])
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        await _grant(db_session, dept, "fern", "driver_trainer")

        async def listed(name):
            user = await db_session.get(User, dept.users[name])
            shifts = await svc.get_claimable_shifts(
                user, dept.org, shift.shift_date, shift.shift_date
            )
            return [str(s.id) for s in shifts]

        assert await listed("dana") == []
        assert await listed("fern") == [str(shift.id)]

    async def test_the_evaluator_switch_is_offered_only_for_a_trainer_who_can_file(
        self, db_session, dept
    ):
        from app.api.v1.endpoints.scheduling import _enrich_shifts

        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        await _grant(db_session, dept, "fern", "driver_trainer")
        _, err = await _sign_up(svc, dept, shift, "fern", "driver")
        assert err is None, err

        async def offered():
            (listed,) = await _enrich_shifts(svc, dept.org, [shift])
            (seat,) = listed["training_positions"]
            return seat["trainer_can_evaluate"]

        # Fern holds no training.manage and is not this shift's officer: a
        # draft in her name is one nobody could finish.
        assert await offered() is False

        # As the shift's officer she files its reports.
        shift.shift_officer_id = dept.users["fern"]
        await db_session.flush()
        await db_session.refresh(shift)
        assert await offered() is True

    async def test_the_trainer_can_be_made_the_evaluator_on_the_trainee_report(
        self, db_session, dept
    ):
        # The switch the shift offers an officer: the trainer becomes the
        # evaluator, and the trainee keeps their seat and their program.
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        trainee, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        program_id = trainee.training_program_id

        updated, err = await svc.update_assignment(
            uuid.UUID(trainee.id),
            dept.org,
            {"training_evaluator_id": dept.users["fern"]},
        )

        assert err is None, err
        assert updated.training_evaluator_id == dept.users["fern"]
        assert updated.position == "training:driver"
        assert updated.is_training is True
        assert updated.training_program_id == program_id


@pytest.mark.integration
class TestConvertingAFilledShift:
    async def test_the_member_moves_and_the_seat_they_held_is_open_again(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=["driver", "firefighter"])
        seated, err = await _assign(svc, dept, shift, "cody", "firefighter")
        assert err is None, err
        assert (await _open(svc, dept, shift)).positions == {"driver"}

        moved, err = await svc.move_to_training_seat(seated.id, dept.org, "driver")
        assert err is None, err

        assert moved.id == seated.id
        assert moved.position == "training:driver"
        assert moved.is_training is True
        assert moved.training_program_id == dept.programs["driver"]
        await db_session.refresh(shift)
        assert shift.training_positions == [{"position": "driver"}]
        assert (await _open(svc, dept, shift)).positions == {"driver", "firefighter"}

    async def test_a_free_training_seat_is_used_rather_than_a_second_added(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=["driver", "firefighter"])
        seated, err = await _assign(svc, dept, shift, "cody", "firefighter")
        assert err is None, err

        _, err = await svc.move_to_training_seat(seated.id, dept.org, "driver")
        assert err is None, err
        await db_session.refresh(shift)
        assert shift.training_positions == [{"position": "driver"}]

    async def test_a_second_trainee_gets_a_second_seat(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(
            svc, dept, positions=["driver", "firefighter", "firefighter"]
        )
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        seated, err = await _assign(svc, dept, shift, "cara", "firefighter")
        assert err is None, err

        _, err = await svc.move_to_training_seat(seated.id, dept.org, "driver")
        assert err is None, err
        await db_session.refresh(shift)
        assert shift.training_positions == [
            {"position": "driver"},
            {"position": "driver"},
        ]

    async def test_a_refused_move_leaves_the_shift_exactly_as_it_was(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=["driver", "firefighter"])
        seated, err = await _assign(svc, dept, shift, "fern", "firefighter")
        assert err is None, err

        moved, err = await svc.move_to_training_seat(seated.id, dept.org, "driver")
        assert moved is None
        assert "not enrolled in an active training program" in err

        await db_session.refresh(shift)
        await db_session.refresh(seated)
        assert shift.training_positions is None
        assert seated.position == "firefighter"
        assert seated.is_training is False

    async def test_moving_back_to_a_crew_seat_ends_the_training_slot(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=["driver", "firefighter"])
        seated, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        moved, err = await svc.update_assignment(
            uuid.UUID(seated.id), dept.org, {"position": "firefighter"}
        )
        assert err is None, err
        assert moved.position == "firefighter"
        assert moved.is_training is False
        assert moved.training_program_id is None

    async def test_a_member_already_in_the_seat_is_told_so(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=["driver"])
        seated, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        moved, err = await svc.move_to_training_seat(seated.id, dept.org, "driver")
        assert moved is None
        assert err == "Member is already in that training seat"


@pytest.mark.integration
class TestWhatPassNineFound:
    """App review B19 pass 9 (SCH2-66, SCH2-67)."""

    async def test_an_edit_cannot_take_a_trainee_out_of_the_training_slot(
        self, db_session, dept
    ):
        # SCH2-66: an edit naming only the training fields skipped the rule
        # that a member in a training seat is in a training slot, against the
        # program of their own enrollment.
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        seated, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

        edited, err = await svc.update_assignment(
            uuid.UUID(seated.id),
            dept.org,
            {"is_training": False, "training_program_id": dept.programs["officer"]},
        )

        assert err is None, err
        assert edited.position == "training:driver"
        assert edited.is_training is True
        assert edited.training_program_id == dept.programs["driver"]

    async def test_a_crew_members_training_fields_still_edit(self, db_session, dept):
        # The rule binds training seats only: a crew seat keeps its own
        # training flag, as before.
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)
        seated, err = await _assign(svc, dept, shift, "fern", "firefighter")
        assert err is None, err

        edited, err = await svc.update_assignment(
            uuid.UUID(seated.id), dept.org, {"is_training": True}
        )

        assert err is None, err
        assert edited.is_training is True

    async def test_no_training_seat_is_left_on_a_finalized_shift(
        self, db_session, dept
    ):
        # SCH2-67: the seat was flushed before update_assignment refused the
        # finalized shift, and that refusal does not roll back, so the added
        # seat was left in the session's transaction. Only the request's own
        # rollback kept it out of the database.
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=["driver", "firefighter"])
        seated, err = await _assign(svc, dept, shift, "cody", "firefighter")
        assert err is None, err
        await db_session.execute(
            text("UPDATE shifts SET is_finalized = 1 WHERE id = :id"),
            {"id": shift.id},
        )
        await db_session.commit()

        moved, err = await svc.move_to_training_seat(
            uuid.UUID(seated.id), dept.org, "driver"
        )

        assert moved is None
        assert err == "Shift was finalized"
        await db_session.refresh(shift)
        assert shift.training_positions is None


def _migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    path = next(versions.glob("*_shift_training_positions.py"))
    spec = importlib.util.spec_from_file_location("_shift_training_positions", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


@pytest.fixture
def scratch(monkeypatch):
    migration = _migration()
    table = f"t{uuid.uuid4().hex[:6]}_{migration.SHIFTS}"
    monkeypatch.setattr(migration, "SHIFTS", table)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
            "positions JSON, min_staffing INT) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {table} VALUES "
            """('s1', '[{"position": "driver", "required": true}]', 2), """
            "('s2', NULL, NULL)"
        )
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine, table=table, migration=migration)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


def _rows(scratch, columns: str) -> list[tuple]:
    with scratch.engine.connect() as conn:
        return [
            tuple(row)
            for row in conn.exec_driver_sql(
                f"SELECT {columns} FROM {scratch.table} ORDER BY id"
            )
        ]


@pytest.mark.integration
class TestTheMigration:
    def test_the_column_it_adds_is_the_models(self, scratch):
        column = Shift.__table__.columns[scratch.migration.COLUMN]
        assert isinstance(column.type, sa.JSON)
        assert column.nullable

    def test_shifts_already_there_have_no_training_seats_and_keep_their_crew(
        self, scratch
    ):
        _run(scratch.engine, scratch.migration.upgrade)
        assert _rows(scratch, "id, training_positions, min_staffing") == [
            ("s1", None, 2),
            ("s2", None, None),
        ]
        assert json.loads(_rows(scratch, "positions")[0][0]) == [
            {"position": "driver", "required": True}
        ]

    def test_it_runs_twice_and_back_down_twice(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        assert _rows(scratch, "id, min_staffing") == [("s1", 2), ("s2", None)]


async def _save_settings(db_session, dept, **overrides):
    from app.schemas.scheduling_module_config import ShiftSettingsSchema
    from app.services.scheduling_module_config_service import (
        DEFAULT_SHIFT_SETTINGS,
        SchedulingModuleConfigService,
    )

    payload = dict(DEFAULT_SHIFT_SETTINGS)
    payload.update(overrides)
    await SchedulingModuleConfigService(db_session).update_settings(
        dept.org, ShiftSettingsSchema.model_validate(payload)
    )


@pytest.mark.integration
class TestTheDepartmentNamesItsTrainers:
    """Owner decision, 2026-12-11: any seat can have a trainer, and the
    department says which qualification makes one. A seat with no card named
    is filled as on any shift. The trainer must also be cleared for the seat:
    a card the department picked does not confer it."""

    async def test_a_seat_with_no_card_has_no_trainer_rule(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, seats=("firefighter",), positions=CREW)

        seated, err = await _sign_up(svc, dept, shift, "dana", "firefighter")

        assert err is None, err
        assert await svc.training_trainer_status(dept.org, [shift]) == {}

    async def test_a_card_named_for_a_built_in_seat_is_asked_for(
        self, db_session, dept
    ):
        await _save_settings(
            db_session,
            dept,
            trainer_qualifications={"firefighter": "firefighter_ii"},
        )
        await _grant(db_session, dept, "fern", "firefighter_ii")
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, seats=("firefighter",), positions=CREW)

        refused, err = await _sign_up(svc, dept, shift, "dana", "firefighter")
        assert refused is None
        assert "designated Firefighter trainer" in err

        seated, err = await _sign_up(svc, dept, shift, "fern", "firefighter")
        assert err is None, err
        status = await svc.training_trainer_status(dept.org, [shift])
        assert status == {str(shift.id): {"firefighter": dept.users["fern"]}}

    async def test_clearing_the_drivers_card_lifts_the_rule(self, db_session, dept):
        await _save_settings(db_session, dept, trainer_qualifications={})
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        seated, err = await _sign_up(svc, dept, shift, "dana", "driver")

        assert err is None, err

    async def test_the_departments_own_seat_and_its_own_card(self, db_session, dept):
        from app.services.department_qualification_service import (
            DepartmentQualificationService,
        )

        card = await DepartmentQualificationService(db_session).create(
            dept.org, "Rope Instructor", None, None
        )
        tech = await DepartmentQualificationService(db_session).create(
            dept.org, "Rope Technician", None, None
        )
        await _save_settings(
            db_session,
            dept,
            custom_positions=[
                {
                    "value": "rope_tech",
                    "label": "Rope Tech",
                    "qualifications": [tech.code],
                }
            ],
            trainer_qualifications={"rope_tech": card.code},
        )
        # Dana and Fern may both ride the seat; only Fern instructs.
        await _grant(db_session, dept, "dana", tech.code)
        await _grant(db_session, dept, "fern", tech.code)
        await _grant(db_session, dept, "fern", card.code)
        # Olive holds the instructor's card and is not cleared for the seat.
        await _grant(db_session, dept, "olive", card.code)
        svc = SchedulingService(db_session)
        shift = await _training_shift(
            svc, dept, seats=("rope_tech",), positions=[*CREW, "rope_tech"]
        )

        refused, err = await _sign_up(svc, dept, shift, "dana", "rope_tech")
        assert refused is None
        assert "designated Rope Tech trainer" in err

        refused, err = await _sign_up(svc, dept, shift, "olive", "rope_tech")
        assert refused is None
        assert err

        seated, err = await _sign_up(svc, dept, shift, "fern", "rope_tech")
        assert err is None, err

    async def test_another_departments_setting_is_not_read(self, db_session, dept):
        other = SimpleNamespace(org=_uid())
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug) "
                "VALUES (:id, 'Other FD', 'fire_department', :slug)"
            ),
            {"id": other.org, "slug": f"other-{other.org[:8]}"},
        )
        await _save_settings(db_session, other, trainer_qualifications={})
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW)

        refused, err = await _sign_up(svc, dept, shift, "dana", "driver")

        assert refused is None
        assert "designated Driver/Operator trainer" in err


ENGINE = ["officer", "driver", "firefighter", "firefighter"]
AMBULANCE = ["officer", "driver", "ems", "ems"]


async def _rig(db_session, dept, positions, min_staffing=None) -> str:
    rig_id = _uid()
    db_session.add(
        BasicApparatus(
            id=rig_id,
            organization_id=dept.org,
            unit_number=f"E{rig_id[:4]}",
            name="Engine",
            apparatus_type="engine",
            positions=[{"position": p, "required": True} for p in positions],
            min_staffing=min_staffing,
        )
    )
    await db_session.flush()
    return rig_id


async def _on_rig(svc, dept, rig_id, *, crew=None, training=None, days=3):
    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=days)
    data = {
        "shift_date": start.date(),
        "start_time": start,
        "end_time": start + timedelta(hours=12),
        "apparatus_id": rig_id,
    }
    if crew is not None:
        data["positions"] = [{"position": p, "required": True} for p in crew]
    if training is not None:
        data["training_positions"] = training
    return await svc.create_shift(
        uuid.UUID(dept.org), data, uuid.UUID(dept.users["chief"])
    )


async def _riders(svc, dept, shift):
    from app.api.v1.endpoints.scheduling import _enrich_shifts

    return (await _enrich_shifts(svc, dept.org, [shift]))[0]


IN_A_FIREFIGHTERS_SEAT = [{"position": "driver", "in_place_of": "firefighter"}]


@pytest.mark.unit
class TestTheSeatATraineeUses:
    def test_the_given_up_seat_is_kept_in_the_stored_shape(self):
        assert normalize_training_positions(
            [{"position": "Driver", "in_place_of": "Firefighter", "extra": 1}]
        ) == [{"position": "driver", "in_place_of": "firefighter"}]

    def test_one_seat_of_the_name_is_taken_from_the_crew(self):
        slots = [{"position": p, "required": True} for p in ENGINE]
        left = crew_slots_left(slots, IN_A_FIREFIGHTERS_SEAT)
        assert [slot["position"] for slot in left] == [
            "officer",
            "driver",
            "firefighter",
        ]

    def test_a_seat_the_shift_does_not_require_is_used_first(self):
        slots = [
            {"position": "firefighter", "required": False},
            {"position": "firefighter", "required": True},
        ]
        assert crew_slots_left(slots, IN_A_FIREFIGHTERS_SEAT) == [
            {"position": "firefighter", "required": True}
        ]

    def test_a_seat_the_shift_no_longer_has_reads_as_a_spare(self):
        assert given_up_seats(IN_A_FIREFIGHTERS_SEAT, [{"position": "driver"}]) == [
            None
        ]


@pytest.mark.integration
class TestNobodyRidesWithoutASeat:
    async def test_a_full_engine_refuses_a_fifth_seat(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift, err = await _on_rig(
            svc, dept, await _rig(db_session, dept, ENGINE), crew=ENGINE
        )
        assert err is None, err

        result, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])
        assert result is None
        assert "no spare seat" in err
        await db_session.refresh(shift)
        assert shift.training_positions is None

    async def test_a_spare_seat_is_used_once(self, db_session, dept):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, err = await _on_rig(svc, dept, rig, crew=ENGINE[:3])
        assert err is None, err

        shift, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])
        assert err is None, err
        assert (await _riders(svc, dept, shift))["spare_seats"] == 0

        result, err = await svc.set_training_seats(
            shift.id, dept.org, ["driver", "officer"]
        )
        assert result is None
        assert "no spare seat" in err

    @pytest.mark.parametrize(
        ("crew", "given_up"), [(ENGINE, "firefighter"), (AMBULANCE, "ems")]
    )
    async def test_a_shift_built_as_a_training_shift(
        self, db_session, dept, crew, given_up
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, crew)
        shift, err = await _on_rig(
            svc,
            dept,
            rig,
            training=[{"position": "driver", "in_place_of": given_up}],
        )
        assert err is None, err
        assert shift.training_positions == [
            {"position": "driver", "in_place_of": given_up}
        ]
        # Four seats: officer, driver trainer, driving candidate and one more.
        seats = await _open(svc, dept, shift)
        assert seats.positions == {"officer", "driver", given_up}
        assert seats.training == {"training:driver"}

    async def test_a_shift_built_with_no_seat_for_the_trainee_is_refused(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, err = await _on_rig(svc, dept, rig, training=[{"position": "driver"}])
        assert shift is None
        assert "no spare seat" in err

    async def test_the_trainers_own_seat_is_never_the_one_given_up(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, _ = await _on_rig(svc, dept, rig)
        result, err = await svc.set_training_seats(
            shift.id, dept.org, [{"position": "driver", "in_place_of": "driver"}]
        )
        assert result is None
        assert "qualified member" in err

    async def test_a_crew_member_cannot_take_the_trainees_seat(self, db_session, dept):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, err = await _on_rig(svc, dept, rig, training=IN_A_FIREFIGHTERS_SEAT)
        assert err is None, err
        _, err = await _sign_up(svc, dept, shift, "fern", "firefighter")
        assert err is None, err
        seated, err = await _sign_up(svc, dept, shift, "olive", "firefighter")
        assert seated is None
        assert err

    async def test_a_headcount_shift_holds_the_trainees_seat(self, db_session, dept):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, [], min_staffing=2)
        # A rig that names no seats and no capacity has no limit to hold to.
        shift, err = await _on_rig(svc, dept, rig)
        assert err is None, err
        shift, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])
        assert err is None, err
        assert (await _riders(svc, dept, shift))["spare_seats"] is None

    async def test_a_headcount_shift_is_held_to_the_seating_capacity(
        self, db_session, dept, monkeypatch
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, [], min_staffing=2)
        shift, err = await _on_rig(svc, dept, rig)
        assert err is None, err

        async def three_seats(_org, _ids):
            return {rig: SimpleNamespace(seating_capacity=3, positions=None)}

        monkeypatch.setattr(svc, "_get_apparatus_map", three_seats)
        shift, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])
        assert err is None, err
        for name in ("fern", "olive"):
            _, err = await _assign(svc, dept, shift, name, "firefighter")
            assert err is None, err
        # The third seat is the trainee's, however short-handed the officer is.
        seated, err = await _assign(svc, dept, shift, "cara", "firefighter")
        assert seated is None
        assert err == "Every seat on the apparatus is taken"
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

    async def test_an_edit_that_leaves_the_trainee_no_seat_is_refused(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, _ = await _on_rig(svc, dept, rig, crew=ENGINE[:3])
        shift, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])
        assert err is None, err
        shift_id = shift.id

        result, err = await svc.update_shift(
            uuid.UUID(shift_id),
            dept.org,
            {"positions": [{"position": p, "required": True} for p in ENGINE]},
        )
        assert result is None
        assert "no seat left" in err
        result, err = await svc.update_shift(
            uuid.UUID(shift_id), dept.org, {"notes": "Bring the pump manual"}
        )
        assert err is None, err

    @staticmethod
    def _seats(monkeypatch, svc, rig, capacity):
        async def display(_org, _ids):
            return {rig: SimpleNamespace(seating_capacity=capacity, positions=None)}

        monkeypatch.setattr(svc, "_get_apparatus_map", display)

    async def test_a_crew_list_longer_than_the_engine_is_refused_even_in_a_given_up_seat(
        self, db_session, dept, monkeypatch
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, err = await _on_rig(svc, dept, rig, crew=[*ENGINE, "firefighter"])
        assert err is None, err
        self._seats(monkeypatch, svc, rig, 4)
        result, err = await svc.set_training_seats(
            shift.id, dept.org, IN_A_FIREFIGHTERS_SEAT
        )
        assert result is None
        assert "more crew seats than the apparatus has seats" in err

    async def test_a_shift_bigger_than_the_rig_says_how_many_seats_it_is_short(
        self, db_session, dept, monkeypatch
    ):
        """The screen asks this before offering a trainee's seat.

        ``spare_seats`` is 0 both for a full rig, where a trainee can use a crew
        seat, and for one the crew itself overfills, where every choice is
        refused.
        """
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, AMBULANCE)
        for extra, spare, short in ((-1, 1, 0), (0, 0, 0), (1, 0, 1)):
            crew = [*AMBULANCE, "ems"][: len(AMBULANCE) + extra]
            shift, err = await _on_rig(svc, dept, rig, crew=crew)
            assert err is None, err
            listed = await _riders(svc, dept, shift)
            assert (listed["spare_seats"], listed["seats_short"]) == (spare, short)

    async def test_a_move_on_a_full_ambulance_converts_the_members_own_seat(
        self, db_session, dept, monkeypatch
    ):
        svc = SchedulingService(db_session)
        shift, seated = await self._full_ambulance(db_session, dept, svc)
        self._seats(monkeypatch, svc, shift.apparatus_id, 4)

        moved, err = await svc.move_to_training_seat(seated.id, dept.org, "driver")
        assert err is None, err
        assert moved.id == seated.id
        assert moved.position == "training:driver"
        await db_session.refresh(shift)
        assert shift.training_positions == [
            {"position": "driver", "in_place_of": "ems"}
        ]
        left = [slot["position"] for slot in svc._crew_slots_left(shift)]
        assert sorted(left) == ["driver", "ems", "officer"]

    async def test_a_move_on_a_shift_that_is_too_big_says_so(
        self, db_session, dept, monkeypatch
    ):
        svc = SchedulingService(db_session)
        shift, seated = await self._full_ambulance(db_session, dept, svc)
        self._seats(monkeypatch, svc, shift.apparatus_id, 3)

        moved, err = await svc.move_to_training_seat(seated.id, dept.org, "driver")
        assert moved is None
        assert "more crew seats than the apparatus has seats" in err
        await db_session.refresh(shift)
        assert shift.training_positions is None

    @staticmethod
    async def _full_ambulance(db_session, dept, svc):
        rig = await _rig(db_session, dept, AMBULANCE)
        shift, err = await _on_rig(svc, dept, rig, crew=AMBULANCE)
        assert err is None, err
        rows = [
            ShiftAssignment(
                id=_uid(),
                organization_id=dept.org,
                shift_id=shift.id,
                user_id=dept.users[name],
                position=seat,
            )
            for name, seat in (
                ("dana", "driver"),
                ("olive", "officer"),
                ("fern", "ems"),
                ("cody", "ems"),
            )
        ]
        db_session.add_all(rows)
        await db_session.flush()
        return shift, rows[-1]

    async def test_a_training_seat_can_come_off_a_shift_that_is_too_big(
        self, db_session, dept, monkeypatch
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, err = await _on_rig(
            svc,
            dept,
            rig,
            training=[
                *IN_A_FIREFIGHTERS_SEAT,
                {"position": "officer", "in_place_of": "firefighter"},
            ],
        )
        assert err is None, err
        self._seats(monkeypatch, svc, rig, 3)
        for seats in (IN_A_FIREFIGHTERS_SEAT, []):
            shift, err = await svc.set_training_seats(shift.id, dept.org, seats)
            assert err is None, err

    async def test_a_longer_crew_list_does_not_give_the_engine_more_seats(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, err = await _on_rig(svc, dept, rig, training=IN_A_FIREFIGHTERS_SEAT)
        assert err is None, err
        result, err = await svc.update_shift(
            uuid.UUID(shift.id),
            dept.org,
            {
                "positions": [
                    {"position": p, "required": True} for p in [*ENGINE, "ems"]
                ]
            },
        )
        assert result is None
        assert "no seat left" in err

    async def test_a_crew_list_is_not_a_limit_the_engine_never_stated(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, [])
        shift, err = await _on_rig(svc, dept, rig, crew=ENGINE)
        assert err is None, err
        shift, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])
        assert err is None, err

    async def test_moving_a_headcount_shift_to_a_smaller_rig_counts_who_is_aboard(
        self, db_session, dept, monkeypatch
    ):
        svc = SchedulingService(db_session)
        big = await _rig(db_session, dept, [], min_staffing=1)
        small = await _rig(db_session, dept, [], min_staffing=1)
        shift, err = await _on_rig(svc, dept, big)
        assert err is None, err

        async def display(_org, _ids):
            return {
                big: SimpleNamespace(seating_capacity=4, positions=None),
                small: SimpleNamespace(seating_capacity=2, positions=None),
            }

        monkeypatch.setattr(svc, "_get_apparatus_map", display)
        shift, err = await svc.set_training_seats(shift.id, dept.org, ["driver"])
        assert err is None, err
        for name in ("fern", "olive"):
            _, err = await _assign(svc, dept, shift, name, "firefighter")
            assert err is None, err
        result, err = await svc.update_shift(
            uuid.UUID(shift.id), dept.org, {"apparatus_id": small}
        )
        assert result is None
        assert "no seat left" in err

    @pytest.mark.parametrize("free", [False, True])
    async def test_naming_an_officer_never_moves_the_last_one_into_the_trainees_seat(
        self, db_session, dept, free
    ):
        svc = SchedulingService(db_session)
        db_session.add(
            OperationalRank(
                organization_id=dept.org,
                rank_code="officer_rank",
                display_name="Officer Rank",
                eligible_positions=["officer", "firefighter"],
            )
        )
        await db_session.execute(
            sa.update(User)
            .where(User.id == dept.users["olive"])
            .values(rank="officer_rank")
        )
        rig = await _rig(db_session, dept, ENGINE)
        shift, err = await _on_rig(svc, dept, rig, training=IN_A_FIREFIGHTERS_SEAT)
        assert err is None, err
        db_session.add(
            ShiftAssignment(
                id=_uid(),
                organization_id=dept.org,
                shift_id=shift.id,
                user_id=dept.users["held"],
                position="officer",
            )
        )
        await db_session.flush()
        if not free:
            _, err = await _assign(svc, dept, shift, "fern", "firefighter")
            assert err is None, err
        result, err = await svc.update_shift(
            uuid.UUID(shift.id),
            dept.org,
            {"shift_officer_id": dept.users["olive"]},
        )
        if free:
            assert err is None, err
        else:
            assert result is None
            assert "none free" in err


@pytest.mark.integration
class TestBumpingAMemberForATrainee:
    async def _full(self, db_session, dept):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, err = await _on_rig(svc, dept, rig)
        assert err is None, err
        rows = {}
        for name in ("fern", "olive"):
            rows[name], err = await _assign(svc, dept, shift, name, "firefighter")
            assert err is None, err
        return svc, shift, rows

    async def test_a_taken_seat_needs_a_name(self, db_session, dept):
        svc, shift, _ = await self._full(db_session, dept)
        result, err = await svc.set_training_seats(
            shift.id, dept.org, IN_A_FIREFIGHTERS_SEAT
        )
        assert result is None
        assert "gives up their seat" in err

    async def test_the_named_member_comes_off_and_is_told(
        self, db_session, dept, monkeypatch
    ):
        svc, shift, rows = await self._full(db_session, dept)
        told = []

        async def notify(**kwargs):
            told.append((kwargs["user_id"], kwargs["action"]))

        monkeypatch.setattr(svc, "_notify_shift_decline", notify)
        shift, err = await svc.set_training_seats(
            shift.id,
            dept.org,
            IN_A_FIREFIGHTERS_SEAT,
            remove_assignment_id=rows["olive"].id,
        )
        assert err is None, err
        assert told == [(dept.users["olive"], "removed")]
        roster = (await _riders(svc, dept, shift))["roster"]
        assert [seat["user_id"] for seat in roster] == [dept.users["fern"]]

        seated, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err

    async def test_nobody_is_removed_when_the_seat_is_free(self, db_session, dept):
        svc, shift, rows = await self._full(db_session, dept)
        ok, err = await svc.delete_assignment(uuid.UUID(rows["fern"].id), dept.org)
        assert ok, err
        shift, err = await svc.set_training_seats(
            shift.id,
            dept.org,
            IN_A_FIREFIGHTERS_SEAT,
            remove_assignment_id=rows["olive"].id,
        )
        assert err is None, err
        roster = (await _riders(svc, dept, shift))["roster"]
        assert [seat["user_id"] for seat in roster] == [dept.users["olive"]]

    async def test_a_member_in_another_seat_is_not_removed(self, db_session, dept):
        svc, shift, _ = await self._full(db_session, dept)
        driver, err = await _assign(svc, dept, shift, "dana", "driver")
        assert err is None, err
        result, err = await svc.set_training_seats(
            shift.id,
            dept.org,
            IN_A_FIREFIGHTERS_SEAT,
            remove_assignment_id=driver.id,
        )
        assert result is None
        assert "gives up their seat" in err

    async def test_a_seated_candidate_keeps_the_seat_they_ride_in(
        self, db_session, dept
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, ENGINE)
        shift, _ = await _on_rig(svc, dept, rig)
        seated, err = await _assign(svc, dept, shift, "cody", "firefighter")
        assert err is None, err
        moved, err = await svc.move_to_training_seat(
            uuid.UUID(seated.id), dept.org, "driver"
        )
        assert err is None, err
        await db_session.refresh(shift)
        assert shift.training_positions == IN_A_FIREFIGHTERS_SEAT


@pytest.mark.integration
class TestWhetherATraineeFillsTheSeatTheyRideIn:
    async def _crewed(self, db_session, dept, given_up, crew=ENGINE):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, crew)
        shift, err = await _on_rig(
            svc,
            dept,
            rig,
            training=[{"position": "driver", "in_place_of": given_up}],
        )
        assert err is None, err
        _, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
        assert err is None, err
        return svc, shift

    async def test_a_cleared_firefighter_counts(self, db_session, dept):
        svc, shift = await self._crewed(db_session, dept, "firefighter")
        body = await _riders(svc, dept, shift)
        assert body["attendee_count"] == 1
        seat = body["roster"][0]
        assert (seat["crew_seat"], seat["counts_as_crew"]) == ("firefighter", True)

    async def test_the_shift_panel_reads_the_same_answer(
        self, db_session, dept, monkeypatch
    ):
        from app.api.v1.endpoints import scheduling as scheduling_endpoints

        monkeypatch.setattr(
            scheduling_endpoints, "user_has_permission", lambda *_a, **_k: True
        )
        svc, shift = await self._crewed(db_session, dept, "firefighter")
        caller = SimpleNamespace(id=dept.users["cody"], organization_id=dept.org)
        detail = await scheduling_endpoints.get_shift(
            shift_id=shift.id, db=db_session, current_user=caller
        )
        listed = await _riders(svc, dept, shift)
        assert detail["roster"] == listed["roster"]
        assert detail["roster"][0]["counts_as_crew"] is True

    async def test_a_member_not_cleared_for_the_seat_does_not(self, db_session, dept):
        svc, shift = await self._crewed(db_session, dept, "ems", AMBULANCE)
        body = await _riders(svc, dept, shift)
        assert body["attendee_count"] == 0
        seat = body["roster"][0]
        assert (seat["crew_seat"], seat["counts_as_crew"]) == ("ems", False)

    async def test_a_seat_gated_on_medical_clearance_is_never_filled_by_a_trainee(
        self, db_session, dept, monkeypatch
    ):
        svc, shift = await self._crewed(db_session, dept, "firefighter")

        for enforcement, counts in (("warn", 1), ("block", 0)):

            async def rule(_db, _org, enforcement=enforcement):
                return enforcement, frozenset({"firefighter"})

            monkeypatch.setattr(
                "app.services.scheduling_service.load_medical_clearance_rule", rule
            )
            body = await _riders(svc, dept, shift)
            assert body["attendee_count"] == counts, enforcement

    async def test_a_trainee_barred_from_driving_this_rig_does_not_fill_its_driver_seat(
        self, db_session, dept, monkeypatch
    ):
        svc, shift = await self._crewed(db_session, dept, "firefighter")

        async def barred(_user, _shift, _org, position):
            return "Not qualified on this apparatus" if position else None

        monkeypatch.setattr(svc, "_check_driver_qualification_message", barred)
        assert (await _riders(svc, dept, shift))["attendee_count"] == 0

    async def test_trainees_are_paired_with_seats_in_the_order_they_joined(self):
        svc = SchedulingService(None)
        shift = SimpleNamespace(
            id="s",
            positions=[{"position": p, "required": True} for p in ENGINE],
            training_positions=[
                {"position": "driver", "in_place_of": "firefighter"},
                {"position": "driver"},
            ],
        )
        first, second = (
            SimpleNamespace(
                id=name,
                shift_id="s",
                user_id=name,
                position="training:driver",
                assignment_status="assigned",
                created_at=datetime(2026, 12, day),
            )
            for name, day in (("z", 1), ("a", 2))
        )
        for order in ([first, second], [second, first]):
            assert svc.trainee_riding_seats([shift], order) == {"z": "firefighter"}

    async def test_open_shifts_pair_two_trainees_as_the_roster_does(
        self, db_session, dept, monkeypatch
    ):
        svc = SchedulingService(db_session)
        rig = await _rig(db_session, dept, [*ENGINE, "ems"])
        shift, err = await _on_rig(
            svc,
            dept,
            rig,
            crew=["driver", "firefighter"],
            training=[*IN_A_FIREFIGHTERS_SEAT, {"position": "driver"}],
        )
        assert err is None, err
        # Seated first and second; their ids sort the other way round.
        for name, row_id, minute in (("cody", "f", 0), ("cara", "0", 1)):
            db_session.add(
                ShiftAssignment(
                    id=row_id * 8 + _uid()[8:],
                    organization_id=dept.org,
                    shift_id=shift.id,
                    user_id=dept.users[name],
                    position="training:driver",
                    created_at=datetime(2026, 12, 1, 8, minute),
                )
            )
        await db_session.flush()
        _, err = await _assign(svc, dept, shift, "dana", "driver")
        assert err is None, err

        # Only the second trainee is cleared, and they are in the spare seat.
        async def eligible(_self, member, _org, _shift):
            return ["firefighter"] if str(member.id) == dept.users["cara"] else []

        monkeypatch.setattr(ShiftEligibilityService, "get_eligible_positions", eligible)
        assert (await _riders(svc, dept, shift))["attendee_count"] == 1
        assert await svc.filter_shifts_with_open_positions(dept.org, [shift])

    async def test_the_open_shift_filter_and_coverage_agree(self, db_session, dept):
        for given_up, crew, short in (
            ("firefighter", ["driver", "firefighter"], False),
            ("ems", ["driver", "ems"], True),
        ):
            svc, shift = await self._crewed(db_session, dept, given_up, crew)
            _, err = await _assign(svc, dept, shift, "dana", "driver")
            assert err is None, err
            still_open = await svc.filter_shifts_with_open_positions(dept.org, [shift])
            assert bool(still_open) is short
            for row in (
                (
                    await db_session.execute(
                        sa.text("SELECT id FROM shift_assignments WHERE shift_id = :s"),
                        {"s": shift.id},
                    )
                )
                .scalars()
                .all()
            ):
                await svc.delete_assignment(uuid.UUID(row), dept.org)


@pytest.mark.integration
class TestAMemberWhoNoLongerRides:
    """Owner decision 2026-12-26: the box says who rides now. A roster written
    once the shift is over records who rode then."""

    async def _stopped(self, db_session, dept, name) -> None:
        await db_session.execute(
            text("UPDATE users SET no_longer_rides = 1 WHERE id = :id"),
            {"id": dept.users[name]},
        )

    # Hours from now to the start; every shift runs 12 hours.
    @pytest.mark.parametrize(
        ("starts_in", "taken"), [(-13, True), (-11, False), (24, False)]
    )
    async def test_a_seat_is_recorded_only_once_the_shift_is_over(
        self, db_session, dept, starts_in, taken
    ):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW, days=starts_in / 24)
        await self._stopped(db_session, dept, "dana")

        _seat, error = await _assign(svc, dept, shift, "dana", "driver")
        assert error == (None if taken else SchedulingService.NO_LONGER_RIDES)

    async def test_a_past_training_seat_is_recorded_too(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, dept, positions=CREW, days=-3)
        await self._stopped(db_session, dept, "cody")

        seat, error = await _assign(svc, dept, shift, "cody", "training:driver")
        assert error is None
        assert seat.position == "training:driver"

    async def test_a_generated_past_shift_does_not_seat_them(self, db_session, dept):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, dept, positions=CREW, days=-3)
        assert await svc._seat_generated_member(
            dept.org, shift, dept.users["dana"], "driver"
        ) == ("driver", None)
        await self._stopped(db_session, dept, "dana")

        seat, reason = await svc._seat_generated_member(
            dept.org, shift, dept.users["dana"], "driver"
        )
        assert (seat, reason) == (None, SchedulingService.NO_LONGER_RIDES)
