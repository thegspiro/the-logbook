"""Member qualifications — what a member is trained and certified to do.

A qualification is not a rank. Rank is where a member sits in the chain of
command (Lieutenant, Captain, Chief); a qualification is what they are
certified to do (EMT, Paramedic, Driver/Operator, Firefighter I/II). The two
are independent, and a single ``User.rank`` string could express only one of
them — so a *Captain who is also a Paramedic*, an entirely ordinary member of a
volunteer department, had no way to be recorded as both.

The distinction is not ours; the standards already draw it. Firefighter I and
II are NFPA 1001 certification levels, apparatus operator is NFPA 1002, and the
officer ladder is NFPA 1021. EMT and Paramedic are EMS credentials on a
separate track again.

Qualifications expire and ranks do not, which is the other half of why they
cannot share a column. A member holds Captain until the department changes it;
they hold EMT until a date, after which they do not. ``expires_on`` is what
makes that expressible, and shift eligibility reads it *as of the shift date*
rather than as of today — the same rule EVOC certifications already use for
drivers, and for the same reason: a certification that is current now but
lapses before the shift qualifies nobody to work it.
"""

from datetime import date, datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import expression, func

from app.core.database import Base
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.user import User


class MemberQualification(Base):
    """One qualification held by one member.

    Rows are per organization as well as per user: the same person can only be
    a member of one department here, but scoping the row means every read is
    org-filterable without a join back through ``users`` (CLAUDE.md pitfall
    #14).
    """

    __tablename__ = "member_qualifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # A code from QUALIFICATIONS in app/services/qualification_service.py, or
    # the code of one of the department's own (``OrganizationQualification``).
    # Stored as a string rather than an enum so the second kind needs no
    # schema change — the same shape the rank list already has.
    qualification_code: Mapped[str] = mapped_column(String(50), nullable=False)

    granted_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # NULL means it does not expire. A qualification with no expiry is
    # ordinary — Firefighter I does not lapse in most states — so NULL has to
    # mean "current forever" rather than "unknown", and every reader treats it
    # that way.
    expires_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True, index=True)

    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # The window completed training supports, kept beside the one above on a
    # card an officer entered by hand (owner decision, 2026-12-11). The member
    # is qualified while either is in force. Kept apart so that voiding the
    # training takes back training's dates and leaves the officer's as they
    # verified them; written over the officer's dates, the two could not be
    # told apart afterwards. A card that came from training alone does not use
    # these: its dates are ``granted_on`` and ``expires_on``. The flag is
    # needed because NULL dates mean "unbounded", not "absent".
    training_supported: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=expression.false()
    )
    training_granted_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    training_expires_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # An officer's decision that a card completed training earned does not
    # count (owner decision, 2026-12-12). The card stays, so the decision has
    # somewhere to live: training goes on keeping its dates current, but no
    # reader counts it, and only an officer brings it back -- a later
    # completion does not. Deleting the card instead let the next save of any
    # of the member's records on the course hand it straight back.
    # ``withdrawn_by`` is a user id without a foreign key: the name is looked
    # up for display, and the audit log is the lasting record of who.
    withdrawn_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    withdrawn_by: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    withdrawn_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    user: Mapped["User"] = relationship("User", backref="qualifications")

    __table_args__ = (
        # One row per member per qualification. Renewing an EMT card updates
        # the expiry on the row that is there rather than stacking a second
        # one, so "does this member hold X" never has to pick between rows.
        UniqueConstraint(
            "user_id", "qualification_code", name="uq_member_qualification"
        ),
        Index("ix_member_qual_org_code", "organization_id", "qualification_code"),
    )

    def __repr__(self) -> str:
        return (
            f"<MemberQualification(user_id={self.user_id}, "
            f"code={self.qualification_code}, expires_on={self.expires_on})>"
        )


class OrganizationQualification(Base):
    """A qualification a department defined for itself.

    The built-in vocabulary (``QUALIFICATIONS``) covers what every department
    certifies. This is the rest: the rescue swimmer, the tiller operator, the
    hazmat technician -- a speciality one department trains for and staffs a
    seat of its own with.

    It names nothing about seats. Which seats it clears is said where every
    custom seat's certifications are said, in the department's Position Names
    (``scheduling_module_configs.custom_positions``), and only a seat the
    department created can list it (owner decision, 2026-12-11) -- so defining
    one can never become a second route into the driver's or officer's seat.

    ``code`` is what ``member_qualifications.qualification_code`` and a seat's
    ``qualifications`` list store. It is derived from the name once, carries
    the ``dept_`` prefix no built-in code has, and never changes afterwards:
    renaming the qualification changes ``label`` only, so no holder and no
    seat has to be rewritten.
    """

    __tablename__ = "organization_qualifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    # The name as two names are compared: spacing collapsed, case folded.
    # Stored so the database itself refuses a second one -- two renames at the
    # same instant each read the other's old name and both pass a check made
    # in code. Wider than ``label`` because folding can lengthen a name.
    # Compared byte for byte. Under the database's default collation "Côte
    # Rescue" and "Cote Rescue" are one name to the index and two to the code,
    # and the second is refused with nothing true to tell the officer.
    name_key: Mapped[str] = mapped_column(
        String(200, collation="utf8mb4_bin"), nullable=False
    )
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    __table_args__ = (
        UniqueConstraint("organization_id", "code", name="uq_org_qualification_code"),
        UniqueConstraint(
            "organization_id", "name_key", name="uq_org_qualification_name"
        ),
    )

    def __repr__(self) -> str:
        return (
            f"<OrganizationQualification(organization_id={self.organization_id}, "
            f"code={self.code})>"
        )
