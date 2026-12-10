"""Juvenile firesetter intervention: a department's referral cases.

Owner decisions of 2026-11-29. A case is minimal: when the child was referred
and by whom, the child's first name and age (never a surname or birth date),
a guardian's contact, the sessions held, where the child was referred on to,
and when and how the case closed. The records concern minors, so they sit
behind their own permission (``youth_firesetter.manage``), apart from CRR
activities, and their identifying details are cleared a department-set period
after the case closes (24 months by default; ``details_cleared_at`` marks it).

Where the child was referred on to and how the case ended are codes rather
than free text, so Outreach Impact can count them and nothing identifying is
written into them. Reporting is counts only.
"""

from datetime import date, datetime
from typing import List, Optional

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedInteger, EncryptedText
from app.core.utils import generate_uuid

#: Who referred the child. Ordered as the form offers them.
REFERRAL_SOURCES = (
    "parent_guardian",
    "school",
    "law_enforcement",
    "juvenile_court",
    "fire_investigation",
    "social_services",
    "healthcare",
    "self",
    "other",
)

#: Where the child was referred on to, if anywhere.
REFERRED_ON_TO = (
    "none",
    "mental_health",
    "social_services",
    "juvenile_justice",
    "other",
)

#: How a closed case ended.
CASE_OUTCOMES = (
    "completed",
    "declined",
    "unable_to_contact",
    "referred_on",
    "moved_away",
    "other",
)

CASE_STATUSES = ("open", "closed")

#: The identifying details the retention task clears.
IDENTIFYING_FIELDS = (
    "child_first_name",
    "child_age",
    "guardian_name",
    "guardian_phone",
    "guardian_email",
    "notes",
)


class YouthFiresetterCase(Base):
    """One child referred for juvenile firesetter intervention."""

    __tablename__ = "youth_firesetter_cases"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    # A calendar date in the department's own terms, not an instant.
    referred_on: Mapped[date] = mapped_column(Date, nullable=False)
    referral_source: Mapped[str] = mapped_column(String(30), nullable=False)

    child_first_name: Mapped[Optional[str]] = mapped_column(
        EncryptedText, nullable=True
    )
    # Encrypted with the name: an age beside a referral date and a guardian
    # narrows down who the child is. The 0-17 bound is checked by the schema
    # and the service, since the database cannot read ciphertext.
    child_age: Mapped[Optional[int]] = mapped_column(EncryptedInteger, nullable=True)
    guardian_name: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    guardian_phone: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    guardian_email: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)

    referred_on_to: Mapped[str] = mapped_column(
        String(30), nullable=False, server_default="none"
    )
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, server_default="open"
    )
    closed_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    outcome: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    details_cleared_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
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

    sessions: Mapped[List["YouthFiresetterSession"]] = relationship(
        "YouthFiresetterSession",
        cascade="all, delete-orphan",
        order_by="YouthFiresetterSession.held_on",
    )

    __table_args__ = (
        Index(
            "ix_youth_firesetter_cases_org_referred", "organization_id", "referred_on"
        ),
        Index("ix_youth_firesetter_cases_org_closed", "organization_id", "closed_on"),
    )


class YouthFiresetterSession(Base):
    """One education or intervention session held for a case."""

    __tablename__ = "youth_firesetter_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    case_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("youth_firesetter_cases.id", ondelete="CASCADE"),
        nullable=False,
    )
    held_on: Mapped[date] = mapped_column(Date, nullable=False)
    minutes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    delivered_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            "minutes IS NULL OR (minutes >= 0 AND minutes <= 1440)",
            name="ck_youth_firesetter_sessions_minutes",
        ),
        Index("ix_youth_firesetter_sessions_case", "case_id"),
        Index("ix_youth_firesetter_sessions_org_held", "organization_id", "held_on"),
    )
