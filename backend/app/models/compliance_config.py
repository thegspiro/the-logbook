"""
Compliance Requirements Configuration Models

Defines the compliance configuration that determines what requirements
must be met for a member to be considered "compliant", including
thresholds, role-based profiles, and report scheduling.
"""

from datetime import date, datetime
from enum import Enum as PyEnum
from typing import TYPE_CHECKING, Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.encrypted_types import EncryptedJSON
from app.models.user import generate_uuid

if TYPE_CHECKING:
    from app.models.user import Organization


class ComplianceThresholdType(str, PyEnum):
    """How compliance percentage maps to status."""

    PERCENTAGE = "percentage"
    ALL_REQUIRED = "all_required"


class ReportFrequency(str, PyEnum):
    """Frequency for automated compliance reports."""

    MONTHLY = "monthly"
    QUARTERLY = "quarterly"
    YEARLY = "yearly"
    NONE = "none"


class LeaveMonthRule(str, PyEnum):
    """How a month that leave or a waiver only partly covers reduces a target.

    Every proration of a training, shift or call requirement reads this through
    ``training_waiver_service``, so the member's card, the compliance matrix
    and the shift report cannot disagree about what a month owes.
    """

    FULL_MONTH = "full_month"
    PROPORTIONAL = "proportional"
    HALF = "half"


class ReportStatus(str, PyEnum):
    """Status of a generated compliance report."""

    PENDING = "pending"
    GENERATING = "generating"
    COMPLETED = "completed"
    FAILED = "failed"


class ComplianceConfig(Base):
    """Organization-level compliance configuration.

    Defines thresholds, rules, and report scheduling for the
    compliance requirements system.
    """

    __tablename__ = "compliance_configs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )

    # -- Threshold settings --
    threshold_type: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default=ComplianceThresholdType.PERCENTAGE.value,
        server_default="percentage",
    )
    compliant_threshold: Mapped[float] = mapped_column(
        Float,
        nullable=False,
        default=100.0,
        comment="Min % of requirements met to be compliant",
        server_default="100.0",
    )
    at_risk_threshold: Mapped[float] = mapped_column(
        Float,
        nullable=False,
        default=75.0,
        comment="Min % to be at-risk (below = non-compliant)",
        server_default="75.0",
    )

    # -- Grace period --
    grace_period_days: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        comment="Days after deadline before marking non-compliant",
        server_default="0",
    )

    # -- Evaluation period boundary --
    include_current_month: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default="1",
        comment=(
            "When false, compliance calculations evaluate as of the last day "
            "of the previous month so the in-progress month does not yet "
            "count against members (e.g. departments that drill end-of-month)."
        ),
    )

    # Whether training dated in an excluded current month still counts
    # (owner decision 2026-12-14). Read only while a requirement excludes the
    # current month, by this config's include_current_month or its own
    # override: true counts it through today, false (the default) cuts every
    # type at the end of last month. Nothing dated after today counts either way.
    count_excluded_month: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default="0",
        comment=(
            "With the current month excluded, whether training dated in it "
            "still counts (true) or every type stops at last month-end (false)."
        ),
    )

    # -- Leave and waiver proration --
    leave_month_rule: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=LeaveMonthRule.FULL_MONTH.value,
        server_default="full_month",
        comment=(
            "How a partly-covered month reduces a target: full_month, "
            "proportional or half"
        ),
    )

    # -- Report scheduling --
    auto_report_frequency: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=ReportFrequency.NONE.value,
        server_default="none",
    )
    report_email_recipients: Mapped[Optional[list[str]]] = mapped_column(
        EncryptedJSON,
        nullable=True,
        comment="List of email addresses to receive reports",
    )
    report_day_of_month: Mapped[Optional[int]] = mapped_column(
        Integer,
        nullable=True,
        default=1,
        comment="Day of month to generate monthly/quarterly reports",
    )

    # -- Notification settings --
    notify_non_compliant_members: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    notify_days_before_deadline: Mapped[Optional[list[int]]] = mapped_column(
        JSON,
        nullable=True,
        default=lambda: [30, 14, 7],
        comment="Days before deadline to send reminders",
    )

    # -- Monthly training emails --
    # One canonical shape, settled on write by
    # ``monthly_training_settings.normalize_monthly_emails``. NULL means all
    # three emails are off.
    monthly_emails: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )

    # -- Metadata --
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Relationships
    organization: Mapped["Organization"] = relationship(
        "Organization", backref="compliance_config"
    )
    profiles: Mapped[list["ComplianceProfile"]] = relationship(
        "ComplianceProfile",
        back_populates="config",
        cascade="all, delete-orphan",
    )


class ComplianceProfile(Base):
    """Role/membership-type specific compliance profile.

    Allows different compliance rules for different member groups
    (e.g., active firefighters vs. administrative members).
    """

    __tablename__ = "compliance_profiles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    config_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("compliance_configs.id", ondelete="CASCADE"),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # -- Applicability --
    membership_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON,
        nullable=True,
        comment="Membership types this profile applies to",
    )
    role_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON,
        nullable=True,
        comment="Role IDs this profile applies to",
    )

    # -- Override thresholds (null = use org default) --
    compliant_threshold_override: Mapped[Optional[float]] = mapped_column(
        Float, nullable=True
    )
    at_risk_threshold_override: Mapped[Optional[float]] = mapped_column(
        Float, nullable=True
    )

    # -- Required training requirements --
    required_requirement_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON,
        nullable=True,
        comment="Training requirement IDs that MUST be met",
    )
    optional_requirement_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON,
        nullable=True,
        comment="Training requirement IDs that are tracked but optional",
    )

    # -- Admin hours requirements --
    admin_hours_requirements: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON,
        nullable=True,
        comment=(
            "List of {category_id, required_hours, frequency} objects. "
            "Defines yearly/quarterly admin hours targets per category."
        ),
    )

    # -- Event attendance count requirements --
    # "Attend 3 community outreach events a year" (owner decisions,
    # 2026-12-19). One canonical shape, settled on write by
    # ``app/utils/event_count_requirements.normalize_event_count_requirements``.
    # Progress is never stored: it is counted from check-ins.
    event_count_requirements: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON,
        nullable=True,
        comment=(
            "List of {id, name, event_types, custom_categories, "
            "required_count, period, period_start_month, period_start_day, "
            "proration, proration_percent} objects: events of those kinds a "
            "member must check in to per period."
        ),
    )

    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    priority: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        comment="Higher = evaluated first when member matches multiple",
        server_default="0",
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    config: Mapped["ComplianceConfig"] = relationship(
        "ComplianceConfig", back_populates="profiles"
    )


class ComplianceReport(Base):
    """Stored compliance reports (auto-generated or manual).

    Reports are generated, stored as JSON snapshots, and optionally
    emailed to configured recipients.
    """

    __tablename__ = "compliance_reports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # -- Report metadata --
    report_type: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        comment="monthly, annual, or yearly ('yearly' is an alias of 'annual')",
    )
    period_label: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        comment="e.g., 'March 2026' or '2025'",
    )
    period_year: Mapped[int] = mapped_column(Integer, nullable=False)
    period_month: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True, comment="1-12 for monthly"
    )

    # -- Status --
    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=ReportStatus.PENDING.value,
        server_default="pending",
    )

    # -- Report data (JSON snapshot) --
    report_data: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON,
        nullable=True,
        comment="Full report snapshot",
    )
    summary: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON,
        nullable=True,
        comment="Executive summary metrics",
    )

    # -- Distribution --
    emailed_to: Mapped[Optional[list[str]]] = mapped_column(
        EncryptedJSON,
        nullable=True,
        comment="Email addresses report was sent to",
    )
    emailed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # -- Generation metadata --
    generated_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        comment="User ID or null for auto-generated",
    )
    generated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    generation_duration_ms: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )

    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    __table_args__ = (
        # Reports are listed per organization for a given reporting period.
        Index(
            "idx_compliance_reports_org_period",
            "organization_id",
            "period_year",
            "period_month",
        ),
        Index("idx_compliance_reports_status", "status"),
    )


class MonthlyTrainingEmailSend(Base):
    """One monthly training email to one recipient for one period.

    The row is the idempotency key: the sender inserts and commits it before
    sending, so a second worker or a rerun finds it and sends nothing (at most
    once, pitfall #36). The officer report also writes a department-level row
    (``kind="officer_snapshot"``, ``recipient_key="org"``) whose ``summary``
    holds the ids out of compliance, for next month's "back in compliance".
    """

    __tablename__ = "monthly_training_email_sends"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    period: Mapped[str] = mapped_column(String(7), nullable=False)
    # The recipient's user id, or "org". Deliberately not a foreign key: a SET
    # NULL key would let a deleted member's rows escape the unique index (MySQL
    # admits many NULLs), and a CASCADE key would forget a send was made.
    recipient_key: Mapped[str] = mapped_column(String(36), nullable=False)
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default="claimed", server_default="claimed"
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    summary: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "kind",
            "period",
            "recipient_key",
            name="uq_monthly_training_email_send",
        ),
    )


class EventCountReminderSend(Base):
    """One quarterly reminder about one event count requirement to one member.

    The row is the idempotency key (pitfall #36): the sender inserts and
    commits it before sending, so a rerun or a second worker finds it and
    sends nothing. ``quarter_start`` is the first day of the requirement's
    quarter on the department's calendar.
    """

    __tablename__ = "event_count_reminder_sends"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The id inside ComplianceProfile.event_count_requirements, which is JSON
    # and so cannot be a foreign key.
    requirement_id: Mapped[str] = mapped_column(String(36), nullable=False)
    quarter_start: Mapped[date] = mapped_column(Date, nullable=False)
    # The member's user id. Not a foreign key, for the reason
    # MonthlyTrainingEmailSend.recipient_key gives.
    recipient_key: Mapped[str] = mapped_column(String(36), nullable=False)
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default="claimed", server_default="claimed"
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "requirement_id",
            "quarter_start",
            "recipient_key",
            name="uq_event_count_reminder_send",
        ),
    )
