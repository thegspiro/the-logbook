"""
External Shift Hours

Shift hours a member worked outside the department's own schedule — most
often riding a neighbouring jurisdiction's apparatus under mutual aid or a
staffing agreement. There is no ``Shift`` row to attach the time to, so it
cannot live in ``shift_attendance``, whose every reader joins through
``shifts`` for the organization and the date.

An entry counts from the moment it is logged, unless the department has
switched on ``external_shifts_require_approval`` in Scheduling Settings: then
it is logged ``pending`` and counts only once an officer approves it. An
officer who finds one wrong rejects it, which removes it from every total
without deleting the member's record of what they claimed.

The agency and apparatus come from a list officers maintain
(``external_agencies`` / ``external_apparatus``) rather than free text, so
leadership can count which outside units members help staff without
"Engine 42", "E-42" and "eng 42" reading as three different trucks.
"""

from datetime import date, datetime
from enum import Enum
from typing import Optional

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.utils import generate_uuid


class ExternalShiftHoursStatus(str, Enum):
    # Awaiting an officer, when the department requires approval. Never
    # counted: every reader counts ``COUNTED`` alone, which is the one rule.
    PENDING = "pending"
    COUNTED = "counted"
    REJECTED = "rejected"


# The same ceiling the officer's manual shift report accepts. One entry is
# one shift; a longer stretch is logged as the shifts it actually was.
MAX_EXTERNAL_SHIFT_MINUTES = 48 * 60


class ExternalAgency(Base):
    """A department members may staff apparatus for."""

    __tablename__ = "external_agencies"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    # A shift a member logs on this agency's units is evaluated like one of
    # the department's own: a member in a program with an evaluation form gets
    # one per shift. Off by default, so a mutual-aid neighbour asks for nothing.
    evaluate_shifts: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id", "name", name="uq_external_agencies_org_name"
        ),
    )


class ExternalApparatus(Base):
    """One unit belonging to an :class:`ExternalAgency`."""

    __tablename__ = "external_apparatus"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    agency_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("external_agencies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    apparatus_type: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        UniqueConstraint("agency_id", "name", name="uq_external_apparatus_agency_name"),
        Index("ix_external_apparatus_org", "organization_id"),
    )


class ExternalShiftHours(Base):
    __tablename__ = "external_shift_hours"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )

    shift_date: Mapped[date] = mapped_column(Date, nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    # When the member gave the shift's start and end, both are kept and the
    # date and duration above are derived from them: ``shift_date`` is the
    # start's calendar date in the department's timezone. Null on entries
    # logged as a date and an hours figure, which is how every entry before
    # these columns existed was written, and on an entry whose date or hours
    # were later corrected without times — the pair would no longer describe it.
    start_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    end_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Required on every write; nullable only so removing a unit from the
    # list cannot take the shifts logged on it with it. The two name columns
    # are a snapshot taken at the write, which is what keeps such an entry
    # readable afterwards.
    external_apparatus_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("external_apparatus.id", ondelete="SET NULL"),
        nullable=True,
    )
    agency_name: Mapped[str] = mapped_column(String(255), nullable=False)
    apparatus_name: Mapped[str] = mapped_column(String(100), nullable=False)
    role: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    # Calls the member ran on the outside unit. Only a historical import sets
    # it: the outside agency keeps the call record itself, so it is a member
    # credit and never feeds the department's call volume.
    call_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=ExternalShiftHoursStatus.COUNTED.value,
        server_default=ExternalShiftHoursStatus.COUNTED.value,
    )
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Somebody other than the member stands behind the date, times and unit: an
    # import wrote them, or another person reviewed them. Cleared when the
    # member changes one. Hours can count without it; checking the member in at
    # an event cannot rest on them (``imported_signup_service``).
    vouched_for: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Chosen by the member's device for one entry and repeated on every
    # resend, so a retry returns the first entry while two real shifts on one
    # unit and day still both log (SCH2-41). NULL when the client sent none.
    client_request_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        Index(
            "ix_external_shift_hours_org_user_date",
            "organization_id",
            "user_id",
            "shift_date",
        ),
        Index("ix_external_shift_hours_org_date", "organization_id", "shift_date"),
        Index("ix_external_shift_hours_apparatus", "external_apparatus_id"),
        UniqueConstraint(
            "user_id",
            "client_request_id",
            name="uq_external_shift_hours_client_request",
        ),
        CheckConstraint(
            "status IN ('pending', 'counted', 'rejected')",
            name="ck_external_shift_hours_status",
        ),
        CheckConstraint(
            f"duration_minutes > 0 AND duration_minutes <= {MAX_EXTERNAL_SHIFT_MINUTES}",
            name="ck_external_shift_hours_duration",
        ),
    )

    def __repr__(self):
        return (
            f"<ExternalShiftHours(user_id={self.user_id}, "
            f"shift_date={self.shift_date}, minutes={self.duration_minutes})>"
        )
