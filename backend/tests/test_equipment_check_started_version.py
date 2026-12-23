"""A check is filed against the version of its checklist it was started on.

Editing a published checklist takes it back to a draft with a new revision. A
crew part-way through the old version used to be refused when they filed
(owner decision EC2-24). The version they opened is kept, and their answers
are judged against its questions, including one an officer has since deleted.
"""

import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import select, text

from app.models.apparatus import (
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
    EquipmentCheckTemplateRevision,
)
from app.models.training import (
    BasicApparatus,
    Shift,
    ShiftEquipmentCheck,
    ShiftEquipmentCheckItem,
    ShiftEquipmentCheckSeal,
)
from app.services import equipment_check_service
from app.services.equipment_check_service import EquipmentCheckService
from tests.test_equipment_check_shift_attribution import TODAY, _department, _shift

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def dept(db_session):
    """An engine whose published checklist has two questions and a sealed bag."""
    org_id, user_id, engine, template, bottle = await _department(db_session)
    helmet = CheckTemplateItem(
        id=str(uuid.uuid4()),
        compartment_id=bottle.compartment_id,
        name="Spare helmet",
        sort_order=1,
        check_type="present",
        # Optional, so a check can be saved before it is answered.
        is_required=False,
    )
    bag = CheckTemplateCompartment(
        id=str(uuid.uuid4()),
        template_id=template.id,
        name="Drug Bag",
        sort_order=1,
        is_sealed=True,
        container_type="bag",
    )
    db_session.add_all([helmet, bag])
    await db_session.flush()
    naloxone = CheckTemplateItem(
        id=str(uuid.uuid4()),
        compartment_id=bag.id,
        name="Naloxone",
        sort_order=0,
        check_type="present",
        is_required=True,
    )
    db_session.add(naloxone)
    await db_session.flush()
    service = EquipmentCheckService(db_session)
    # The ids are read before publishing, which expires every row here.
    dept = SimpleNamespace(
        org_id=org_id,
        user_id=user_id,
        engine=SimpleNamespace(id=engine.id),
        template_id=template.id,
        bottle_id=bottle.id,
        helmet_id=helmet.id,
        bag_id=bag.id,
        naloxone_id=naloxone.id,
        service=service,
    )
    await _publish(db_session, service, dept.template_id, org_id)
    return dept


async def _publish(db, service, template_id, org_id) -> None:
    # Read afresh, as a request does: the fixture's own instance has no
    # compartments loaded.
    db.expire_all()
    await service.update_template(template_id, org_id, {"is_active": True})


async def _revision(db, dept) -> int:
    return await db.scalar(
        select(EquipmentCheckTemplate.content_revision).where(
            EquipmentCheckTemplate.id == dept.template_id
        )
    )


def _answers(dept, *, bottle="pass", helmet="pass") -> list[dict]:
    return [
        {
            "template_item_id": item_id,
            "compartment_name": "Cab",
            "item_name": name,
            "status": status,
        }
        for item_id, name, status in (
            (dept.bottle_id, "SCBA bottle", bottle),
            (dept.helmet_id, "Spare helmet", helmet),
            (dept.naloxone_id, "Naloxone", "pass"),
        )
    ]


async def _submit(db, dept, revision, **extra):
    shift = await _shift(db, dept.org_id, dept.engine, TODAY)
    data = {
        "template_id": dept.template_id,
        "content_revision": revision,
        "items": _answers(dept),
        **extra,
    }
    return await dept.service.submit_check(
        shift.id, dept.org_id, dept.user_id, data, allow_manage=True
    )


async def _results(db, check_id) -> dict[str, str]:
    rows = await db.scalars(
        select(ShiftEquipmentCheckItem).where(
            ShiftEquipmentCheckItem.check_id == check_id
        )
    )
    return {row.item_name: row.status for row in rows}


class TestAShiftCheck:
    async def test_it_files_after_a_question_was_deleted(self, db_session, dept):
        started_on = await _revision(db_session, dept)
        await dept.service.delete_item(dept.helmet_id, dept.org_id)
        assert await _revision(db_session, dept) == started_on + 1

        check = await _submit(db_session, dept, started_on)

        assert check.overall_status == "pass"
        assert check.template_revision == started_on
        assert await _results(db_session, check.id) == {
            "SCBA bottle": "pass",
            "Spare helmet": "pass",
            "Naloxone": "pass",
        }
        # Which question it answered stays on the record.
        kept = await db_session.scalar(
            select(ShiftEquipmentCheckItem.template_item_id).where(
                ShiftEquipmentCheckItem.check_id == check.id,
                ShiftEquipmentCheckItem.item_name == "Spare helmet",
            )
        )
        assert kept == dept.helmet_id

    async def test_it_is_judged_by_the_wording_it_was_started_on(
        self, db_session, dept
    ):
        started_on = await _revision(db_session, dept)
        await dept.service.update_item(
            dept.bottle_id, dept.org_id, {"name": "SCBA bottle, 4500 psi"}
        )
        await _publish(db_session, dept.service, dept.template_id, dept.org_id)

        check = await _submit(db_session, dept, started_on)

        assert "SCBA bottle" in await _results(db_session, check.id)

    async def test_a_seal_read_on_a_bag_since_deleted_is_kept(self, db_session, dept):
        started_on = await _revision(db_session, dept)
        await dept.service.delete_compartment(dept.bag_id, dept.org_id)

        check = await _submit(
            db_session,
            dept,
            started_on,
            seals=[
                {
                    "template_compartment_id": dept.bag_id,
                    "compartment_name": "Drug Bag",
                    "seal_number": "M2-40817",
                    "intact": True,
                }
            ],
        )

        seal = await db_session.scalar(
            select(ShiftEquipmentCheckSeal).where(
                ShiftEquipmentCheckSeal.check_id == check.id
            )
        )
        assert seal.seal_number == "M2-40817"
        assert seal.template_compartment_id == dept.bag_id

    async def test_a_version_no_longer_kept_says_to_open_it_again(
        self, db_session, dept
    ):
        started_on = await _revision(db_session, dept)
        await dept.service.delete_item(dept.helmet_id, dept.org_id)
        kept = await db_session.scalar(select(EquipmentCheckTemplateRevision))
        await db_session.delete(kept)
        await db_session.flush()

        with pytest.raises(ValueError, match="no longer on record"):
            await _submit(db_session, dept, started_on)

    async def test_another_rigs_checklist_is_still_refused(self, db_session, dept):
        started_on = await _revision(db_session, dept)
        await dept.service.delete_item(dept.helmet_id, dept.org_id)
        ladder = BasicApparatus(
            id=str(uuid.uuid4()),
            organization_id=dept.org_id,
            unit_number="L-1",
            name="Ladder 1",
            apparatus_type="ladder",
            is_active=True,
        )
        db_session.add(ladder)
        await db_session.flush()
        dept.engine = ladder

        with pytest.raises(ValueError, match="not applicable"):
            await _submit(db_session, dept, started_on)

    @pytest.mark.parametrize("manager", [True, False])
    async def test_a_part_filed_check_finishes_after_the_shift_changes_checklists(
        self, db_session, dept, monkeypatch, manager
    ):
        started_on = await _revision(db_session, dept)
        saved = await _submit(
            db_session, dept, started_on, items=_answers(dept, helmet="not_checked")
        )
        saved_id, shift_id = saved.id, saved.shift_id
        await dept.service.delete_item(dept.helmet_id, dept.org_id)

        async def replaced(*_args):
            return False

        monkeypatch.setattr(dept.service, "_started_checklist_applies", replaced)

        async def finish(on_shift):
            shift = await db_session.get(Shift, on_shift)
            shift.shift_officer_id = dept.user_id
            await db_session.flush()
            return await dept.service.submit_check(
                on_shift,
                dept.org_id,
                dept.user_id,
                {
                    "template_id": dept.template_id,
                    "content_revision": started_on,
                    "items": _answers(dept),
                },
                allow_manage=manager,
            )

        # Moved to another rig, the answers are not about the one it now runs.
        shift = await db_session.get(Shift, shift_id)
        shift.apparatus_id = None
        with pytest.raises(ValueError, match="not applicable"):
            await finish(shift_id)
        shift.apparatus_id = dept.engine.id

        # On the full apparatus list the check names its own rig, so another
        # engine is told apart too.
        async def another_engine(*_args):
            return SimpleNamespace(full=object(), full_id="e-2", type_slug="engine")

        with monkeypatch.context() as patched:
            patched.setattr(
                equipment_check_service, "resolve_apparatus_ref", another_engine
            )
            with pytest.raises(ValueError, match="not applicable"):
                await finish(shift_id)

        done = await finish(shift_id)
        assert (done.id, done.overall_status) == (saved_id, "pass")

        # A shift with nothing filed is held to what it lists now.
        other = await _shift(db_session, dept.org_id, dept.engine, TODAY)
        with pytest.raises(ValueError, match="not applicable"):
            await finish(other.id)

    async def test_a_shift_that_names_other_checklists_refuses_it(
        self, db_session, dept, monkeypatch
    ):
        """The rig matches, but the officer said which checklists it carries."""
        started_on = await _revision(db_session, dept)
        await dept.service.delete_item(dept.helmet_id, dept.org_id)

        async def named(*_args):
            return ["another-checklist"]

        monkeypatch.setattr(dept.service, "_linked_check_template_ids", named)
        started = await dept.service._started_checklist(
            dept.template_id, dept.org_id, started_on
        )
        shift = SimpleNamespace(template_id="shift-tmpl", apparatus_id=dept.engine.id)

        async def applies():
            return await dept.service._started_checklist_applies(
                started, shift, dept.org_id, None
            )

        assert await applies() is False
        shift.template_id = None
        assert await applies() is True


class TestPublishing:
    async def test_an_edit_saved_meanwhile_is_not_published_unseen(
        self, db_session, dept
    ):
        db_session.expire_all()
        loaded = await dept.service.get_template(dept.template_id, dept.org_id)
        await db_session.execute(
            text(
                "UPDATE equipment_check_templates SET content_revision = "
                "content_revision + 1 WHERE id = :id"
            ),
            {"id": dept.template_id},
        )

        with pytest.raises(ValueError, match="edited while it was being published"):
            await dept.service._record_published_revision(loaded)


class TestTheOtherWaysIn:
    async def test_a_standalone_check_files_the_same_way(self, db_session, dept):
        started_on = await _revision(db_session, dept)
        await dept.service.delete_item(dept.helmet_id, dept.org_id)

        check = await dept.service.submit_standalone_check(
            dept.org_id,
            dept.user_id,
            {
                "template_id": dept.template_id,
                "content_revision": started_on,
                "items": _answers(dept),
            },
        )

        assert check.template_revision == started_on
        assert set(await _results(db_session, check.id)) == {
            "SCBA bottle",
            "Spare helmet",
            "Naloxone",
        }

    async def test_a_part_saved_check_is_completed_on_its_own_version(
        self, db_session, dept
    ):
        started_on = await _revision(db_session, dept)
        check = await _submit(
            db_session, dept, started_on, items=_answers(dept, helmet="not_checked")
        )
        assert check.overall_status == "incomplete"
        await dept.service.delete_item(dept.helmet_id, dept.org_id)
        check_id = check.id
        db_session.expire_all()

        await dept.service.complete_incomplete_check(
            check_id,
            dept.org_id,
            dept.user_id,
            {"content_revision": started_on, "items": _answers(dept)},
        )

        finished = await db_session.get(ShiftEquipmentCheck, check_id)
        assert finished.overall_status == "pass"
        assert await _results(db_session, check_id) == {
            "SCBA bottle": "pass",
            "Spare helmet": "pass",
            "Naloxone": "pass",
        }


class TestReadingAnEarlierVersion:
    async def test_it_carries_the_questions_as_they_were(self, db_session, dept):
        started_on = await _revision(db_session, dept)
        await dept.service.delete_item(dept.helmet_id, dept.org_id)
        db_session.expire_all()

        then = await dept.service.get_template_revision(
            dept.template_id, dept.org_id, started_on
        )
        now = await dept.service.get_template(dept.template_id, dept.org_id)

        def names(checklist):
            return [i.name for c in checklist.compartments for i in c.items]

        assert names(then) == ["SCBA bottle", "Spare helmet", "Naloxone"]
        assert names(now) == ["SCBA bottle", "Naloxone"]

    async def test_another_departments_version_is_not_served(self, db_session, dept):
        other_org, *_ = await _department(db_session)

        found = await dept.service.get_template_revision(
            dept.template_id, other_org, await _revision(db_session, dept)
        )

        assert found is None

    async def test_a_position_it_was_not_for_cannot_read_it(self, db_session, dept):
        await dept.service.update_template(
            dept.template_id, dept.org_id, {"assigned_positions": ["driver"]}
        )
        started_on = await _revision(db_session, dept)
        await dept.service.delete_item(dept.helmet_id, dept.org_id)
        db_session.expire_all()

        async def read(position):
            return await dept.service.get_template_revision(
                dept.template_id,
                dept.org_id,
                started_on,
                visible_positions={position},
            )

        assert await read("officer") is None
        assert (await read("driver")).content_revision == started_on

    async def test_opening_it_to_everyone_does_not_open_the_old_version(
        self, db_session, dept
    ):
        await dept.service.update_template(
            dept.template_id, dept.org_id, {"assigned_positions": ["driver"]}
        )
        await _publish(db_session, dept.service, dept.template_id, dept.org_id)
        reserved = await _revision(db_session, dept)
        saved = await _submit(
            db_session, dept, reserved, items=_answers(dept, helmet="not_checked")
        )
        assert saved.overall_status == "incomplete"
        await dept.service.delete_item(dept.helmet_id, dept.org_id)
        await dept.service.update_template(
            dept.template_id, dept.org_id, {"assigned_positions": []}
        )
        await _publish(db_session, dept.service, dept.template_id, dept.org_id)
        now = await _revision(db_session, dept)
        db_session.expire_all()

        async def read(position, user_id=None):
            found = await dept.service.get_template_revision(
                dept.template_id,
                dept.org_id,
                reserved,
                visible_positions={position},
                submitter_user_id=user_id,
            )
            return found.content_revision

        assert await read("officer") == now
        assert await read("driver") == reserved
        # Their own part-saved check still opens on the version it began on.
        assert await read("officer", dept.user_id) == reserved
