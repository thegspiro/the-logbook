"""
Medical Screening Database Models

SQLAlchemy models for tracking medical screenings, physical exams,
and compliance requirements for both active members and prospective members.
Designed for reuse across the application (annual member requirements,
pipeline stages, etc.).
"""

import enum
from datetime import date, datetime, time
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import (
    EncryptedEnum,
    EncryptedJSON,
    EncryptedReference,
    EncryptedText,
    keep_email_fingerprint,
)
from app.core.security import canonical_name
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.membership_pipeline import ProspectiveMember
    from app.models.user import User

# --- Enums ---


class ScreeningType(str, enum.Enum):
    """Type of medical screening or exam."""

    PHYSICAL_EXAM = "physical_exam"
    MEDICAL_CLEARANCE = "medical_clearance"
    DRUG_SCREENING = "drug_screening"
    VISION_HEARING = "vision_hearing"
    FITNESS_ASSESSMENT = "fitness_assessment"
    PSYCHOLOGICAL = "psychological"


class ScreeningStatus(str, enum.Enum):
    """Status of an individual screening record."""

    SCHEDULED = "scheduled"
    COMPLETED = "completed"
    PASSED = "passed"
    FAILED = "failed"
    PENDING_REVIEW = "pending_review"
    WAIVED = "waived"
    EXPIRED = "expired"


class ScreeningDueBasis(str, enum.Enum):
    """How a requirement's next due date is worked out (owner, 2026-12-22)."""

    AFTER_VISIT = "after_visit"
    CALENDAR = "calendar"
    BIRTH_MONTH = "birth_month"


class ScreeningBillingCadence(str, enum.Enum):
    """How often the clinic bills the department for a requirement's visits.

    Owner decision 2026-12-16: a department pays per visit, monthly or
    quarterly, and the cost forecast places each payment by it.
    """

    PER_VISIT = "per_visit"
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"


class ScreeningChargePayer(str, enum.Enum):
    """Who pays the clinic for a visit.

    Owner decision 2026-12-16: the department usually pays the clinic, but a
    member may pay and be reimbursed. The department bears the cost either way.
    """

    DEPARTMENT = "department"
    MEMBER = "member"


class ScreeningInvoiceStatus(str, enum.Enum):
    """Where a clinic's invoice stands: still being matched, or paid."""

    OPEN = "open"
    PAID = "paid"


# --- Models ---


class ScreeningRequirement(Base):
    """
    Organization-level definition of a required screening.

    Defines what screenings are required, how often, and for which roles.
    For example: 'Annual Physical Exam' required every 12 months for
    all firefighters and EMTs.
    """

    __tablename__ = "screening_requirements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    screening_type: Mapped[ScreeningType] = mapped_column(
        Enum(
            ScreeningType,
            name="screening_type_enum",
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
    )
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    frequency_months: Mapped[Optional[int]] = mapped_column(
        Integer,
        nullable=True,
        comment="Recurrence in months (e.g. 12 for annual). NULL = one-time.",
    )
    # See app/services/screening_due_rule.py. Under ``calendar``, ``due_month``
    # is set and ``due_day`` is the day, or NULL for the month's last day;
    # otherwise both are NULL.
    due_basis: Mapped[ScreeningDueBasis] = mapped_column(
        Enum(
            ScreeningDueBasis,
            name="screening_due_basis_enum",
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ScreeningDueBasis.AFTER_VISIT,
        server_default=ScreeningDueBasis.AFTER_VISIT.value,
    )
    due_month: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    due_day: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    applies_to_roles: Mapped[Optional[list[str]]] = mapped_column(
        JSON,
        nullable=True,
        comment="JSON list of role names this requirement applies to.",
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )
    grace_period_days: Mapped[int] = mapped_column(
        Integer,
        default=30,
        nullable=False,
        comment="Days past due before flagging non-compliant.",
        server_default="30",
    )
    # Owner decision 2026-12-30: some jurisdictions void a physical so many
    # months after the last one that ended in clearance, whatever is under way
    # since. NULL: the department has no such limit.
    hard_limit_months: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Owner decision 2026-12-14: only requirements a department marks as
    # required for duty decide whether a member is cleared for duty. Others
    # are still tracked and reminded, but never gate a seat.
    required_for_duty: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    # Where the requirement comes from, as the department words it, e.g.
    # "NFPA 1582" or a state code section. Display only.
    standard_reference: Mapped[Optional[str]] = mapped_column(
        String(120), nullable=True
    )
    # The library component this requirement was adopted from, so adopting the
    # same standard twice does not create it twice. NULL for one a department
    # wrote itself; MySQL lets any number of NULLs share the unique key.
    standard_component_key: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True
    )
    # What one visit for this requirement costs the department, for a member
    # none of ``position_costs`` applies to. NULL: not priced. A price belongs
    # to the requirement and never to a member's record, so it carries no
    # health information and is stored in the clear (owner decision
    # 2026-12-16: finance learns only that a screening cost something).
    standard_cost: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2), nullable=True
    )
    # Prices for members who hold particular positions (owner decision
    # 2026-12-17), by position name or slug as ``applies_to_roles`` is.
    # Canonical shape ``[{"position": str, "cost": "125.00"}]``, settled by
    # the schema on every write (pitfall #20); read through
    # ``app/services/screening_costs.py``, which charges a member holding
    # several listed positions the highest of their prices.
    position_costs: Mapped[Optional[list[dict[str, str]]]] = mapped_column(
        JSON, nullable=True
    )
    billing_cadence: Mapped[ScreeningBillingCadence] = mapped_column(
        Enum(
            ScreeningBillingCadence,
            name="screening_billing_cadence_enum",
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ScreeningBillingCadence.PER_VISIT,
        server_default=ScreeningBillingCadence.PER_VISIT.value,
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # No relationship to ScreeningRecord: the record's requirement_id is
    # ciphertext since MS-18 (owner decision 2026-11-06), so there is no
    # foreign key to join on. A record is a member's medical history and must
    # outlive the requirement it was filed against; deleting a requirement
    # clears its records' links in MedicalScreeningService.delete_requirement,
    # which is what the old ON DELETE SET NULL did.

    __table_args__ = (
        Index("idx_screening_req_org_type", "organization_id", "screening_type"),
        UniqueConstraint(
            "organization_id",
            "standard_component_key",
            name="uq_screening_req_org_component",
        ),
    )


class ScreeningRecord(Base):
    """
    Individual screening instance for a user or prospective member.

    Created for either a user_id (active member) or a prospect_id (prospective
    member in the pipeline), never both. The one exception is set by the
    transfer to membership: it adds the new member's user_id to the
    prospect's records and keeps prospect_id, so both ids mark a record
    carried across (W71b-2, migration beedcad5b36a).
    """

    __tablename__ = "screening_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    # MS-18 (owner decision 2026-11-06): the link is ciphertext. A plain id
    # leads straight to a requirement whose name says what the screening was,
    # which would undo encrypting screening_type below. No foreign key: the
    # database cannot match ciphertext, so the link is checked in-org when it
    # is written and cleared in code when its requirement is deleted.
    requirement_id: Mapped[Optional[str]] = mapped_column(
        EncryptedReference,
        nullable=True,
    )
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        comment="For active members. NULL if this is for a prospect.",
    )
    prospect_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("prospective_members.id", ondelete="CASCADE"),
        nullable=True,
        comment="For prospective members. NULL if this is for an active member.",
    )
    # MS-18 (owner decision 2026-11-06): which screening a member had is PHI
    # on its own — "this member — psychological evaluation" — so the type is
    # ciphertext like the status below, and is matched in Python after
    # decryption. The requirement's own type stays plaintext: it describes
    # the department's policy, not a person.
    screening_type: Mapped[ScreeningType] = mapped_column(
        EncryptedEnum(ScreeningType),
        nullable=False,
    )
    # MS-18: the outcome is PHI too — "failed" beside a member's name and a
    # psychological evaluation says what the encrypted notes would. Stored as
    # ciphertext, so the database cannot filter or sort on it: readers load
    # rows and compare the decrypted value in Python, and the column refuses
    # a SQL comparison outright. No server default: a database default would
    # be plaintext. The ORM default always supplies a value.
    status: Mapped[ScreeningStatus] = mapped_column(
        EncryptedEnum(ScreeningStatus),
        nullable=False,
        default=ScreeningStatus.SCHEDULED,
    )
    scheduled_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # The appointment's time of day, as the department's clock reads it — a
    # wall-clock time in its scheduling timezone, not UTC — when one is known.
    # Only meaningful with scheduled_date; plaintext like the date (2026-12-05).
    scheduled_time: Mapped[Optional[time]] = mapped_column(Time, nullable=True)
    completed_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    expiration_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # PHI (MS-1): provider identity, free-text summaries, structured results and
    # reviewer notes are protected health information — stored encrypted at rest
    # via the transparent EncryptedText/EncryptedJSON column types. Legacy
    # plaintext rows continue to read cleanly during the migration window.
    provider_name: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    result_summary: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    result_data: Mapped[Optional[dict[str, Any]]] = mapped_column(
        EncryptedJSON,
        nullable=True,
        comment="Structured results (scores, measurements, etc.). Encrypted at rest (MS-1).",
    )
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # MS-7 (owner decision 2026-10-05): a medical_screening.manage holder may
    # record their own screening — in a small department they are often the
    # only person who can — but the result is marked rather than trusted
    # silently. True when the record's status was last set by the member it is
    # about: on create, or by an update that supplies a status. Compliance
    # still counts it; the compliance views show it as self-recorded.
    self_recorded: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default="0",
        comment="Status last set by the record's own subject (MS-7).",
    )
    # Owner decision 2026-12-22: the first annual after an applicant's entry
    # screening may fall more than 13 months later only when the Chief allows
    # it. Set on the entry screening's record; the person who allowed it may
    # since have left, so the time is what says it was allowed.
    long_gap_approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    long_gap_approved_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    # What the member still has to provide before the doctor can answer, in
    # words written for the member, who can read them (2026-12-30). Open only
    # while the record waits on the doctor or says failed: see
    # MedicalScreeningService.follow_up_open. ``follow_up_due`` moves nobody's
    # clearance; it only times the reminders.
    follow_up_needed: Mapped[Optional[str]] = mapped_column(
        EncryptedText, nullable=True
    )
    follow_up_due: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    user: Mapped[Optional["User"]] = relationship("User", foreign_keys=[user_id])
    prospect: Mapped[Optional["ProspectiveMember"]] = relationship(
        "ProspectiveMember", foreign_keys=[prospect_id]
    )
    reviewer: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[reviewed_by]
    )

    if TYPE_CHECKING:
        # Not columns. MedicalScreeningService stamps display names on loaded records
        # for the list response. Declared only for the type checker: an annotation
        # SQLAlchemy sees would have to be mapped.
        user_name: Optional[str]
        prospect_name: Optional[str]
        reviewer_name: Optional[str]
        requirement_name: Optional[str]

    __table_args__ = (
        Index("idx_screening_rec_user", "user_id"),
        Index("idx_screening_rec_prospect", "prospect_id"),
        Index(
            "idx_screening_rec_expiration",
            "organization_id",
            "expiration_date",
        ),
    )


class ScreeningReminderSend(Base):
    """One expiry reminder sent for one screening, at one tier (W71b-4).

    The unique key ``(screening_record_id, tier_days, due_date)`` is what makes
    a second daily run, or two runs at once, a no-op (pitfall #36): the run
    inserts this row before it sends, and a duplicate insert means another run
    already has that reminder. ``due_date`` is part of the key so an officer
    who corrects the record's expiration date re-arms the reminders for the
    new date rather than leaving them spent on the old one.

    Holds no PHI beyond what ``screening_records`` already keeps in plaintext:
    the record id and the due date.
    """

    __tablename__ = "screening_reminder_sends"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    screening_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("screening_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    tier_days: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        comment="The reminder tier: days before the due date (90, 60, 30 or 7).",
    )
    due_date: Mapped[date] = mapped_column(
        Date,
        nullable=False,
        comment="The due date this reminder was about.",
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "screening_record_id",
            "tier_days",
            "due_date",
            name="uq_screening_reminder_send",
        ),
        Index("idx_screening_reminder_org", "organization_id"),
    )


class ScreeningAwaitingReminderSend(Base):
    """One reminder about an unfinished visit, sent to one person.

    The unique key ``(screening_record_id, recipient_id, topic, waited_days)``
    is what makes a second run send nothing (pitfall #36). ``topic`` says what
    the reminder was about, with the date it counts to where there is one, so
    moving that date sends the reminders again:

    * ``waiting`` -- no answer from the doctor yet; ``waited_days`` is the tier
      reached (30, 60, ...), so a visit still waiting is raised again.
    * ``limit:<date>`` -- clearance ends at the hard limit; ``waited_days`` is
      the days before it.
    * ``follow_up:<date>`` -- the member still owes something; ``waited_days``
      is the days before it is due, 0 once it is.

    Holds no PHI: a record id, a recipient, a topic and a number of days.
    """

    __tablename__ = "screening_awaiting_reminder_sends"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    screening_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("screening_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    recipient_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    topic: Mapped[str] = mapped_column(
        String(32), nullable=False, default="waiting", server_default="waiting"
    )
    waited_days: Mapped[int] = mapped_column(Integer, nullable=False)
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "screening_record_id",
            "recipient_id",
            "topic",
            "waited_days",
            name="uq_screening_awaiting_reminder_topic",
        ),
        Index("idx_screening_awaiting_reminder_org", "organization_id"),
    )


class MedicalClearanceDigestSend(Base):
    """One daily clearance digest sent to one recipient (owner decision 2026-12-14).

    The unique key ``(organization_id, recipient_id, digest_date)`` is what
    makes a second run on the same day, or two runs at once, send nothing more
    (pitfall #36). ``digest_date`` is the department's own date, so the key
    turns over at the department's midnight rather than UTC's.

    Holds no PHI: which officer was emailed on which day, not who was listed.
    """

    __tablename__ = "medical_clearance_digest_sends"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    recipient_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    digest_date: Mapped[date] = mapped_column(
        Date,
        nullable=False,
        comment="The department's date the digest was sent for.",
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "recipient_id",
            "digest_date",
            name="uq_medical_clearance_digest_send",
        ),
    )


class ScreeningScheduleNotice(Base):
    """One "your screening is scheduled" email sent for one appointment.

    The unique key ``(screening_record_id, scheduled_date, scheduled_time_key)``
    is what makes a retried save, or two saves racing, send the confirmation
    once (pitfall #36). The date and time are in the key so a rescheduled
    appointment — a new day or a new hour — gets a confirmation of its own.

    Holds no PHI beyond what ``screening_records`` already keeps in plaintext:
    the record id and the appointment's date and time.
    """

    __tablename__ = "screening_schedule_notices"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    screening_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("screening_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    scheduled_date: Mapped[date] = mapped_column(
        Date,
        nullable=False,
        comment="The appointment date the confirmation was about.",
    )
    # "HH:MM", or "" for an appointment with no time. A string with an empty
    # value rather than a nullable TIME: MySQL treats NULLs as distinct in a
    # unique key, so a NULL here would let a date-only appointment be claimed
    # twice. Every row written before times existed is "".
    scheduled_time_key: Mapped[str] = mapped_column(
        String(5),
        nullable=False,
        default="",
        server_default="",
        comment="The appointment time the confirmation was about, HH:MM or empty.",
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "screening_record_id",
            "scheduled_date",
            "scheduled_time_key",
            name="uq_screening_schedule_notice_at",
        ),
        Index("idx_screening_schedule_notice_org", "organization_id"),
    )


class ScreeningAppointmentReminderSend(Base):
    """One day-before reminder sent for one record and appointment date.

    The unique key ``(screening_record_id, scheduled_date)`` is what makes a
    second daily run, or two runs at once, send it once (pitfall #36). The
    date is in the key so a rescheduled appointment is reminded again.

    Holds no PHI beyond what ``screening_records`` already keeps in plaintext:
    the record id and the scheduled date.
    """

    __tablename__ = "screening_appointment_reminder_sends"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    screening_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("screening_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    scheduled_date: Mapped[date] = mapped_column(
        Date,
        nullable=False,
        comment="The appointment date the reminder was about.",
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "screening_record_id",
            "scheduled_date",
            name="uq_screening_appointment_reminder",
        ),
        Index("idx_screening_appointment_reminder_org", "organization_id"),
    )


class ScreeningCharge(Base):
    """What one screening visit cost, recorded once the visit has taken place.

    Owner decisions of 2026-12-16 to 2026-12-18: finance learns that a visit
    happened, when, and what it cost -- never what kind of screening it was
    or how it came out. So this row carries no type, status, result or
    requirement: the record's own link to its requirement is ciphertext
    (MS-18), and a plaintext copy here would undo that.

    One charge per visit, by the unique ``screening_record_id``: a visit
    rescheduled because a device failed is the same visit carried on, not a
    second one (owner, 2026-12-18). ``standard_cost`` and ``billing_cadence`` are the price and billing
    terms when the visit was recorded, kept so that next year's price change does not
    rewrite what last year's visit cost. ``cost_override`` is the screening
    officer's figure for this one visit, and wins when set.
    """

    __tablename__ = "screening_charges"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    screening_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("screening_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    visit_date: Mapped[date] = mapped_column(Date, nullable=False)
    standard_cost: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2), nullable=True
    )
    cost_override: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2), nullable=True
    )
    # How the clinic bills this visit, as its requirement said when the visit
    # was recorded: deleting the requirement clears the record's link, and
    # the visit is still billed on the terms it was seen under.
    billing_cadence: Mapped[ScreeningBillingCadence] = mapped_column(
        Enum(
            ScreeningBillingCadence,
            name="screening_charge_billing_cadence_enum",
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ScreeningBillingCadence.PER_VISIT,
        server_default=ScreeningBillingCadence.PER_VISIT.value,
    )
    paid_by: Mapped[ScreeningChargePayer] = mapped_column(
        Enum(
            ScreeningChargePayer,
            name="screening_charge_payer_enum",
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ScreeningChargePayer.DEPARTMENT,
        server_default=ScreeningChargePayer.DEPARTMENT.value,
    )
    override_set_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    override_set_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The clinic invoice this visit is billed on. One column rather than a
    # link table, so a visit is on one invoice at most by construction.
    invoice_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("screening_invoices.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    @property
    def cost(self) -> Optional[Decimal]:
        """What the visit cost: the override when set, else the price."""
        return (
            self.cost_override
            if self.cost_override is not None
            else (self.standard_cost)
        )

    __table_args__ = (
        UniqueConstraint("screening_record_id", name="uq_screening_charge_record"),
        Index("idx_screening_charge_org_visit", "organization_id", "visit_date"),
    )


class ScreeningInvoice(Base):
    """A clinic's bill for screening visits, and the visits it covers.

    Owner decision 2026-12-18: the treasurer or the physicals coordinator
    records the invoice and marks which visits it covers. Finance may see each
    visit's member, date and cost, never what kind of screening it was: the
    visits are reached through :class:`ScreeningCharge`, which carries none.

    ``amount`` is what the clinic billed. It is kept apart from the sum of
    the matched visits so that a disagreement between the two shows rather
    than being overwritten. A paid invoice's visits are frozen: their cost,
    payer and date no longer change, and their totals are kept on the invoice
    itself (``settled_*``) in case a visit's record is later removed.
    """

    __tablename__ = "screening_invoices"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Encrypted: the invoice links visits to members, so the clinic beside
    # them says who saw each member, as provider_name does on the record.
    # vendor_name_hash (a keyed fingerprint of canonical_name: accents, case
    # and spacing aside) is what
    # the duplicate check and its unique key compare.
    vendor_name: Mapped[str] = mapped_column(EncryptedText, nullable=False)
    vendor_name_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    invoice_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    invoice_date: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    status: Mapped[ScreeningInvoiceStatus] = mapped_column(
        Enum(
            ScreeningInvoiceStatus,
            name="screening_invoice_status_enum",
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ScreeningInvoiceStatus.OPEN,
        server_default=ScreeningInvoiceStatus.OPEN.value,
    )
    paid_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # What the visits came to when the invoice was marked paid. A visit's
    # charge goes when its record does -- an applicant purged, a record
    # removed with its member -- and a paid invoice must still say what the
    # money covered. Identity-free on purpose: counts and money only.
    settled_visit_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    settled_total: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2), nullable=True
    )
    settled_unpriced: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Free text joined to members through the charges: encrypted like the
    # clinic's name, since a note may name a member or a finding.
    notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        # The same clinic's invoice number entered twice is the same bill.
        # MySQL lets NULLs repeat, so invoices without a number are not held
        # to it.
        UniqueConstraint(
            "organization_id",
            "vendor_name_hash",
            "invoice_number",
            name="uq_screening_invoice_number",
        ),
        Index("idx_screening_invoice_org_date", "organization_id", "invoice_date"),
    )


keep_email_fingerprint(
    ScreeningInvoice.vendor_name, "vendor_name_hash", canonical=canonical_name
)


class ScreeningInfoPage(Base):
    """The department's physicals information page, one per organization.

    What members read before a physical: where it happens, how to book it,
    what to bring, and the department's own FAQ. It describes department
    policy, not a person, so nothing here is PHI and the columns are plain.
    The confirmation email reads the office fields as template variables.
    """

    __tablename__ = "screening_info_pages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    office_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    address_line1: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    address_line2: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    city: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    state: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    zip_code: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    hours: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    scheduling_instructions: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    preparation_instructions: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    general_information: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Canonical shape (pitfall #20): [{"question": str, "answer": str}], settled
    # by ScreeningInfoPageUpdate on every write.
    faq_entries: Mapped[Optional[list[dict[str, str]]]] = mapped_column(
        JSON, nullable=True
    )
    # "html" when the three instruction fields and the FAQ answers hold the
    # rich-text subset of app/utils/rich_text.py, cleaned on write; "text"
    # when they are plain, as every page saved before 2026-12-05 is.
    content_format: Mapped[str] = mapped_column(
        String(10), nullable=False, default="text", server_default="text"
    )
    # The admin-hours category a member's own physical is credited to when
    # they mark it done and claim the time (owner, 2026-12-07). Empty: no
    # hours are offered. Deleting the category clears it (pitfall #2).
    admin_hours_category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "admin_hours_categories.id",
            ondelete="SET NULL",
            name="fk_screening_info_pages_admin_hours_category",
        ),
        nullable=True,
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
