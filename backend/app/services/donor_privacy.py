"""
Who may see the identity behind an anonymous gift (GF-8), and a donor's contact
details (GF-9).

Owner decision: an anonymous donation -- or a donor who asked to be anonymous
-- is shown without its identity to a caller who holds only
``fundraising.view``. ``fundraising.manage`` still sees it, because the people
who record gifts are the people who send receipts and thank-you letters, and
the flag must not stop a department from doing either.

The amount, date, campaign and payment details stay visible: totals and
campaign progress are built from them, and they say nothing about who gave.

GF-9 extends the same line to every donor, anonymous or not. A caller who holds
only ``fundraising.view`` reads names, the donor type, the company, lifetime
totals and dates: enough to see who supports the department and how much.
Email, phone, postal address, notes, the communication preferences and the
linked member account are contact details, and they need
``fundraising.manage``, the permission of the people who send receipts and
thank-you letters. A donation's ``donor_email`` follows the same rule.

Owner decisions, 2026-12-16 (GF2-28, GF2-35): the same line covers what sits
beside an anonymous gift and would give it away. That is the notes on it, the
donor and notes of a pledge it pays toward, and the payer and receipt on the
Zeffy payment it came from.
"""

from collections.abc import Collection, Iterable
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.grant import Donation, Donor
from app.schemas.grant import DonationResponse, DonorResponse, PledgeResponse
from app.schemas.zeffy import ZeffyPaymentResponse

# The permission that sees through the flag; the endpoint layer checks it.
MANAGE_PERMISSION = "fundraising.manage"

# Cleared for a view-only caller on a gift that is anonymous or whose donor
# is. The pledge names its donor, so the link is identity too.
DONATION_IDENTITY_FIELDS = (
    "donor_name",
    "donor_email",
    "public_name_requested",
    "donor_id",
    "pledge_id",
    "notes",
)

# Cleared on an anonymous donor's record for a view-only caller. first_name/
# last_name are Optional on the response (W69-6: an organization donor may
# carry neither), so masking overwrites them with a placeholder string rather
# than leaving them blank; ``is_anonymous`` stays true beside them so a
# client can tell the placeholder from a real name.
DONOR_IDENTITY_FIELDS = (
    "email",
    "phone",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "postal_code",
    "company_name",
    "notes",
    "user_id",
)

# Withheld from a view-only caller for every donor, not just an anonymous one.
DONOR_CONTACT_FIELDS = (
    "email",
    "phone",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "postal_code",
    "country",
    "notes",
    "user_id",
    "communication_preferences",
)
ANONYMOUS_FIRST_NAME = "Anonymous"
ANONYMOUS_LAST_NAME = "donor"


def present_donation(donation: Any, can_see_identity: bool) -> DonationResponse:
    response: DonationResponse = DonationResponse.model_validate(donation)
    if can_see_identity:
        return response
    # A named donor's address is contact detail even when the gift is not
    # anonymous; the name stays, as the donor list shows it. The wording asked
    # for on the website goes too: only the people who record gifts and
    # review names have a use for it.
    update: dict[str, Any] = {"donor_email": None, "public_name_requested": None}
    # Owner decision, 2026-12-16: a donor's anonymous flag hides every gift
    # of theirs, marked anonymous or not. ``donation.donor`` is read here, so
    # a query that feeds this must load it (selectinload): one that does not
    # raises MissingGreenlet instead of showing the name.
    donor = donation.donor
    if response.is_anonymous or (donor is not None and donor.is_anonymous):
        update = {field: None for field in DONATION_IDENTITY_FIELDS}
        # Told as anonymous, so the caller has no "donor unknown" gift from
        # which to tell an anonymous donor's gifts apart.
        update["is_anonymous"] = True
    masked: DonationResponse = response.model_copy(update=update)
    return masked


async def anonymous_gift_links(
    db: AsyncSession,
    organization_id: str,
    *,
    donation_ids: Iterable[Any] = (),
    pledge_ids: Iterable[Any] = (),
) -> tuple[set[str], set[str]]:
    """Which of these gifts are anonymous, and which pledges one pays toward.

    Anonymous as ``present_donation`` reads it: the gift is marked, or its
    donor is.
    """
    gifts = {str(value) for value in donation_ids if value}
    pledges = {str(value) for value in pledge_ids if value}
    if not gifts and not pledges:
        return set(), set()
    rows = await db.execute(
        select(Donation.id, Donation.pledge_id)
        .outerjoin(Donor, Donor.id == Donation.donor_id)
        .where(
            Donation.organization_id == organization_id,
            or_(Donation.id.in_(gifts), Donation.pledge_id.in_(pledges)),
            or_(Donation.is_anonymous.is_(True), Donor.is_anonymous.is_(True)),
        )
    )
    found = rows.all()
    return (
        {str(gift) for gift, _ in found if str(gift) in gifts},
        {str(pledge) for _, pledge in found if str(pledge) in pledges},
    )


async def anonymous_donor_ids(
    db: AsyncSession, organization_id: str, donor_ids: Iterable[Any]
) -> set[str]:
    """The donors among these who asked to be anonymous."""
    wanted = {str(value) for value in donor_ids if value}
    if not wanted:
        return set()
    rows = await db.scalars(
        select(Donor.id).where(
            Donor.organization_id == organization_id,
            Donor.id.in_(wanted),
            Donor.is_anonymous.is_(True),
        )
    )
    return {str(value) for value in rows.all()}


async def present_pledges(
    db: AsyncSession,
    organization_id: str,
    pledges: Collection[Any],
    can_see_identity: bool,
) -> list[PledgeResponse]:
    """Pledges as this caller may see them.

    A pledge whose donor is anonymous, or that an anonymous gift pays toward,
    is told without its donor and notes to a view-only caller.
    """
    responses = [PledgeResponse.model_validate(pledge) for pledge in pledges]
    if can_see_identity:
        return responses
    _, linked = await anonymous_gift_links(
        db, organization_id, pledge_ids=[pledge.id for pledge in pledges]
    )
    donors = await anonymous_donor_ids(
        db, organization_id, [pledge.donor_id for pledge in pledges]
    )
    return [
        (
            response.model_copy(
                update={"donor_id": None, "notes": None, "donor_hidden": True}
            )
            if str(response.id) in linked or str(response.donor_id) in donors
            else response
        )
        for response in responses
    ]


def mask_zeffy_payer(payment: ZeffyPaymentResponse) -> ZeffyPaymentResponse:
    """A payment row without who paid: their name, the receipt made out to
    them, and the treasurer's note, which may name them."""
    masked: ZeffyPaymentResponse = payment.model_copy(
        update={
            "payer_name": None,
            "receipt_url": None,
            "payer_hidden": True,
            "handled_note": None,
        }
    )
    return masked


def present_donor(donor: Any, can_see_identity: bool) -> DonorResponse:
    response: DonorResponse = DonorResponse.model_validate(donor)
    if can_see_identity:
        return response
    update: dict[str, Any] = {field: None for field in DONOR_CONTACT_FIELDS}
    update["contact_hidden"] = True
    if response.is_anonymous:
        update.update({field: None for field in DONOR_IDENTITY_FIELDS})
        update["first_name"] = ANONYMOUS_FIRST_NAME
        update["last_name"] = ANONYMOUS_LAST_NAME
    masked: DonorResponse = response.model_copy(update=update)
    return masked
