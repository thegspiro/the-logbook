"""
Which earlier check the equipment-check form is prefilled from.

``get_last_check_results`` (and ``get_last_check_seals``, which answers the same
question for sealed bags) picks "the last completed check". Two ways it picked
the wrong one:

* it ordered by ``checked_at``, which is stamped when a check is first saved,
  so a draft started at 07:00 and finished at 09:00 lost to a check submitted
  at 08:00 — the crew was shown older numbers than the truck's latest count;
* a standalone check may cover part of a template, and such a check was taken
  as the last one, so every item it skipped came back with no prefill at all.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest

from app.models.apparatus import (
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.training import (
    Shift,
    ShiftEquipmentCheck,
    ShiftEquipmentCheckItem,
    ShiftEquipmentCheckSeal,
)
from app.models.user import Organization
from app.services.equipment_check_service import EquipmentCheckService

pytestmark = [pytest.mark.integration]


async def _template_with_two_counts(db):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Prefill Test Department",
        slug=f"prefill-{uuid.uuid4().hex[:8]}",
    )
    db.add(org)
    await db.flush()
    template = EquipmentCheckTemplate(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Engine Daily",
        check_timing="start_of_shift",
    )
    db.add(template)
    await db.flush()
    bag = CheckTemplateCompartment(
        id=str(uuid.uuid4()),
        template_id=template.id,
        name="Drug Bag",
        is_sealed=True,
        container_type="bag",
    )
    db.add(bag)
    await db.flush()
    gloves, tape = (
        CheckTemplateItem(
            id=str(uuid.uuid4()),
            compartment_id=bag.id,
            name=name,
            check_type="count",
        )
        for name in ("Gloves", "Tape")
    )
    db.add_all([gloves, tape])
    await db.flush()
    return org, template, bag, gloves, tape


async def _check(
    db,
    org,
    template,
    counts: dict,
    *,
    started: datetime,
    finished: datetime | None = None,
    context: str = "shift_based",
    seal: tuple | None = None,
    shift: Shift | None = None,
) -> ShiftEquipmentCheck:
    check = ShiftEquipmentCheck(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        shift_id=shift.id if shift is not None else None,
        template_id=template.id,
        apparatus_id=None,
        check_timing="start_of_shift",
        check_context=context,
        overall_status="pass",
        total_items=len(counts),
        completed_items=len(counts),
        checked_at=started,
        updated_at=finished or started,
    )
    db.add(check)
    await db.flush()
    for item, quantity in counts.items():
        db.add(
            ShiftEquipmentCheckItem(
                id=str(uuid.uuid4()),
                check_id=check.id,
                template_item_id=item.id,
                compartment_name="Drug Bag",
                item_name=item.name,
                check_type="count",
                status="pass",
                quantity_found=quantity,
            )
        )
    if seal is not None:
        compartment, number = seal
        db.add(
            ShiftEquipmentCheckSeal(
                id=str(uuid.uuid4()),
                check_id=check.id,
                template_compartment_id=compartment.id,
                compartment_name=compartment.name,
                seal_number=number,
                intact=True,
            )
        )
    await db.flush()
    return check


class TestLastCheckIsTheLastFinished:
    async def test_a_draft_finished_later_outranks_a_check_started_later(
        self, db_session
    ):
        org, template, bag, gloves, tape = await _template_with_two_counts(db_session)
        seven = datetime.now(timezone.utc) - timedelta(hours=3)
        await _check(
            db_session,
            org,
            template,
            {gloves: 10, tape: 4},
            started=seven,
            finished=seven + timedelta(hours=2),
            seal=(bag, "S-NINE"),
        )
        await _check(
            db_session,
            org,
            template,
            {gloves: 6, tape: 2},
            started=seven + timedelta(hours=1),
            seal=(bag, "S-EIGHT"),
        )

        service = EquipmentCheckService(db_session)
        results = await service.get_last_check_results(template.id, org.id)
        seals = await service.get_last_check_seals(template.id, org.id)

        assert results[gloves.id]["quantity_found"] == 10
        assert seals[bag.id]["seal_number"] == "S-NINE"


class TestPartialStandaloneCheckIsNotTheLast:
    async def test_a_standalone_check_of_part_of_the_template_is_passed_over(
        self, db_session
    ):
        org, template, bag, gloves, tape = await _template_with_two_counts(db_session)
        earlier = datetime.now(timezone.utc) - timedelta(hours=3)
        await _check(
            db_session,
            org,
            template,
            {gloves: 10, tape: 4},
            started=earlier,
            seal=(bag, "S-FULL"),
        )
        await _check(
            db_session,
            org,
            template,
            {gloves: 3},
            started=earlier + timedelta(hours=1),
            context="standalone",
        )

        service = EquipmentCheckService(db_session)
        results = await service.get_last_check_results(template.id, org.id)
        seals = await service.get_last_check_seals(template.id, org.id)

        assert results[gloves.id]["quantity_found"] == 10
        assert results[tape.id]["quantity_found"] == 4
        assert seals[bag.id]["seal_number"] == "S-FULL"

    async def test_a_standalone_check_of_the_whole_template_counts(self, db_session):
        org, template, bag, gloves, tape = await _template_with_two_counts(db_session)
        earlier = datetime.now(timezone.utc) - timedelta(hours=3)
        await _check(db_session, org, template, {gloves: 10, tape: 4}, started=earlier)
        await _check(
            db_session,
            org,
            template,
            {gloves: 7, tape: 1},
            started=earlier + timedelta(hours=1),
            context="standalone",
        )

        results = await EquipmentCheckService(db_session).get_last_check_results(
            template.id, org.id
        )

        assert results[gloves.id]["quantity_found"] == 7
        assert results[tape.id]["quantity_found"] == 1


async def _shift_on(db, org, apparatus_id: str) -> Shift:
    shift = Shift(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        shift_date=date.today(),
        start_time=datetime.now(timezone.utc) - timedelta(hours=1),
        apparatus_id=apparatus_id,
    )
    db.add(shift)
    await db.flush()
    return shift


class TestTypeLevelChecklistReadsThisTrucksLastCheck:
    """A type-level checklist has no apparatus of its own, so the form named
    none and the prefill came from whichever truck ran the checklist last
    (EC2-49). Given the shift, it is this truck's last check."""

    async def test_the_shift_narrows_the_prefill_to_its_apparatus(self, db_session):
        org, template, bag, gloves, tape = await _template_with_two_counts(db_session)
        engine_one = str(uuid.uuid4())
        engine_two = str(uuid.uuid4())
        earlier = datetime.now(timezone.utc) - timedelta(hours=3)
        e1_shift = await _shift_on(db_session, org, engine_one)
        e2_shift = await _shift_on(db_session, org, engine_two)
        await _check(
            db_session,
            org,
            template,
            {gloves: 10, tape: 4},
            started=earlier,
            seal=(bag, "S-E1"),
            shift=e1_shift,
        )
        await _check(
            db_session,
            org,
            template,
            {gloves: 2, tape: 1},
            started=earlier + timedelta(hours=1),
            seal=(bag, "S-E2"),
            shift=e2_shift,
        )
        tonight_e1 = await _shift_on(db_session, org, engine_one)

        service = EquipmentCheckService(db_session)
        results = await service.get_last_check_results(
            template.id, org.id, shift_id=tonight_e1.id
        )
        seals = await service.get_last_check_seals(
            template.id, org.id, shift_id=tonight_e1.id
        )

        assert results[gloves.id]["quantity_found"] == 10
        assert seals[bag.id]["seal_number"] == "S-E1"

    async def test_a_foreign_shift_does_not_narrow_or_leak(self, db_session):
        org, template, bag, gloves, tape = await _template_with_two_counts(db_session)
        other_org, *_ = await _template_with_two_counts(db_session)
        engine = str(uuid.uuid4())
        earlier = datetime.now(timezone.utc) - timedelta(hours=3)
        await _check(
            db_session,
            org,
            template,
            {gloves: 10, tape: 4},
            started=earlier,
            shift=await _shift_on(db_session, org, str(uuid.uuid4())),
        )
        foreign_shift = await _shift_on(db_session, other_org, engine)

        results = await EquipmentCheckService(db_session).get_last_check_results(
            template.id, org.id, shift_id=foreign_shift.id
        )

        # The other department's shift is not found, so nothing is narrowed:
        # the same answer as before a shift was sent.
        assert results[gloves.id]["quantity_found"] == 10
