"""Clinic invoices for screening visits (owner decision 2026-12-18).

The treasurer or the physicals coordinator records a clinic's invoice and
marks which visits it covers. Finance sees each visit's member, date and
cost, and nothing about the screening itself. Once an invoice is paid, the
visits it covers are settled and the screening side cannot change them.
"""

import inspect
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import delete, select, text

from app.api.dependencies import PermissionChecker
from app.api.v1.endpoints import finance as finance_ep
from app.core.audit import MEDICAL_AUDIT_EVENT_TYPES
from app.core.security import canonical_name
from app.models.medical_screening import (
    ScreeningCharge,
    ScreeningChargePayer,
    ScreeningInvoice,
    ScreeningRecord,
)
from app.schemas.finance import (
    ScreeningInvoiceChargesUpdate,
    ScreeningInvoiceCreate,
    ScreeningInvoiceResponse,
    ScreeningInvoiceUpdate,
    ScreeningVisitChargeResponse,
)
from app.schemas.medical_screening import (
    ScreeningChargeUpdate,
    ScreeningRecordCreate,
    ScreeningRecordUpdate,
    ScreeningRequirementUpdate,
)
from app.services.medical_screening_service import MedicalScreeningService
from app.services.screening_invoice_service import (
    UNKNOWN_MEMBER,
    ScreeningInvoiceService,
)
from tests.test_screening_cost_forecast import _member, _org, _requirement


def _uid() -> str:
    return str(uuid.uuid4())


def _today() -> date:
    # The test departments keep UTC; read as each test runs (pitfall #40).
    return datetime.now(timezone.utc).date()


def _invoice(**fields) -> ScreeningInvoiceCreate:
    values = {
        "vendor_name": "Valley Occupational Health",
        "invoice_number": "INV-100",
        "invoice_date": date(2026, 12, 1),
        "amount": Decimal("300.00"),
        **fields,
    }
    return ScreeningInvoiceCreate(**values)


@pytest.mark.unit
class TestTheInvoiceForm:
    def test_names_and_numbers_are_trimmed(self):
        invoice = _invoice(vendor_name="  Clinic ", invoice_number="  ")
        assert (invoice.vendor_name, invoice.invoice_number) == ("Clinic", None)

    def test_a_blank_clinic_is_refused(self):
        with pytest.raises(ValidationError):
            _invoice(vendor_name="   ")

    @pytest.mark.parametrize("amount", ["-1", "1.234", "123456789"])
    def test_an_impossible_amount_is_refused(self, amount):
        with pytest.raises(ValidationError):
            _invoice(amount=Decimal(amount))

    def test_a_visit_listed_twice_counts_once(self):
        ids = ScreeningInvoiceChargesUpdate(charge_ids=["a", "b", "a"]).charge_ids
        assert ids == ["a", "b"]

    def test_only_open_or_paid(self):
        with pytest.raises(ValidationError):
            ScreeningInvoiceUpdate(status="void")


async def _visit(db, org, *, member=None, first="Jordan", cost=None, days_ago=3):
    """A held visit and its charge, priced at the requirement's 150.00."""
    member = member or await _member(db, org)
    requirement = await _requirement(db, org)
    record = await MedicalScreeningService(db).create_record(
        org,
        ScreeningRecordCreate(
            user_id=member,
            requirement_id=requirement.id,
            screening_type="physical_exam",
            status="passed",
            completed_date=_today() - timedelta(days=days_ago),
        ),
    )
    charge = (
        await db.execute(
            select(ScreeningCharge).where(
                ScreeningCharge.screening_record_id == record.id
            )
        )
    ).scalar_one()
    if cost is not None:
        charge.cost_override = cost
        await db.flush()
    return record, charge


async def _open_invoice(db, org, **fields):
    return await ScreeningInvoiceService(db).create_invoice(
        org, _invoice(**fields), await _member(db, org)
    )


@pytest.mark.integration
class TestTheVisitList:
    async def test_a_visit_shows_who_when_and_what_it_cost_only(self, db_session):
        org = await _org(db_session)
        _, charge = await _visit(db_session, org)

        [row] = await ScreeningInvoiceService(db_session).list_visits(org)

        assert row == {
            "id": charge.id,
            "member_id": row["member_id"],
            "member_name": "Jordan Avery",
            "visit_date": _today() - timedelta(days=3),
            "cost": Decimal("150.00"),
            "paid_by": "department",
            "invoice_id": None,
            "prospect_id": None,
        }
        # The prospect id is for the audit entry; the response drops it.
        assert set(ScreeningVisitChargeResponse.model_validate(row).model_dump()) == {
            "id",
            "member_id",
            "member_name",
            "visit_date",
            "cost",
            "paid_by",
            "invoice_id",
        }

    async def test_unbilled_leaves_out_invoiced_and_member_paid_visits(
        self, db_session
    ):
        org = await _org(db_session)
        _, open_visit = await _visit(db_session, org)
        _, invoiced = await _visit(db_session, org)
        _, member_paid = await _visit(db_session, org)
        member_paid.paid_by = ScreeningChargePayer.MEMBER
        invoice = await _open_invoice(db_session, org)
        service = ScreeningInvoiceService(db_session)
        await service.set_charges(invoice["id"], org, [invoiced.id])

        rows = await service.list_visits(org, unbilled_only=True)

        assert [r["id"] for r in rows] == [open_visit.id]

    async def test_another_departments_visits_are_not_listed(self, db_session):
        org, other = await _org(db_session), await _org(db_session)
        await _visit(db_session, other)

        assert await ScreeningInvoiceService(db_session).list_visits(org) == []


@pytest.mark.integration
class TestMatchingVisits:
    async def test_the_invoice_compares_its_amount_with_the_visits(self, db_session):
        org = await _org(db_session)
        _, first = await _visit(db_session, org)
        _, second = await _visit(db_session, org, cost=Decimal("125.00"))
        invoice = await _open_invoice(db_session, org)

        matched = await ScreeningInvoiceService(db_session).set_charges(
            invoice["id"], org, [first.id, second.id]
        )

        assert (
            matched["visit_count"],
            matched["matched_total"],
            matched["difference"],
        ) == (2, Decimal("275.00"), Decimal("25.00"))
        assert sorted(v["id"] for v in matched["visits"]) == sorted(
            [first.id, second.id]
        )

    async def test_the_set_given_replaces_the_last_one(self, db_session):
        org = await _org(db_session)
        _, first = await _visit(db_session, org)
        _, second = await _visit(db_session, org)
        invoice = await _open_invoice(db_session, org)
        service = ScreeningInvoiceService(db_session)
        await service.set_charges(invoice["id"], org, [first.id])

        matched = await service.set_charges(invoice["id"], org, [second.id])

        assert [v["id"] for v in matched["visits"]] == [second.id]
        await db_session.refresh(first)
        assert first.invoice_id is None

    async def test_a_visit_on_another_invoice_is_refused(self, db_session):
        org = await _org(db_session)
        _, visit = await _visit(db_session, org)
        first = await _open_invoice(db_session, org)
        second = await _open_invoice(db_session, org, invoice_number="INV-101")
        service = ScreeningInvoiceService(db_session)
        await service.set_charges(first["id"], org, [visit.id])

        with pytest.raises(ValueError, match="another invoice"):
            await service.set_charges(second["id"], org, [visit.id])

    async def test_a_visit_the_member_paid_for_is_refused(self, db_session):
        org = await _org(db_session)
        _, visit = await _visit(db_session, org)
        visit.paid_by = ScreeningChargePayer.MEMBER
        invoice = await _open_invoice(db_session, org)

        with pytest.raises(ValueError, match="reimbursed"):
            await ScreeningInvoiceService(db_session).set_charges(
                invoice["id"], org, [visit.id]
            )

    async def test_another_departments_visit_is_refused(self, db_session):
        org, other = await _org(db_session), await _org(db_session)
        _, theirs = await _visit(db_session, other)
        invoice = await _open_invoice(db_session, org)

        with pytest.raises(ValueError, match="no longer exists"):
            await ScreeningInvoiceService(db_session).set_charges(
                invoice["id"], org, [theirs.id]
            )
        await db_session.refresh(theirs)
        assert theirs.invoice_id is None

    async def test_another_departments_invoice_is_not_found(self, db_session):
        org, other = await _org(db_session), await _org(db_session)
        invoice = await _open_invoice(db_session, other)

        with pytest.raises(LookupError):
            await ScreeningInvoiceService(db_session).set_charges(
                invoice["id"], org, []
            )
        assert (
            await ScreeningInvoiceService(db_session).get_invoice(invoice["id"], org)
            is None
        )


@pytest.mark.integration
class TestRecordingInvoices:
    async def test_the_same_clinic_number_twice_is_refused(self, db_session):
        org = await _org(db_session)
        await _open_invoice(db_session, org)

        with pytest.raises(ValueError, match="already recorded"):
            await _open_invoice(db_session, org)

    async def test_another_clinic_may_use_the_same_number(self, db_session):
        org = await _org(db_session)
        await _open_invoice(db_session, org)

        second = await _open_invoice(db_session, org, vendor_name="Other Clinic")

        assert second["invoice_number"] == "INV-100"

    async def test_invoices_without_numbers_do_not_collide(self, db_session):
        org = await _org(db_session)
        await _open_invoice(db_session, org, invoice_number=None)

        second = await _open_invoice(db_session, org, invoice_number=None)

        assert second["invoice_number"] is None

    async def test_renumbering_onto_an_existing_invoice_is_refused(self, db_session):
        org = await _org(db_session)
        await _open_invoice(db_session, org)
        second = await _open_invoice(db_session, org, invoice_number="INV-101")

        with pytest.raises(ValueError, match="already recorded"):
            await ScreeningInvoiceService(db_session).update_invoice(
                second["id"], org, ScreeningInvoiceUpdate(invoice_number="INV-100")
            )

    async def test_open_invoices_list_first(self, db_session):
        org = await _org(db_session)
        paid = await _open_invoice(db_session, org, invoice_date=date(2026, 12, 9))
        service = ScreeningInvoiceService(db_session)
        await service.update_invoice(
            paid["id"],
            org,
            ScreeningInvoiceUpdate(status="paid", paid_on=date(2026, 12, 10)),
        )
        older = await _open_invoice(
            db_session, org, invoice_number="INV-99", invoice_date=date(2026, 11, 1)
        )

        rows = await service.list_invoices(org)

        assert [r["id"] for r in rows] == [older["id"], paid["id"]]


@pytest.mark.integration
class TestPaying:
    async def test_paid_needs_the_day_it_was_paid(self, db_session):
        org = await _org(db_session)
        invoice = await _open_invoice(db_session, org)

        with pytest.raises(ValueError, match="day the invoice was paid"):
            await ScreeningInvoiceService(db_session).update_invoice(
                invoice["id"], org, ScreeningInvoiceUpdate(status="paid")
            )

    async def test_opening_again_clears_the_day(self, db_session):
        org = await _org(db_session)
        invoice = await _open_invoice(db_session, org)
        service = ScreeningInvoiceService(db_session)
        await service.update_invoice(
            invoice["id"],
            org,
            ScreeningInvoiceUpdate(status="paid", paid_on=date(2026, 12, 15)),
        )

        reopened = await service.update_invoice(
            invoice["id"], org, ScreeningInvoiceUpdate(status="open")
        )

        assert (reopened["status"], reopened["paid_on"]) == ("open", None)

    async def test_a_paid_invoices_visits_cannot_be_rematched(self, db_session):
        org = await _org(db_session)
        _, visit = await _visit(db_session, org)
        invoice = await _paid_invoice(db_session, org, [visit])

        with pytest.raises(ValueError, match="is paid"):
            await ScreeningInvoiceService(db_session).set_charges(
                invoice["id"], org, []
            )

    async def test_a_paid_invoice_cannot_be_deleted(self, db_session):
        org = await _org(db_session)
        invoice = await _paid_invoice(db_session, org, [])

        with pytest.raises(ValueError, match="cannot be deleted"):
            await ScreeningInvoiceService(db_session).delete_invoice(invoice["id"], org)

    async def test_deleting_an_open_invoice_unbills_its_visits(self, db_session):
        org = await _org(db_session)
        _, visit = await _visit(db_session, org)
        invoice = await _open_invoice(db_session, org)
        service = ScreeningInvoiceService(db_session)
        await service.set_charges(invoice["id"], org, [visit.id])

        await service.delete_invoice(invoice["id"], org)

        await db_session.refresh(visit)
        assert visit.invoice_id is None
        assert await db_session.get(ScreeningInvoice, invoice["id"]) is None


async def _paid_invoice(db, org, visits):
    invoice = await _open_invoice(db, org, invoice_number=f"P-{_uid()[:8]}")
    service = ScreeningInvoiceService(db)
    await service.set_charges(invoice["id"], org, [v.id for v in visits])
    return await service.update_invoice(
        invoice["id"],
        org,
        ScreeningInvoiceUpdate(status="paid", paid_on=_today()),
    )


@pytest.mark.integration
class TestAPaidVisitIsSettled:
    async def test_its_cost_cannot_change(self, db_session):
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        await _paid_invoice(db_session, org, [visit])

        with pytest.raises(ValueError, match="paid"):
            await MedicalScreeningService(db_session).update_charge(
                record.id,
                org,
                ScreeningChargeUpdate(cost_override=Decimal("99.00")),
                await _member(db_session, org),
            )

    async def test_saving_it_unchanged_is_allowed(self, db_session):
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        await _paid_invoice(db_session, org, [visit])

        charge = await MedicalScreeningService(db_session).update_charge(
            record.id,
            org,
            ScreeningChargeUpdate(paid_by="department"),
            await _member(db_session, org),
        )

        assert charge.cost == Decimal("150.00")

    async def test_its_date_cannot_move(self, db_session):
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        await _paid_invoice(db_session, org, [visit])

        with pytest.raises(ValueError, match="paid"):
            await MedicalScreeningService(db_session).update_record(
                record.id,
                org,
                ScreeningRecordUpdate(completed_date=_today() - timedelta(days=1)),
            )

    async def test_its_record_cannot_be_deleted(self, db_session):
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        await _paid_invoice(db_session, org, [visit])

        with pytest.raises(ValueError, match="paid"):
            await MedicalScreeningService(db_session).delete_record(record.id, org)

    async def test_an_open_invoices_visit_can_still_be_corrected(self, db_session):
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        invoice = await _open_invoice(db_session, org)
        await ScreeningInvoiceService(db_session).set_charges(
            invoice["id"], org, [visit.id]
        )

        charge = await MedicalScreeningService(db_session).update_charge(
            record.id,
            org,
            ScreeningChargeUpdate(cost_override=Decimal("99.00")),
            await _member(db_session, org),
        )

        assert charge.cost == Decimal("99.00")

    async def test_an_invoiced_visit_cannot_become_member_paid(self, db_session):
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        invoice = await _open_invoice(db_session, org)
        await ScreeningInvoiceService(db_session).set_charges(
            invoice["id"], org, [visit.id]
        )

        with pytest.raises(ValueError, match="Take it off the invoice"):
            await MedicalScreeningService(db_session).update_charge(
                record.id,
                org,
                ScreeningChargeUpdate(paid_by="member"),
                await _member(db_session, org),
            )


def _caller(org, *permissions):
    return SimpleNamespace(
        id=_uid(),
        organization_id=org,
        username="treasurer",
        granted=set(permissions or ("finance.manage",)),
    )


@pytest.mark.integration
class TestTheEndpoints:
    @pytest.fixture(autouse=True)
    def _grants(self, monkeypatch):
        # The callers here are stand-ins without positions; read the
        # permissions each one is given.
        monkeypatch.setattr(
            finance_ep, "user_has_permission", lambda user, p: p in user.granted
        )

    async def test_the_coordinator_cannot_settle_an_invoice(
        self, db_session, monkeypatch
    ):
        # Owner decision pending (2026-12-22, recommended): the physicals
        # coordinator records invoices and matches visits; only finance
        # staff record that one was paid, or reopen or change a paid one.
        org = await _org(db_session)
        invoice = await _open_invoice(db_session, org)

        async def _log(**kwargs):
            return None

        monkeypatch.setattr(finance_ep, "log_audit_event", _log)
        coordinator = _caller(org, "medical_screening.manage")

        edited = await finance_ep.update_screening_invoice(
            invoice["id"],
            ScreeningInvoiceUpdate(amount=Decimal("310.00")),
            db=db_session,
            current_user=coordinator,
        )
        with pytest.raises(HTTPException) as caught:
            await finance_ep.update_screening_invoice(
                invoice["id"],
                ScreeningInvoiceUpdate(status="paid", paid_on=_today()),
                db=db_session,
                current_user=coordinator,
            )
        await finance_ep.update_screening_invoice(
            invoice["id"],
            ScreeningInvoiceUpdate(status="paid", paid_on=_today()),
            db=db_session,
            current_user=_caller(org),
        )
        with pytest.raises(HTTPException) as on_paid:
            await finance_ep.update_screening_invoice(
                invoice["id"],
                ScreeningInvoiceUpdate(notes="Late fee"),
                db=db_session,
                current_user=coordinator,
            )

        assert edited["amount"] == Decimal("310.00")
        assert (caught.value.status_code, on_paid.value.status_code) == (403, 403)

    async def test_listing_visits_is_audited(self, db_session, monkeypatch):
        org = await _org(db_session)
        record, _ = await _visit(db_session, org)
        logged = []

        async def _log(**kwargs):
            logged.append((kwargs["event_type"], kwargs["event_data"]))

        monkeypatch.setattr(finance_ep, "log_audit_event", _log)

        rows = await finance_ep.list_screening_visits(
            start=None,
            end=None,
            db=db_session,
            current_user=_caller(org),
        )

        assert len(rows) == 1
        assert logged == [
            (
                "finance.screening_invoice_visits_viewed",
                {
                    "start": None,
                    "end": None,
                    "count": 1,
                    "subject_user_ids": [str(record.user_id)],
                    "subject_prospect_ids": [],
                },
            )
        ]
        assert "prospect_id" not in ScreeningVisitChargeResponse.model_fields
        assert logged[0][0] in MEDICAL_AUDIT_EVENT_TYPES

    async def test_every_entry_naming_members_is_withheld_from_audit_readers(
        self, db_session, monkeypatch
    ):
        # Board members hold audit.view without either invoice permission;
        # an entry naming whose visits were shown is a medical audit row.
        org = await _org(db_session)
        _, visit = await _visit(db_session, org)
        invoice = await _open_invoice(db_session, org)
        logged = []

        async def _log(**kwargs):
            logged.append((kwargs["event_type"], kwargs["event_data"]))

        monkeypatch.setattr(finance_ep, "log_audit_event", _log)
        caller = _caller(org)
        await finance_ep.list_screening_visits(
            start=None, end=None, db=db_session, current_user=caller
        )
        await finance_ep.set_screening_invoice_visits(
            invoice["id"],
            ScreeningInvoiceChargesUpdate(charge_ids=[visit.id]),
            db=db_session,
            current_user=caller,
        )
        await finance_ep.get_screening_invoice(
            invoice["id"], db=db_session, current_user=caller
        )
        await finance_ep.update_screening_invoice(
            invoice["id"],
            ScreeningInvoiceUpdate(notes="Checked"),
            db=db_session,
            current_user=caller,
        )

        naming = {e for e, data in logged if "subject_user_ids" in data}
        assert len(naming) == 4
        assert naming <= MEDICAL_AUDIT_EVENT_TYPES

    async def test_opening_an_invoice_names_whose_visits_it_showed(
        self, db_session, monkeypatch
    ):
        # The invoice's visits can change later, so its id alone cannot say
        # afterwards whose screening dates were on the screen.
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        invoice = await _open_invoice(db_session, org)
        await ScreeningInvoiceService(db_session).set_charges(
            invoice["id"], org, [visit.id]
        )
        logged = []

        async def _log(**kwargs):
            logged.append(kwargs["event_data"])

        monkeypatch.setattr(finance_ep, "log_audit_event", _log)

        await finance_ep.get_screening_invoice(
            invoice["id"], db=db_session, current_user=_caller(org)
        )

        assert logged == [
            {
                "invoice_id": invoice["id"],
                "subject_user_ids": [str(record.user_id)],
                "subject_prospect_ids": [],
            }
        ]

    async def test_the_visit_list_holds_only_what_an_invoice_can_cover(
        self, db_session, monkeypatch
    ):
        # A treasurer with finance.manage alone gets no wider view than the
        # invoice screen needs: no member-paid or already-invoiced visit.
        org = await _org(db_session)
        _, billable = await _visit(db_session, org)
        _, member_paid = await _visit(db_session, org)
        member_paid.paid_by = ScreeningChargePayer.MEMBER
        _, invoiced = await _visit(db_session, org)
        invoice = await _open_invoice(db_session, org)
        await ScreeningInvoiceService(db_session).set_charges(
            invoice["id"], org, [invoiced.id]
        )

        async def _log(**kwargs):
            return None

        monkeypatch.setattr(finance_ep, "log_audit_event", _log)
        rows = await finance_ep.list_screening_visits(
            start=None, end=None, db=db_session, current_user=_caller(org)
        )

        assert [r["id"] for r in rows] == [billable.id]
        # No query parameter widens it: the route used to take ?unbilled=.
        params = inspect.signature(finance_ep.list_screening_visits).parameters
        assert set(params) == {"start", "end", "db", "current_user"}

    async def test_an_edit_keeps_the_amounts_and_dates_it_replaced(
        self, db_session, monkeypatch
    ):
        # A later edit or a deletion must not leave the log unable to say
        # what was recorded: amount, status and dates go in from and to.
        org = await _org(db_session)
        invoice = await _open_invoice(db_session, org)
        logged = []

        async def _log(**kwargs):
            logged.append(kwargs["event_data"])

        monkeypatch.setattr(finance_ep, "log_audit_event", _log)
        caller = _caller(org)
        answer = await finance_ep.update_screening_invoice(
            invoice["id"],
            ScreeningInvoiceUpdate(
                amount=Decimal("320.00"),
                status="paid",
                paid_on=date(2026, 12, 15),
                notes="Corrected total",
            ),
            db=db_session,
            current_user=caller,
        )
        await finance_ep.update_screening_invoice(
            invoice["id"],
            ScreeningInvoiceUpdate(status="open"),
            db=db_session,
            current_user=caller,
        )
        await finance_ep.delete_screening_invoice(
            invoice["id"], db=db_session, current_user=caller
        )

        assert "audit_changes" not in answer
        assert logged[0]["changes"] == {
            "amount": {"from": "300.00", "to": "320.00"},
            "status": {"from": "open", "to": "paid"},
            "paid_on": {"from": None, "to": "2026-12-15"},
        }
        assert logged[1]["changes"] == {
            "status": {"from": "paid", "to": "open"},
            "paid_on": {"from": "2026-12-15", "to": None},
        }
        assert logged[2] == {
            "invoice_id": invoice["id"],
            "invoice_number": "INV-100",
            "invoice_date": "2026-12-01",
            "amount": "320.00",
            "status": "open",
            "paid_on": None,
        }
        assert "Corrected" not in str(logged)
        assert "finance.screening_invoice_deleted" in MEDICAL_AUDIT_EVENT_TYPES

    async def test_another_departments_invoice_is_a_404(self, db_session):
        org, other = await _org(db_session), await _org(db_session)
        invoice = await _open_invoice(db_session, other)

        with pytest.raises(HTTPException) as caught:
            await finance_ep.get_screening_invoice(
                invoice["id"], db=db_session, current_user=_caller(org)
            )

        assert caught.value.status_code == 404

    async def test_a_refusal_is_a_400(self, db_session):
        org = await _org(db_session)
        await _open_invoice(db_session, org)

        with pytest.raises(HTTPException) as caught:
            await finance_ep.create_screening_invoice(
                _invoice(), db=db_session, current_user=_caller(org)
            )

        assert caught.value.status_code == 400
        assert "already recorded" in caught.value.detail

    def test_the_routes_take_either_permission(self):
        gated = [
            route
            for route in finance_ep.router.routes
            if "screening-invoices" in route.path or "screening-visits" in route.path
        ]
        assert len(gated) == 7
        for route in gated:
            [permissions] = [
                d.call.required_permissions
                for d in route.dependant.dependencies
                if isinstance(d.call, PermissionChecker)
            ]
            assert sorted(permissions) == ["finance.manage", "medical_screening.manage"]


@pytest.mark.integration
class TestAPaidInvoiceOutlivesItsVisits:
    async def test_purging_a_visits_record_leaves_the_paid_totals(self, db_session):
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        invoice = await _paid_invoice(db_session, org, [visit])

        # An applicant purge deletes the record, and the database cascade
        # takes its charge with it; no service code runs on the way.
        await db_session.execute(
            delete(ScreeningRecord).where(ScreeningRecord.id == record.id)
        )
        db_session.expire_all()

        service = ScreeningInvoiceService(db_session)
        detail = await service.get_invoice(invoice["id"], org)
        row = next(
            r for r in await service.list_invoices(org) if r["id"] == invoice["id"]
        )
        assert detail["visits"] == []
        for shown in (detail, row):
            assert (shown["visit_count"], shown["matched_total"]) == (
                1,
                Decimal("150.00"),
            )
            assert shown["difference"] == Decimal("150.00")

    async def test_opening_again_counts_the_visits_still_there(self, db_session):
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        invoice = await _paid_invoice(db_session, org, [visit])
        await db_session.execute(
            delete(ScreeningRecord).where(ScreeningRecord.id == record.id)
        )
        db_session.expire_all()

        reopened = await ScreeningInvoiceService(db_session).update_invoice(
            invoice["id"], org, ScreeningInvoiceUpdate(status="open")
        )

        assert (reopened["visit_count"], reopened["matched_total"]) == (0, 0)


@pytest.mark.integration
class TestAVisitWhoseDayHasCome:
    async def _uncharged(self, db, org):
        """A held visit with no charge: saved before its date, or before charges."""
        record, charge = await _visit(db, org)
        await db.execute(delete(ScreeningCharge).where(ScreeningCharge.id == charge.id))
        db.expire_all()
        return record

    async def test_it_is_charged_and_listed(self, db_session):
        org = await _org(db_session)
        record = await self._uncharged(db_session, org)
        service = MedicalScreeningService(db_session)

        assert await service.charge_held_visits(org) == 1
        rows = await ScreeningInvoiceService(db_session).list_visits(
            org, unbilled_only=True
        )
        assert [r["cost"] for r in rows] == [Decimal("150.00")]
        assert (await service.get_charge(record.id, org)) is not None

    async def test_a_second_run_charges_nothing(self, db_session):
        org = await _org(db_session)
        await self._uncharged(db_session, org)
        service = MedicalScreeningService(db_session)

        await service.charge_held_visits(org)

        assert await service.charge_held_visits(org) == 0

    async def test_a_visit_still_to_come_is_not_charged(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        await MedicalScreeningService(db_session).create_record(
            org,
            ScreeningRecordCreate(
                user_id=member,
                requirement_id=requirement.id,
                screening_type="physical_exam",
                status="passed",
                completed_date=_today() + timedelta(days=2),
            ),
        )

        assert await MedicalScreeningService(db_session).charge_held_visits(org) == 0

    async def test_another_departments_visit_is_left_alone(self, db_session):
        org, other = await _org(db_session), await _org(db_session)
        await self._uncharged(db_session, other)

        assert await MedicalScreeningService(db_session).charge_held_visits(org) == 0

    async def test_the_visit_list_endpoint_charges_it_first(
        self, db_session, monkeypatch
    ):
        org = await _org(db_session)
        await self._uncharged(db_session, org)

        async def _log(**kwargs):
            return None

        monkeypatch.setattr(finance_ep, "log_audit_event", _log)
        rows = await finance_ep.list_screening_visits(
            start=None,
            end=None,
            db=db_session,
            current_user=_caller(org),
        )

        assert len(rows) == 1


@pytest.mark.integration
class TestOlderInvoicesStayReachable:
    async def test_a_year_keeps_that_years_paid_invoices_and_every_open_one(
        self, db_session
    ):
        org = await _org(db_session)
        service = ScreeningInvoiceService(db_session)
        ids = {}
        for name, day in (("old", date(2024, 3, 1)), ("new", date(2026, 3, 1))):
            invoice = await _open_invoice(
                db_session, org, invoice_number=name, invoice_date=day
            )
            await service.update_invoice(
                invoice["id"],
                org,
                ScreeningInvoiceUpdate(status="paid", paid_on=day),
            )
            ids[name] = invoice["id"]
        still_open = await _open_invoice(
            db_session, org, invoice_number="open", invoice_date=date(2023, 1, 1)
        )

        rows = await service.list_invoices(org, paid_year=2024)

        assert [r["id"] for r in rows] == [still_open["id"], ids["old"]]


@pytest.mark.integration
class TestLockOrder:
    async def test_a_visit_save_locks_its_invoice_before_its_charge(
        self, db_session, monkeypatch
    ):
        # The invoice side locks the invoice, then its charges; the screening
        # side must take them in the same order, or a save and a payment at
        # the same moment deadlock instead of one waiting for the other.
        org = await _org(db_session)
        record, visit = await _visit(db_session, org)
        invoice = await _open_invoice(db_session, org)
        await ScreeningInvoiceService(db_session).set_charges(
            invoice["id"], org, [visit.id]
        )
        officer = await _member(db_session, org)
        locks = []
        execute = db_session.execute

        async def _recording(statement, *args, **kwargs):
            sql = str(statement.compile(dialect=db_session.bind.dialect))
            if "FOR UPDATE" in sql or "FOR SHARE" in sql or "LOCK IN SHARE" in sql:
                locks.append(re.search(r"FROM\s+(\w+)", sql).group(1))
            return await execute(statement, *args, **kwargs)

        monkeypatch.setattr(db_session, "execute", _recording)
        await MedicalScreeningService(db_session).update_charge(
            record.id,
            org,
            ScreeningChargeUpdate(cost_override=Decimal("99.00")),
            officer,
        )

        assert "screening_invoices" in locks
        assert locks.index("screening_invoices") < locks.index("screening_charges")


@pytest.mark.integration
class TestSettlingReadsTheLockedVisits:
    async def test_marking_paid_totals_the_visits_it_locked(
        self, db_session, monkeypatch
    ):
        # The settlement must come from the locking read: a plain aggregate
        # afterwards answers from the transaction's older snapshot under
        # REPEATABLE READ, which taking the lock does not refresh.
        org = await _org(db_session)
        _, first = await _visit(db_session, org)
        _, second = await _visit(db_session, org, cost=Decimal("80.00"))
        service = ScreeningInvoiceService(db_session)
        invoice = await _open_invoice(db_session, org)
        await service.set_charges(invoice["id"], org, [first.id, second.id])

        async def _snapshot_read(organization_id, invoice_ids):
            # What a stale snapshot could say: an older count and total.
            return {
                str(i): {
                    "visit_count": 1,
                    "matched_total": Decimal("150.00"),
                    "unpriced_visits": 0,
                }
                for i in invoice_ids
            }

        monkeypatch.setattr(service, "_totals", _snapshot_read)
        await service.update_invoice(
            invoice["id"],
            org,
            ScreeningInvoiceUpdate(status="paid", paid_on=_today()),
        )

        stored = await db_session.get(ScreeningInvoice, invoice["id"])
        assert (stored.settled_visit_count, stored.settled_total) == (
            2,
            Decimal("230.00"),
        )


@pytest.mark.integration
class TestTheAnswerToAChangeIsCurrent:
    async def test_matching_answers_with_every_visit_now_on_the_invoice(
        self, db_session, monkeypatch
    ):
        # A colleague's matches committed after this request's snapshot are
        # invisible to a plain SELECT; the page resets its ticks from this
        # answer, so a visit missing here is dropped on the next save.
        org = await _org(db_session)
        _, first = await _visit(db_session, org)
        _, second = await _visit(db_session, org, cost=Decimal("80.00"))
        service = ScreeningInvoiceService(db_session)
        invoice = await _open_invoice(db_session, org)
        await service.set_charges(invoice["id"], org, [first.id])

        visit_query = service._visit_query

        def _snapshot_query(organization_id):
            # What the snapshot could see: no visit on any invoice yet.
            return visit_query(organization_id).where(
                ScreeningCharge.invoice_id.is_(None)
            )

        async def _snapshot_totals(organization_id, invoice_ids):
            return {}

        monkeypatch.setattr(service, "_visit_query", _snapshot_query)
        monkeypatch.setattr(service, "_totals", _snapshot_totals)
        matched = await service.set_charges(invoice["id"], org, [first.id, second.id])

        assert sorted(v["id"] for v in matched["visits"]) == sorted(
            [first.id, second.id]
        )
        assert (matched["visit_count"], matched["matched_total"]) == (
            2,
            Decimal("230.00"),
        )
        assert all(v["member_name"] != UNKNOWN_MEMBER for v in matched["visits"])


@pytest.mark.integration
class TestAPriceChangeAfterAVisitsDay:
    async def test_the_visit_keeps_the_price_of_its_day(self, db_session):
        org = await _org(db_session)
        record, charge = await _visit(db_session, org)
        record_id, requirement_id = record.id, str(record.requirement_id)
        await db_session.execute(
            delete(ScreeningCharge).where(ScreeningCharge.id == charge.id)
        )
        db_session.expire_all()
        service = MedicalScreeningService(db_session)

        await service.update_requirement(
            requirement_id,
            org,
            ScreeningRequirementUpdate(standard_cost=Decimal("175.00")),
        )

        visit = await service.get_charge(record_id, org)
        assert visit is not None
        assert visit.standard_cost == Decimal("150.00")

    async def test_the_requirement_is_locked_before_its_visits(
        self, db_session, monkeypatch
    ):
        # A record save locks the requirement, then the record. Charging the
        # held visits locks records, so the price change must hold the
        # requirement first, or the two deadlock.
        org = await _org(db_session)
        record, charge = await _visit(db_session, org)
        requirement_id = str(record.requirement_id)
        await db_session.execute(
            delete(ScreeningCharge).where(ScreeningCharge.id == charge.id)
        )
        db_session.expire_all()
        locks = []
        execute = db_session.execute

        async def _recording(statement, *args, **kwargs):
            sql = str(statement.compile(dialect=db_session.bind.dialect))
            if "FOR UPDATE" in sql or "FOR SHARE" in sql or "LOCK IN SHARE" in sql:
                locks.append(re.search(r"FROM\s+(\w+)", sql).group(1))
            return await execute(statement, *args, **kwargs)

        monkeypatch.setattr(db_session, "execute", _recording)
        await MedicalScreeningService(db_session).update_requirement(
            requirement_id,
            org,
            ScreeningRequirementUpdate(standard_cost=Decimal("175.00")),
        )

        assert "screening_records" in locks
        assert locks[0] == "screening_requirements"


@pytest.mark.integration
class TestTheClinicIsEncrypted:
    async def test_the_stored_clinic_name_is_ciphertext(self, db_session):
        # An invoice ties visits to members, so its clinic says who saw each
        # one, as provider_name does; a database copy must not read it.
        org = await _org(db_session)
        invoice = await _open_invoice(db_session, org)

        stored, fingerprint = (
            await db_session.execute(
                text(
                    "SELECT vendor_name, vendor_name_hash FROM screening_invoices "
                    "WHERE id = :id"
                ),
                {"id": invoice["id"]},
            )
        ).one()

        assert "Valley" not in stored
        assert "Valley" not in fingerprint
        assert invoice["vendor_name"] == "Valley Occupational Health"

    async def test_the_list_leaves_the_notes_to_the_audited_detail(self, db_session):
        # The list is not audited, so it must not carry free text that may
        # name a member; the detail read is, and does.
        org = await _org(db_session)
        invoice = await _open_invoice(db_session, org, notes="Jordan's recheck")

        [row] = await ScreeningInvoiceService(db_session).list_invoices(org)

        assert "notes" not in row
        assert "notes" not in ScreeningInvoiceResponse.model_fields
        assert invoice["notes"] == "Jordan's recheck"

    async def test_the_stored_notes_are_ciphertext(self, db_session):
        org = await _org(db_session)
        invoice = await _open_invoice(db_session, org, notes="Jordan's recheck")

        stored = (
            await db_session.execute(
                text("SELECT notes FROM screening_invoices WHERE id = :id"),
                {"id": invoice["id"]},
            )
        ).scalar_one()

        assert "recheck" not in stored
        assert invoice["notes"] == "Jordan's recheck"

    async def test_the_same_clinic_in_other_case_is_still_a_duplicate(self, db_session):
        org = await _org(db_session)
        await _open_invoice(db_session, org)

        with pytest.raises(ValueError, match="already recorded"):
            await _open_invoice(
                db_session, org, vendor_name="valley occupational health "
            )


@pytest.mark.unit
class TestTheClinicNameKey:
    def test_accents_case_and_spacing_are_set_aside(self):
        assert canonical_name("  Clínica   San José ") == canonical_name(
            "clinica san jose"
        )

    def test_optional_vowel_marks_are_set_aside(self):
        assert canonical_name("عيادة النُور") == canonical_name("عيادة النور")
        assert canonical_name("מִרְפָּאָה") == canonical_name("מרפאה")

    def test_a_hamza_is_part_of_its_letter(self):
        assert canonical_name("عيادة لؤي") != canonical_name("عيادة لوي")

    def test_a_mark_that_changes_a_letter_is_kept(self):
        # The Devanagari virama is a combining mark but not an accent.
        assert canonical_name("कर्म क्लिनिक") != canonical_name("करम कलिनिक")

    def test_different_names_stay_different(self):
        assert canonical_name("Valley Health") != canonical_name("Valley Health 2")


@pytest.mark.integration
class TestAnAccentedClinicName:
    async def test_the_same_bill_without_its_accents_is_a_duplicate(self, db_session):
        org = await _org(db_session)
        await _open_invoice(
            db_session, org, vendor_name="Clínica San José", invoice_number="PH-104"
        )

        with pytest.raises(ValueError, match="already recorded"):
            await _open_invoice(
                db_session,
                org,
                vendor_name="Clinica San Jose",
                invoice_number="PH-104",
            )
