"""
Member Rank Terms

A dated history of the operational rank each member has held. ``users.rank``
says only what the rank is now, and a Chief is somebody whose rank is Chief:
without this nobody could say when one Chief gave way to the next.

It works as ``member_position_terms`` does for offices and committees, and for
the same reason: the paths that set a rank are many, so a session hook watches
every flush instead of each of them having to remember. After a flush that
set ``User.rank``, the member's open term is made to agree with it in the same
transaction. The one path that writes the column with a Core statement renames
a rank's code, which is not a change of rank; it renames the terms with it.

A term that was already running when the record began has no ``started_at``:
nothing on file says when that rank was given.
"""

from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import (
    CheckConstraint,
    Computed,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    event,
    insert,
    inspect,
    select,
    update,
)
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.core.database import Base
from app.core.utils import generate_uuid
from app.models.operational_rank import OperationalRank
from app.models.user import User

# Shared with the migration's own copy by a test, so the two cannot drift.
OPEN_MARKER_EXPRESSION = "CASE WHEN ended_at IS NULL THEN 1 ELSE NULL END"


class MemberRankTerm(Base):
    """One stretch of time during which ``user_id`` held ``rank_code``.

    At most one open term per member, enforced by ``open_marker``: 1 while the
    term is open and NULL once it is closed, and MySQL treats NULLs in a unique
    key as distinct. ``rank_name`` is copied so a rank deleted later leaves its
    terms readable. ``user_id`` is CASCADE, as for position terms: the history
    is the member's.
    """

    __tablename__ = "member_rank_terms"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    rank_code: Mapped[str] = mapped_column(String(100), nullable=False)
    rank_name: Mapped[str] = mapped_column(String(200), nullable=False)
    started_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    ended_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    open_marker: Mapped[Optional[int]] = mapped_column(
        Integer, Computed(OPEN_MARKER_EXPRESSION, persisted=True)
    )

    __table_args__ = (
        UniqueConstraint("user_id", "open_marker", name="uq_member_rank_terms_open"),
        CheckConstraint(
            "ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at",
            name="date_order",
        ),
        Index("ix_member_rank_terms_org_user", "organization_id", "user_id"),
    )


def rank_label(rank_code: str) -> str:
    """A rank's name where the department's own list has none for it."""
    return rank_code.replace("_", " ").strip().title()


def _reconcile(conn: Connection, user_id: str, now: datetime) -> None:
    """Make the member's open term agree with ``users.rank``."""
    terms = MemberRankTerm
    member = conn.execute(
        select(User.organization_id, User.rank).where(User.id == user_id)
    ).first()
    if member is None:
        return
    rank = (member.rank or "").strip() or None
    current = conn.execute(
        select(terms.id, terms.rank_code).where(
            terms.user_id == user_id, terms.ended_at.is_(None)
        )
    ).first()
    if current is not None:
        # A code respelled in another case is the same rank.
        if rank is not None and current.rank_code.lower() == rank.lower():
            return
        conn.execute(update(terms).where(terms.id == current.id).values(ended_at=now))
    if rank is None:
        return
    name = conn.execute(
        select(OperationalRank.display_name).where(
            OperationalRank.organization_id == member.organization_id,
            OperationalRank.rank_code == rank,
        )
    ).scalar()
    conn.execute(
        insert(terms).values(
            id=generate_uuid(),
            organization_id=member.organization_id,
            user_id=user_id,
            rank_code=rank,
            rank_name=name or rank_label(rank),
            started_at=now,
        )
    )


@event.listens_for(Session, "after_flush")
def _record_rank_terms(session: Session, flush_context: Any) -> None:
    """Open or close a term for every member whose rank the flush set."""
    changed = sorted(
        str(obj.id)
        for obj in {*session.new, *session.dirty}
        if isinstance(obj, User)
        and obj not in session.deleted
        and inspect(obj).attrs.rank.history.has_changes()
    )
    now = datetime.now(timezone.utc)
    for user_id in changed:
        _reconcile(session.connection(), user_id, now)
