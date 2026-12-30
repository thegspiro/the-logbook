"""
Zeffy payment ingestion

Turns what Zeffy reports into Logbook records. Two paths feed it, and both go
through ``ZeffySyncService.record_payment``:

* the signed webhook (``app/api/public/zeffy_webhook.py``) — seconds after a
  payment, and the only path that sees a refund made long after the sale;
* the hourly sync (``sync_integration``) — reads each linked campaign's
  payments by creation date, so nothing is lost while the webhook is not set up
  or Zeffy's retries ran out.

Idempotency (Pitfall #36). ``zeffy_payments`` is unique per organization on
Zeffy's payment id, and every change to a payment runs under a ``FOR UPDATE``
lock on its row. The row records what was applied and where
(``applied_amount`` / ``applied_tickets``), and a later change applies only the
difference between that and the payment's new net. So the webhook and the sync
can both report the same payment any number of times, in any order, and the
target moves once.

Where a payment goes is decided only by a ``ZeffyCampaignLink`` the department
made. A payment whose campaign has no link is recorded and left alone: guessing
which campaign or which member's dues it belongs to would put money in the
wrong place with nothing to show it happened.

Effects by link target:

* fundraising campaign — one Donation per payment, through
  ``FundraisingService`` so campaign and donor totals recompute exactly as for
  a gift entered by hand. A refund lowers the donation or marks it refunded.
* fundraising event — the payment's net adds to ``actual_revenue`` and its
  tickets to ``current_attendees``. Both stay hand-editable, which is why the
  sync adds its difference rather than overwriting them.
* dues schedule — held as unmatched until a treasurer confirms it
  (``confirm_dues``; ADV2-11, owner decision 2026-11-21). The payer's email
  only suggests a member: anyone paying a Zeffy membership form can type any
  member's address, so crediting on that alone let an outsider choose whose
  dues a payment settled, and turn an overpayment into a donation in that
  member's name. The treasurer picks the member, and decides whether an
  overpayment is recorded as their donation. Once confirmed, the payment is
  credited to that member's oldest open dues on the schedule through
  ``FinanceService.record_dues_payment``. A refund after that is flagged for
  the treasurer, never reversed automatically: undoing a payment a member has
  been told was received is a human decision. The treasurer reverses it on the
  dues ledger (``FinanceService.reverse_dues_payment``) and marks this one as
  handled (``mark_handled``); only a new figure from Zeffy asks again. A
  payment still held can be marked too, when the treasurer recorded it by hand
  instead of confirming a member; it is then never credited here.
"""

from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Dict, List, Optional, overload

from loguru import logger
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import email_fingerprints
from app.models.finance import DuesPayment, DuesStatus, MemberDues
from app.models.grant import (
    DedicationType,
    Donation,
    Donor,
    DonorType,
    FundraisingEvent,
    PaymentMethod,
    PaymentStatus,
    RecurringFrequency,
)
from app.models.integration import Integration
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.models.zeffy import (
    ZeffyCampaignLink,
    ZeffyLinkTarget,
    ZeffyPayment,
    ZeffyPaymentState,
)
from app.services.integration_services.zeffy_service import (
    ParsedPayment,
    ZeffyClient,
    ZeffyError,
    ZeffyRateLimited,
    api_key_from_integration,
    parse_payment,
    redact_payment,
)

if TYPE_CHECKING:
    # For annotations only, matching the call-time imports below.
    from app.services.fundraising_service import FundraisingService

# Each sync re-reads this far behind where it got to, so a payment Zeffy
# finished processing (or partly refunded) shortly after it was created is
# seen again in its settled state.
SYNC_OVERLAP = timedelta(days=7)
# Payments are read one creation-date window at a time, oldest first, and a
# link's progress advances only after a window is read in full. The list's
# sort order is undocumented, so this is what keeps a run that stops part way
# from skipping anything.
SYNC_WINDOW = timedelta(days=30)
# Zeffy allows 100 requests a minute per organization. A run stays well
# inside that so the webhook's own lookups are not starved.
MAX_REQUESTS_PER_RUN = 60
# Ledger rows re-examined per run after a link is added or dues are generated.
MAX_RETRIES_PER_RUN = 500

DUES_PAYMENT_METHOD = "zeffy"

_OPEN_DUES = (DuesStatus.PENDING, DuesStatus.PARTIAL, DuesStatus.OVERDUE)
_RETRYABLE = (
    ZeffyPaymentState.UNLINKED,
    ZeffyPaymentState.UNMATCHED,
    ZeffyPaymentState.BEFORE_START,
)
_RECURRING = {
    "weekly": RecurringFrequency.WEEKLY,
    "monthly": RecurringFrequency.MONTHLY,
    "quarterly": RecurringFrequency.QUARTERLY,
    "yearly": RecurringFrequency.ANNUALLY,
    "annually": RecurringFrequency.ANNUALLY,
    "annual": RecurringFrequency.ANNUALLY,
}
_DEDICATION = {
    "in_honour_of": DedicationType.IN_HONOR,
    "in_memory_of": DedicationType.IN_MEMORY,
}
_METHODS = {
    "card": PaymentMethod.CREDIT_CARD,
    "cash": PaymentMethod.CASH,
    "check": PaymentMethod.CHECK,
    "cheque": PaymentMethod.CHECK,
    "ach": PaymentMethod.BANK_TRANSFER,
    "pad": PaymentMethod.BANK_TRANSFER,
    "bank_transfer": PaymentMethod.BANK_TRANSFER,
}


@overload
def _utc(moment: datetime) -> datetime:
    """A stored time read as UTC; a naive one is UTC by convention."""


@overload
def _utc(moment: None) -> None:
    """No time in, no time out."""


def _utc(moment: Optional[datetime]) -> Optional[datetime]:
    if moment is None:
        return None
    if moment.tzinfo is None:
        return moment.replace(tzinfo=timezone.utc)
    return moment


def _reference(zeffy_payment_id: str) -> str:
    return f"zeffy:{zeffy_payment_id}"


def dues_review_detail(
    credited: Decimal, net: Decimal, donation: Decimal, handled_net: Optional[Decimal]
) -> str:
    """What a treasurer must put right after a confirmed payment changes.

    ``donation`` is the part an overpayment recorded as a gift. Reversing the
    dues leaves it, so it is named, or the money kept would be entered as dues
    and still counted as a gift. The column holds 255 characters.
    """
    # A treasurer who already put part of it right needs to know from which
    # figure, or they would take the same money off twice.
    before = (
        f" Last marked as handled at ${handled_net:.2f}."
        if handled_net is not None
        else ""
    )
    if donation > 0:
        dues_kept = "record the dues kept, " if net > 0 else ""
        return (
            f"Changed in Zeffy after ${credited:.2f} was credited, ${donation:.2f} "
            f"as a donation; it is now ${net:.2f}.{before} Reverse "
            f"this in Finance Administration > Dues, {dues_kept}correct the donation, then "
            "mark this as handled."
        )
    kept = " and record what was kept" if net > 0 else ""
    return (
        f"Changed in Zeffy after ${credited:.2f} was credited to dues; it now "
        f"stands at ${net:.2f}.{before} Reverse the payment in Finance Administration > Dues"
        f"{kept}, then mark this as handled."
    )


AWAITING_SUGGESTED = (
    "Waiting for a treasurer to confirm which member's dues it pays. "
    "The payer's email matches a member."
)
AWAITING_NO_SUGGESTION = (
    "Waiting for a treasurer to confirm which member's dues it pays. "
    "No member has the email address the payer used."
)
ZEFFY_REFUND_DETAIL = "Marked refunded after Zeffy refunded or removed it."
HANDLED_BY_HAND = "Dealt with by hand; nothing was credited from it here."
NOT_AWAITING = "This payment is not waiting for a dues confirmation."
NOT_FOR_REVIEW = "This payment does not need review."
REVIEW_CHANGED = (
    "This payment changed after you opened it. Read the new reason before "
    "marking it as handled."
)


class ZeffyPaymentNotFound(LookupError):
    """No Zeffy payment with that id in the organization."""


@dataclass(frozen=True)
class DuesCandidate:
    """A current member with open dues the payment could be credited to."""

    user_id: str
    name: str
    member_dues_id: str
    balance: Decimal


@dataclass(frozen=True)
class DuesMatch:
    """What a treasurer needs to confirm one held membership payment."""

    payment: ZeffyPayment
    net_amount: Decimal
    suggested_user_id: Optional[str]
    candidates: List[DuesCandidate]


class ZeffySyncService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # Recording
    # ------------------------------------------------------------------

    async def record_payment(
        self,
        organization_id: str,
        zeffy_payment_id: str,
        payment: Optional[Dict[str, Any]],
    ) -> Optional[ZeffyPayment]:
        """Record Zeffy's current state of one payment and apply it.

        ``payment`` is None when Zeffy says the payment no longer exists. A
        payment we never saw that is already gone leaves nothing to record.
        """
        parsed = parse_payment(payment) if payment is not None else None
        if parsed is not None and parsed.zeffy_payment_id != zeffy_payment_id:
            raise ZeffyError(
                "Zeffy returned a different payment than the one asked for"
            )

        row = await self._locked_row(organization_id, zeffy_payment_id)
        if row is None:
            if parsed is None:
                return None
            row = await self._insert_row(organization_id, zeffy_payment_id)
        elif parsed is not None and self._is_older_than(row, parsed):
            # A read taken before a change this row already holds — a sync
            # page or a webhook fetch that lost the race to the refund's own
            # delivery. Applying it would put back money that was refunded.
            return row

        if parsed is None:
            row.deleted_in_zeffy = True
        else:
            row.deleted_in_zeffy = False
            self._copy_fields(row, parsed, payment or {})
        row.last_event_at = datetime.now(timezone.utc)

        await self._reconcile(row, parsed)
        await self.db.flush()
        return row

    @staticmethod
    def _is_older_than(row: ZeffyPayment, parsed: ParsedPayment) -> bool:
        """Whether ``parsed`` is an earlier state of the payment than ``row``.

        Zeffy gives a payment no version or updated-at field, so this rests on
        the fields that only move one way: a payment does not come back once
        deleted, refunds succeed and are never un-refunded, a settled dispute
        stays settled, and a payment never returns to pending. Fetching under
        the row lock instead would hold the lock across an HTTP call, and the
        sync cannot re-fetch every payment on a page within Zeffy's rate limit.
        """
        if row.deleted_in_zeffy:
            return True
        if (parsed.refunded_amount or Decimal("0")) < (
            row.refunded_amount or Decimal("0")
        ):
            return True
        if row.refund_status == "full" and parsed.refund_status != "full":
            return True
        if (
            row.dispute_status in ("won", "lost")
            and parsed.dispute_status != row.dispute_status
        ):
            return True
        return (
            row.zeffy_status in ("succeeded", "failed") and parsed.status == "pending"
        )

    async def _locked_row(
        self, organization_id: str, zeffy_payment_id: str
    ) -> Optional[ZeffyPayment]:
        result = await self.db.execute(
            select(ZeffyPayment)
            .where(
                ZeffyPayment.organization_id == organization_id,
                ZeffyPayment.zeffy_payment_id == zeffy_payment_id,
            )
            .with_for_update()
        )
        return result.scalar_one_or_none()

    async def _insert_row(
        self, organization_id: str, zeffy_payment_id: str
    ) -> ZeffyPayment:
        row = ZeffyPayment(
            organization_id=organization_id,
            zeffy_payment_id=zeffy_payment_id,
            state=ZeffyPaymentState.UNLINKED,
            amount=Decimal("0"),
            refunded_amount=Decimal("0"),
            applied_amount=Decimal("0"),
            applied_tickets=0,
            ticket_count=0,
        )
        try:
            async with self.db.begin_nested():
                self.db.add(row)
                await self.db.flush()
        except IntegrityError:
            # The webhook and the sync raced to insert the same payment; the
            # other one's row is the payment's row.
            existing = await self._locked_row(organization_id, zeffy_payment_id)
            if existing is None:
                raise
            return existing
        # Taking the lock on the row we just inserted keeps the rest of the
        # function identical whichever branch produced it.
        locked = await self._locked_row(organization_id, zeffy_payment_id)
        return locked or row

    @staticmethod
    def _copy_fields(
        row: ZeffyPayment, parsed: ParsedPayment, payment: Dict[str, Any]
    ) -> None:
        row.zeffy_campaign_id = parsed.campaign_id
        row.zeffy_parent_campaign_id = parsed.parent_campaign_id
        row.campaign_title = parsed.campaign_title
        row.campaign_category = parsed.campaign_category
        row.payment_type = parsed.payment_type
        row.zeffy_status = parsed.status
        row.refund_status = parsed.refund_status
        row.dispute_status = parsed.dispute_status
        row.amount = parsed.amount
        row.refunded_amount = parsed.refunded_amount
        row.currency = parsed.currency
        row.ticket_count = parsed.ticket_count
        row.paid_at = parsed.paid_at
        row.payer_name = parsed.payer_name
        row.payer_email = parsed.payer_email
        row.receipt_url = parsed.receipt_url
        row.raw_payload = redact_payment(payment)

    # ------------------------------------------------------------------
    # Applying
    # ------------------------------------------------------------------

    async def _reconcile(
        self, row: ZeffyPayment, parsed: Optional[ParsedPayment]
    ) -> None:
        """Bring what is applied for ``row`` in line with Zeffy's current state."""
        counts = parsed is not None and parsed.counts
        net = self._net_held(parsed)
        tickets = parsed.ticket_count if parsed is not None and counts else 0

        if row.applied_target_type is not None:
            await self._adjust_applied(row, parsed, net, tickets)
            return
        if row.handled_net is not None:
            self._follow_handled(row, net)
            return

        if parsed is None or not counts:
            row.state = (
                ZeffyPaymentState.PENDING
                if parsed is not None and parsed.status == "pending"
                else ZeffyPaymentState.IGNORED
            )
            row.state_detail = self._not_counted_reason(row, parsed)
            return

        link = await self._link_for(row)
        if link is None:
            row.state = ZeffyPaymentState.UNLINKED
            row.state_detail = "This Zeffy campaign is not linked to a Logbook record."
            return
        if link.target_id is None:
            row.state = ZeffyPaymentState.UNLINKED
            row.state_detail = (
                "The Logbook record this campaign was linked to was deleted."
            )
            return
        paid_at = _utc(row.paid_at)
        if paid_at is not None and paid_at < _utc(link.apply_from):
            row.state = ZeffyPaymentState.BEFORE_START
            row.state_detail = (
                "Made before the link's start date, so it was not applied."
            )
            return

        if link.target_type == ZeffyLinkTarget.FUNDRAISING_CAMPAIGN:
            await self._apply_donation(row, parsed, link, net)
        elif link.target_type == ZeffyLinkTarget.FUNDRAISING_EVENT:
            await self._apply_event(row, link, net, tickets)
        else:
            await self._hold_dues(row, parsed)

    @staticmethod
    def _follow_handled(row: ZeffyPayment, net: Decimal) -> None:
        """Keep a payment dealt with by hand out of every link's reach.

        Nothing was credited from it here, and nothing may be: its money is
        already recorded somewhere this service cannot see. All it can do is
        say when Zeffy's figure no longer matches what was recorded.
        """
        if net == row.handled_net:
            if row.state != ZeffyPaymentState.HANDLED:
                row.state = ZeffyPaymentState.HANDLED
                row.state_detail = HANDLED_BY_HAND
            return
        row.state = ZeffyPaymentState.NEEDS_REVIEW
        row.state_detail = (
            f"Changed in Zeffy after it was marked as handled at "
            f"${row.handled_net:.2f}; it now stands at ${net:.2f}. "
            "Correct what was recorded by hand."
        )

    @staticmethod
    def _net_held(parsed: Optional[ParsedPayment]) -> Decimal:
        """What the department holds of a payment now; None is one deleted."""
        if parsed is None or not parsed.counts:
            return Decimal("0")
        return parsed.net_amount

    @staticmethod
    def _not_counted_reason(row: ZeffyPayment, parsed: Optional[ParsedPayment]) -> str:
        if parsed is None or row.deleted_in_zeffy:
            return "Deleted in Zeffy."
        if parsed.status == "pending":
            return "Zeffy has not finished processing this payment."
        if parsed.status != "succeeded":
            return f"Zeffy reports this payment as {parsed.status or 'unknown'}."
        if parsed.dispute_status == "lost":
            return "The payer's dispute was lost."
        return "Refunded in full."

    async def _link_for(self, row: ZeffyPayment) -> Optional[ZeffyCampaignLink]:
        """The link for this payment's campaign, else its peer-to-peer main page."""
        for campaign_id in (row.zeffy_campaign_id, row.zeffy_parent_campaign_id):
            if not campaign_id:
                continue
            result = await self.db.execute(
                select(ZeffyCampaignLink).where(
                    ZeffyCampaignLink.organization_id == row.organization_id,
                    ZeffyCampaignLink.zeffy_campaign_id == campaign_id,
                )
            )
            link = result.scalar_one_or_none()
            if link is not None:
                return link
        return None

    async def _apply_donation(
        self,
        row: ZeffyPayment,
        parsed: ParsedPayment,
        link: ZeffyCampaignLink,
        net: Decimal,
    ) -> None:
        from app.services.fundraising_service import FundraisingService

        service = FundraisingService(self.db)
        interval = (parsed.recurring_interval or "").lower()
        # Not the receipt's address: the payment's own row carries it, masked
        # for a view-only caller when the gift is anonymous, and notes are not
        # a place anyone would think to look for it (GF2-28).
        notes = "Received through Zeffy."
        # The donor and the donation share one savepoint: a donation refused
        # (a campaign retired since it was linked) used to leave the new
        # donor behind with nothing given, and the hourly retry of the
        # waiting payment made one more each time.
        try:
            async with self.db.begin_nested():
                donor_id = await self._donor_for(parsed, row.organization_id)
                donation = await self._create_zeffy_donation(
                    service, row, parsed, link, net, donor_id, interval, notes
                )
        except ValueError as exc:
            # Nothing was applied, so the payment waits like an unlinked one
            # and is retried once the link points at a live campaign.
            row.state = ZeffyPaymentState.UNLINKED
            row.state_detail = f"Could not record the donation: {exc}"[:255]
            return
        row.applied_target_type = ZeffyLinkTarget.FUNDRAISING_CAMPAIGN
        row.donation_id = donation.id
        row.applied_amount = net
        row.state = ZeffyPaymentState.APPLIED
        row.state_detail = None

    async def _create_zeffy_donation(
        self,
        service: "FundraisingService",
        row: ZeffyPayment,
        parsed: ParsedPayment,
        link: ZeffyCampaignLink,
        net: Decimal,
        donor_id: Optional[str],
        interval: str,
        notes: str,
    ) -> Donation:
        return await service.create_donation(
            row.organization_id,
            {
                "campaign_id": link.fundraising_campaign_id,
                "donor_id": donor_id,
                "amount": net,
                "currency": parsed.currency,
                "donation_date": parsed.paid_at or datetime.now(timezone.utc),
                "payment_method": _METHODS.get(
                    (parsed.payment_method_type or "").lower(), PaymentMethod.OTHER
                ),
                "payment_status": PaymentStatus.COMPLETED,
                "transaction_id": _reference(parsed.zeffy_payment_id),
                "is_recurring": bool(interval),
                "recurring_frequency": _RECURRING.get(interval),
                "donor_name": None if donor_id else parsed.payer_name,
                "donor_email": None if donor_id else parsed.payer_email,
                "dedication_type": _DEDICATION.get(parsed.tribute_type or ""),
                "dedication_name": parsed.tribute_name,
                "notes": notes,
                "custom_fields": {"zeffy_payment_id": parsed.zeffy_payment_id},
            },
            None,
        )

    async def _donor_for(
        self, parsed: ParsedPayment, organization_id: str
    ) -> Optional[str]:
        """The donor this payer already is, or a new one if they can be named.

        A payer with no usable name stays on the donation as free text rather
        than becoming a donor record the fundraising screens would refuse.
        """
        from app.services.fundraising_service import FundraisingService

        fingerprints = email_fingerprints(parsed.payer_email)
        if fingerprints:
            existing = await self.db.scalar(
                select(Donor.id)
                .where(
                    Donor.organization_id == organization_id,
                    Donor.email_hash.in_(fingerprints),
                )
                .order_by(Donor.created_at)
                .limit(1)
            )
            if existing:
                return str(existing)

        data: Dict[str, Any] = {
            "first_name": parsed.payer_first_name,
            "last_name": parsed.payer_last_name,
            "email": parsed.payer_email,
            "donor_type": (
                DonorType.BUSINESS if parsed.payer_company else DonorType.INDIVIDUAL
            ),
            "company_name": parsed.payer_company,
        }
        try:
            donor = await FundraisingService(self.db).create_donor(
                organization_id, data
            )
        except ValueError:
            return None
        return str(donor.id)

    async def _locked_event(
        self, organization_id: str, event_id: Optional[str]
    ) -> Optional[FundraisingEvent]:
        """The event, locked after its campaign.

        Its money counts toward the campaign, so the two are locked in the
        order ``FundraisingService`` takes them in; the other way round, a
        ticket sale and an edit of the event could deadlock.
        """
        from app.services.fundraising_service import FundraisingService

        if not event_id:
            return None
        campaign_id = await self.db.scalar(
            select(FundraisingEvent.campaign_id).where(
                FundraisingEvent.id == event_id,
                FundraisingEvent.organization_id == organization_id,
            )
        )
        if campaign_id:
            await FundraisingService(self.db)._lock_campaign(
                campaign_id, organization_id
            )
        result = await self.db.execute(
            select(FundraisingEvent)
            .where(
                FundraisingEvent.id == event_id,
                FundraisingEvent.organization_id == organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event: Optional[FundraisingEvent] = result.scalar_one_or_none()
        if event and event.campaign_id and event.campaign_id != campaign_id:
            # Moved since the plain read above, so the event is held before its
            # campaign. Waiting could deadlock; a failure here is retried by
            # the next delivery or sync, as a deadlock would be.
            await FundraisingService(self.db)._lock_campaign(
                event.campaign_id, organization_id, wait=False
            )
        return event

    async def _apply_event(
        self,
        row: ZeffyPayment,
        link: ZeffyCampaignLink,
        net: Decimal,
        tickets: int,
    ) -> None:
        event = await self._locked_event(row.organization_id, link.fundraising_event_id)
        if event is None:
            row.state = ZeffyPaymentState.UNLINKED
            row.state_detail = (
                "The Logbook record this campaign was linked to was deleted."
            )
            return
        row.applied_target_type = ZeffyLinkTarget.FUNDRAISING_EVENT
        row.fundraising_event_id = event.id
        await self._move_event_totals(row, event, net, tickets)

    async def _move_event_totals(
        self, row: ZeffyPayment, event: FundraisingEvent, net: Decimal, tickets: int
    ) -> None:
        from app.services.fundraising_service import FundraisingService

        # Floors at zero: a treasurer may have lowered the hand-kept figure
        # since, and a refund must not drive it negative.
        event.actual_revenue = max(
            (event.actual_revenue or Decimal("0")) + net - row.applied_amount,
            Decimal("0"),
        )
        event.current_attendees = max(
            (event.current_attendees or 0) + tickets - row.applied_tickets, 0
        )
        row.applied_amount = net
        row.applied_tickets = tickets
        if event.campaign_id:
            await self.db.flush()
            await FundraisingService(self.db)._update_campaign_total(
                event.campaign_id, row.organization_id
            )
        if net > 0 or tickets > 0:
            row.state = ZeffyPaymentState.APPLIED
            row.state_detail = None
        else:
            row.state = ZeffyPaymentState.REVERSED
            row.state_detail = (
                "Taken back off the event after Zeffy refunded or removed it."
            )

    async def _hold_dues(self, row: ZeffyPayment, parsed: ParsedPayment) -> None:
        """Leave a membership payment for a treasurer to confirm (ADV2-11).

        Nothing is credited here: see the module docstring. The email match is
        recorded only as a suggestion, and is re-read on every pass so a
        member whose address is added later is suggested from then on.
        """
        suggested = await self._member_by_email(row.organization_id, parsed.payer_email)
        row.state = ZeffyPaymentState.UNMATCHED
        row.state_detail = AWAITING_SUGGESTED if suggested else AWAITING_NO_SUGGESTION

    async def _member_by_email(
        self, organization_id: str, email: Optional[str]
    ) -> Optional[str]:
        fingerprints = email_fingerprints(email)
        if not fingerprints:
            return None
        member_id = await self.db.scalar(
            select(User.id)
            .where(
                User.organization_id == organization_id,
                User.email_hash.in_(fingerprints),
                User.deleted_at.is_(None),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            )
            .limit(1)
        )
        return str(member_id) if member_id is not None else None

    # ------------------------------------------------------------------
    # A treasurer confirming a held membership payment
    # ------------------------------------------------------------------

    async def _held_dues_payment(
        self, row: Optional[ZeffyPayment]
    ) -> tuple[ZeffyPayment, ZeffyCampaignLink, ParsedPayment]:
        if row is None:
            raise ZeffyPaymentNotFound("Zeffy payment not found")
        if (
            row.state != ZeffyPaymentState.UNMATCHED
            or row.applied_target_type is not None
            or not row.raw_payload
        ):
            raise ValueError(NOT_AWAITING)
        link = await self._link_for(row)
        if (
            link is None
            or link.target_type != ZeffyLinkTarget.DUES_SCHEDULE
            or link.dues_schedule_id is None
        ):
            raise ValueError(NOT_AWAITING)
        # The stored payload has had the email removed; the encrypted column
        # still holds it.
        parsed = replace(parse_payment(row.raw_payload), payer_email=row.payer_email)
        if not parsed.counts or parsed.net_amount <= 0:
            raise ValueError(NOT_AWAITING)
        return row, link, parsed

    async def dues_match(
        self, organization_id: str, zeffy_payment_id: str
    ) -> DuesMatch:
        """The amount, the email suggestion and the members it could pay."""
        row = await self.db.scalar(
            select(ZeffyPayment).where(
                ZeffyPayment.organization_id == organization_id,
                ZeffyPayment.zeffy_payment_id == zeffy_payment_id,
            )
        )
        row, link, parsed = await self._held_dues_payment(row)
        result = await self.db.execute(
            select(MemberDues, User)
            .join(User, User.id == MemberDues.user_id)
            .where(
                MemberDues.organization_id == organization_id,
                MemberDues.dues_schedule_id == link.dues_schedule_id,
                MemberDues.status.in_(_OPEN_DUES),
                User.organization_id == organization_id,
                User.deleted_at.is_(None),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            )
            .order_by(User.last_name, User.first_name, User.id, MemberDues.due_date)
        )
        candidates: List[DuesCandidate] = []
        seen: set[str] = set()
        for dues, user in result.all():
            # The oldest open dues per member, which is what confirm credits.
            if str(user.id) in seen:
                continue
            seen.add(str(user.id))
            candidates.append(
                DuesCandidate(
                    user_id=str(user.id),
                    name=f"{user.first_name or ''} {user.last_name or ''}".strip()
                    or str(user.username),
                    member_dues_id=str(dues.id),
                    balance=max(
                        dues.amount_due - (dues.amount_paid or Decimal("0")),
                        Decimal("0"),
                    ),
                )
            )
        return DuesMatch(
            payment=row,
            net_amount=parsed.net_amount,
            suggested_user_id=await self._member_by_email(
                organization_id, parsed.payer_email
            ),
            candidates=candidates,
        )

    async def confirm_dues(
        self,
        organization_id: str,
        zeffy_payment_id: str,
        *,
        member_id: str,
        confirmed_by: str,
        excess_as_donation: bool,
    ) -> ZeffyPayment:
        """Credit a held membership payment to the member a treasurer chose.

        Runs under the payment's row lock, so it cannot cross a sync or a
        webhook delivery for the same payment, and a second confirmation finds
        it already applied. ``FinanceService.record_dues_payment`` keeps its
        own rules: the treasurer may not credit their own dues, and an
        overpayment is refused unless ``excess_as_donation`` is set.
        """
        from app.services.finance_service import FinanceService

        row, link, parsed = await self._held_dues_payment(
            await self._locked_row(organization_id, zeffy_payment_id)
        )
        member = await self.db.scalar(
            select(User.id).where(
                User.id == member_id,
                User.organization_id == organization_id,
                User.deleted_at.is_(None),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            )
        )
        if member is None:
            raise ValueError("Choose a current member of the department.")
        dues_id = await self.db.scalar(
            select(MemberDues.id)
            .where(
                MemberDues.organization_id == organization_id,
                MemberDues.dues_schedule_id == link.dues_schedule_id,
                MemberDues.user_id == member_id,
                MemberDues.status.in_(_OPEN_DUES),
            )
            .order_by(MemberDues.due_date)
            .limit(1)
            # A locking read (Pitfall #27): two confirmations for the same
            # member settle two open dues, rather than both crediting the
            # first and turning the second into a donation.
            .with_for_update()
        )
        if dues_id is None:
            raise ValueError("That member has no open dues on the linked schedule.")

        net = parsed.net_amount
        await FinanceService(self.db).record_dues_payment(
            str(dues_id),
            organization_id,
            recorded_by=confirmed_by,
            amount_paid=net,
            payment_method=DUES_PAYMENT_METHOD,
            transaction_reference=_reference(parsed.zeffy_payment_id),
            notes="Paid through Zeffy; confirmed by a treasurer.",
            excess_as_donation=excess_as_donation,
        )
        row.applied_target_type = ZeffyLinkTarget.DUES_SCHEDULE
        row.member_dues_id = str(dues_id)
        row.applied_amount = net
        row.state = ZeffyPaymentState.APPLIED
        row.state_detail = None
        row.last_event_at = datetime.now(timezone.utc)
        await self.db.flush()
        return row

    async def mark_handled(
        self,
        organization_id: str,
        zeffy_payment_id: str,
        *,
        handled_by: str,
        note: str,
        reviewed_detail: str,
        reviewed_refunded_amount: Decimal,
    ) -> ZeffyPayment:
        """Clear a payment waiting on a person, once one has dealt with it.

        Either it needs review, or it is a membership payment held for
        ``confirm_dues`` that the treasurer recorded by hand instead (owner
        decision, 2026-12-26). Moves no money: the correction itself was made
        by hand, on the dues, the donation or the event. Runs under the payment's row lock, so it
        cannot cross a sync or a webhook, and a second press finds nothing to
        review.
        """
        row = await self._locked_row(organization_id, zeffy_payment_id)
        if row is None:
            raise ZeffyPaymentNotFound("Zeffy payment not found")
        held = row.state == ZeffyPaymentState.UNMATCHED
        if held:
            try:
                await self._held_dues_payment(row)
            except ValueError:
                raise ValueError(NOT_FOR_REVIEW)
        elif row.state != ZeffyPaymentState.NEEDS_REVIEW:
            raise ValueError(NOT_FOR_REVIEW)
        # A held payment's words say only whether its email matches a member,
        # and stay the same when part of it is refunded. The refunded amount
        # is what tells the treasurer's figure from a newer one.
        if (row.refunded_amount or Decimal("0")) != reviewed_refunded_amount or (
            not held and (row.state_detail or "") != reviewed_detail
        ):
            raise ValueError(REVIEW_CHANGED)
        row.handled_net = self._net_held(
            parse_payment(row.raw_payload)
            if row.raw_payload and not row.deleted_in_zeffy
            else None
        )
        row.handled_by = handled_by
        row.handled_at = datetime.now(timezone.utc)
        row.handled_note = note
        row.state = ZeffyPaymentState.HANDLED
        if held:
            row.state_detail = HANDLED_BY_HAND
        await self.db.flush()
        return row

    async def _adjust_applied(
        self,
        row: ZeffyPayment,
        parsed: Optional[ParsedPayment],
        net: Decimal,
        tickets: int,
    ) -> None:
        """Move an already-applied payment's effect to its new net.

        It stays on the record it was first applied to, even if the link has
        since been pointed elsewhere: moving money between records is a
        decision for the treasurer, not a side effect of editing a link.
        """
        if row.state == ZeffyPaymentState.HANDLED and net == row.handled_net:
            # Nothing has moved since the treasurer dealt with it. The sync
            # and a repeated webhook read the same payment again, and must not
            # ask about it a second time.
            return

        if row.applied_target_type == ZeffyLinkTarget.FUNDRAISING_EVENT:
            event = await self._locked_event(
                row.organization_id, row.fundraising_event_id
            )
            if event is None:
                row.state = ZeffyPaymentState.NEEDS_REVIEW
                row.state_detail = (
                    "The fundraising event it was applied to was deleted."
                )
                return
            await self._move_event_totals(row, event, net, tickets)
            return

        if row.applied_target_type == ZeffyLinkTarget.DUES_SCHEDULE:
            if net == row.applied_amount:
                row.state = ZeffyPaymentState.APPLIED
                row.state_detail = None
                return
            row.state = ZeffyPaymentState.NEEDS_REVIEW
            # The ledger row keeps the reference and its amount even once
            # reversed; what it does not hold went to a donation.
            to_dues = await self.db.scalar(
                select(func.coalesce(func.sum(DuesPayment.amount), 0)).where(
                    DuesPayment.organization_id == row.organization_id,
                    DuesPayment.member_dues_id == row.member_dues_id,
                    DuesPayment.transaction_reference
                    == _reference(row.zeffy_payment_id),
                )
            )
            row.state_detail = dues_review_detail(
                row.applied_amount,
                net,
                row.applied_amount - Decimal(to_dues or 0) if to_dues else Decimal("0"),
                row.handled_net,
            )
            return

        await self._adjust_donation(row, net)

    async def _adjust_donation(self, row: ZeffyPayment, net: Decimal) -> None:
        from app.services.fundraising_service import FundraisingService

        if row.donation_id is None:
            row.state = ZeffyPaymentState.NEEDS_REVIEW
            row.state_detail = "The donation it created was deleted in the Logbook."
            return
        donation = await self.db.scalar(
            select(Donation).where(
                Donation.id == row.donation_id,
                Donation.organization_id == row.organization_id,
            )
        )
        if donation is None:
            row.state = ZeffyPaymentState.NEEDS_REVIEW
            row.state_detail = "The donation it created was deleted in the Logbook."
            return

        if net == row.applied_amount:
            # Zeffy's figure has not moved since it was last applied, so
            # whatever the donation says now is the treasurer's: a gift marked
            # refunded or corrected by hand must not be put back by the next
            # hourly sync.
            row.state = (
                ZeffyPaymentState.APPLIED if net > 0 else ZeffyPaymentState.REVERSED
            )
            row.state_detail = None if net > 0 else ZEFFY_REFUND_DETAIL
            return

        if net > 0:
            wanted: Dict[str, Any] = {
                "amount": net,
                "payment_status": PaymentStatus.COMPLETED,
            }
            state = ZeffyPaymentState.APPLIED
            detail = None
        else:
            # The amount stays as given so the refunded gift still reads as
            # what was given; REFUNDED takes it out of every total.
            wanted = {"payment_status": PaymentStatus.REFUNDED}
            state = ZeffyPaymentState.REVERSED
            detail = ZEFFY_REFUND_DETAIL

        unchanged = all(
            getattr(donation, key) == value for key, value in wanted.items()
        )
        if not unchanged:
            await FundraisingService(self.db).update_donation(
                str(donation.id), row.organization_id, wanted
            )
        row.applied_amount = net
        row.state = state
        row.state_detail = detail

    # ------------------------------------------------------------------
    # Re-examining
    # ------------------------------------------------------------------

    async def retry_unapplied(
        self,
        organization_id: str,
        zeffy_campaign_id: Optional[str] = None,
        limit: int = MAX_RETRIES_PER_RUN,
    ) -> int:
        """Re-apply payments that were waiting on a link or a start date.

        Runs after a link is saved and on every sync, so a campaign linked
        today picks up the payments already recorded for it. A membership
        payment is never credited here (ADV2-11); re-reading it refreshes only
        whether the payer's email now suggests a member.
        """
        if zeffy_campaign_id:
            # A link was just saved: everything waiting on this campaign,
            # including payments before a start date that may have moved.
            query = select(ZeffyPayment.zeffy_payment_id).where(
                ZeffyPayment.organization_id == organization_id,
                ZeffyPayment.state.in_(_RETRYABLE),
                or_(
                    ZeffyPayment.zeffy_campaign_id == zeffy_campaign_id,
                    ZeffyPayment.zeffy_parent_campaign_id == zeffy_campaign_id,
                ),
            )
        else:
            # The hourly pass leaves out what cannot have changed since the
            # last one: a payment before its link's start date waits for the
            # link to be saved, and one whose campaign has no link waits for
            # a link. Otherwise those would fill every batch, and a held
            # membership payment whose payer's email now matches a member
            # would never have that suggestion refreshed.
            linked = (
                select(ZeffyCampaignLink.id)
                .where(
                    ZeffyCampaignLink.organization_id == ZeffyPayment.organization_id,
                    or_(
                        ZeffyCampaignLink.zeffy_campaign_id
                        == ZeffyPayment.zeffy_campaign_id,
                        ZeffyCampaignLink.zeffy_campaign_id
                        == ZeffyPayment.zeffy_parent_campaign_id,
                    ),
                )
                .exists()
            )
            query = select(ZeffyPayment.zeffy_payment_id).where(
                ZeffyPayment.organization_id == organization_id,
                ZeffyPayment.state.in_(
                    (ZeffyPaymentState.UNLINKED, ZeffyPaymentState.UNMATCHED)
                ),
                linked,
            )
        # Least recently examined first, and every row examined is stamped
        # below, so a batch that stays unmatched rotates to the back rather
        # than being picked again ahead of everything behind it. MySQL sorts
        # NULL first in ascending order.
        ids = list(
            (
                await self.db.scalars(
                    query.order_by(
                        ZeffyPayment.last_event_at, ZeffyPayment.zeffy_payment_id
                    ).limit(limit)
                )
            ).all()
        )
        applied = 0
        now = datetime.now(timezone.utc)
        for payment_id in ids:
            row = await self._locked_row(organization_id, payment_id)
            if row is None or row.state not in _RETRYABLE:
                continue
            row.last_event_at = now
            if not row.raw_payload:
                continue
            parsed = parse_payment(row.raw_payload)
            # The stored payload has had the email removed; the encrypted
            # column still holds it, and matching a member needs it.
            parsed = replace(parsed, payer_email=row.payer_email)
            await self._reconcile(row, parsed)
            if row.state == ZeffyPaymentState.APPLIED:
                applied += 1
        await self.db.flush()
        return applied

    # ------------------------------------------------------------------
    # Polling
    # ------------------------------------------------------------------

    async def sync_integration(
        self,
        integration: Integration,
        now: Optional[datetime] = None,
        client: Optional[ZeffyClient] = None,
    ) -> Dict[str, Any]:
        """Read every linked campaign's recent payments, then retry the waiting ones.

        Commits after each window so a run that stops part way keeps what it
        read. Raises ZeffyError when Zeffy refuses the key, so the caller can
        put that in front of the department; a rate limit ends the run quietly.
        """
        organization_id = str(integration.organization_id)
        client = client or ZeffyClient(api_key_from_integration(integration))
        end = _utc(now) or datetime.now(timezone.utc)

        links = list(
            (
                await self.db.scalars(
                    select(ZeffyCampaignLink).where(
                        ZeffyCampaignLink.organization_id == organization_id
                    )
                    # Least recently synced first (a never-synced link's NULL
                    # sorts first in MySQL), so when the request budget runs
                    # out the links left over go first on the next run rather
                    # than the same early links taking every run.
                    .order_by(
                        ZeffyCampaignLink.synced_through, ZeffyCampaignLink.created_at
                    )
                )
            ).all()
        )
        budget = MAX_REQUESTS_PER_RUN
        recorded = 0
        rate_limited = False
        complete = True
        for link in links:
            try:
                budget, seen, done = await self._sync_link(client, link, end, budget)
            except ZeffyRateLimited:
                rate_limited = True
                complete = False
                break
            recorded += seen
            if not done:
                complete = False
                break

        retried = await self.retry_unapplied(organization_id)
        await self.db.commit()
        if rate_limited:
            logger.info(
                "Zeffy sync for org {} stopped at the rate limit", organization_id
            )
        return {
            "organization_id": organization_id,
            "links": len(links),
            "payments_read": recorded,
            "retried_applied": retried,
            "complete": complete,
            "rate_limited": rate_limited,
        }

    async def _sync_link(
        self,
        client: ZeffyClient,
        link: ZeffyCampaignLink,
        end: datetime,
        budget: int,
    ) -> tuple[int, int, bool]:
        """Read one link's payments forward from where it got to.

        Returns the request budget left, the payments read, and whether the
        link is now read up to ``end``.
        """
        apply_from = _utc(link.apply_from)
        synced = _utc(link.synced_through)
        start = max(synced - SYNC_OVERLAP, apply_from) if synced else apply_from
        seen = 0
        resume_end = _utc(link.sync_window_end) if link.sync_cursor else None
        while start < end:
            cursor: Optional[str] = None
            if resume_end is not None:
                # The window a previous run ran out of budget in: same bounds,
                # and the page after the last one it recorded. The start is
                # unchanged because synced_through moves only when a window
                # finishes, and a changed start date clears the cursor.
                window_end = resume_end
                cursor = link.sync_cursor
                resume_end = None
            else:
                window_end = min(start + SYNC_WINDOW, end)
            while True:
                if budget <= 0:
                    await self._save_cursor(link, window_end, cursor)
                    return budget, seen, False
                budget -= 1
                try:
                    page = await client.list_payments_page(
                        campaign_id=link.zeffy_campaign_id,
                        created_gte=int(start.timestamp()),
                        created_lt=int(window_end.timestamp()),
                        starting_after=cursor,
                    )
                except ZeffyRateLimited:
                    await self._save_cursor(link, window_end, cursor)
                    raise
                for payment in page.get("data") or []:
                    if not isinstance(payment, dict) or not payment.get("id"):
                        continue
                    await self.record_payment(
                        link.organization_id, str(payment["id"]), payment
                    )
                    seen += 1
                cursor = page.get("next_cursor")
                if not page.get("has_more") or not cursor:
                    break
            link.synced_through = window_end
            link.sync_window_end = None
            link.sync_cursor = None
            await self.db.commit()
            start = window_end
        return budget, seen, True

    async def _save_cursor(
        self, link: ZeffyCampaignLink, window_end: datetime, cursor: Optional[str]
    ) -> None:
        """Keep a part-read window's place, with the payments recorded from it.

        With no cursor nothing in the window has been read yet, and there is
        nothing to resume.
        """
        link.sync_window_end = window_end if cursor else None
        link.sync_cursor = cursor
        await self.db.commit()
