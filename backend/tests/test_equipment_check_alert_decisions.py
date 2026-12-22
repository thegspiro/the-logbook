"""Owner decisions of 2026-12-15 on what a check may leave out, and what it alerts.

EC2-19: any failed or out-of-service line alerts officers and flags the truck,
whatever the check's overall result. EC2-23: a required item has to be answered,
and "not applicable" is not an answer to one.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select

from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusType,
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.notification import NotificationLog
from app.models.training import Shift, ShiftEquipmentCheck
from app.models.user import Organization, User, UserStatus
from app.services.equipment_check_service import EquipmentCheckService

pytestmark = [pytest.mark.integration]


def _id() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def rig(db_session):
    """An engine on shift with an officer, a crew member and a checklist of
    one required line (SCBA) and one optional line (Hand light)."""
    org = Organization(
        id=_id(), name="Alert FD", slug=f"al-{_id()[:8]}", timezone="UTC"
    )
    db_session.add(org)
    await db_session.flush()
    people = []
    for name in ("officer", "crew"):
        person = User(
            id=_id(),
            organization_id=org.id,
            username=f"{name}-{_id()[:6]}",
            email=f"{name}-{_id()[:6]}@example.com",
            first_name=name.title(),
            last_name="Test",
            password_hash="x",
            status=UserStatus.ACTIVE,
        )
        db_session.add(person)
        people.append(person)
    kind = ApparatusType(
        id=_id(), organization_id=org.id, name="Engine", code=f"E{_id()[:6]}"
    )
    state = ApparatusStatus(
        id=_id(), organization_id=org.id, name="In Service", code=f"S{_id()[:6]}"
    )
    db_session.add_all([kind, state])
    await db_session.flush()
    engine = Apparatus(
        id=_id(),
        organization_id=org.id,
        unit_number="E401",
        apparatus_type_id=kind.id,
        status_id=state.id,
    )
    db_session.add(engine)
    await db_session.flush()
    officer, crew = people
    start = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(hours=1)
    shift = Shift(
        id=_id(),
        organization_id=org.id,
        shift_date=date.fromordinal(start.toordinal()),
        start_time=start,
        end_time=start + timedelta(hours=12),
        apparatus_id=engine.id,
        shift_officer_id=officer.id,
    )
    template = EquipmentCheckTemplate(
        id=_id(),
        organization_id=org.id,
        name="Daily",
        check_timing="start_of_shift",
        apparatus_id=engine.id,
        is_active=True,
    )
    db_session.add_all([shift, template])
    await db_session.flush()
    cab = CheckTemplateCompartment(id=_id(), template_id=template.id, name="Cab")
    db_session.add(cab)
    await db_session.flush()
    scba = CheckTemplateItem(
        id=_id(),
        compartment_id=cab.id,
        name="SCBA",
        check_type="function",
        is_required=True,
    )
    light = CheckTemplateItem(
        id=_id(), compartment_id=cab.id, name="Hand light", check_type="function"
    )
    db_session.add_all([scba, light])
    await db_session.commit()
    return {
        "org": org.id,
        "officer": officer.id,
        "crew": crew.id,
        "engine": engine.id,
        "shift": shift.id,
        "template": template.id,
        "scba": scba.id,
        "light": light.id,
    }


def _line(item_id, status, notes=None):
    return {"template_item_id": item_id, "status": status, "notes": notes}


async def _submit(db_session, rig, *items):
    return await EquipmentCheckService(db_session).submit_check(
        rig["shift"],
        rig["org"],
        rig["crew"],
        {"template_id": rig["template"], "items": list(items)},
        allow_manage=True,
    )


async def _standalone(db_session, rig, *items):
    return await EquipmentCheckService(db_session).submit_standalone_check(
        rig["org"], rig["crew"], {"template_id": rig["template"], "items": list(items)}
    )


async def _alerts(db_session, rig) -> list[str]:
    rows = await db_session.execute(
        select(NotificationLog.message)
        .where(
            NotificationLog.organization_id == rig["org"],
            NotificationLog.category == "equipment_check",
        )
        .order_by(NotificationLog.created_at)
    )
    return list(rows.scalars().all())


async def _flagged(db_session, rig) -> bool:
    return bool(
        await db_session.scalar(
            select(Apparatus.has_deficiency).where(Apparatus.id == rig["engine"])
        )
    )


class TestAFailureInAnUnfinishedCheck:
    async def test_it_alerts_and_flags_the_truck(self, db_session, rig):
        check = await _submit(
            db_session,
            rig,
            _line(rig["scba"], "out_of_service", "Cylinder cracked"),
            _line(rig["light"], "not_checked"),
        )

        assert check.overall_status == "incomplete"
        assert await _flagged(db_session, rig)
        (message,) = await _alerts(db_session, rig)
        assert "SCBA (out of service)" in message
        assert "Some items were not checked." in message

    async def test_nothing_failed_so_nobody_is_told(self, db_session, rig):
        await _submit(
            db_session,
            rig,
            _line(rig["scba"], "pass"),
            _line(rig["light"], "not_checked"),
        )

        assert not await _flagged(db_session, rig)
        assert await _alerts(db_session, rig) == []

    async def test_finishing_it_does_not_repeat_the_alert(self, db_session, rig):
        await _submit(
            db_session,
            rig,
            _line(rig["scba"], "fail", "Cylinder cracked"),
            _line(rig["light"], "not_checked"),
        )
        check = await _submit(
            db_session,
            rig,
            _line(rig["scba"], "fail", "Cylinder cracked"),
            _line(rig["light"], "pass"),
        )

        assert check.overall_status == "fail"
        assert await _flagged(db_session, rig)
        assert len(await _alerts(db_session, rig)) == 1

    async def test_finishing_it_with_a_new_failure_reaches_the_shift_officer(
        self, db_session, rig
    ):
        """The alert read the shift officer off a stand-in that had none, raised,
        and swallowed it, so finishing a saved check told nobody."""
        await _submit(
            db_session,
            rig,
            _line(rig["scba"], "pass"),
            _line(rig["light"], "not_checked"),
        )
        await _submit(
            db_session,
            rig,
            _line(rig["scba"], "pass"),
            _line(rig["light"], "fail", "Dead battery"),
        )

        (message,) = await _alerts(db_session, rig)
        assert "Hand light" in message
        assert "Some items were not checked." not in message


class TestAStandaloneCheck:
    async def test_a_failure_alerts_the_configured_officers(self, db_session, rig):
        """No shift, so no shift officer; the configured roles still hear."""
        from app.models.user import Position

        chief = Position(
            id=_id(), organization_id=rig["org"], name="Chief", slug="fire_chief"
        )
        db_session.add(chief)
        officer = await db_session.get(User, rig["officer"])
        await db_session.refresh(officer, ["positions"])
        officer.positions.append(chief)
        await db_session.commit()

        await _standalone(
            db_session, rig, _line(rig["scba"], "fail", "Cylinder cracked")
        )

        assert await _flagged(db_session, rig)
        (message,) = await _alerts(db_session, rig)
        assert "SCBA" in message

    async def test_a_required_item_left_out_is_refused(self, db_session, rig):
        with pytest.raises(ValueError, match="Answer every required item.*SCBA"):
            await _standalone(db_session, rig, _line(rig["light"], "pass"))

    async def test_an_expired_required_item_left_out_is_refused(self, db_session, rig):
        """Only submitted lines are scored, so it would be recorded nowhere."""
        scba = await db_session.get(CheckTemplateItem, rig["scba"])
        scba.has_expiration = True
        scba.expiration_date = date(2020, 1, 1)
        await db_session.commit()

        with pytest.raises(ValueError, match="Answer every required item.*SCBA"):
            await _standalone(db_session, rig, _line(rig["light"], "pass"))


class TestARequiredItem:
    @pytest.mark.parametrize(
        ("par", "found", "verdict"),
        [(4, 0, "fail"), (None, 0, "fail"), (4, 1, "pass"), (0, 0, "pass")],
    )
    async def test_a_count_of_none_is_a_failure(
        self, db_session, rig, par, found, verdict
    ):
        """No minimum is set, and zero is how a crew says it is missing."""
        scba = await db_session.get(CheckTemplateItem, rig["scba"])
        scba.check_type = "count"
        scba.expected_quantity = par
        await db_session.commit()
        lines = (
            {**_line(rig["scba"], "not_checked"), "quantity_found": found},
            _line(rig["light"], "not_checked"),
        )
        if verdict == "pass":
            lines[0]["status"] = "pass"

        check = await _submit(db_session, rig, *lines)
        assert check.overall_status == "incomplete"

        check = await _submit(
            db_session,
            rig,
            {**_line(rig["scba"], "not_checked"), "quantity_found": found},
            _line(rig["light"], "pass"),
        )
        assert check.overall_status == verdict

    async def test_a_count_of_none_cannot_be_filed_as_a_pass(self, db_session, rig):
        scba = await db_session.get(CheckTemplateItem, rig["scba"])
        scba.check_type = "count"
        await db_session.commit()

        with pytest.raises(ValueError, match="contradicts"):
            await _submit(
                db_session,
                rig,
                {**_line(rig["scba"], "pass"), "quantity_found": 0},
                _line(rig["light"], "pass"),
            )

    @pytest.mark.parametrize("status", ["not_checked", "not_applicable"])
    async def test_it_must_be_answered(self, db_session, rig, status):
        with pytest.raises(ValueError, match="Answer every required item.*SCBA"):
            await _submit(
                db_session,
                rig,
                _line(rig["scba"], status),
                _line(rig["light"], "pass"),
            )

        assert (
            await db_session.scalar(
                select(func.count()).where(
                    ShiftEquipmentCheck.organization_id == rig["org"]
                )
            )
            == 0
        )

    async def test_an_optional_item_may_still_be_off_the_truck(self, db_session, rig):
        check = await _submit(
            db_session,
            rig,
            _line(rig["scba"], "pass"),
            _line(rig["light"], "not_applicable"),
        )

        assert check.overall_status == "pass"

    async def test_an_expired_unit_is_already_answered_as_failed(self, db_session, rig):
        """The form shows an expired unit as failed and sends nothing else for
        it, so refusing it as unanswered would leave the check unfileable."""
        scba = await db_session.get(CheckTemplateItem, rig["scba"])
        scba.has_expiration = True
        scba.expiration_date = date(2020, 1, 1)
        await db_session.commit()

        check = await _submit(
            db_session,
            rig,
            _line(rig["scba"], "not_checked"),
            _line(rig["light"], "pass"),
        )

        assert check.overall_status == "fail"

    async def test_finishing_a_check_counts_the_answer_already_on_file(
        self, db_session, rig
    ):
        await _submit(
            db_session,
            rig,
            _line(rig["scba"], "pass"),
            _line(rig["light"], "not_checked"),
        )

        check = await _submit(
            db_session,
            rig,
            _line(rig["scba"], "not_checked"),
            _line(rig["light"], "pass"),
        )

        assert check.overall_status == "pass"
