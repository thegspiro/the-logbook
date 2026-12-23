"""Filling in a birthday a birth-month screening requirement needs.

Owner decision 2026-12-22: there is no fallback due date for someone without
one; the physicals coordinator adds it. Only a blank is filled, so
``medical_screening.manage`` never becomes a way to change a birthday already
on file.
"""

from datetime import date
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.membership_pipeline import ProspectiveMember
from app.models.user import User
from app.utils.org_timezone import resolve_org_today

#: Older than anyone living; catches a mistyped century.
_EARLIEST = date(1900, 1, 1)


async def add_birthday(
    db: AsyncSession,
    organization_id: str,
    born: date,
    *,
    user_id: Optional[str] = None,
    prospect_id: Optional[str] = None,
) -> None:
    """Set a missing birthday on one member or applicant.

    Raises ``LookupError`` when they are not in this department and
    ``ValueError`` for an impossible date or a birthday already on file.
    """
    if not _EARLIEST <= born < await resolve_org_today(db, organization_id):
        raise ValueError("Enter the date of birth, a date in the past.")
    person: User | ProspectiveMember | None
    # Locked so two people adding it at once cannot overwrite one another.
    if user_id:
        person = await db.scalar(
            select(User)
            .where(
                User.id == user_id,
                User.organization_id == organization_id,
                User.deleted_at.is_(None),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    else:
        person = await db.scalar(
            select(ProspectiveMember)
            .where(
                ProspectiveMember.id == prospect_id,
                ProspectiveMember.organization_id == organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    if person is None:
        raise LookupError("Member or applicant not found")
    if person.date_of_birth is not None:
        raise ValueError(
            "A date of birth is already on file. Someone who can edit profiles "
            "can correct it."
        )
    person.date_of_birth = born
    await db.flush()
