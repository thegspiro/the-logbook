"""
Why a member is not cleared to staff.

One row per reason per member. A member is cleared when no row is in effect
and no leave of absence covers the day, so nothing stores "cleared" itself and
no second answer can go stale (app/services/staffing_clearance_service.py).

A leave of absence is never a row here: its own record already carries the
dates, and copying them would leave two to keep in step.
"""

import enum
from datetime import date, datetime
from typing import Optional

from sqlalchemy import Date, DateTime, Enum, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedText
from app.core.utils import generate_uuid


class HoldReason(str, enum.Enum):
    """Why a member may not staff. On leave is read from the leave record."""

    IN_TRAINING = "in_training"
    OUT_OF_COMPLIANCE = "out_of_compliance"
    OFFICER_DECISION = "officer_decision"


class HoldState(str, enum.Enum):
    """``WARNED`` and ``PROPOSED`` stop nothing: the member is still cleared
    until an officer confirms. ``DISMISSED`` stays open while the lapse lasts,
    so the daily run does not propose again what an officer turned down."""

    WARNED = "warned"
    PROPOSED = "proposed"
    IN_EFFECT = "in_effect"
    DISMISSED = "dismissed"
    ENDED = "ended"


#: ``cause`` of a hold placed by the department's rule for new members rather
#: than by an officer. It is left out of ``open_key``, so an officer cannot mark
#: the same member "still in training" a second time.
NEW_MEMBER_CAUSE = "new_member"

#: ``cause`` of the hold a member comes back from Retired with. It can end only
#: once they are in compliance (owner decision 2026-12-27).
RETURNED_CAUSE = "returned"


class StaffingHold(Base):
    """One reason a member is, was, or may be, not cleared to staff."""

    __tablename__ = "staffing_holds"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    reason: Mapped[HoldReason] = mapped_column(
        Enum(HoldReason, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    state: Mapped[HoldState] = mapped_column(
        Enum(HoldState, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    # What the hold is about when a reason can have several, such as which
    # certification lapsed. Empty for a reason that can only apply once. A
    # screening is a token and not its id: see ``screening_cause``.
    cause: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )
    # Set while the hold is open and NULL once it is closed. A unique key
    # ignores NULLs, so a member can have only one open hold per reason and
    # cause, and any number of past ones.
    open_key: Mapped[Optional[str]] = mapped_column(
        String(128), nullable=True, unique=True
    )
    # Encrypted at rest: an officer's explanation is often medical detail.
    note: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    end_note: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    # What lapsed, in words. Encrypted, and kept apart from the note, because
    # the name of a screening is not for everyone who may read the note.
    label: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)

    # The last day it was, or will be, good. NULL while nothing dates it.
    lapses_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # When the member was told, by an email that went out or by an officer in
    # person. NULL means not told, and then nothing is ever proposed.
    warned_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The last day before it can be proposed, as the member was told. Only
    # ever moved later: a date a member was given is kept.
    grace_ends_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # When the daily run found the lapse behind a hold in effect was fixed.
    fixed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When officers were emailed about the row as it stands now. Cleared on
    # each change they have to hear about.
    officers_told_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    effective_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    confirmed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    ended_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    ended_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        Index(
            "idx_staffing_holds_org_user_state", "organization_id", "user_id", "state"
        ),
    )

    @staticmethod
    def open_key_for(user_id: str, reason: HoldReason, cause: str = "") -> str:
        return f"{user_id}:{reason.value}:{cause}"
