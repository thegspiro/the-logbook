"""Clinic invoices for screening visits, and which visits each one covers.

Owner decision 2026-12-18: the treasurer or the physicals coordinator records
a clinic's invoice and marks the visits it covers. Finance may see each
visit's member, date and cost -- "Jane Smith had a physical on the 4th, $150"
-- and never what kind of screening it was or how it came out. Visits are
therefore read from :class:`ScreeningCharge`, which carries neither, joined
only to the member's name; nothing here reads the record's type, status,
requirement or results.
"""

from datetime import date
from decimal import Decimal
from typing import Any, Dict, Iterable, List, Optional

from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import canonical_name, email_fingerprints
from app.core.utils import generate_uuid
from app.models.medical_screening import (
    ScreeningCharge,
    ScreeningChargePayer,
    ScreeningInvoice,
    ScreeningInvoiceStatus,
    ScreeningRecord,
)
from app.models.membership_pipeline import ProspectiveMember
from app.models.user import User
from app.schemas.finance import (
    ScreeningInvoiceCreate,
    ScreeningInvoiceUpdate,
)
from app.utils.model_updates import apply_updates

ZERO = Decimal("0.00")

#: Shown for a visit whose member and prospect have both been removed.
UNKNOWN_MEMBER = "Former member"


def _money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"))


def _duplicate_message(vendor: str, number: Optional[str]) -> str:
    return f"{vendor} invoice {number} is already recorded."


class ScreeningInvoiceService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # --- Reading ---

    def _visit_query(self, organization_id: str):
        """Charges with the member's name, scoped to the organization.

        The record is joined for its member and prospect ids only. Both
        name joins are org-scoped too, so a stray id resolves no name rather
        than another department's member.
        """
        return (
            select(ScreeningCharge, User, ProspectiveMember)
            .join(
                ScreeningRecord,
                and_(
                    ScreeningRecord.id == ScreeningCharge.screening_record_id,
                    ScreeningRecord.organization_id == organization_id,
                ),
            )
            .outerjoin(
                User,
                and_(
                    User.id == ScreeningRecord.user_id,
                    User.organization_id == organization_id,
                ),
            )
            .outerjoin(
                ProspectiveMember,
                and_(
                    ProspectiveMember.id == ScreeningRecord.prospect_id,
                    ProspectiveMember.organization_id == organization_id,
                ),
            )
            .where(ScreeningCharge.organization_id == organization_id)
        )

    @staticmethod
    def _visit_row(
        charge: ScreeningCharge,
        user: Optional[User],
        prospect: Optional[ProspectiveMember],
    ) -> Dict[str, Any]:
        prospect_id = None
        if user is not None:
            name, member_id = user.full_name, str(user.id)
        elif prospect is not None:
            name, member_id = prospect.full_name, None
            prospect_id = str(prospect.id)
        else:
            name, member_id = UNKNOWN_MEMBER, None
        payer = charge.paid_by
        return {
            "id": str(charge.id),
            "member_id": member_id,
            "member_name": name or UNKNOWN_MEMBER,
            "visit_date": charge.visit_date,
            "cost": charge.cost,
            "paid_by": getattr(payer, "value", payer),
            "invoice_id": charge.invoice_id,
            # For the read's audit entry only; the response leaves it out.
            "prospect_id": prospect_id,
        }

    async def list_visits(
        self,
        organization_id: str,
        *,
        unbilled_only: bool = False,
        start: Optional[date] = None,
        end: Optional[date] = None,
    ) -> List[Dict[str, Any]]:
        """Visits held, newest first, with who, when and what they cost.

        ``unbilled_only`` keeps the visits an invoice could still cover: on
        no invoice, and paid by the department. A visit the member paid for
        is settled by reimbursing the member, not by the clinic's bill.
        """
        query = self._visit_query(organization_id)
        if unbilled_only:
            query = query.where(
                ScreeningCharge.invoice_id.is_(None),
                ScreeningCharge.paid_by == ScreeningChargePayer.DEPARTMENT,
            )
        if start is not None:
            query = query.where(ScreeningCharge.visit_date >= start)
        if end is not None:
            query = query.where(ScreeningCharge.visit_date <= end)
        query = query.order_by(
            ScreeningCharge.visit_date.desc(), ScreeningCharge.id
        ).limit(1000)
        rows = (await self.db.execute(query)).all()
        return [self._visit_row(*row) for row in rows]

    async def _totals(
        self, organization_id: str, invoice_ids: Iterable[str]
    ) -> Dict[str, Dict[str, Any]]:
        ids = list(invoice_ids)
        if not ids:
            return {}
        cost = func.coalesce(
            ScreeningCharge.cost_override, ScreeningCharge.standard_cost
        )
        rows = (
            await self.db.execute(
                select(
                    ScreeningCharge.invoice_id,
                    func.count(ScreeningCharge.id),
                    func.sum(cost),
                    func.sum(case((cost.is_(None), 1), else_=0)),
                )
                .where(
                    ScreeningCharge.organization_id == organization_id,
                    ScreeningCharge.invoice_id.in_(ids),
                )
                .group_by(ScreeningCharge.invoice_id)
            )
        ).all()
        return {
            str(invoice_id): {
                "visit_count": int(count or 0),
                "matched_total": Decimal(total or 0),
                "unpriced_visits": int(unpriced or 0),
            }
            for invoice_id, count, total, unpriced in rows
        }

    @staticmethod
    def _invoice_row(
        invoice: ScreeningInvoice, totals: Optional[Dict[str, Any]]
    ) -> Dict[str, Any]:
        totals = totals or {}
        if (
            invoice.status == ScreeningInvoiceStatus.PAID
            and invoice.settled_total is not None
        ):
            # Paid: what the money covered, even after a visit's record is
            # gone (an applicant purged deletes the record and its charge).
            totals = {
                "visit_count": invoice.settled_visit_count or 0,
                "matched_total": invoice.settled_total,
                "unpriced_visits": invoice.settled_unpriced or 0,
            }
        matched = _money(totals.get("matched_total", ZERO))
        status = invoice.status
        return {
            "id": str(invoice.id),
            "vendor_name": invoice.vendor_name,
            "invoice_number": invoice.invoice_number,
            "invoice_date": invoice.invoice_date,
            "amount": _money(invoice.amount),
            "status": getattr(status, "value", status),
            "paid_on": invoice.paid_on,
            "visit_count": totals.get("visit_count", 0),
            "matched_total": matched,
            "difference": _money(invoice.amount - matched),
            "unpriced_visits": totals.get("unpriced_visits", 0),
            "created_at": invoice.created_at,
        }

    async def list_invoices(
        self, organization_id: str, *, paid_year: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        """Invoices, open ones first, then newest first; at most 500.

        ``paid_year`` keeps only the paid invoices dated in that year, so
        older ones stay reachable past the cap. Open invoices are always
        listed: they are the work still to do.
        """
        query = select(ScreeningInvoice).where(
            ScreeningInvoice.organization_id == organization_id
        )
        if paid_year is not None:
            query = query.where(
                or_(
                    ScreeningInvoice.status == ScreeningInvoiceStatus.OPEN,
                    ScreeningInvoice.invoice_date.between(
                        date(paid_year, 1, 1), date(paid_year, 12, 31)
                    ),
                )
            )
        invoices = list(
            (
                await self.db.execute(
                    query.order_by(
                        (ScreeningInvoice.status == ScreeningInvoiceStatus.PAID),
                        ScreeningInvoice.invoice_date.desc(),
                        ScreeningInvoice.id,
                    ).limit(500)
                )
            ).scalars()
        )
        totals = await self._totals(organization_id, (i.id for i in invoices))
        return [self._invoice_row(i, totals.get(str(i.id))) for i in invoices]

    async def _get(
        self, invoice_id: str, organization_id: str, *, for_update: bool = False
    ) -> Optional[ScreeningInvoice]:
        query = select(ScreeningInvoice).where(
            ScreeningInvoice.id == invoice_id,
            ScreeningInvoice.organization_id == organization_id,
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        return (await self.db.execute(query)).scalar_one_or_none()

    async def get_invoice(
        self, invoice_id: str, organization_id: str
    ) -> Optional[Dict[str, Any]]:
        """One invoice with the visits it covers, or None when not in the org."""
        invoice = await self._get(invoice_id, organization_id)
        if invoice is None:
            return None
        return await self._detail(invoice)

    async def _detail(self, invoice: ScreeningInvoice) -> Dict[str, Any]:
        org = invoice.organization_id
        totals = await self._totals(org, [invoice.id])
        rows = (
            await self.db.execute(
                self._visit_query(org)
                .where(ScreeningCharge.invoice_id == invoice.id)
                .order_by(ScreeningCharge.visit_date, ScreeningCharge.id)
            )
        ).all()
        return {
            **self._invoice_row(invoice, totals.get(str(invoice.id))),
            "notes": invoice.notes,
            "visits": [self._visit_row(*row) for row in rows],
        }

    async def _current_detail(self, invoice: ScreeningInvoice) -> Dict[str, Any]:
        """The invoice as it now stands, for the answer to a change.

        Under REPEATABLE READ a plain SELECT answers from the snapshot the
        request's sign-in read opened, before the invoice lock was taken. A
        colleague who matched visits to this invoice in between is then
        missing from :meth:`_detail`, and the page, which resets its ticks
        from the answer, would drop those visits on the next save. So the
        visits are read with a share lock, which reads the latest committed
        rows; only ``screening_charges`` is locked, so the screening side,
        which locks a record before the invoice, cannot deadlock with this.
        """
        org = invoice.organization_id
        charges = list(
            (
                await self.db.execute(
                    select(ScreeningCharge)
                    .where(
                        ScreeningCharge.organization_id == org,
                        ScreeningCharge.invoice_id == invoice.id,
                    )
                    .order_by(ScreeningCharge.visit_date, ScreeningCharge.id)
                    .with_for_update(read=True)
                    .execution_options(populate_existing=True)
                )
            ).scalars()
        )
        names: Dict[str, Any] = {}
        record_ids = {c.screening_record_id for c in charges}
        if record_ids:
            names = {
                str(record_id): (user, prospect)
                for record_id, user, prospect in (
                    await self.db.execute(
                        select(ScreeningRecord.id, User, ProspectiveMember)
                        .outerjoin(
                            User,
                            and_(
                                User.id == ScreeningRecord.user_id,
                                User.organization_id == org,
                            ),
                        )
                        .outerjoin(
                            ProspectiveMember,
                            and_(
                                ProspectiveMember.id == ScreeningRecord.prospect_id,
                                ProspectiveMember.organization_id == org,
                            ),
                        )
                        .where(
                            ScreeningRecord.organization_id == org,
                            ScreeningRecord.id.in_(record_ids),
                        )
                    )
                ).all()
            }
        costs = [c.cost for c in charges]
        totals = {
            "visit_count": len(costs),
            "matched_total": sum((c for c in costs if c is not None), ZERO),
            "unpriced_visits": sum(1 for c in costs if c is None),
        }
        return {
            **self._invoice_row(invoice, totals),
            "notes": invoice.notes,
            "visits": [
                self._visit_row(c, *names.get(str(c.screening_record_id), (None, None)))
                for c in charges
            ],
        }

    # --- Writing ---

    async def _refuse_duplicate(
        self,
        organization_id: str,
        vendor: str,
        number: Optional[str],
        exclude_id: Optional[str] = None,
    ) -> None:
        if not number:
            return
        query = select(ScreeningInvoice.id).where(
            ScreeningInvoice.organization_id == organization_id,
            ScreeningInvoice.vendor_name_hash.in_(
                email_fingerprints(canonical_name(vendor))
            ),
            ScreeningInvoice.invoice_number == number,
        )
        if exclude_id is not None:
            query = query.where(ScreeningInvoice.id != exclude_id)
        if (await self.db.execute(query.limit(1))).scalar_one_or_none():
            raise ValueError(_duplicate_message(vendor, number))

    async def _flush_unique(self, vendor: str, number: Optional[str]) -> None:
        """Flush, turning a lost race on the invoice number into a ValueError.

        The lookup in :meth:`_refuse_duplicate` gives the clear message; the
        unique key is what stops two people entering the same bill at once.
        """
        try:
            async with self.db.begin_nested():
                await self.db.flush()
        except IntegrityError:
            raise ValueError(_duplicate_message(vendor, number))

    async def create_invoice(
        self,
        organization_id: str,
        data: ScreeningInvoiceCreate,
        created_by: str,
    ) -> Dict[str, Any]:
        await self._refuse_duplicate(
            organization_id, data.vendor_name, data.invoice_number
        )
        invoice = ScreeningInvoice(
            id=generate_uuid(),
            organization_id=organization_id,
            vendor_name=data.vendor_name,
            invoice_number=data.invoice_number,
            invoice_date=data.invoice_date,
            amount=data.amount,
            notes=data.notes,
            status=ScreeningInvoiceStatus.OPEN,
            created_by=created_by,
        )
        self.db.add(invoice)
        await self._flush_unique(data.vendor_name, data.invoice_number)
        await self.db.refresh(invoice)
        return await self._current_detail(invoice)

    @staticmethod
    def _audit_state(invoice: ScreeningInvoice) -> Dict[str, Any]:
        """The invoice's financial state, as the audit log keeps it.

        The clinic's name and the notes are left out: the name is encrypted
        at rest and links members to a clinic, and the notes are free text.
        An edit to either is still recorded by field name.
        """
        status = invoice.status
        return {
            "invoice_number": invoice.invoice_number,
            "invoice_date": (
                invoice.invoice_date.isoformat() if invoice.invoice_date else None
            ),
            "amount": str(_money(invoice.amount)),
            "status": getattr(status, "value", status),
            "paid_on": invoice.paid_on.isoformat() if invoice.paid_on else None,
        }

    async def update_invoice(
        self,
        invoice_id: str,
        organization_id: str,
        data: ScreeningInvoiceUpdate,
        *,
        may_settle: bool = True,
    ) -> Dict[str, Any]:
        """Change an invoice's details or mark it paid or open again.

        ``may_settle`` is whether the caller may record payment: marking the
        invoice paid or open, its paid-on day, or any change to one already
        paid. The physicals coordinator records and matches invoices but
        does not settle them.

        Raises ``LookupError`` when the invoice is not in the organization,
        ``PermissionError`` for a settlement the caller may not make and
        ``ValueError`` for a change the rules refuse.
        """
        invoice = await self._get(invoice_id, organization_id, for_update=True)
        if invoice is None:
            raise LookupError("Invoice not found")
        before = self._audit_state(invoice)
        changes = data.model_dump(exclude_unset=True)
        if not may_settle and (
            changes.keys() & {"status", "paid_on"}
            or invoice.status == ScreeningInvoiceStatus.PAID
        ):
            raise PermissionError(
                "Only finance staff can record an invoice's payment or change "
                "a paid invoice."
            )
        status = changes.pop("status", None)
        paid_on = changes.pop("paid_on", None)
        if status is None and paid_on is not None:
            if invoice.status != ScreeningInvoiceStatus.PAID:
                raise ValueError("Mark the invoice paid to record when it was paid.")
            invoice.paid_on = paid_on
        if status == ScreeningInvoiceStatus.PAID.value:
            paid_on = paid_on or invoice.paid_on
            if paid_on is None:
                raise ValueError("Enter the day the invoice was paid.")
            if invoice.status != ScreeningInvoiceStatus.PAID:
                settled = await self._lock_visits(invoice)
                invoice.settled_visit_count = settled.get("visit_count", 0)
                invoice.settled_total = _money(settled.get("matched_total", ZERO))
                invoice.settled_unpriced = settled.get("unpriced_visits", 0)
            invoice.status = ScreeningInvoiceStatus.PAID
            invoice.paid_on = paid_on
        elif status == ScreeningInvoiceStatus.OPEN.value:
            invoice.status = ScreeningInvoiceStatus.OPEN
            invoice.paid_on = None
            invoice.settled_visit_count = None
            invoice.settled_total = None
            invoice.settled_unpriced = None
        vendor = changes.get("vendor_name", invoice.vendor_name)
        number = changes.get("invoice_number", invoice.invoice_number)
        if "vendor_name" in changes or "invoice_number" in changes:
            if not vendor:
                raise ValueError("Enter the clinic's name.")
            await self._refuse_duplicate(
                organization_id, vendor, number, exclude_id=invoice.id
            )
        apply_updates(invoice, changes, skip={"id", "organization_id"})
        await self._flush_unique(vendor, number)
        await self.db.refresh(invoice)
        after = self._audit_state(invoice)
        detail = await self._current_detail(invoice)
        # Read off by the endpoint for its audit entry; not part of the answer.
        detail["audit_changes"] = {
            key: {"from": before[key], "to": after[key]}
            for key in before
            if before[key] != after[key]
        }
        return detail

    async def _lock_visits(self, invoice: ScreeningInvoice) -> Dict[str, Any]:
        """Lock the invoice's visits before it is marked paid.

        Invoice first, then its visits: the order :meth:`set_charges` takes
        them in. A screening officer changing one of these visits at the same
        moment either finishes first, so the payment covers the visit as
        changed, or waits and then finds the invoice paid.

        Returns the visits' totals from this locking read itself. A plain
        SELECT afterwards would answer from the transaction's snapshot,
        taken before the lock (the request's sign-in read opens it), and
        could freeze costs or visits a save committed in between.
        """
        costs = [
            override if override is not None else standard
            for override, standard in (
                await self.db.execute(
                    select(ScreeningCharge.cost_override, ScreeningCharge.standard_cost)
                    .where(
                        ScreeningCharge.organization_id == invoice.organization_id,
                        ScreeningCharge.invoice_id == invoice.id,
                    )
                    .with_for_update()
                )
            ).all()
        ]
        return {
            "visit_count": len(costs),
            "matched_total": sum((c for c in costs if c is not None), ZERO),
            "unpriced_visits": sum(1 for c in costs if c is None),
        }

    async def delete_invoice(
        self, invoice_id: str, organization_id: str
    ) -> Dict[str, Any]:
        """Delete an open invoice; its visits go back to being unbilled.

        A paid invoice is a record of money spent and is refused: mark it
        open first, which is itself a deliberate step. Returns the deleted
        invoice's financial state for the audit entry.
        """
        invoice = await self._get(invoice_id, organization_id, for_update=True)
        if invoice is None:
            raise LookupError("Invoice not found")
        if invoice.status == ScreeningInvoiceStatus.PAID:
            raise ValueError(
                "A paid invoice cannot be deleted. Mark it open first if it "
                "was recorded as paid by mistake."
            )
        # The foreign key would clear these too; doing it here keeps any
        # charge already loaded in this session in step.
        await self.db.execute(
            update(ScreeningCharge)
            .where(
                ScreeningCharge.organization_id == organization_id,
                ScreeningCharge.invoice_id == invoice.id,
            )
            .values(invoice_id=None)
            .execution_options(synchronize_session="fetch")
        )
        state = self._audit_state(invoice)
        await self.db.delete(invoice)
        await self.db.flush()
        return state

    async def set_charges(
        self,
        invoice_id: str,
        organization_id: str,
        charge_ids: List[str],
    ) -> Dict[str, Any]:
        """Make ``charge_ids`` exactly the visits the invoice covers.

        Each visit must be in the organization, paid by the department and
        on no other invoice. The invoice row is locked first, and the visits
        are read with a locking read, so two people matching the same visit
        to two invoices at once cannot both succeed (pitfall #27).
        """
        invoice = await self._get(invoice_id, organization_id, for_update=True)
        if invoice is None:
            raise LookupError("Invoice not found")
        if invoice.status == ScreeningInvoiceStatus.PAID:
            raise ValueError(
                "This invoice is paid, so the visits it covers are settled. "
                "Mark it open to change them."
            )
        wanted = set(charge_ids)
        charges = list(
            (
                await self.db.execute(
                    select(ScreeningCharge)
                    .where(
                        ScreeningCharge.organization_id == organization_id,
                        (
                            ScreeningCharge.id.in_(wanted)
                            | (ScreeningCharge.invoice_id == invoice.id)
                        ),
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).scalars()
        )
        found = {str(c.id) for c in charges}
        if wanted - found:
            raise ValueError("One or more of those visits no longer exists.")
        for charge in charges:
            chosen = str(charge.id) in wanted
            if not chosen:
                charge.invoice_id = None
                continue
            if charge.invoice_id not in (None, invoice.id):
                raise ValueError(
                    "One or more of those visits is already on another invoice."
                )
            if charge.paid_by != ScreeningChargePayer.DEPARTMENT:
                raise ValueError(
                    "A visit the member paid for is not on the clinic's invoice: "
                    "the member is reimbursed instead."
                )
            charge.invoice_id = invoice.id
        await self.db.flush()
        return await self._current_detail(invoice)


async def frozen_by_paid_invoice(db: AsyncSession, charge: ScreeningCharge) -> bool:
    """Whether a charge is on an invoice already paid.

    A paid invoice's visits are settled: what they cost, who paid and when
    they happened are what the money was spent on, so the screening side
    refuses to change them (see MedicalScreeningService.sync_charge and
    update_charge).
    """
    if charge.invoice_id is None:
        return False
    # A locking read, so a payment committed since this transaction's first
    # read is seen (InnoDB's REPEATABLE READ snapshot would hide it).
    status = (
        await db.execute(
            select(ScreeningInvoice.status)
            .where(
                ScreeningInvoice.id == charge.invoice_id,
                ScreeningInvoice.organization_id == charge.organization_id,
            )
            .with_for_update(read=True)
        )
    ).scalar_one_or_none()
    return status == ScreeningInvoiceStatus.PAID
