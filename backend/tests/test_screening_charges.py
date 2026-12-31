"""What each screening visit cost: its charge (owner decisions 2026-12-16 to 18).

Once a visit has taken place, finance learns that it happened, on what day,
and what it cost -- never the screening's type, status or result. The price
is the requirement's for the member's positions when the visit is recorded;
the screening officer can set this one visit's cost, and say whether the
department or the member paid the clinic.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import delete, select, update

from app.api.v1.endpoints import medical_screening as screening_ep
from app.models.medical_screening import (
    ScreeningBillingCadence,
    ScreeningCharge,
    ScreeningChargePayer,
    ScreeningRecord,
    ScreeningStatus,
)
from app.schemas.medical_screening import (
    ScreeningChargeResponse,
    ScreeningChargeUpdate,
    ScreeningRecordCreate,
    ScreeningRecordUpdate,
)
from app.services import medical_screening_service as screening_service
from app.services.medical_screening_service import (
    MedicalScreeningService,
    visit_held_on,
)
from app.services.screening_cost_forecast import screening_cost_forecast
from app.services.screening_self_service import ScreeningSelfService
from tests.test_screening_cost_forecast import (
    _give_position,
    _member,
    _org,
    _record,
    _requirement,
    _year,
)


def _uid() -> str:
    return str(uuid.uuid4())


def _today() -> date:
    # The test departments keep UTC; read as each test runs (pitfall #40).
    return datetime.now(timezone.utc).date()


_LATER = date(2027, 12, 31)


def _stub(status, completed=None):
    return SimpleNamespace(status=status, completed_date=completed)


@pytest.mark.unit
class TestWhenAVisitTookPlace:
    @pytest.mark.parametrize(
        "status",
        [
            ScreeningStatus.COMPLETED,
            ScreeningStatus.PASSED,
            ScreeningStatus.FAILED,
            ScreeningStatus.PENDING_REVIEW,
            ScreeningStatus.EXPIRED,
        ],
    )
    def test_any_outcome_with_its_date_is_a_visit(self, status):
        # A failed physical is still a visit the clinic bills for.
        held = _stub(status.value, date(2027, 3, 1))
        assert visit_held_on(held, date(2027, 3, 1)) == date(2027, 3, 1)

    @pytest.mark.parametrize(
        "status", [ScreeningStatus.SCHEDULED, ScreeningStatus.WAIVED]
    )
    def test_a_booking_or_a_waiver_is_no_visit(self, status):
        assert visit_held_on(_stub(status.value, date(2027, 3, 1)), _LATER) is None

    def test_a_result_without_its_date_is_not_yet_a_visit(self):
        assert visit_held_on(_stub(ScreeningStatus.PASSED.value), _LATER) is None

    def test_a_result_dated_after_today_is_not_yet_a_visit(self):
        # Compliance does not count next week's pass until next week; a
        # charge priced today for it would be priced before the visit.
        ahead = _stub(ScreeningStatus.PASSED.value, date(2027, 3, 2))
        assert visit_held_on(ahead, date(2027, 3, 1)) is None
        assert visit_held_on(ahead, date(2027, 3, 2)) == date(2027, 3, 2)


@pytest.mark.unit
class TestTheCost:
    def test_the_officers_figure_wins(self):
        charge = ScreeningCharge(
            standard_cost=Decimal("150"), cost_override=Decimal("0")
        )
        assert charge.cost == Decimal("0")

    def test_without_one_the_price_applies(self):
        charge = ScreeningCharge(standard_cost=Decimal("150"))
        assert charge.cost == Decimal("150")

    def test_an_unpriced_visit_costs_nothing_known(self):
        assert ScreeningCharge().cost is None


@pytest.mark.unit
class TestTheChangeRequest:
    @pytest.mark.parametrize("value", ["-1", "12.345", "100000000"])
    def test_an_impossible_cost_is_refused(self, value):
        with pytest.raises(ValidationError):
            ScreeningChargeUpdate(cost_override=Decimal(value))

    def test_an_unknown_payer_is_refused(self):
        with pytest.raises(ValidationError):
            ScreeningChargeUpdate(paid_by="insurer")

    def test_a_payer_is_read_in_any_case(self):
        assert ScreeningChargeUpdate(paid_by="Member").paid_by == "member"


async def _charges(db, record_id):
    return (
        (
            await db.execute(
                select(ScreeningCharge).where(
                    ScreeningCharge.screening_record_id == record_id
                )
            )
        )
        .scalars()
        .all()
    )


def _create(member, requirement, **fields):
    return ScreeningRecordCreate(
        user_id=member,
        requirement_id=requirement.id,
        screening_type="physical_exam",
        **fields,
    )


@pytest.mark.integration
class TestACompletedVisitIsCharged:
    async def test_a_visit_recorded_done_is_charged_at_the_members_price(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        ff = await _give_position(db_session, org, member, "Interior Firefighter")
        requirement = await _requirement(
            db_session,
            org,
            position_costs=[
                {
                    "position_id": ff,
                    "position": "Interior Firefighter",
                    "cost": "425.00",
                }
            ],
        )
        held_on = _today() - timedelta(days=3)
        service = MedicalScreeningService(db_session)

        record = await service.create_record(
            org, _create(member, requirement, status="passed", completed_date=held_on)
        )

        [charge] = await _charges(db_session, record.id)
        assert (charge.visit_date, charge.standard_cost, charge.cost) == (
            held_on,
            Decimal("425.00"),
            Decimal("425.00"),
        )
        assert charge.paid_by == ScreeningChargePayer.DEPARTMENT
        assert charge.organization_id == org

    async def test_a_booking_is_not_charged_until_it_is_done(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org,
            _create(
                member,
                requirement,
                status="scheduled",
                scheduled_date=_today() + timedelta(days=5),
            ),
        )
        assert await _charges(db_session, record.id) == []

        await service.update_record(
            record.id,
            org,
            ScreeningRecordUpdate(status="completed", completed_date=_today()),
        )

        [charge] = await _charges(db_session, record.id)
        assert (charge.visit_date, charge.cost) == (_today(), Decimal("150.00"))

    async def test_a_result_dated_ahead_is_charged_once_its_day_arrives(
        self, db_session, monkeypatch
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        officer = await _member(db_session, org)
        service = MedicalScreeningService(db_session)
        ahead = _today() + timedelta(days=5)

        record = await service.create_record(
            org, _create(member, requirement, status="passed", completed_date=ahead)
        )

        assert await _charges(db_session, record.id) == []
        with pytest.raises(ValueError, match="once the visit has taken place"):
            await service.update_charge(
                record.id, org, ScreeningChargeUpdate(paid_by="member"), officer
            )

        async def _that_day(db, organization_id):
            return ahead

        monkeypatch.setattr(screening_service, "resolve_org_today", _that_day)
        charge = await service.update_charge(
            record.id, org, ScreeningChargeUpdate(paid_by="member"), officer
        )

        assert (charge.visit_date, charge.cost) == (ahead, Decimal("150.00"))
        assert charge.paid_by == ScreeningChargePayer.MEMBER

    async def test_moving_a_visit_to_a_later_day_removes_its_charge(self, db_session):
        org, record = await _held_visit(db_session)
        service = MedicalScreeningService(db_session)

        await service.update_record(
            record.id,
            org,
            ScreeningRecordUpdate(completed_date=_today() + timedelta(days=3)),
        )

        assert await _charges(db_session, record.id) == []

    async def test_a_waiver_is_not_charged(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)

        record = await MedicalScreeningService(db_session).create_record(
            org, _create(member, requirement, status="waived", completed_date=_today())
        )

        assert await _charges(db_session, record.id) == []

    async def test_a_visit_set_back_to_booked_loses_its_charge(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org, _create(member, requirement, status="passed", completed_date=_today())
        )

        await service.update_record(
            record.id,
            org,
            ScreeningRecordUpdate(
                status="scheduled",
                completed_date=None,
                scheduled_date=_today() + timedelta(days=2),
            ),
        )

        assert await _charges(db_session, record.id) == []

    async def test_saving_a_visit_again_keeps_one_charge_and_its_date(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org, _create(member, requirement, status="passed", completed_date=_today())
        )
        moved = _today() - timedelta(days=1)

        await service.update_record(
            record.id, org, ScreeningRecordUpdate(completed_date=moved)
        )
        await service.sync_charge(record)

        [charge] = await _charges(db_session, record.id)
        assert charge.visit_date == moved

    async def test_a_price_changed_later_leaves_a_past_visit_as_it_was(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org, _create(member, requirement, status="passed", completed_date=_today())
        )
        requirement.standard_cost = Decimal("999.00")
        await db_session.flush()

        await service.update_record(
            record.id, org, ScreeningRecordUpdate(notes="Seen by Dr. A")
        )

        [charge] = await _charges(db_session, record.id)
        assert charge.standard_cost == Decimal("150.00")

    async def test_resending_the_same_link_keeps_the_recorded_price(self, db_session):
        # The edit form sends the requirement on every save.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org, _create(member, requirement, status="passed", completed_date=_today())
        )
        requirement.standard_cost = Decimal("200.00")
        await db_session.flush()

        await service.update_record(
            record.id,
            org,
            ScreeningRecordUpdate(requirement_id=requirement.id, notes="Corrected"),
        )

        [charge] = await _charges(db_session, record.id)
        assert charge.standard_cost == Decimal("150.00")

    async def test_a_visit_relinked_to_another_requirement_takes_its_price(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        first = await _requirement(db_session, org)
        second = await _requirement(
            db_session, org, name="Fitness", standard_cost=Decimal("60.00")
        )
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org, _create(member, first, status="passed", completed_date=_today())
        )

        await service.update_record(
            record.id, org, ScreeningRecordUpdate(requirement_id=second.id)
        )

        [charge] = await _charges(db_session, record.id)
        assert charge.standard_cost == Decimal("60.00")

    async def test_a_visit_linked_to_no_requirement_is_unpriced(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        record = await _record(
            db_session,
            org,
            None,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=_today(),
        )

        charge = await MedicalScreeningService(db_session).sync_charge(record)

        assert charge is not None
        assert charge.cost is None

    async def test_a_member_marking_it_done_is_charged(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)

        done = await ScreeningSelfService(db_session).mark_done(
            org, member, requirement.id, _today()
        )

        [charge] = await _charges(db_session, done.record.id)
        assert (charge.visit_date, charge.cost) == (_today(), Decimal("150.00"))

    async def test_deleting_the_record_removes_its_charge(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org, _create(member, requirement, status="passed", completed_date=_today())
        )

        await service.delete_record(record.id, org)

        assert await _charges(db_session, record.id) == []


async def _held_visit(db, org=None):
    org = org or await _org(db)
    member = await _member(db, org)
    requirement = await _requirement(db, org)
    record = await MedicalScreeningService(db).create_record(
        org, _create(member, requirement, status="passed", completed_date=_today())
    )
    return org, record


@pytest.mark.integration
class TestTheOfficersChanges:
    async def test_the_officer_sets_the_visits_cost_and_is_named(self, db_session):
        org, record = await _held_visit(db_session)
        officer = await _member(db_session, org)

        charge = await MedicalScreeningService(db_session).update_charge(
            record.id,
            org,
            ScreeningChargeUpdate(cost_override=Decimal("80.00"), paid_by="member"),
            officer,
        )

        assert (charge.cost, charge.standard_cost) == (
            Decimal("80.00"),
            Decimal("150.00"),
        )
        assert charge.paid_by == ScreeningChargePayer.MEMBER
        assert charge.override_set_by == officer
        assert charge.override_set_at is not None

    async def test_clearing_the_figure_returns_the_visit_to_its_price(self, db_session):
        org, record = await _held_visit(db_session)
        officer = await _member(db_session, org)
        service = MedicalScreeningService(db_session)
        await service.update_charge(
            record.id, org, ScreeningChargeUpdate(cost_override=Decimal("80")), officer
        )

        charge = await service.update_charge(
            record.id, org, ScreeningChargeUpdate(cost_override=None), officer
        )

        assert (charge.cost_override, charge.cost) == (None, Decimal("150.00"))

    async def test_changing_only_the_payer_leaves_the_figure_and_its_author(
        self, db_session
    ):
        org, record = await _held_visit(db_session)
        officer = await _member(db_session, org)
        other = await _member(db_session, org)
        service = MedicalScreeningService(db_session)
        await service.update_charge(
            record.id, org, ScreeningChargeUpdate(cost_override=Decimal("80")), officer
        )

        charge = await service.update_charge(
            record.id, org, ScreeningChargeUpdate(paid_by="member"), other
        )

        assert (charge.cost, charge.override_set_by) == (Decimal("80.00"), officer)

    async def test_a_payer_cannot_be_cleared(self, db_session):
        org, record = await _held_visit(db_session)

        with pytest.raises(ValueError, match="paid_by"):
            await MedicalScreeningService(db_session).update_charge(
                record.id, org, ScreeningChargeUpdate(paid_by=None), _uid()
            )

    async def test_a_booking_has_no_cost_to_set(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        record = await MedicalScreeningService(db_session).create_record(
            org,
            _create(
                member,
                requirement,
                status="scheduled",
                scheduled_date=_today() + timedelta(days=4),
            ),
        )

        with pytest.raises(ValueError, match="once the visit has taken place"):
            await MedicalScreeningService(db_session).update_charge(
                record.id,
                org,
                ScreeningChargeUpdate(cost_override=Decimal("1")),
                _uid(),
            )

    async def test_a_cost_saved_behind_a_rebooking_reads_the_rebooking(
        self, db_session
    ):
        # Another save set the visit back to booked, removing its charge,
        # after this one read the record: the cost save must see the booking.
        org, record = await _held_visit(db_session)
        await db_session.execute(
            update(ScreeningRecord)
            .where(ScreeningRecord.id == record.id)
            .values(status=ScreeningStatus.SCHEDULED, completed_date=None)
            .execution_options(synchronize_session=False)
        )
        await db_session.execute(
            delete(ScreeningCharge).where(
                ScreeningCharge.screening_record_id == record.id
            )
        )
        service = MedicalScreeningService(db_session)
        stale = await service.get_record(record.id, org)
        assert stale is not None
        assert stale.completed_date is not None

        with pytest.raises(ValueError, match="once the visit has taken place"):
            await service.update_charge(
                record.id, org, ScreeningChargeUpdate(paid_by="member"), _uid()
            )
        assert await _charges(db_session, record.id) == []

    async def test_another_departments_visit_is_not_found(self, db_session):
        _, record = await _held_visit(db_session)
        elsewhere = await _org(db_session)

        with pytest.raises(LookupError):
            await MedicalScreeningService(db_session).update_charge(
                record.id, elsewhere, ScreeningChargeUpdate(paid_by="member"), _uid()
            )

    async def test_a_visit_recorded_before_charges_existed_is_charged_when_set(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        record = await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=_today(),
        )

        officer = await _member(db_session, org)

        charge = await MedicalScreeningService(db_session).update_charge(
            record.id, org, ScreeningChargeUpdate(cost_override=Decimal("90")), officer
        )

        assert (charge.standard_cost, charge.cost) == (
            Decimal("150.00"),
            Decimal("90.00"),
        )
        assert len(await _charges(db_session, record.id)) == 1


def _caller(org):
    return SimpleNamespace(id=_uid(), organization_id=org, username="officer")


@pytest.mark.integration
class TestTheEndpoints:
    async def test_a_booking_reads_as_no_charge(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        record = await _record(
            db_session,
            org,
            None,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() + timedelta(days=3),
        )

        assert (
            await screening_ep.get_record_charge(
                record.id, db=db_session, current_user=_caller(org)
            )
            is None
        )

    async def test_the_charge_says_nothing_about_the_screening(self, db_session):
        org, record = await _held_visit(db_session)

        response = await screening_ep.get_record_charge(
            record.id, db=db_session, current_user=_caller(org)
        )

        assert isinstance(response, ScreeningChargeResponse)
        assert set(response.model_dump()) == {
            "screening_record_id",
            "visit_date",
            "standard_cost",
            "cost_override",
            "cost",
            "paid_by",
            "override_set_by",
            "override_set_at",
        }
        assert response.paid_by == "department"

    async def test_reading_a_charge_is_audited(self, db_session, monkeypatch):
        org, record = await _held_visit(db_session)
        logged = []

        async def _log(db, current_user, event_type, event_data):
            logged.append((event_type, event_data))

        monkeypatch.setattr(screening_ep, "_audit_phi_read", _log)

        await screening_ep.get_record_charge(
            record.id, db=db_session, current_user=_caller(org)
        )

        assert logged == [
            (
                "medical_screening.charge_viewed",
                {
                    "record_id": record.id,
                    "record_user_id": record.user_id,
                    "record_prospect_id": None,
                },
            )
        ]

    async def test_another_departments_record_is_not_found(self, db_session):
        _, record = await _held_visit(db_session)
        elsewhere = await _org(db_session)

        with pytest.raises(HTTPException) as refused:
            await screening_ep.get_record_charge(
                record.id, db=db_session, current_user=_caller(elsewhere)
            )

        assert refused.value.status_code == 404

    async def test_setting_a_bookings_cost_is_refused_with_a_reason(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        record = await _record(
            db_session,
            org,
            None,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() + timedelta(days=3),
        )

        with pytest.raises(HTTPException) as refused:
            await screening_ep.update_record_charge(
                record.id,
                ScreeningChargeUpdate(cost_override=Decimal("5")),
                db=db_session,
                current_user=_caller(org),
            )

        assert refused.value.status_code == 400

    async def test_the_officers_figure_is_saved(self, db_session):
        org, record = await _held_visit(db_session)
        caller = _caller(org)
        caller.id = await _member(db_session, org)

        response = await screening_ep.update_record_charge(
            record.id,
            ScreeningChargeUpdate(cost_override=Decimal("75.50"), paid_by="member"),
            db=db_session,
            current_user=caller,
        )

        assert (response.cost, response.paid_by) == (Decimal("75.50"), "member")


@pytest.mark.integration
class TestTheForecastReadsTheCharge:
    async def test_a_held_visit_costs_the_officers_figure(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org,
            _create(
                member,
                requirement,
                status="passed",
                completed_date=_today(),
                expiration_date=_today() + timedelta(days=366),
            ),
        )
        await service.update_charge(
            record.id,
            org,
            ScreeningChargeUpdate(cost_override=Decimal("40")),
            # Not on the roster, so not due a physical of their own.
            await _member(db_session, org, status="deceased"),
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["total"] == Decimal("40.00")

    async def test_an_unlinked_visit_with_a_cost_is_counted(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        record = await _record(
            db_session,
            org,
            None,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=_today(),
        )
        await MedicalScreeningService(db_session).update_charge(
            record.id,
            org,
            ScreeningChargeUpdate(cost_override=Decimal("85")),
            await _member(db_session, org, status="deceased"),
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["total"] == Decimal("85.00")
        assert report["unpriced_visits"] == 0
        assert [(r["name"], r["amount"]) for r in report["requirements"]] == [
            ("Not linked to a requirement", Decimal("85.00"))
        ]

    async def test_a_visit_keeps_its_billing_terms_after_its_requirement_goes(
        self, db_session
    ):
        # Seen today under monthly terms, the bill comes next month, whether
        # or not the requirement is still there to say so.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        service = MedicalScreeningService(db_session)
        record = await service.create_record(
            org,
            _create(
                member,
                requirement,
                status="passed",
                completed_date=_today(),
                expiration_date=_today() + timedelta(days=366),
            ),
        )
        [charge] = await _charges(db_session, record.id)
        assert charge.billing_cadence == ScreeningBillingCadence.MONTHLY
        await service.delete_requirement(requirement.id, org)
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        next_month = (_today().replace(day=1) + timedelta(days=32)).strftime("%Y-%m")
        assert [(m["month"], m["total"]) for m in report["months"]] == [
            (next_month, Decimal("150.00"))
        ]
        assert [(r["name"], r["billing_cadence"]) for r in report["requirements"]] == [
            ("Not linked to a requirement", "monthly")
        ]

    async def test_a_requirement_row_names_the_cadence_its_visits_are_billed_by(
        self, db_session
    ):
        # A visit held under monthly terms keeps them after the requirement
        # moves to per-visit billing, so it is a row of its own: one row per
        # requirement saying "per visit" would contradict the month its bill
        # is placed in.
        org = await _org(db_session)
        member = await _member(db_session, org)
        other = await _member(db_session, org)
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        service = MedicalScreeningService(db_session)
        await service.create_record(
            org,
            _create(
                member,
                requirement,
                status="passed",
                completed_date=_today(),
                expiration_date=_today() + timedelta(days=366),
            ),
        )
        requirement.billing_cadence = ScreeningBillingCadence.PER_VISIT
        await db_session.flush()
        await _record(
            db_session,
            org,
            requirement,
            user_id=other,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() + timedelta(days=10),
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert sorted(
            (r["billing_cadence"], r["visits"], r["amount"])
            for r in report["requirements"]
        ) == [
            ("monthly", 1, Decimal("150.00")),
            ("per_visit", 1, Decimal("150.00")),
        ]
        assert {r["requirement_id"] for r in report["requirements"]} == {
            str(requirement.id)
        }

    async def test_a_booking_is_still_priced_from_its_requirement(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() + timedelta(days=10),
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["total"] == Decimal("150.00")


@pytest.mark.unit
def test_a_charge_names_nothing_about_the_screening():
    # The charge links to the record, never to its requirement: the record's
    # requirement link is ciphertext (MS-18), and a plaintext copy here would
    # name the kind of screening a member had.
    columns = set(ScreeningCharge.__table__.columns.keys())
    assert not columns & {"requirement_id", "screening_type", "status"}
