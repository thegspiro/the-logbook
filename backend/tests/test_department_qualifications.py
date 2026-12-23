"""Qualifications a department defines for itself (owner decisions, 2026-12-11).

Three decisions, each pinned here:

* whoever holds ``training.manage`` defines them;
* the same people grant and remove them on a member's record, while a
  built-in qualification stays ``members.manage``'s;
* one clears only a seat the department created, by that seat listing it --
  never a built-in seat.

And the rule that keeps them from being orphaned: a definition is not deleted
while a member has it on record or a seat lists it.
"""

import json
import re
import uuid
from datetime import date
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException, UploadFile
from pydantic import ValidationError
from sqlalchemy import select, text

from app.api.v1.endpoints import member_qualifications as member_endpoints
from app.api.v1.endpoints import qualifications as catalogue_endpoints
from app.api.v1.endpoints import training as training_endpoints
from app.core.utils import MAX_ERROR_DETAIL_LENGTH, safe_error_detail
from app.models.qualification import MemberQualification, OrganizationQualification
from app.models.training import TrainingRecord, TrainingStatus, TrainingType
from app.models.user import User
from app.schemas.department_qualification import (
    DepartmentQualificationUpdate,
    DepartmentQualificationWrite,
)
from app.schemas.member_qualification import MemberQualificationUpsert
from app.schemas.scheduling_module_config import (
    CustomPositionSchema,
    ShiftSettingsSchema,
)
from app.schemas.training import TrainingCourseCreate, TrainingCourseUpdate
from app.services.department_qualification_service import (
    DepartmentQualificationService,
    QualificationInUse,
    _code_for,
)
from app.services.qualification_import_service import QualificationImportService
from app.services.qualification_service import (
    DEPARTMENT_CODE_PREFIX,
    QUALIFICATIONS,
    QualificationService,
    custom_qualification_seats,
    department_codes_listed,
    is_built_in_seat,
    is_department_code,
    known_qualification_codes,
    positions_for_qualifications,
    qualification_label,
)
from app.services.scheduling_module_config_service import (
    DEFAULT_SHIFT_SETTINGS,
    SchedulingModuleConfigService,
)
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.utils.positions import CANONICAL_POSITIONS

SEAT = "rescue_swimmer_seat"


# ---------------------------------------------------------------------------
# The vocabulary, without a database
# ---------------------------------------------------------------------------


@pytest.mark.unit
class TestTheCode:
    def test_no_built_in_code_has_the_department_prefix(self):
        # The prefix is how a code is told apart without a query, so a
        # built-in that took it would be read as a department's.
        assert not [c for c in QUALIFICATIONS if c.startswith(DEPARTMENT_CODE_PREFIX)]
        assert not [c for c in QUALIFICATIONS if is_department_code(c)]

    @pytest.mark.parametrize(
        "code", ["dept_rescue_swimmer", "dept_k9", "dept_hazmat_tech_2"]
    )
    def test_a_department_code_is_recognised(self, code):
        assert is_department_code(code)

    @pytest.mark.parametrize(
        "code",
        ["emt", "dept_", "dept__x", "dept_x_", "Dept_x", "dept_x y", None, 7]
        + ["dept_" + "a" * 60],
    )
    def test_anything_else_is_not(self, code):
        assert not is_department_code(code)

    def test_the_code_comes_from_the_name(self):
        assert _code_for("Rescue Swimmer", set()) == "dept_rescue_swimmer"
        assert _code_for("  Haz-Mat / Tech (II) ", set()) == "dept_haz_mat_tech_ii"

    def test_a_taken_code_gains_a_number(self):
        taken = {"dept_haz_mat", "dept_haz_mat_2"}
        assert _code_for("Haz Mat", taken) == "dept_haz_mat_3"

    def test_a_name_with_no_latin_letters_still_gets_a_code(self):
        assert _code_for("救助", set()) == "dept_qualification"

    def test_a_long_name_still_fits_the_column(self):
        code = _code_for("x" * 100, set())
        assert len(code) <= 50
        assert is_department_code(code)

    def test_a_generated_code_is_always_a_department_code(self):
        for name in ["Rescue Swimmer", "K-9", "__", "a_", "9", "Été"]:
            assert is_department_code(_code_for(name, set())), name


@pytest.mark.unit
class TestTheSeatList:
    def test_built_in_codes_alone_are_known_by_default(self):
        assert known_qualification_codes(["emt", "dept_rescue_swimmer"]) == ["emt"]

    def test_the_departments_own_are_known_when_named(self):
        assert known_qualification_codes(
            ["emt", "dept_rescue_swimmer", "dept_other"], {"dept_rescue_swimmer"}
        ) == ["dept_rescue_swimmer", "emt"]

    def test_the_listed_codes_are_found_by_shape(self):
        positions = [
            {"value": SEAT, "qualifications": ["emt", "dept_rescue_swimmer"]},
            {"value": "other", "qualifications": "dept_not_a_list"},
            "not an entry",
        ]
        assert department_codes_listed(positions) == {"dept_rescue_swimmer"}
        assert department_codes_listed(None) == set()

    def test_a_department_code_confers_the_seat_that_lists_it(self):
        positions = [{"value": SEAT, "qualifications": ["dept_rescue_swimmer"]}]
        seats = custom_qualification_seats(positions, {"dept_rescue_swimmer"})
        assert seats == {"dept_rescue_swimmer": {SEAT}}
        assert positions_for_qualifications(["dept_rescue_swimmer"], seats) == {SEAT}

    def test_without_a_seat_listing_it_a_department_code_clears_nothing(self):
        # No built-in seat can be reached: the code is not in QUALIFICATIONS,
        # and the only other source is a custom seat's own list.
        assert positions_for_qualifications(["dept_rescue_swimmer"], {}) == set()

    @pytest.mark.parametrize(
        "borrowed", ["officer", "Officer", "driver", "EMT", "ems", "training:driver"]
    )
    def test_an_entry_borrowing_a_built_in_seats_value_confers_nothing(self, borrowed):
        # An entry valued "officer" is the officer's seat to everything that
        # reads seats, so nothing ticked on it may decide who rides there:
        # not a department qualification, and not EMT either. Saving one is
        # refused; this is the entry already stored.
        positions = [
            {"value": borrowed, "qualifications": ["dept_rescue_swimmer", "emt"]},
            {"value": SEAT, "qualifications": ["dept_rescue_swimmer"]},
        ]
        seats = custom_qualification_seats(positions, {"dept_rescue_swimmer"})
        assert seats == {"dept_rescue_swimmer": {SEAT}}

    @pytest.mark.parametrize(
        "borrowed", ["officer", " Officer ", "driver", "EMT", "ems", "training:driver"]
    )
    def test_a_seat_cannot_be_saved_under_a_built_in_seats_name(self, borrowed):
        with pytest.raises(ValidationError, match="one of the built-in seats"):
            CustomPositionSchema(value=borrowed, label="Boss")
        with pytest.raises(ValidationError, match="one of the built-in seats"):
            CustomPositionSchema(value=borrowed, label="Boss", qualifications=["emt"])

    def test_a_seat_of_the_departments_is_not_a_built_in_one(self):
        assert not is_built_in_seat(SEAT)
        assert not is_built_in_seat("Engineer")
        assert not is_built_in_seat("")

    def test_the_schema_lets_a_department_shaped_code_through(self):
        seat = CustomPositionSchema(
            value=SEAT, label="Rescue Swimmer", qualifications=["dept_x", "emt"]
        )
        assert seat.qualifications == ["dept_x", "emt"]

    def test_the_schema_still_refuses_a_code_of_neither_kind(self):
        with pytest.raises(ValidationError):
            CustomPositionSchema(value=SEAT, label="S", qualifications=["swimmer"])

    def test_a_department_label_is_used_when_given(self):
        labels = {"dept_rescue_swimmer": "Rescue Swimmer"}
        assert qualification_label("dept_rescue_swimmer", labels) == "Rescue Swimmer"
        assert qualification_label("dept_rescue_swimmer") == "dept_rescue_swimmer"
        assert qualification_label("emt", labels) == "EMT"


@pytest.mark.unit
class TestTheName:
    @pytest.mark.parametrize("name", ["", "   ", "\t"])
    def test_a_blank_name_is_refused(self, name):
        with pytest.raises(ValidationError):
            DepartmentQualificationWrite(label=name)

    def test_spacing_is_settled_and_a_blank_description_is_null(self):
        payload = DepartmentQualificationWrite(
            label="  Rescue   Swimmer ", description="   "
        )
        assert payload.label == "Rescue Swimmer"
        assert payload.description is None

    def test_an_update_may_leave_the_name_out_but_not_send_a_blank_one(self):
        assert DepartmentQualificationUpdate(description=None).label is None
        # Leaving the description out is not a way to clear it.
        with pytest.raises(ValidationError):
            DepartmentQualificationUpdate()
        with pytest.raises(ValidationError):
            DepartmentQualificationUpdate(label="Rescue Swimmer")
        assert DepartmentQualificationUpdate(description="  ").description is None
        assert (
            DepartmentQualificationUpdate(label=" A  B ", description=None).label
            == "A B"
        )
        with pytest.raises(ValidationError):
            DepartmentQualificationUpdate(label="   ", description=None)
        # Creating one still needs its name.
        with pytest.raises(ValidationError):
            DepartmentQualificationWrite(description="x")

    def test_an_overlong_name_is_refused(self):
        with pytest.raises(ValidationError):
            DepartmentQualificationWrite(label="x" * 101)


# ---------------------------------------------------------------------------
# Against the database
# ---------------------------------------------------------------------------


def _uid() -> str:
    return str(uuid.uuid4())


async def _add_org(db_session, name: str = "Dept") -> str:
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, :name, 'fire_department', :slug, 'UTC', :settings)"
        ),
        {
            "id": org_id,
            "name": name,
            "slug": f"dq-{org_id[:8]}",
            "settings": json.dumps({"scheduling": {}}),
        },
    )
    await db_session.flush()
    return org_id


async def _add_member(db_session, org_id: str) -> str:
    user_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES "
            "(:id, :org, :un, 'Sam', 'Swimmer', :em, 'x', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"dq-{user_id[:8]}",
            "em": f"dq-{user_id[:8]}@test.com",
        },
    )
    await db_session.flush()
    return user_id


def _caller(org_id: str, *permissions: str):
    return SimpleNamespace(
        id=None,
        organization_id=org_id,
        username="caller",
        rank=None,
        positions=[SimpleNamespace(permissions=list(permissions))],
    )


async def _define(db_session, org_id: str, label: str = "Rescue Swimmer"):
    row = await DepartmentQualificationService(db_session).create(
        org_id, label, None, None
    )
    return row


async def _save_seats(db_session, org_id: str, custom_positions):
    payload = dict(DEFAULT_SHIFT_SETTINGS)
    payload["custom_positions"] = custom_positions
    await SchedulingModuleConfigService(db_session).update_settings(
        org_id, ShiftSettingsSchema.model_validate(payload)
    )


async def _grant(db_session, org_id, member_id, code, caller):
    return await member_endpoints.upsert_member_qualification(
        user_id=member_id,
        code=code,
        payload=MemberQualificationUpsert(granted_on=date(2026, 1, 1)),
        db=db_session,
        current_user=caller,
    )


@pytest.mark.integration
class TestDefining:
    async def test_a_definition_gets_a_code_and_starts_unused(self, db_session):
        org_id = await _add_org(db_session)
        await _define(db_session, org_id)

        listed = await DepartmentQualificationService(db_session).list_definitions(
            org_id
        )
        assert [(d["code"], d["label"], d["holders"], d["seats"]) for d in listed] == [
            ("dept_rescue_swimmer", "Rescue Swimmer", 0, [])
        ]

    @pytest.mark.parametrize("name", ["rescue swimmer", "RESCUE  SWIMMER"])
    async def test_the_same_name_twice_is_refused(self, db_session, name):
        org_id = await _add_org(db_session)
        await _define(db_session, org_id)
        with pytest.raises(ValueError, match="already has a qualification"):
            await _define(db_session, org_id, name)

    @pytest.mark.parametrize("name", ["Paramedic", "driver trainer", "EMT"])
    async def test_a_built_in_name_is_refused(self, db_session, name):
        org_id = await _add_org(db_session)
        with pytest.raises(ValueError, match="built-in"):
            await _define(db_session, org_id, name)

    async def test_two_departments_may_use_one_name(self, db_session):
        ours = await _add_org(db_session, "Ours")
        theirs = await _add_org(db_session, "Theirs")
        await _define(db_session, ours)
        await _define(db_session, theirs)

        service = DepartmentQualificationService(db_session)
        assert len(await service.list_definitions(ours)) == 1
        assert len(await service.list_definitions(theirs)) == 1

    async def test_names_that_differ_only_in_punctuation_get_distinct_codes(
        self, db_session
    ):
        org_id = await _add_org(db_session)
        first = await _define(db_session, org_id, "Haz-Mat")
        second = await _define(db_session, org_id, "Haz Mat")
        assert (first.code, second.code) == ("dept_haz_mat", "dept_haz_mat_2")

    async def test_a_rename_keeps_the_code(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        updated = await DepartmentQualificationService(db_session).update(
            org_id, row.id, "Swiftwater Swimmer", "Annual pool test"
        )
        assert updated is not None
        assert (updated.code, updated.label, updated.description) == (
            "dept_rescue_swimmer",
            "Swiftwater Swimmer",
            "Annual pool test",
        )

    async def test_a_description_saved_without_a_name_leaves_a_rename_alone(
        self, db_session
    ):
        # One officer has the form open on "Rescue Swimmer"; another renames
        # it. The first then saves a description and no usable name. Sending
        # back the name the form opened with would undo the rename.
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        service = DepartmentQualificationService(db_session)
        await service.update(org_id, row.id, "Swiftwater Swimmer", None)

        payload = DepartmentQualificationUpdate(description="Annual practical")
        assert payload.label is None
        updated = await service.update(
            org_id, row.id, payload.label, payload.description
        )
        assert updated is not None
        assert (updated.label, updated.description) == (
            "Swiftwater Swimmer",
            "Annual practical",
        )

    async def test_a_rename_onto_another_of_the_departments_is_refused(
        self, db_session
    ):
        org_id = await _add_org(db_session)
        await _define(db_session, org_id, "Tiller Operator")
        row = await _define(db_session, org_id)
        service = DepartmentQualificationService(db_session)
        with pytest.raises(ValueError, match="already has a qualification"):
            await service.update(org_id, row.id, "tiller operator", None)
        # Saving it under its own name is not a clash with itself.
        assert await service.update(org_id, row.id, "Rescue Swimmer", None)

    async def test_another_departments_definition_cannot_be_changed_or_deleted(
        self, db_session
    ):
        ours = await _add_org(db_session, "Ours")
        theirs = await _add_org(db_session, "Theirs")
        row = await _define(db_session, theirs)
        service = DepartmentQualificationService(db_session)

        assert await service.update(ours, row.id, "Renamed", None) is None
        assert await service.delete(ours, row.id) is None
        kept = await service.list_definitions(theirs)
        assert [d["label"] for d in kept] == ["Rescue Swimmer"]

    async def test_the_catalogue_carries_both_kinds(self, db_session):
        org_id = await _add_org(db_session)
        await _define(db_session, org_id)
        catalogue = await catalogue_endpoints.get_qualification_catalogue(
            db=db_session, current_user=_caller(org_id, "training.manage")
        )
        assert {q.code for q in catalogue.built_in} == set(QUALIFICATIONS)
        assert [q.code for q in catalogue.department] == ["dept_rescue_swimmer"]


@pytest.mark.integration
class TestGranting:
    async def test_a_training_manager_grants_the_departments_own(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        await _define(db_session, org_id)

        rows = await _grant(
            db_session,
            org_id,
            member_id,
            "dept_rescue_swimmer",
            _caller(org_id, "training.manage"),
        )
        assert [
            (r.qualification_code, r.label, r.department_defined, r.in_force)
            for r in rows
        ] == [("dept_rescue_swimmer", "Rescue Swimmer", True, True)]

    async def test_a_training_manager_cannot_grant_a_built_in_one(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        for code in ("driver_operator", "officer_trainer", "paramedic"):
            with pytest.raises(HTTPException) as refused:
                await _grant(
                    db_session,
                    org_id,
                    member_id,
                    code,
                    _caller(org_id, "training.manage"),
                )
            assert refused.value.status_code == 403
        held = await db_session.execute(
            select(MemberQualification).where(MemberQualification.user_id == member_id)
        )
        assert held.scalars().all() == []

    async def test_a_training_manager_cannot_remove_a_built_in_one(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        await _grant(
            db_session, org_id, member_id, "emt", _caller(org_id, "members.manage")
        )
        with pytest.raises(HTTPException) as refused:
            await member_endpoints.delete_member_qualification(
                user_id=member_id,
                code="emt",
                db=db_session,
                current_user=_caller(org_id, "training.manage"),
            )
        assert refused.value.status_code == 403
        codes = await QualificationService(db_session).get_member_codes(
            member_id, org_id
        )
        assert codes == ["emt"]

    async def test_a_training_manager_removes_the_departments_own(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        await _define(db_session, org_id)
        trainer = _caller(org_id, "training.manage")
        await _grant(db_session, org_id, member_id, "dept_rescue_swimmer", trainer)

        rows = await member_endpoints.delete_member_qualification(
            user_id=member_id,
            code="dept_rescue_swimmer",
            db=db_session,
            current_user=trainer,
        )
        assert rows == []

    async def test_a_member_manager_grants_either_kind(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        await _define(db_session, org_id)
        manager = _caller(org_id, "members.manage")
        await _grant(db_session, org_id, member_id, "emt", manager)
        rows = await _grant(
            db_session, org_id, member_id, "dept_rescue_swimmer", manager
        )
        assert {(r.qualification_code, r.department_defined) for r in rows} == {
            ("emt", False),
            ("dept_rescue_swimmer", True),
        }

    async def test_a_code_nobody_defined_is_refused_for_both(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        with pytest.raises(HTTPException) as for_trainer:
            await _grant(
                db_session,
                org_id,
                member_id,
                "dept_never_defined",
                _caller(org_id, "training.manage"),
            )
        assert for_trainer.value.status_code == 403
        with pytest.raises(HTTPException) as for_manager:
            await _grant(
                db_session,
                org_id,
                member_id,
                "dept_never_defined",
                _caller(org_id, "members.manage"),
            )
        assert for_manager.value.status_code == 400

    async def test_another_departments_definition_cannot_be_granted_here(
        self, db_session
    ):
        ours = await _add_org(db_session, "Ours")
        theirs = await _add_org(db_session, "Theirs")
        member_id = await _add_member(db_session, ours)
        await _define(db_session, theirs)

        with pytest.raises(HTTPException) as for_trainer:
            await _grant(
                db_session,
                ours,
                member_id,
                "dept_rescue_swimmer",
                _caller(ours, "training.manage"),
            )
        assert for_trainer.value.status_code == 403
        with pytest.raises(HTTPException) as for_manager:
            await _grant(
                db_session,
                ours,
                member_id,
                "dept_rescue_swimmer",
                _caller(ours, "members.manage"),
            )
        assert for_manager.value.status_code == 400

    async def test_a_renamed_qualification_reads_by_its_new_name(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        trainer = _caller(org_id, "training.manage")
        await _grant(db_session, org_id, member_id, row.code, trainer)
        await DepartmentQualificationService(db_session).update(
            org_id, row.id, "Swiftwater Swimmer", None
        )

        rows = await member_endpoints.list_member_qualifications(
            user_id=member_id, db=db_session, current_user=trainer
        )
        assert [r.label for r in rows] == ["Swiftwater Swimmer"]


@pytest.mark.integration
class TestClearingASeat:
    async def test_a_seat_of_the_departments_may_list_it(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        await _save_seats(
            db_session,
            org_id,
            [{"value": SEAT, "label": "Rescue Swimmer", "qualifications": [row.code]}],
        )

        settings, _ = await SchedulingModuleConfigService(db_session).get_settings(
            org_id
        )
        assert settings["custom_positions"][0]["qualifications"] == [row.code]
        listed = await DepartmentQualificationService(db_session).list_definitions(
            org_id
        )
        assert listed[0]["seats"] == ["Rescue Swimmer"]

    async def test_a_seat_cannot_list_a_code_nobody_defined(self, db_session):
        org_id = await _add_org(db_session)
        with pytest.raises(ValueError, match="Unknown qualification"):
            await _save_seats(
                db_session,
                org_id,
                [{"value": SEAT, "label": "S", "qualifications": ["dept_nope"]}],
            )

    async def test_a_seat_cannot_list_another_departments(self, db_session):
        ours = await _add_org(db_session, "Ours")
        theirs = await _add_org(db_session, "Theirs")
        row = await _define(db_session, theirs)
        with pytest.raises(ValueError, match="Unknown qualification"):
            await _save_seats(
                db_session,
                ours,
                [{"value": SEAT, "label": "S", "qualifications": [row.code]}],
            )

    async def test_one_already_stored_against_a_built_in_value_clears_nobody(
        self, db_session
    ):
        # The save refuses this, so it is written the way a row from outside
        # the service would be: straight into the column.
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        await _save_seats(db_session, org_id, [{"value": SEAT, "label": "S"}])
        await db_session.execute(
            text(
                "UPDATE scheduling_module_configs SET custom_positions = :cp "
                "WHERE organization_id = :org"
            ),
            {
                "cp": json.dumps(
                    [
                        {
                            "value": "officer",
                            "label": "Boss",
                            "qualifications": [row.code],
                        }
                    ]
                ),
                "org": org_id,
            },
        )
        await db_session.flush()
        await _grant(
            db_session, org_id, member_id, row.code, _caller(org_id, "training.manage")
        )

        seats = await ShiftEligibilityService(db_session)._get_qualification_positions(
            member_id, org_id, date(2026, 6, 1)
        )
        assert seats == set()

    async def test_the_holder_is_cleared_for_that_seat_and_no_built_in_one(
        self, db_session
    ):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        await _save_seats(
            db_session,
            org_id,
            [{"value": SEAT, "label": "Rescue Swimmer", "qualifications": [row.code]}],
        )
        await _grant(
            db_session, org_id, member_id, row.code, _caller(org_id, "training.manage")
        )

        service = ShiftEligibilityService(db_session)
        seats = await service._get_qualification_positions(
            member_id, org_id, date(2026, 6, 1)
        )
        assert seats == {SEAT}
        assert not seats & set(CANONICAL_POSITIONS)
        assert await service.seat_is_granted(org_id, SEAT)

    async def test_the_position_roster_names_it(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        await _save_seats(
            db_session,
            org_id,
            [{"value": SEAT, "label": "Rescue Swimmer", "qualifications": [row.code]}],
        )
        await _grant(
            db_session, org_id, member_id, row.code, _caller(org_id, "training.manage")
        )

        roster = await ShiftEligibilityService(db_session).get_position_roster(
            org_id, SEAT
        )
        sources = {m["user_id"]: m["sources"] for m in roster["members"]}
        assert set(sources) == {member_id}
        assert sources[member_id][0]["label"] == "Rescue Swimmer"

    async def test_holding_it_with_no_seat_listing_it_clears_nothing(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        await _grant(
            db_session, org_id, member_id, row.code, _caller(org_id, "training.manage")
        )
        seats = await ShiftEligibilityService(db_session)._get_qualification_positions(
            member_id, org_id, date(2026, 6, 1)
        )
        assert seats == set()

    async def test_a_definition_that_has_gone_is_dropped_from_the_seat_on_read(
        self, db_session
    ):
        # Not reachable through the service, which refuses the delete; this
        # is the row an operator removed by hand, or a downgrade left behind.
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        await _save_seats(
            db_session,
            org_id,
            [{"value": SEAT, "label": "S", "qualifications": [row.code, "emt"]}],
        )
        await db_session.execute(
            text("DELETE FROM organization_qualifications WHERE id = :id"),
            {"id": row.id},
        )
        await db_session.flush()

        settings, _ = await SchedulingModuleConfigService(db_session).get_settings(
            org_id
        )
        assert settings["custom_positions"][0]["qualifications"] == ["emt"]


@pytest.mark.integration
class TestDeleting:
    async def test_an_unused_definition_is_deleted(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        service = DepartmentQualificationService(db_session)
        assert await service.delete(org_id, row.id) is not None
        assert await service.list_definitions(org_id) == []

    async def test_one_a_member_holds_is_kept(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        await _grant(
            db_session, org_id, member_id, row.code, _caller(org_id, "training.manage")
        )

        service = DepartmentQualificationService(db_session)
        with pytest.raises(QualificationInUse, match="1 member has it on record"):
            await service.delete(org_id, row.id)
        assert (await service.list_definitions(org_id))[0]["holders"] == 1

    async def test_one_a_seat_lists_is_kept(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        await _save_seats(
            db_session,
            org_id,
            [{"value": SEAT, "label": "Rescue Swimmer", "qualifications": [row.code]}],
        )
        with pytest.raises(QualificationInUse, match="Rescue Swimmer seat lists it"):
            await DepartmentQualificationService(db_session).delete(org_id, row.id)

    async def test_a_refusal_naming_many_seats_still_fits_the_reply(self, db_session):
        """Joined whole, enough seats would run past the cap and the officer
        would be told only that something went wrong."""
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        await _save_seats(
            db_session,
            org_id,
            [
                {
                    "value": f"water_rescue_seat_{n}",
                    "label": f"Water Rescue Technician {n:02d}",
                    "qualifications": [row.code],
                }
                for n in range(30)
            ],
        )
        with pytest.raises(QualificationInUse) as refusal:
            await DepartmentQualificationService(db_session).delete(org_id, row.id)
        message = str(refusal.value)
        assert len(message) <= MAX_ERROR_DETAIL_LENGTH
        assert "Water Rescue Technician 00" in message
        assert "the Water Rescue Technician 00 seat lists it" in message
        assert re.search(r"and \d+ more\. Remove it from them first\.$", message)
        assert safe_error_detail(refusal.value) == message

    async def test_the_endpoint_answers_409_and_keeps_it(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        row_id = str(row.id)
        trainer = _caller(org_id, "training.manage")
        await _grant(db_session, org_id, member_id, row.code, trainer)

        with pytest.raises(HTTPException) as refused:
            await catalogue_endpoints.delete_department_qualification(
                qualification_id=row_id, db=db_session, current_user=trainer
            )
        assert refused.value.status_code == 409
        assert "on record" in refused.value.detail

    async def test_it_goes_once_nobody_holds_it_and_no_seat_lists_it(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        trainer = _caller(org_id, "training.manage")
        await _save_seats(
            db_session,
            org_id,
            [{"value": SEAT, "label": "S", "qualifications": [row.code]}],
        )
        await _grant(db_session, org_id, member_id, row.code, trainer)

        await QualificationService(db_session).revoke(member_id, org_id, row.code)
        await _save_seats(db_session, org_id, [{"value": SEAT, "label": "S"}])

        service = DepartmentQualificationService(db_session)
        assert await service.delete(org_id, row.id) is not None
        remaining = await db_session.execute(
            select(OrganizationQualification).where(
                OrganizationQualification.organization_id == org_id
            )
        )
        assert remaining.scalars().all() == []

    async def test_a_deleted_accounts_grant_does_not_block_it_and_goes_with_it(
        self, db_session
    ):
        # An anonymized member keeps their grant rows, and no screen can
        # remove one from a deleted account.
        org_id = await _add_org(db_session)
        gone = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        await _grant(
            db_session, org_id, gone, row.code, _caller(org_id, "training.manage")
        )
        await db_session.execute(
            text("UPDATE users SET deleted_at = NOW() WHERE id = :id"), {"id": gone}
        )
        await db_session.flush()

        service = DepartmentQualificationService(db_session)
        assert (await service.list_definitions(org_id))[0]["holders"] == 0
        assert await service.delete(org_id, row.id) is not None
        left = await db_session.execute(
            select(MemberQualification).where(MemberQualification.user_id == gone)
        )
        assert left.scalars().all() == []

    async def test_a_deleted_accounts_grant_does_not_hide_a_current_holder(
        self, db_session
    ):
        org_id = await _add_org(db_session)
        gone = await _add_member(db_session, org_id)
        current = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        trainer = _caller(org_id, "training.manage")
        await _grant(db_session, org_id, gone, row.code, trainer)
        await _grant(db_session, org_id, current, row.code, trainer)
        await db_session.execute(
            text("UPDATE users SET deleted_at = NOW() WHERE id = :id"), {"id": gone}
        )
        await db_session.flush()

        with pytest.raises(QualificationInUse, match="1 member has it on record"):
            await DepartmentQualificationService(db_session).delete(org_id, row.id)

    async def test_another_departments_holders_do_not_block_it(self, db_session):
        ours = await _add_org(db_session, "Ours")
        theirs = await _add_org(db_session, "Theirs")
        their_member = await _add_member(db_session, theirs)
        our_row = await _define(db_session, ours)
        their_row = await _define(db_session, theirs)
        assert our_row.code == their_row.code
        await _grant(
            db_session,
            theirs,
            their_member,
            their_row.code,
            _caller(theirs, "training.manage"),
        )

        service = DepartmentQualificationService(db_session)
        assert await service.delete(ours, our_row.id) is not None
        assert len(await service.list_definitions(theirs)) == 1


@pytest.mark.integration
class TestDeletingASeatsTrainerCard:
    async def test_refused_while_a_seat_asks_for_it(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id, "Rope Instructor")
        payload = dict(DEFAULT_SHIFT_SETTINGS)
        payload["custom_positions"] = [{"value": "rope_tech", "label": "Rope Tech"}]
        payload["trainer_qualifications"] = {"rope_tech": row.code}
        settings = SchedulingModuleConfigService(db_session)
        await settings.update_settings(
            org_id, ShiftSettingsSchema.model_validate(payload)
        )
        service = DepartmentQualificationService(db_session)

        with pytest.raises(
            QualificationInUse, match="trainer card for the Rope Tech seat"
        ):
            await service.delete(org_id, row.id)

        payload["trainer_qualifications"] = {}
        await settings.update_settings(
            org_id, ShiftSettingsSchema.model_validate(payload)
        )
        await service.delete(org_id, row.id)
        assert await service.list_definitions(org_id) == []


@pytest.mark.integration
class TestADeletedCodeHandedOutAgain:
    """Found in review: a completion went on saying it conferred a deleted
    qualification's code. Codes come from names, so a new qualification of
    the same name took the code and was granted on the old training."""

    async def test_old_completions_do_not_confer_the_replacement(self, db_session):
        import uuid
        from datetime import date

        from app.models.training import (
            TrainingCourse,
            TrainingRecord,
            TrainingStatus,
            TrainingType,
        )

        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        first = await _define(db_session, org_id)
        code = first.code
        course = TrainingCourse(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name="Swim Class",
            training_type=TrainingType.CERTIFICATION,
            grants_qualification=code,
        )
        record = TrainingRecord(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            user_id=member_id,
            course_id=course.id,
            course_name=course.name,
            training_type=TrainingType.CERTIFICATION,
            hours_completed=8.0,
            status=TrainingStatus.COMPLETED,
            completion_date=date(2026, 1, 5),
        )
        db_session.add_all([course, record])
        await db_session.flush()
        qualifications = QualificationService(db_session)
        await qualifications.sync_from_training_record(record)
        await db_session.refresh(record)
        assert record.granted_qualification == code

        course.grants_qualification = None
        await db_session.flush()
        await qualifications.revoke(member_id, org_id, code)
        service = DepartmentQualificationService(db_session)
        await service.delete(org_id, first.id)
        await db_session.refresh(record)
        assert record.granted_qualification is None

        second = await _define(db_session, org_id)
        assert second.code == code
        await qualifications.sync_from_training_record(record)

        assert await qualifications.list_for_member(member_id, org_id) == []

    async def test_another_departments_stamps_are_left(self, db_session):
        import uuid
        from datetime import date

        from app.models.training import TrainingRecord, TrainingStatus, TrainingType

        ours = await _add_org(db_session)
        theirs = await _add_org(db_session, "Other")
        member_id = await _add_member(db_session, theirs)
        row = await _define(db_session, ours)
        await _define(db_session, theirs)
        record = TrainingRecord(
            id=str(uuid.uuid4()),
            organization_id=theirs,
            user_id=member_id,
            course_name="Swim Class",
            training_type=TrainingType.CERTIFICATION,
            hours_completed=8.0,
            status=TrainingStatus.COMPLETED,
            completion_date=date(2026, 1, 5),
            granted_qualification=row.code,
        )
        db_session.add(record)
        await db_session.flush()

        await DepartmentQualificationService(db_session).delete(ours, row.id)

        await db_session.refresh(record)
        assert record.granted_qualification == row.code


@pytest.mark.integration
class TestTheNameInTheDatabase:
    """The check in code reads the other names, then writes. Two requests at
    once each read before the other writes, so the database has the last
    word."""

    async def test_the_key_is_stored_folded(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id, "Rescue  SWIMMER")
        assert row.name_key == "rescue swimmer"
        service = DepartmentQualificationService(db_session)
        await service.update(org_id, row.id, "Swiftwater Swimmer", None)
        assert row.name_key == "swiftwater swimmer"

    async def test_a_name_taken_after_the_check_is_still_refused_on_create(
        self, db_session, monkeypatch
    ):
        org_id = await _add_org(db_session)
        await _define(db_session, org_id)
        service = DepartmentQualificationService(db_session)
        # The other request's row was not there when this one looked.
        real = service._refuse_taken_name
        calls = []

        def blind_once(label, rows, ignore_id=None):
            calls.append(label)
            if len(calls) > 1:
                real(label, rows, ignore_id)

        monkeypatch.setattr(service, "_refuse_taken_name", blind_once)
        with pytest.raises(ValueError, match="already has a qualification named"):
            await service.create(org_id, "rescue swimmer", None, None)
        assert len(await service.list_definitions(org_id)) == 1

    async def test_a_name_taken_after_the_check_is_still_refused_on_rename(
        self, db_session, monkeypatch
    ):
        org_id = await _add_org(db_session)
        await _define(db_session, org_id, "Tiller Operator")
        row = await _define(db_session, org_id)
        service = DepartmentQualificationService(db_session)
        monkeypatch.setattr(service, "_refuse_taken_name", lambda *a, **k: None)
        with pytest.raises(ValueError, match="already has a qualification named"):
            await service.update(org_id, row.id, "tiller operator", None)

    async def test_a_different_name_that_makes_the_same_code_gets_the_next_one(
        self, db_session, monkeypatch
    ):
        """ "Rope Rescue" and "Rope-Rescue" added at once: the second is not
        told its name is taken, which would be untrue."""
        org_id = await _add_org(db_session)
        first = await _define(db_session, org_id, "Rope Rescue")
        service = DepartmentQualificationService(db_session)
        real = service._rows
        reads = []

        async def stale_once(organization_id, current=False):
            reads.append(current)
            return [] if len(reads) == 1 else await real(organization_id, current)

        monkeypatch.setattr(service, "_rows", stale_once)
        second = await service.create(org_id, "Rope-Rescue", None, None)
        assert first.code == "dept_rope_rescue"
        assert second.code == "dept_rope_rescue_2"
        # The retry read what is committed now, not the snapshot.
        assert reads[1] is True


@pytest.mark.integration
class TestANameThatReadsAsACode:
    """An import file names a qualification by code or by name in one column,
    so a name that is another qualification's code would import as that one."""

    @pytest.mark.parametrize(
        "label", ["Driver_Operator", "EMT", "emt", "Dept_Rope_Rescue", "dept_a"]
    )
    async def test_refused_on_create(self, db_session, label):
        org_id = await _add_org(db_session)
        service = DepartmentQualificationService(db_session)
        with pytest.raises(ValueError, match="import file|built-in"):
            await service.create(org_id, label, None, None)
        assert await service.list_definitions(org_id) == []

    async def test_refused_on_rename(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        service = DepartmentQualificationService(db_session)
        with pytest.raises(ValueError, match="import file"):
            await service.update(org_id, row.id, "Officer_In_Charge", None)
        assert row.label == "Rescue Swimmer"

    async def test_the_same_words_without_underscores_are_a_name(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id, "Dept Rope Rescue")
        assert row.label == "Dept Rope Rescue"

    async def test_no_built_in_label_is_itself_refused_as_a_code(self):
        # The rule must not make a built-in's own name unreadable in a file.
        from app.services.qualification_service import is_department_code

        for code, entry in QUALIFICATIONS.items():
            assert not is_department_code(code)
            assert not is_department_code(str(entry["label"]).casefold())


@pytest.mark.integration
class TestNamesThatDifferOnlyByAnAccent:
    """The database's default collation calls "Côte" and "Cote" one word. The
    name's key is compared byte for byte so the index agrees with the code."""

    async def test_both_can_be_defined(self, db_session):
        org_id = await _add_org(db_session)
        plain = await _define(db_session, org_id, "Cote Rescue")
        accented = await _define(db_session, org_id, "Côte Rescue")
        assert plain.code != accented.code
        service = DepartmentQualificationService(db_session)
        assert len(await service.list_definitions(org_id)) == 2

    async def test_one_can_be_renamed_to_differ_only_by_the_accent(self, db_session):
        org_id = await _add_org(db_session)
        await _define(db_session, org_id, "Cote Rescue")
        row = await _define(db_session, org_id, "Shore Rescue")
        service = DepartmentQualificationService(db_session)
        await service.update(org_id, row.id, "Côte Rescue", None)
        assert row.label == "Côte Rescue"

    def test_the_key_column_is_binary(self):
        from app.models.qualification import OrganizationQualification

        column = OrganizationQualification.__table__.columns["name_key"]
        assert column.type.collation == "utf8mb4_bin"


@pytest.mark.integration
class TestABuiltInSeatsNameAlreadyStored:
    async def test_a_built_in_qualification_ticked_on_it_clears_nobody(
        self, db_session
    ):
        """An entry valued "officer" listing EMT used to clear every EMT for
        the officer's seat. The save refuses it now; one stored before then
        is written here straight into the column."""
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        await _save_seats(db_session, org_id, [{"value": SEAT, "label": "S"}])
        await db_session.execute(
            text(
                "UPDATE scheduling_module_configs SET custom_positions = :cp "
                "WHERE organization_id = :org"
            ),
            {
                "cp": json.dumps(
                    [{"value": "officer", "label": "Boss", "qualifications": ["emt"]}]
                ),
                "org": org_id,
            },
        )
        await db_session.flush()
        await _grant(
            db_session, org_id, member_id, "emt", _caller(org_id, "members.manage")
        )

        seats = await ShiftEligibilityService(db_session)._get_qualification_positions(
            member_id, org_id, date(2026, 6, 1)
        )
        # What EMT clears by itself, and not the officer's seat.
        assert seats == set(QUALIFICATIONS["emt"]["positions"])
        assert "officer" not in seats


def _course_payload(grants):
    return TrainingCourseCreate(
        name=f"Course {_uid()[:6]}",
        training_type="certification",
        grants_qualification=grants,
    )


async def _create_course(db_session, caller, grants):
    return await training_endpoints.create_course(
        course=_course_payload(grants), db=db_session, current_user=caller
    )


async def _update_course(db_session, caller, course, **changes):
    return await training_endpoints.update_course(
        course_id=uuid.UUID(course.id),
        course_update=TrainingCourseUpdate(**changes),
        db=db_session,
        current_user=caller,
    )


@pytest.mark.integration
class TestWhatACourseCertifies:
    """Naming a qualification on a course grants it to everyone recorded as
    completing it, so the rule is the member profile's: a built-in one needs
    members.manage, a department's own needs only training.manage."""

    async def test_a_training_manager_points_a_course_at_the_departments_own(
        self, db_session
    ):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        course = await _create_course(
            db_session, _caller(org_id, "training.manage"), row.code
        )
        assert course.grants_qualification == row.code

    @pytest.mark.parametrize("code", ["emt", "driver_operator", "officer_in_charge"])
    async def test_a_training_manager_alone_cannot_point_one_at_a_built_in(
        self, db_session, code
    ):
        org_id = await _add_org(db_session)
        with pytest.raises(HTTPException) as refusal:
            await _create_course(db_session, _caller(org_id, "training.manage"), code)
        assert refusal.value.status_code == 403
        assert "Manage members" in refusal.value.detail

    async def test_with_members_manage_either_kind_is_allowed(self, db_session):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        both = _caller(org_id, "training.manage", "members.manage")
        assert (await _create_course(db_session, both, "emt")).grants_qualification
        assert (await _create_course(db_session, both, row.code)).grants_qualification

    async def test_a_course_that_certifies_nothing_needs_nothing_more(self, db_session):
        org_id = await _add_org(db_session)
        course = await _create_course(
            db_session, _caller(org_id, "training.manage"), None
        )
        assert course.grants_qualification is None

    async def test_one_nobody_defined_or_another_departments_is_refused(
        self, db_session
    ):
        ours = await _add_org(db_session)
        theirs = await _add_org(db_session, "Other")
        row = await _define(db_session, theirs)
        both = _caller(ours, "training.manage", "members.manage")
        for code in ("dept_never_defined", row.code):
            with pytest.raises(HTTPException) as refusal:
                await _create_course(db_session, both, code)
            assert refusal.value.status_code == 400

    async def test_an_edit_that_leaves_a_built_in_one_alone_is_not_refused(
        self, db_session
    ):
        """The form sends every field. A training officer fixing the hours of
        a course somebody else pointed at EMT sends "emt" back unchanged."""
        org_id = await _add_org(db_session)
        both = _caller(org_id, "training.manage", "members.manage")
        course = await _create_course(db_session, both, "emt")
        trainer = _caller(org_id, "training.manage")
        updated = await _update_course(
            db_session,
            trainer,
            course,
            name="EMT Refresher",
            grants_qualification="emt",
        )
        assert updated.name == "EMT Refresher"
        assert updated.grants_qualification == "emt"

    @pytest.mark.parametrize("to", [None, "paramedic", "department"])
    async def test_a_training_manager_alone_cannot_take_a_built_in_one_off(
        self, db_session, to
    ):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        both = _caller(org_id, "training.manage", "members.manage")
        course = await _create_course(db_session, both, "emt")
        with pytest.raises(HTTPException) as refusal:
            await _update_course(
                db_session,
                _caller(org_id, "training.manage"),
                course,
                grants_qualification=row.code if to == "department" else to,
            )
        assert refusal.value.status_code == 403
        await db_session.refresh(course)
        assert course.grants_qualification == "emt"

    async def test_a_training_manager_moves_a_course_between_the_departments_own(
        self, db_session
    ):
        org_id = await _add_org(db_session)
        swimmer = await _define(db_session, org_id)
        tiller = await _define(db_session, org_id, "Tiller Operator")
        trainer = _caller(org_id, "training.manage")
        course = await _create_course(db_session, trainer, swimmer.code)
        updated = await _update_course(
            db_session, trainer, course, grants_qualification=tiller.code
        )
        assert updated.grants_qualification == tiller.code
        cleared = await _update_course(
            db_session, trainer, course, grants_qualification=None
        )
        assert cleared.grants_qualification is None

    async def test_completing_the_course_grants_the_departments_own(self, db_session):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        course = await _create_course(
            db_session, _caller(org_id, "training.manage"), row.code
        )
        record = TrainingRecord(
            id=_uid(),
            organization_id=org_id,
            user_id=member_id,
            course_id=course.id,
            course_name=course.name,
            training_type=TrainingType.CERTIFICATION,
            hours_completed=8.0,
            status=TrainingStatus.COMPLETED,
            completion_date=date(2026, 3, 1),
            expiration_date=date(2027, 3, 1),
        )
        db_session.add(record)
        await db_session.flush()

        service = QualificationService(db_session)
        granted = await service.sync_from_training_record(record)

        assert granted is not None
        assert granted.qualification_code == row.code
        assert granted.expires_on == date(2027, 3, 1)
        # Voiding the record withdraws it, as for a built-in one.
        record.status = TrainingStatus.CANCELLED
        await db_session.flush()
        assert await service.sync_from_training_record(record) is None
        assert await service.list_for_member(member_id, org_id) == []

    async def test_a_code_nobody_defines_any_more_grants_nothing(self, db_session):
        """Written straight into the column, the way a row left by a
        downgrade would be."""
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        course = await _create_course(
            db_session, _caller(org_id, "training.manage"), None
        )
        await db_session.execute(
            text("UPDATE training_courses SET grants_qualification = :c WHERE id = :i"),
            {"c": "dept_long_gone", "i": course.id},
        )
        record = TrainingRecord(
            id=_uid(),
            organization_id=org_id,
            user_id=member_id,
            course_id=course.id,
            course_name=course.name,
            training_type=TrainingType.CERTIFICATION,
            hours_completed=8.0,
            status=TrainingStatus.COMPLETED,
            completion_date=date(2026, 3, 1),
        )
        db_session.add(record)
        await db_session.flush()
        service = QualificationService(db_session)
        assert await service.sync_from_training_record(record) is None
        assert await service.list_for_member(member_id, org_id) == []

    async def test_one_a_course_certifies_cannot_be_deleted_and_says_which(
        self, db_session
    ):
        org_id = await _add_org(db_session)
        row = await _define(db_session, org_id)
        trainer = _caller(org_id, "training.manage")
        course = await _create_course(db_session, trainer, row.code)
        service = DepartmentQualificationService(db_session)

        listed = (await service.list_definitions(org_id))[0]
        assert listed["courses"] == [course.name]
        with pytest.raises(QualificationInUse, match="course certifies it"):
            await service.delete(org_id, row.id)

        await _update_course(db_session, trainer, course, grants_qualification=None)
        assert await service.delete(org_id, row.id) is not None

    async def test_another_departments_course_does_not_hold_it(self, db_session):
        ours = await _add_org(db_session)
        theirs = await _add_org(db_session, "Other")
        row = await _define(db_session, ours)
        await _define(db_session, theirs)
        await _create_course(db_session, _caller(theirs, "training.manage"), row.code)
        service = DepartmentQualificationService(db_session)
        assert (await service.list_definitions(ours))[0]["courses"] == []
        assert await service.delete(ours, row.id) is not None


@pytest.mark.unit
class TestTheCourseSchema:
    def test_a_department_shaped_code_is_let_through_for_the_endpoint(self):
        assert _course_payload("dept_rescue_swimmer").grants_qualification == (
            "dept_rescue_swimmer"
        )

    @pytest.mark.parametrize("value", ["astronaut", "dept_", "dept rescue"])
    def test_anything_else_unknown_is_still_refused(self, value):
        with pytest.raises(ValidationError):
            _course_payload(value)


@pytest.mark.integration
class TestImportingTheDepartmentsOwn:
    async def test_a_row_names_it_by_name_or_by_code(self, db_session):
        org_id = await _add_org(db_session)
        first = await _add_member(db_session, org_id)
        second = await _add_member(db_session, org_id)
        row = await _define(db_session, org_id)
        csv_text = "\n".join(
            [
                "email,qualification,granted_on",
                f"dq-{first[:8]}@test.com,rescue  SWIMMER,2026-01-01",
                f"dq-{second[:8]}@test.com,{row.code},2026-01-01",
            ]
        )

        result = await QualificationImportService(db_session).import_csv(
            csv_text, org_id, dry_run=False
        )

        assert result.errors == []
        assert result.imported == 2
        for member_id in (first, second):
            held = await QualificationService(db_session).list_for_member(
                member_id, org_id
            )
            assert [h.qualification_code for h in held] == [row.code]

    async def test_the_preview_names_it_rather_than_showing_its_code(
        self, db_session, monkeypatch
    ):
        org_id = await _add_org(db_session)
        member_id = await _add_member(db_session, org_id)
        await _define(db_session, org_id)
        email = await db_session.scalar(select(User.email).where(User.id == member_id))
        monkeypatch.setattr(member_endpoints, "reject_if_malicious", AsyncMock())

        preview = await member_endpoints.import_member_qualifications(
            file=UploadFile(
                BytesIO(
                    f"email,qualification\n{email},Rescue Swimmer\n".encode(),
                ),
                filename="cards.csv",
            ),
            dry_run=True,
            preview_token=None,
            db=db_session,
            current_user=_caller(org_id, "members.manage"),
        )

        assert [r.label for r in preview.rows] == ["Rescue Swimmer"]

    async def test_a_built_in_code_can_only_mean_the_built_in(self, db_session):
        """Found in review: a department qualification named "Driver_Operator"
        was read as the driver's card, because the code is tried first."""
        org_id = await _add_org(db_session)
        service = DepartmentQualificationService(db_session)
        for code in QUALIFICATIONS:
            with pytest.raises(ValueError, match="import file|built-in"):
                await service.create(org_id, code.upper(), None, None)

    async def test_another_departments_is_unknown_here(self, db_session):
        ours = await _add_org(db_session)
        theirs = await _add_org(db_session, "Other")
        member_id = await _add_member(db_session, ours)
        await _define(db_session, theirs)
        csv_text = "email,qualification\n" f"dq-{member_id[:8]}@test.com,Rescue Swimmer"

        result = await QualificationImportService(db_session).import_csv(
            csv_text, ours, dry_run=True
        )

        assert result.rows == []
        assert "unknown qualification" in result.errors[0].message


async def _completed_on(db_session, org_id, member_id, course, completion=None):
    record = TrainingRecord(
        id=_uid(),
        organization_id=org_id,
        user_id=member_id,
        course_id=course.id,
        course_name=course.name,
        training_type=TrainingType.CERTIFICATION,
        hours_completed=2.0,
        status=TrainingStatus.COMPLETED,
        completion_date=completion or date(2026, 3, 1),
    )
    db_session.add(record)
    await db_session.flush()
    await QualificationService(db_session).sync_from_training_record(record)
    await db_session.refresh(record)
    return record


async def _cards(db_session, org_id, member_id):
    held = await QualificationService(db_session).list_for_member(member_id, org_id)
    return {row.qualification_code: row.expires_on for row in held}


@pytest.mark.integration
class TestACourseThatChangesWhatItCertifies:
    """Found in review of the change that made Certifies prospective. Each of
    these went through a path that names a record or a course and not what
    the record had earned."""

    async def test_correcting_an_older_completion_earns_nothing_new(self, db_session):
        """Saving a record again synced it like a new completion, and one from
        before the course certified anything took the card."""
        org_id = await _add_org(db_session)
        member = await _add_member(db_session, org_id)
        both = _caller(org_id, "training.manage", "members.manage")
        course = await _create_course(db_session, both, None)
        record = await _completed_on(db_session, org_id, member, course)

        await _update_course(db_session, both, course, grants_qualification="emt")
        await db_session.refresh(record)
        record.hours_completed = 3.0
        await db_session.flush()
        await QualificationService(db_session).sync_from_training_record(record)

        assert await _cards(db_session, org_id, member) == {}
        await db_session.refresh(record)
        assert record.granted_qualification is None

    async def test_a_completion_after_the_change_earns_it(self, db_session):
        org_id = await _add_org(db_session)
        member = await _add_member(db_session, org_id)
        both = _caller(org_id, "training.manage", "members.manage")
        course = await _create_course(db_session, both, None)
        await _completed_on(db_session, org_id, member, course)
        await _update_course(db_session, both, course, grants_qualification="emt")

        await _completed_on(db_session, org_id, member, course)

        assert list(await _cards(db_session, org_id, member)) == ["emt"]

    async def test_a_failed_attempt_corrected_after_the_change_earns_it(
        self, db_session
    ):
        """Only a completion that counted is settled by the change. One that
        was failed then, and is corrected to a pass, completes now."""
        org_id = await _add_org(db_session)
        member = await _add_member(db_session, org_id)
        both = _caller(org_id, "training.manage", "members.manage")
        course = await _create_course(db_session, both, None)
        record = await _completed_on(db_session, org_id, member, course)
        record.passed = False
        await db_session.flush()
        await _update_course(db_session, both, course, grants_qualification="emt")

        await db_session.refresh(record)
        record.passed = True
        await db_session.flush()
        await QualificationService(db_session).sync_from_training_record(record)

        assert list(await _cards(db_session, org_id, member)) == ["emt"]

    async def test_removing_an_attendee_takes_back_what_the_class_gave_then(
        self, db_session
    ):
        """Voiding a class's records names the member and the course. Once
        the course certified something else, nothing looked for the card the
        record had earned, and it stayed."""
        org_id = await _add_org(db_session)
        member = await _add_member(db_session, org_id)
        both = _caller(org_id, "training.manage", "members.manage")
        course = await _create_course(db_session, both, "emt")
        record = await _completed_on(db_session, org_id, member, course)
        await _update_course(db_session, both, course, grants_qualification="paramedic")
        assert list(await _cards(db_session, org_id, member)) == ["emt"]

        await db_session.refresh(record)
        record.status = TrainingStatus.CANCELLED
        await db_session.flush()
        await QualificationService(db_session).sync_from_training_record(
            SimpleNamespace(organization_id=org_id, user_id=member, course_id=course.id)
        )

        assert await _cards(db_session, org_id, member) == {}

    async def test_editing_a_record_keeps_the_cycle_its_card_was_earned_under(
        self, db_session
    ):
        """The edit derived a missing expiry from the course as it is today.
        A card earned when the course had no cycle took the twelve months of
        the qualification the course certifies now."""
        from fastapi import BackgroundTasks

        from app.schemas.training import TrainingRecordUpdate

        org_id = await _add_org(db_session)
        member = await _add_member(db_session, org_id)
        both = _caller(org_id, "training.manage", "members.manage")
        course = await _create_course(db_session, both, "emt")
        record = await _completed_on(db_session, org_id, member, course)
        assert await _cards(db_session, org_id, member) == {"emt": None}
        await _update_course(
            db_session,
            both,
            course,
            grants_qualification="paramedic",
            expiration_months=12,
        )

        await training_endpoints.update_record(
            uuid.UUID(record.id),
            TrainingRecordUpdate(hours_completed=3.0),
            BackgroundTasks(),
            None,
            db_session,
            both,
        )

        assert await _cards(db_session, org_id, member) == {"emt": None}

    async def test_a_settled_completion_that_leaves_and_returns_earns_it(
        self, db_session
    ):
        """Found in review: the mark that a completion was settled with
        nothing earned stayed on it after it left the course. Brought back --
        a provider course unmapped and mapped again -- it still read as
        settled, and the member got nothing."""
        org_id = await _add_org(db_session)
        member = await _add_member(db_session, org_id)
        both = _caller(org_id, "training.manage", "members.manage")
        course = await _create_course(db_session, both, None)
        record = await _completed_on(db_session, org_id, member, course)
        await _update_course(db_session, both, course, grants_qualification="emt")
        service = QualificationService(db_session)

        await db_session.refresh(record)
        record.course_id = None
        await db_session.flush()
        await service.settle(org_id, member, None, record_ids=[record.id])
        await db_session.refresh(record)
        assert record.granted_by_course_id is None

        record.course_id = course.id
        await db_session.flush()
        await service.settle(org_id, member, course.id, record_ids=[record.id])

        assert list(await _cards(db_session, org_id, member)) == ["emt"]
