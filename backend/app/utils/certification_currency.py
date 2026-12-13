"""Which certificate records are still a member's current card.

A renewal adds a new record and leaves the old one in place, so "every
completed record past its expiry" counts a card the member has already
replaced. Lists of expired or expiring certificates read only records no
later renewal has replaced, and only for members still on the roster.

Shared by the Expiring Certs list (``GET /training/expiring-certifications``)
and the admin hub's "already expired" row, so the count on the hub and the
list it links to agree (pitfall #29).
"""

from sqlalchemy import and_, exists, not_, or_, select
from sqlalchemy.orm import aliased
from sqlalchemy.sql.elements import ColumnElement

from app.models.training import TrainingRecord, TrainingStatus
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User


def not_renewed() -> ColumnElement[bool]:
    """True for a record no later completed record of the same card replaces.

    The same card is the same course when the record is linked to one, and
    otherwise the same course name among unlinked records. A replacement is a
    completed record of that card, for the same member, expiring later.
    """
    newer = aliased(TrainingRecord)
    same_card = or_(
        and_(
            TrainingRecord.course_id.isnot(None),
            newer.course_id == TrainingRecord.course_id,
        ),
        and_(
            TrainingRecord.course_id.is_(None),
            newer.course_id.is_(None),
            newer.course_name == TrainingRecord.course_name,
        ),
    )
    return not_(
        exists().where(
            newer.organization_id == TrainingRecord.organization_id,
            newer.user_id == TrainingRecord.user_id,
            newer.id != TrainingRecord.id,
            newer.status == TrainingStatus.COMPLETED,
            newer.expiration_date > TrainingRecord.expiration_date,
            same_card,
        )
    )


def held_by_current_member(organization_id: str) -> ColumnElement[bool]:
    """True for a record whose member is on the roster today (pitfall #32)."""
    return TrainingRecord.user_id.in_(
        select(User.id).where(
            User.organization_id == organization_id,
            User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            User.deleted_at.is_(None),
        )
    )
