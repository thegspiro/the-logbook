"""
Training Database Models

SQLAlchemy models for training management including courses, records, and requirements.
"""

import enum
from datetime import date, datetime, time
from typing import TYPE_CHECKING, Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Time,
    TypeDecorator,
    UniqueConstraint,
    and_,
    event,
)
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import or_, select, text, update
from sqlalchemy.dialects import mysql
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, Session, mapped_column, relationship
from sqlalchemy.sql import ColumnElement
from sqlalchemy.sql import false as sa_false
from sqlalchemy.sql import func
from sqlalchemy.sql import true as sa_true

from app.core.database import Base
from app.core.encrypted_types import MEDIUMTEXT_LENGTH, EncryptedText
from app.core.utils import generate_uuid
from app.utils.training_match_key import MATCH_KEY_LENGTH, training_match_key

if TYPE_CHECKING:
    from app.models.event import Event
    from app.models.location import Location
    from app.models.user import User


class TrainingStatus(str, enum.Enum):
    """Training record status"""

    SCHEDULED = "scheduled"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    FAILED = "failed"


class TrainingType(str, enum.Enum):
    """Type of training"""

    CERTIFICATION = "certification"
    CONTINUING_EDUCATION = "continuing_education"
    SKILLS_PRACTICE = "skills_practice"
    ORIENTATION = "orientation"
    REFRESHER = "refresher"
    SPECIALTY = "specialty"
    # A document a member must read and acknowledge, typically every year
    # because a federal or local rule requires it (whistleblower protections,
    # a code of conduct). It carries no training hours.
    POLICY_ACKNOWLEDGMENT = "policy_acknowledgment"


class RequirementFrequency(str, enum.Enum):
    """How often a requirement must be met"""

    ANNUAL = "annual"
    BIANNUAL = "biannual"
    QUARTERLY = "quarterly"
    MONTHLY = "monthly"
    ONE_TIME = "one_time"


class DueDateType(str, enum.Enum):
    """How the due date is calculated"""

    CALENDAR_PERIOD = (
        "calendar_period"  # Due by end of calendar period (e.g., Dec 31st)
    )
    ROLLING = "rolling"  # Due X months from last completion
    CERTIFICATION_PERIOD = "certification_period"  # Due when certification expires
    FIXED_DATE = "fixed_date"  # Due by a specific fixed date


class RequirementType(str, enum.Enum):
    """Type of training requirement"""

    HOURS = "hours"  # Minimum training hours
    COURSES = "courses"  # Specific courses to complete
    CERTIFICATION = "certification"  # Obtain/maintain certification
    SHIFTS = "shifts"  # Minimum number of shifts
    CALLS = "calls"  # Minimum number of calls/incidents
    SKILLS_EVALUATION = "skills_evaluation"  # Skills checkoff/evaluation
    CHECKLIST = "checklist"  # Checklist items to complete
    KNOWLEDGE_TEST = "knowledge_test"  # Written/paper-based knowledge test
    # Credited by submitted shift evaluations (app/services/shift_evaluation_service.py).
    EVALUATED_SHIFTS = "evaluated_shifts"  # Shifts with a submitted evaluation
    TRANSPORTS = "transports"  # Patient transports recorded on evaluations
    REFUSALS = "refusals"  # Patient refusals recorded on evaluations
    # Attend a share of the sessions linked to the requirement
    # (training_session_requirements), graded by training_compliance.
    SESSION_ATTENDANCE = "session_attendance"
    # Calls recorded on submitted shift evaluations, against required_calls.
    # Last so the model's ENUM order matches the migration that appended it.
    # The CALLS type stays credited by shift reports, so a call is not counted
    # by both.
    EVALUATED_CALLS = "evaluated_calls"


class RequirementSource(str, enum.Enum):
    """Source of the requirement"""

    DEPARTMENT = "department"  # Department-defined
    STATE = "state"  # State registry requirement
    NATIONAL = "national"  # National registry requirement (NFPA, NREMT, etc.)


class ProgramStructureType(str, enum.Enum):
    """How a training program is structured"""

    SEQUENTIAL = "sequential"  # Must complete requirements in order
    PHASES = "phases"  # Organized into phases/stages
    FLEXIBLE = "flexible"  # Complete in any order


class EnrollmentStatus(str, enum.Enum):
    """Status of program enrollment"""

    ACTIVE = "active"
    COMPLETED = "completed"
    EXPIRED = "expired"
    ON_HOLD = "on_hold"
    WITHDRAWN = "withdrawn"
    FAILED = "failed"


class RequirementProgressStatus(str, enum.Enum):
    """Status of requirement progress"""

    NOT_STARTED = "not_started"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    VERIFIED = "verified"  # Completed and verified by officer
    WAIVED = "waived"  # Requirement waived for this member


class MilestoneItemType(str, enum.Enum):
    """What a milestone completion item points at."""

    COURSE = "course"
    SKILL_TEST = "skill_test"
    KNOWLEDGE_TEST = "knowledge_test"


class MilestoneItemMatchMode(str, enum.Enum):
    """How a milestone's completion items combine among themselves."""

    ALL = "all"
    ANY = "any"


class MilestoneAchievementOutcome(str, enum.Enum):
    """What happened when an enrollment was found to meet a milestone."""

    # Reached while the milestone existed; the chosen recipients were told.
    NOTIFIED = "notified"
    # Already met when the milestone was created or its triggers edited, so
    # nobody is told: announcing an old accomplishment as news confuses the
    # member and the officers alike.
    SKIPPED = "skipped"


class TrainingCategory(Base):
    """
    Training Category model

    Defines categories that training sessions can be applied towards.
    Examples: Fire Training, EMS Training, Driver Training, Officer Development, etc.
    Training hours can count towards multiple categories.
    """

    __tablename__ = "training_categories"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Category Details
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    code: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # Short code like "FIRE", "EMS", "DRIVER"
    # National/state standard identifier for linking to external registries.
    # Examples: "NCCR-11" (NREMT topic area 11), "NFPA-1001" (NFPA standard).
    # Used to auto-map external provider categories to national requirements.
    registry_code: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    description: Mapped[Optional[str]] = mapped_column(Text)
    color: Mapped[Optional[str]] = mapped_column(
        String(7)
    )  # Hex color for UI display, e.g., "#FF5733"

    # Parent Category (for hierarchical categories)
    parent_category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Requirements can link to this category
    # When training is completed in this category, it counts towards requirements linked to it

    # Display Settings
    sort_order: Mapped[Optional[int]] = mapped_column(Integer, default=0)
    icon: Mapped[Optional[str]] = mapped_column(String(50))  # Icon name for UI

    # Status
    active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships. ``remote_side`` belongs on the many-to-one side: placed on
    # the collection, as it once was here, it turns ``subcategories`` into the
    # parent and ``parent_category`` into the child list. No cascade: a parent
    # going away leaves its children as top-level categories, which is what
    # the FK's SET NULL says too.
    parent_category: Mapped[Optional["TrainingCategory"]] = relationship(
        "TrainingCategory",
        remote_side=[id],
        back_populates="subcategories",
    )
    subcategories: Mapped[list["TrainingCategory"]] = relationship(
        "TrainingCategory",
        back_populates="parent_category",
    )

    __table_args__ = (
        Index("idx_category_org_code", "organization_id", "code"),
        Index("idx_category_parent", "parent_category_id"),
        Index("idx_category_registry_code", "organization_id", "registry_code"),
    )

    def __repr__(self):
        return f"<TrainingCategory(name={self.name}, code={self.code})>"


class TrainingCourse(Base):
    """
    Training Course model

    Represents a specific training course or class that can be assigned to members.
    """

    __tablename__ = "training_courses"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Course Information
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    code: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # Course code like "FF1", "EMT-B", etc.
    description: Mapped[Optional[str]] = mapped_column(Text)
    training_type: Mapped[TrainingType] = mapped_column(
        Enum(TrainingType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )

    # Duration and Credits
    duration_hours: Mapped[Optional[float]] = mapped_column(
        Float
    )  # How long the course takes
    credit_hours: Mapped[Optional[float]] = mapped_column(
        Float
    )  # How many training hours it's worth

    # Requirements
    prerequisites: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of prerequisite course IDs
    expiration_months: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # How long before recertification needed (null = doesn't expire)

    # The qualification code (see app/services/qualification_service.py)
    # completing this course grants its holder. Null for a course that teaches
    # something without conferring one, which is most continuing education.
    #
    # This is the writer half of member_qualifications. Without it a training
    # officer has to record the certification twice -- once as the training
    # record that actually happened, again as a qualification grant -- and the
    # two drift the first time somebody forgets the second. The course already
    # knows what it certifies; the record already knows when it was completed
    # and when it expires.
    grants_qualification: Mapped[Optional[str]] = mapped_column(String(50), index=True)

    # Course Details
    instructor: Mapped[Optional[str]] = mapped_column(String(255))
    max_participants: Mapped[Optional[int]] = mapped_column(Integer)
    materials_required: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of required materials

    # Categories - training can count towards multiple categories
    category_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of TrainingCategory IDs this course counts towards

    # Multi-class courses (e.g. a recruit school) carry a syllabus of
    # CourseClass rows and generate cohorts against this pipeline.
    program_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_programs.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Status
    active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    training_records: Mapped[list["TrainingRecord"]] = relationship(
        "TrainingRecord", back_populates="course", cascade="all, delete-orphan"
    )
    classes: Mapped[list["CourseClass"]] = relationship(
        "CourseClass",
        foreign_keys="CourseClass.course_id",
        back_populates="course",
        cascade="all, delete-orphan",
        order_by="CourseClass.sequence",
        lazy="select",
    )

    __table_args__ = (Index("idx_course_org_code", "organization_id", "code"),)

    def __repr__(self):
        return f"<TrainingCourse(name={self.name}, code={self.code})>"


class TrainingRecord(Base):
    """
    Training Record model

    Tracks individual training completions for members.
    """

    __tablename__ = "training_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # The qualification this completion conferred, written by
    # ``QualificationService.sync_from_training_record`` the first time the
    # record counts toward one. Kept on the record because the course can be
    # pointed elsewhere afterwards: without it, a completion stopped being
    # support for the card it earned the moment the course changed, and
    # voiding it then left the card in place. NULL on a record that has
    # conferred nothing.
    granted_qualification: Mapped[Optional[str]] = mapped_column(
        String(50), nullable=True
    )
    # The course the record was on when that was written. A record moved to
    # another course, or taken off one, stops matching, and the value above
    # then says nothing: it was the old course's to confer. Compared, never
    # followed, so deliberately not a foreign key. Written beside an empty
    # code on a completion that predates its course's decision to certify:
    # the course has settled it, and it earned nothing.
    granted_by_course_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True
    )
    # That course's renewal cycle, as of the last recompute while it still
    # certified the qualification. Where the record carries no expiry of its
    # own, the card's is worked out from this and not from the course as it
    # reads now, which may have been given another qualification's cycle.
    # NULL means the card does not lapse.
    granted_expiration_months: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )

    # Training category for recertification tracking (e.g., NCCR areas)
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Training Details
    course_name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # Stored in case course is deleted
    course_code: Mapped[Optional[str]] = mapped_column(String(50))
    training_type: Mapped[TrainingType] = mapped_column(
        Enum(TrainingType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )

    # Dates
    scheduled_date: Mapped[Optional[date]] = mapped_column(Date)
    completion_date: Mapped[Optional[date]] = mapped_column(Date)
    expiration_date: Mapped[Optional[date]] = mapped_column(Date)
    # Time of day the training ran. Nullable: rows predating self-report's
    # start-time field, and every record entered from a roster rather than a
    # clock, genuinely do not have one.
    start_time: Mapped[Optional[time]] = mapped_column(Time)

    # Hours and Credits
    hours_completed: Mapped[float] = mapped_column(Float, nullable=False)
    credit_hours: Mapped[Optional[float]] = mapped_column(Float)

    # Certification
    certification_number: Mapped[Optional[str]] = mapped_column(String(100))
    issuing_agency: Mapped[Optional[str]] = mapped_column(String(255))

    # The normalized keys certification and fallback requirements match by
    # (app/utils/training_match_key.py), set from course_name and
    # certification_number by the listeners below on every ORM write — never
    # from a request. NULL when the text has no letters or digits, or for a row
    # written around the ORM; such a record matches only by linked course or
    # training type.
    match_key: Mapped[Optional[str]] = mapped_column(
        String(MATCH_KEY_LENGTH), nullable=True
    )
    certification_key: Mapped[Optional[str]] = mapped_column(
        String(MATCH_KEY_LENGTH), nullable=True
    )

    # Status and Scores
    status: Mapped[Optional[TrainingStatus]] = mapped_column(
        Enum(TrainingStatus, values_callable=lambda x: [e.value for e in x]),
        default=TrainingStatus.SCHEDULED,
        index=True,
    )
    score: Mapped[Optional[float]] = mapped_column(Float)  # Percentage or points
    passing_score: Mapped[Optional[float]] = mapped_column(Float)
    passed: Mapped[Optional[bool]] = mapped_column(Boolean)

    # Instructor and Location
    instructor: Mapped[Optional[str]] = mapped_column(String(255))
    # RESTRICT: where training took place is part of the history the record
    # keeps, so deleting the location deactivates it instead (owner decision
    # 2026-11-01; LocationService._RESTRICTING_LOCATION_REFERENCES).
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("locations.id", ondelete="RESTRICT"),
        nullable=True,
    )
    location: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # Free-text fallback for "Other Location" or legacy records

    # Cross-module link: which apparatus was used for this training
    apparatus_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("apparatus.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    # Snapshot of member's rank and station at time of training completion
    rank_at_completion: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )
    station_at_completion: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )

    # External training provider linkage (populated by provider imports)
    external_provider_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("external_training_providers.id", ondelete="SET NULL"),
        nullable=True,
    )
    external_record_id: Mapped[Optional[str]] = mapped_column(
        String(255), nullable=True
    )  # Provider's unique ID for this record

    # The event whose attendance finalize wrote (or adopted) this record. Set by
    # the server only, never from a request body. It is the record's identity
    # for that credit: with the unique (source_event_id, user_id) index below,
    # re-finalizing a reopened event updates this row in place instead of
    # adding a second one, however the event's title or date was edited in
    # between. NULL for manual, self-reported and imported records.
    source_event_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("events.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Additional Information
    notes: Mapped[Optional[str]] = mapped_column(Text)
    # Older rows hold bare file URL strings; uploads store attachment dicts.
    attachments: Mapped[Optional[list[str | dict[str, Any]]]] = mapped_column(JSON)

    # Set when an officer voids the record (status becomes CANCELLED), for
    # example on finding a member cheated. The reason is shown to the member,
    # who is told of the void. A voided record cannot be edited back into
    # credit, and it keeps external_record_id, so a later import of the same
    # provider completion links to it instead of crediting it again.
    voided_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    voided_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    void_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Certification expiration alert tracking — records when each tier was sent
    alert_90_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    alert_60_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    alert_30_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    alert_7_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Which of those reminders (90, 60, 30 or 7) last reached the bell, and how
    # often its email has been tried, so an email that fails is tried again
    # without repeating the notice.
    expiry_alert_in_app_tier: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    expiry_alert_email_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    escalation_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )  # Set once the expired-certification escalation needs nothing more

    # The in-app half of that escalation is stamped on its own, so an email
    # that will not go out does not repeat the alert every day (NOTIF2-12).
    escalation_in_app_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    escalation_email_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    course: Mapped[Optional["TrainingCourse"]] = relationship(
        "TrainingCourse", back_populates="training_records"
    )
    category: Mapped[Optional["TrainingCategory"]] = relationship(
        "TrainingCategory", foreign_keys=[category_id]
    )
    location_obj: Mapped[Optional["Location"]] = relationship(
        "Location", foreign_keys=[location_id]
    )
    external_provider: Mapped[Optional["ExternalTrainingProvider"]] = relationship(
        "ExternalTrainingProvider", foreign_keys=[external_provider_id]
    )

    __table_args__ = (
        Index("idx_record_user_status", "user_id", "status"),
        Index("idx_record_completion", "completion_date"),
        Index("idx_record_expiration", "expiration_date"),
        Index("idx_record_location", "location_id"),
        Index("idx_record_category", "category_id"),
        Index("idx_record_external", "external_provider_id", "external_record_id"),
        # A member's records by key: the department-wide grading load asks for
        # user_id IN (...) AND a key, instead of every completed record.
        Index("idx_record_user_match_key", "user_id", "match_key"),
        Index("idx_record_user_certification_key", "user_id", "certification_key"),
        # One credit per member per event. Any number of NULL sources coexist
        # under a unique index on MySQL and MariaDB, so records that did not
        # come from event attendance are unconstrained.
        Index(
            "uq_training_record_event_user",
            "source_event_id",
            "user_id",
            unique=True,
        ),
    )

    def __repr__(self):
        return f"<TrainingRecord(user_id={self.user_id}, course={self.course_name}, status={self.status})>"


@event.listens_for(TrainingRecord.course_name, "set")
def _key_course_name(target, value, oldvalue, initiator):
    target.match_key = training_match_key(value)


@event.listens_for(TrainingRecord.certification_number, "set")
def _key_certification_number(target, value, oldvalue, initiator):
    target.certification_key = training_match_key(value)


class TrainingCreditDuplicateFlag(Base):
    """A finalize's credit that may repeat a record the member already had.

    Owner decision 2026-11-23: when a Training event's finalize credits a
    member who already holds an approved self-report or a hand-entered
    completed record for the same day and the same course (or a close name),
    neither record is merged into the other. The pair is flagged here for an
    officer, who keeps both or voids one.

    The unique pair is what keeps a re-finalize from flagging again (pitfall
    #36): the event's record keeps its id across finalizes (it is keyed by
    ``source_event_id``), so a second detection of the same pair finds this row.
    A pair is open while ``resolution`` is NULL and both records stand; voiding
    either record closes it without touching this row.
    """

    __tablename__ = "training_credit_duplicate_flags"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # The record the event's finalize wrote.
    event_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The record the member already had: a self-report's or a hand-entered one.
    other_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    # "same_course" (both name the same library course) or "same_name" (equal
    # match keys).
    match_reason: Mapped[str] = mapped_column(String(20), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # NULL while open; "kept_both" once an officer decided both stand.
    resolution: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    resolved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    resolved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    __table_args__ = (
        UniqueConstraint(
            "event_record_id", "other_record_id", name="uq_training_credit_dup_pair"
        ),
        Index("idx_training_credit_dup_org_open", "organization_id", "resolution"),
        Index("idx_training_credit_dup_other", "other_record_id"),
    )


def _default_shift_credited(context) -> bool:
    """A new SHIFTS requirement is shift-credited unless the caller says not."""
    value = context.get_current_parameters().get("requirement_type")
    return str(getattr(value, "value", value)) == RequirementType.SHIFTS.value


class TrainingRequirement(Base):
    """
    Training Requirement model

    Defines training requirements for the organization or specific roles.
    Can be sourced from department, state, or national registries.
    """

    __tablename__ = "training_requirements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Requirement Details
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    requirement_type: Mapped[RequirementType] = mapped_column(
        Enum(RequirementType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )  # hours, courses, certification, etc.
    training_type: Mapped[Optional[TrainingType]] = mapped_column(
        Enum(TrainingType, values_callable=lambda x: [e.value for e in x])
    )  # certification, continuing_education, etc.

    # Source Information
    source: Mapped[RequirementSource] = mapped_column(
        Enum(RequirementSource, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=RequirementSource.DEPARTMENT,
        server_default="department",
    )
    registry_name: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # e.g., "NFPA", "NREMT", "Pro Board", state name
    registry_code: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # e.g., "NFPA 1001", "EMR"
    # CERTIFICATION and the fallback types (skills evaluation, checklist,
    # knowledge test and the rest the grader's last branch handles): a record
    # dated on or before this may still satisfy the requirement by name — its
    # match_key equal to the requirement name's key; a later one needs a
    # linked course, the training type or (certifications) the registry code.
    # Set to the day the rule changed for the requirements that existed then:
    # by migration 60aaf273de27 for certifications, and again by the
    # match-key migration for the fallback types, whose rule changed that day.
    # NULL (every requirement created since) means no name matching. See
    # record_name_matches.
    name_match_until: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    is_editable: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True
    )  # Department can override registry requirements

    # When False (the default), imported/external training records (e.g. Vector
    # Solutions syncs) never auto-credit this requirement by category — it must be
    # satisfied by an in-house session, a skills test, or manual officer sign-off.
    # Officers opt a requirement in when online/third-party delivery is acceptable
    # (e.g. HIPAA CE), and leave it off for in-house-only competencies (e.g. a
    # hands-on radios drill that a Vector course must not check off).
    allows_external_credit: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # May shift attendance satisfy this requirement? Read only by the
    # scheduling Shift Compliance report (``get_shift_compliance``), which
    # grades from shifts worked rather than training records. Before this
    # flag it graded every HOURS requirement that way, so a training-hours
    # requirement such as annual hazmat hours read compliant on ordinary duty
    # shifts while every training screen said otherwise (W37-2). A SHIFTS
    # requirement counts shifts by definition, so it defaults on; an HOURS
    # requirement is shift-credited only when an officer says so.
    shift_credited: Mapped[bool] = mapped_column(
        Boolean,
        default=_default_shift_credited,
        nullable=False,
        server_default="0",
    )

    # The one seat a shift-credited HOURS or SHIFTS requirement counts time
    # in ("24 hours a year as Driver/Operator"); NULL counts every shift.
    # Stored as ``canonical_position`` settles it. A shift with no seat
    # recorded, and time on another agency's apparatus, carry no seat and so
    # never count toward one (owner decisions, 2026-11-26).
    credited_seat: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

    # Requirement Quantities (based on requirement_type)
    required_hours: Mapped[Optional[float]] = mapped_column(Float)  # For HOURS type
    required_courses: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # For COURSES type - list of course IDs
    required_shifts: Mapped[Optional[int]] = mapped_column(Integer)  # For SHIFTS type
    # For CALLS and EVALUATED_CALLS: a number of calls in both, and every
    # reader that grades CALLS against it checks the type first.
    required_calls: Mapped[Optional[int]] = mapped_column(Integer)
    # EVALUATED_SHIFTS counts against required_shifts. TRANSPORTS and REFUSALS
    # have targets of their own rather than borrowing required_calls, which
    # the call-matching and grading code reads as a number of calls.
    required_transports: Mapped[Optional[int]] = mapped_column(Integer)
    required_refusals: Mapped[Optional[int]] = mapped_column(Integer)
    # EVALUATED_SHIFTS only: count a shift only when no item on its evaluation
    # was given the form's lowest rating ("Unsatisfactory" on a 1-4 form).
    evaluation_excludes_lowest_rating: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )
    required_call_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Specific incident types required
    required_skills: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # For SKILLS_EVALUATION type - skill IDs
    checklist_items: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # For CHECKLIST type - list of items
    passing_score: Mapped[Optional[float]] = mapped_column(
        Float
    )  # For KNOWLEDGE_TEST type - minimum passing percentage
    max_attempts: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # For KNOWLEDGE_TEST type - max number of attempts
    # SESSION_ATTENDANCE: the share (1-100) of the linked sessions held in the
    # window a member must attend.
    required_attendance_pct: Mapped[Optional[float]] = mapped_column(
        Float, nullable=True
    )
    # SESSION_ATTENDANCE: may a Chief record an override that counts a member
    # as meeting it (TrainingRequirementOverride)? Off unless an officer opts in.
    allows_chief_override: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # Frequency
    frequency: Mapped[RequirementFrequency] = mapped_column(
        Enum(RequirementFrequency, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    year: Mapped[Optional[int]] = mapped_column(Integer)  # For annual requirements

    # Due Date Calculation Type
    due_date_type: Mapped[Optional[DueDateType]] = mapped_column(
        Enum(DueDateType, values_callable=lambda x: [e.value for e in x]),
        default=DueDateType.CALENDAR_PERIOD,
    )
    # - CALENDAR_PERIOD: Due by end of calendar period (e.g., Dec 31st for annual)
    # - ROLLING: Due X months from last completion
    # - CERTIFICATION_PERIOD: Due when certification expires
    # - FIXED_DATE: Due by a specific fixed date

    # Rolling Period (for ROLLING due_date_type)
    rolling_period_months: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Number of months between required completions

    # Calendar Period Settings (for CALENDAR_PERIOD)
    period_start_month: Mapped[Optional[int]] = mapped_column(
        Integer, default=1
    )  # Month the period starts (1=January)
    period_start_day: Mapped[Optional[int]] = mapped_column(
        Integer, default=1
    )  # Day the period starts
    period_end_month: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Month the period ends (e.g., 1=January); NULL = use default for frequency
    period_end_day: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Day the period ends (e.g., 31); NULL = last day of period_end_month

    # Evaluation period boundary override.
    #   NULL  -> inherit the organization's compliance setting
    #   True  -> always count the in-progress current month for this requirement
    #   False -> stop at the end of the previous month for this requirement
    include_current_month: Mapped[Optional[bool]] = mapped_column(
        Boolean, nullable=True
    )

    # Freshness window: a completion older than this many days does not count
    # toward the requirement, even though it happened.
    #
    # Distinct from `rolling_period_months`, which sets a recurring obligation
    # ("redo it every N months"). This is a validity window on the completion
    # itself — a recruit school can demand CPR taken within the last 180 days
    # while the department's own CPR requirement stays a one-time item. NULL
    # means any completion counts however old, which is the prior behavior.
    #
    # When both apply, the narrower window wins: this only ever removes records
    # from consideration, never adds them.
    recency_days: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Chief's escalation: days a member may be out of compliance on this
    # requirement before the monthly chief's email names them. NULL never
    # escalates (absence is the prior behaviour); 0 escalates at the first
    # month-end the requirement is seen unmet.
    escalate_after_days: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Categories - which training categories count towards this requirement
    category_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of TrainingCategory IDs that satisfy this requirement

    # Applicability
    applies_to_all: Mapped[Optional[bool]] = mapped_column(Boolean, default=True)
    required_roles: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of role slugs this applies to (if not all)
    required_positions: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Positions: probationary, driver_candidate, officer, aic, etc.
    required_membership_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of MembershipType values this applies to (e.g. ["active", "administrative"])

    # Grandfathering. A department that changes its standard must not turn its
    # existing roster non-compliant overnight, so a requirement can separate
    # the members who joined before a cutoff from those who joined after it.
    # A member's join date is their hire_date, else the date their account was
    # created (see training_compliance.member_join_date).
    #
    #   new_member_cutoff_date NULL       -> applies to everyone (prior behavior)
    #   cutoff set, deadline NULL         -> members who joined before the
    #                                        cutoff are exempt
    #   cutoff set, deadline set          -> members who joined before the
    #                                        cutoff must meet it by the deadline,
    #                                        and an unmet one does not count
    #                                        against them until it passes
    new_member_cutoff_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    existing_member_deadline: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True
    )
    # Upper bound, set on the original when an edit is saved for "new members
    # only": the original keeps grading members who joined before this date,
    # and a copy carrying the new standard grades everyone who joined after.
    applies_to_joined_before: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True
    )

    # Deadlines
    start_date: Mapped[Optional[date]] = mapped_column(Date)
    due_date: Mapped[Optional[date]] = mapped_column(Date)
    time_limit_days: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Days to complete from enrollment/assignment

    # Status
    active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        Index("idx_requirement_org_source", "organization_id", "source"),
        Index("idx_requirement_type", "requirement_type"),
        Index("idx_requirement_due", "due_date"),
        Index("idx_requirement_year", "organization_id", "year"),
    )

    def __repr__(self):
        return f"<TrainingRequirement(name={self.name}, source={self.source})>"


class TrainingSession(Base):
    """
    Training Session model

    Links an Event to a TrainingCourse to create a scheduled training session.
    When members check in to the event, TrainingRecords are automatically created.
    """

    __tablename__ = "training_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Links to Event and Course
    event_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Category and Program linkage — connects this session to the training pipeline
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    program_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_programs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    phase_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("program_phases.id", ondelete="SET NULL"), nullable=True
    )
    requirement_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Training Details (stored here for quick access)
    course_name: Mapped[str] = mapped_column(String(255), nullable=False)
    course_code: Mapped[Optional[str]] = mapped_column(String(50))
    training_type: Mapped[TrainingType] = mapped_column(
        Enum(TrainingType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    credit_hours: Mapped[float] = mapped_column(Float, nullable=False)
    instructor: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # Legacy free-text instructor name

    # Cross-module links for richer tracking
    instructor_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    co_instructors: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # List of user IDs for additional instructors
    apparatus_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("apparatus.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    # Certification Details
    issues_certification: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    certification_number_prefix: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # Prefix for auto-generated cert numbers
    issuing_agency: Mapped[Optional[str]] = mapped_column(String(255))
    expiration_months: Mapped[Optional[int]] = mapped_column(Integer)

    # When False, attendance still creates a TrainingRecord (the member gets
    # credit toward general training compliance) but does NOT feed the linked
    # pipeline/certificate requirements. Used for sessions that count toward a
    # program but aren't delivered in a way the certifying body (NFPA/NREMT)
    # would accept, so ineligible hours don't inflate a member's certificate.
    counts_toward_certification: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )

    # Auto-completion Settings
    auto_create_records: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True
    )  # Create TrainingRecord on check-in
    require_completion_confirmation: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )  # Instructor must confirm completion

    # Approval Settings
    approval_deadline_days: Mapped[Optional[int]] = mapped_column(
        Integer, default=7
    )  # Days to approve after event ends

    # Status
    is_finalized: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )  # Event ended, approval workflow triggered
    finalized_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    finalized_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    event: Mapped["Event"] = relationship(
        "Event", foreign_keys=[event_id], lazy="select"
    )
    course: Mapped[Optional["TrainingCourse"]] = relationship(
        "TrainingCourse", foreign_keys=[course_id], lazy="select"
    )

    __table_args__ = (Index("idx_training_session_org", "organization_id"),)

    def __repr__(self):
        return f"<TrainingSession(course_name={self.course_name}, event_id={self.event_id})>"


class TrainingSessionRequirement(Base):
    """A session that counts toward a SESSION_ATTENDANCE requirement.

    A link table rather than ``TrainingSession.requirement_id``: that column
    credits one requirement with the session's training, while one drill
    usually belongs to several attendance requirements at once (the same
    drills graded at 60% for active members and 30% for senior members).
    A session linked to none is optional and counts against nobody.
    """

    __tablename__ = "training_session_requirements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    session_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_sessions.id", ondelete="CASCADE"),
        nullable=False,
    )
    requirement_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        UniqueConstraint(
            "session_id", "requirement_id", name="uq_training_session_requirement"
        ),
        Index("idx_training_session_requirement_org", "organization_id"),
    )


class CohortStatus(str, enum.Enum):
    """Lifecycle of a course cohort (one scheduled run of a multi-class course)"""

    DRAFT = "draft"
    SCHEDULED = "scheduled"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class CohortClassStatus(str, enum.Enum):
    """Status of a single scheduled class within a cohort"""

    SCHEDULED = "scheduled"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class CohortMemberStatus(str, enum.Enum):
    """Status of a member on a cohort roster"""

    ACTIVE = "active"
    WITHDRAWN = "withdrawn"
    COMPLETED = "completed"


class MissedClassResolution(str, enum.Enum):
    """What an officer decided for a class held before a member joined"""

    CREDITED = "credited"
    MAKEUP_SCHEDULED = "makeup_scheduled"


class DateRollPolicy(str, enum.Enum):
    """How a computed class date is adjusted when it lands on a skipped day"""

    NONE = "none"
    NEXT_BUSINESS_DAY = "next_business_day"
    NEXT_MEETING_DAY = "next_meeting_day"


class CourseClass(Base):
    """
    Course Class model — one row of a multi-class course's syllabus.

    A recruit school is a single TrainingCourse whose syllabus is fifteen of
    these. A class is described *relative* to the course start (``day_offset``
    + local ``start_time``); it becomes a real dated event only when a cohort
    is generated from the course.
    """

    __tablename__ = "course_classes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # The container course this syllabus belongs to (e.g. "Recruit School")
    course_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The catalog course actually taught in this class (e.g. "SCBA Operations").
    # Required, so every class carries its own credit hours, certification
    # settings, and category tagging. CASCADE rather than SET NULL because the
    # column is NOT NULL and MySQL rejects SET NULL on NOT NULL (error 1830);
    # in practice courses are only ever soft-deleted (active=False).
    class_course_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    section_name: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # groups classes into program phases
    title: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # display override; defaults to the course name
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Relative schedule. ``start_time`` is a local wall-clock "HH:MM" resolved
    # against the organization timezone at generation time, so a cohort that
    # spans a DST transition still meets at the same clock time.
    day_offset: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    start_time: Mapped[Optional[str]] = mapped_column(String(5))
    # Blank means the cohort's default class length.
    duration_minutes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    credit_hours: Mapped[Optional[float]] = mapped_column(
        Float
    )  # override; defaults to the course's value
    instructor_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    instructor: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # free-text fallback, matches TrainingSession
    # RESTRICT, as on TrainingRecord.location_id.
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("locations.id", ondelete="RESTRICT"), nullable=True
    )
    location: Mapped[Optional[str]] = mapped_column(String(300))

    # Pipeline linkage copied onto every generated session
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    requirement_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="SET NULL"),
        nullable=True,
    )
    phase_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("program_phases.id", ondelete="SET NULL"), nullable=True
    )

    is_required: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    counts_toward_certification: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    course: Mapped["TrainingCourse"] = relationship(
        "TrainingCourse",
        foreign_keys=[course_id],
        back_populates="classes",
        lazy="select",
    )
    class_course: Mapped["TrainingCourse"] = relationship(
        "TrainingCourse", foreign_keys=[class_course_id], lazy="select"
    )

    __table_args__ = (
        UniqueConstraint("course_id", "sequence", name="uq_course_class_sequence"),
        Index("idx_course_class_org_course", "organization_id", "course_id"),
    )

    def __repr__(self):
        return f"<CourseClass(course_id={self.course_id}, sequence={self.sequence})>"


class CourseCohort(Base):
    """
    Course Cohort model — one scheduled run of a multi-class course.

    "Recruit School — Fall 2026" starting 2026-09-08. Generating a cohort turns
    each syllabus row into a real Event + TrainingSession, enrolls the roster in
    the linked training program, and RSVPs them to every class.
    """

    __tablename__ = "course_cohorts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    course_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    code: Mapped[Optional[str]] = mapped_column(String(50))
    description: Mapped[Optional[str]] = mapped_column(Text)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[CohortStatus] = mapped_column(
        Enum(CohortStatus, values_callable=lambda x: [e.value for e in x]),
        default=CohortStatus.DRAFT,
        nullable=False,
        index=True,
    )

    # Pipeline the roster is enrolled in (may be generated alongside the cohort)
    program_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_programs.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Schedule configuration. ``meeting_days`` is a list of weekday numbers
    # (0=Monday) used both for meeting-pattern autofill and for the
    # NEXT_MEETING_DAY roll policy.
    meeting_days: Mapped[Optional[list[int]]] = mapped_column(JSON)
    default_start_time: Mapped[Optional[str]] = mapped_column(String(5))
    default_duration_minutes: Mapped[Optional[int]] = mapped_column(Integer)
    date_roll_policy: Mapped[DateRollPolicy] = mapped_column(
        Enum(DateRollPolicy, values_callable=lambda x: [e.value for e in x]),
        default=DateRollPolicy.NONE,
        nullable=False,
    )
    # ISO date strings the schedule must skip (holidays, department blackouts).
    # There is no holiday model in the platform, so these live on the cohort and
    # are pre-filled from the US federal holiday helper in the wizard.
    blackout_dates: Mapped[Optional[list[str]]] = mapped_column(JSON)

    # RESTRICT, as on TrainingRecord.location_id.
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("locations.id", ondelete="RESTRICT"), nullable=True
    )
    location: Mapped[Optional[str]] = mapped_column(String(300))
    requires_rsvp: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    auto_create_records: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )

    generated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    generated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    notes: Mapped[Optional[str]] = mapped_column(Text)

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    course: Mapped["TrainingCourse"] = relationship(
        "TrainingCourse", foreign_keys=[course_id], lazy="select"
    )
    classes: Mapped[list["CourseCohortClass"]] = relationship(
        "CourseCohortClass",
        back_populates="cohort",
        cascade="all, delete-orphan",
        order_by="CourseCohortClass.sequence",
        lazy="select",
    )
    members: Mapped[list["CourseCohortMember"]] = relationship(
        "CourseCohortMember",
        back_populates="cohort",
        cascade="all, delete-orphan",
        lazy="select",
    )

    __table_args__ = (
        Index("idx_course_cohort_org_course", "organization_id", "course_id"),
    )

    def __repr__(self):
        return f"<CourseCohort(name={self.name}, start_date={self.start_date})>"


class CourseCohortClass(Base):
    """
    Course Cohort Class model — a syllabus row materialized onto real dates.

    This row is the stable identity of "class 7 of the fall recruit school";
    the Event and TrainingSession are its current realization. Keeping them
    separate is what makes rescheduling, cancelling, and idempotent
    regeneration possible.
    """

    __tablename__ = "course_cohort_classes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    cohort_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("course_cohorts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # Nullable so ad-hoc classes added mid-cohort have no syllabus row, and so
    # deleting a syllabus row later does not destroy cohort history.
    course_class_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("course_classes.id", ondelete="SET NULL"), nullable=True
    )

    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Stored as UTC, like every other datetime in the platform
    scheduled_start: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    scheduled_end: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    # SET NULL rather than CASCADE: deleting an event through the events UI must
    # not silently erase the cohort's record of the class. It leaves a visibly
    # unlinked row the officer can regenerate.
    event_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("events.id", ondelete="SET NULL"),
        nullable=True,
        unique=True,
    )
    training_session_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_sessions.id", ondelete="SET NULL"),
        nullable=True,
    )

    status: Mapped[CohortClassStatus] = mapped_column(
        Enum(CohortClassStatus, values_callable=lambda x: [e.value for e in x]),
        default=CohortClassStatus.SCHEDULED,
        nullable=False,
        index=True,
    )

    class_course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="SET NULL"),
        nullable=True,
    )
    credit_hours: Mapped[Optional[float]] = mapped_column(Float)
    instructor_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    instructor: Mapped[Optional[str]] = mapped_column(String(255))
    # RESTRICT, as on TrainingRecord.location_id.
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("locations.id", ondelete="RESTRICT"), nullable=True
    )
    location: Mapped[Optional[str]] = mapped_column(String(300))
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    requirement_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="SET NULL"),
        nullable=True,
    )
    phase_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("program_phases.id", ondelete="SET NULL"), nullable=True
    )
    # Copied from the syllabus row onto the generated TrainingSession. Recruit
    # schools are exactly where this matters: an informal in-house drill still
    # earns hours but should not advance a certificate a certifying body would
    # not accept it for.
    counts_toward_certification: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text)
    # Set on a make-up session scheduled for one late-joining member (W27-3).
    # Such a class is never itself a class a later joiner "missed": it was
    # somebody else's catch-up, not part of the course.
    makeup_for_class_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("course_cohort_classes.id", ondelete="SET NULL"),
        nullable=True,
    )

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    cohort: Mapped["CourseCohort"] = relationship(
        "CourseCohort", back_populates="classes", lazy="select"
    )

    __table_args__ = (
        UniqueConstraint("cohort_id", "sequence", name="uq_cohort_class_sequence"),
        # The idempotency key: a syllabus row can only be materialized once per
        # cohort, so re-running generation can never duplicate a class.
        UniqueConstraint("cohort_id", "course_class_id", name="uq_cohort_class_source"),
        Index("idx_cohort_class_start", "organization_id", "scheduled_start"),
    )

    def __repr__(self):
        return f"<CourseCohortClass(title={self.title}, start={self.scheduled_start})>"


class CourseCohortMember(Base):
    """
    Course Cohort Member model — the roster of one cohort.

    Links a member to the cohort and to the ProgramEnrollment that tracks their
    pipeline progress, so a student's classes and their credit are one record.
    """

    __tablename__ = "course_cohort_members"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    cohort_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("course_cohorts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    enrollment_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("program_enrollments.id", ondelete="SET NULL"),
        nullable=True,
    )

    status: Mapped[CohortMemberStatus] = mapped_column(
        Enum(CohortMemberStatus, values_callable=lambda x: [e.value for e in x]),
        default=CohortMemberStatus.ACTIVE,
        nullable=False,
    )
    notes: Mapped[Optional[str]] = mapped_column(Text)
    withdrawn_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    added_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    added_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    cohort: Mapped["CourseCohort"] = relationship(
        "CourseCohort", back_populates="members", lazy="select"
    )

    __table_args__ = (
        UniqueConstraint("cohort_id", "user_id", name="uq_cohort_member_user"),
    )


class CohortMissedClass(Base):
    """An officer's decision for a class held before a member joined (W27-3).

    A member added to a running cohort is RSVP'd only to classes still to come,
    so every class before they joined needs a decision: credit them for it
    (they covered the material elsewhere), or schedule a make-up session for
    them alone. One row per member and class; a class with no row is still
    awaiting a decision.
    """

    __tablename__ = "course_cohort_missed_classes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    cohort_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("course_cohorts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    cohort_member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("course_cohort_members.id", ondelete="CASCADE"),
        nullable=False,
    )
    cohort_class_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("course_cohort_classes.id", ondelete="CASCADE"),
        nullable=False,
    )
    resolution: Mapped[MissedClassResolution] = mapped_column(
        Enum(MissedClassResolution, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    training_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="SET NULL"),
        nullable=True,
    )
    makeup_class_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("course_cohort_classes.id", ondelete="SET NULL"),
        nullable=True,
    )
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    recorded_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "cohort_member_id", "cohort_class_id", name="uq_cohort_missed_class"
        ),
    )

    def __repr__(self):
        return (
            f"<CohortMissedClass(cohort_member_id={self.cohort_member_id}, "
            f"cohort_class_id={self.cohort_class_id})>"
        )


class ApprovalStatus(str, enum.Enum):
    """Training approval status"""

    PENDING = "pending"
    APPROVED = "approved"
    MODIFIED = "modified"
    REJECTED = "rejected"


class TrainingApproval(Base):
    """
    Training Approval model

    Tracks pending training time approvals for training officers.
    Created when a training session is finalized.
    """

    __tablename__ = "training_approvals"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Links
    training_session_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_sessions.id", ondelete="CASCADE"),
        nullable=False,
    )
    event_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Approval Token (for email link)
    approval_token: Mapped[str] = mapped_column(
        String(64), unique=True, nullable=False, index=True
    )  # Random token for secure access
    token_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )  # Token expiration

    # Approval Details
    status: Mapped[Optional[ApprovalStatus]] = mapped_column(
        Enum(ApprovalStatus, values_callable=lambda x: [e.value for e in x]),
        default=ApprovalStatus.PENDING,
    )
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    approval_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Deadline
    approval_deadline: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    reminder_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )  # Track when reminder was sent

    # Attendee Data (JSONB for flexibility)
    # Format: [{"user_id": "...", "check_in": "...", "check_out": "...", "duration": 120, ...}]
    attendee_data: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)

    # Timestamps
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
        Index("idx_approval_session", "training_session_id"),
        Index("idx_approval_status", "status"),
        Index("idx_approval_deadline", "approval_deadline"),
    )

    def __repr__(self):
        return f"<TrainingApproval(session_id={self.training_session_id}, status={self.status})>"


class TrainingProgram(Base):
    """
    Training Program model

    Defines custom training programs (probationary, driver candidate, officer development, etc.)
    with phases, requirements, and milestones.
    """

    __tablename__ = "training_programs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Program Details
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    code: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # e.g., "PROB-2024", "DRIVER-CERT"
    version: Mapped[Optional[int]] = mapped_column(
        Integer, default=1
    )  # Version number for template duplication

    # Target Audience
    target_position: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # probationary, driver_candidate, officer, aic, etc.
    target_roles: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Position ids this program applies to (the API accepts UUIDs only)

    # Structure
    structure_type: Mapped[ProgramStructureType] = mapped_column(
        Enum(ProgramStructureType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=ProgramStructureType.FLEXIBLE,
        server_default="flexible",
    )

    # Prerequisites
    prerequisite_program_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Programs that must be completed before enrollment

    # Enrollment Settings
    allows_concurrent_enrollment: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True
    )  # Can member be in multiple programs

    # Time Limits
    time_limit_days: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Overall program completion deadline
    warning_days_before: Mapped[Optional[int]] = mapped_column(
        Integer, default=30
    )  # Send warning X days before deadline

    # Reminder Settings
    reminder_conditions: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Conditional reminder rules
    # Example: {"milestone_threshold": 50, "days_before_deadline": 90, "send_if_below_percentage": 40}

    # The evaluation form a member enrolled in this program is evaluated on
    # after a shift (a driver candidate gets the driver evaluation). SET NULL:
    # deleting a template leaves the program, now with no form (Pitfall #2).
    shift_evaluation_template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "shift_evaluation_templates.id",
            ondelete="SET NULL",
            name="fk_training_programs_shift_evaluation_template",
        ),
        nullable=True,
    )

    # Recertification Cycle (auto-reset)
    # When enabled, an enrolled member's accumulated progress is cleared on a
    # recurring deadline so a fresh certification cycle can begin — e.g. NREMT's
    # biennial recert, which is due every other March 30. recert_interval_months
    # sets the cadence; recert_anchor_month/day optionally pin the reset to a
    # fixed calendar date rather than rolling from the enrollment date.
    recert_enabled: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    recert_interval_months: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # e.g. 24 for a two-year cycle
    recert_anchor_month: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # 1-12, optional fixed reset month
    recert_anchor_day: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # 1-31, optional fixed reset day

    # Status. The server defaults are the ones migration 20260122_0015 gave
    # these columns; without them a database create_all builds stores NULL
    # for a row inserted outside the ORM, which reads as an inactive program.
    active: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True, server_default="1", index=True
    )
    is_template: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False, server_default="0"
    )  # Can be used as template for new programs

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    phases: Mapped[list["ProgramPhase"]] = relationship(
        "ProgramPhase",
        back_populates="program",
        cascade="all, delete-orphan",
        order_by="ProgramPhase.phase_number",
    )
    program_requirements: Mapped[list["ProgramRequirement"]] = relationship(
        "ProgramRequirement",
        back_populates="program",
        cascade="all, delete-orphan",
    )
    enrollments: Mapped[list["ProgramEnrollment"]] = relationship(
        "ProgramEnrollment", back_populates="program", cascade="all, delete-orphan"
    )

    if TYPE_CHECKING:
        # Not a column. TrainingProgramService stamps the live enrollment
        # count on loaded programs for the list response. Declared only for the
        # type checker: an annotation SQLAlchemy sees would have to be mapped.
        enrolled_count: int

    __table_args__ = (
        Index("idx_program_org_active", "organization_id", "active"),
        Index("idx_program_position", "target_position"),
    )

    # Not a column: the service stamps resolved {id, name, active} entries
    # here (attach_prerequisite_summaries) so responses can show names and
    # flag an inactive prerequisite. A program nobody stamped reads as an
    # empty list, matching the response default.
    @property
    def prerequisite_programs(self) -> list[dict[str, Any]]:
        return getattr(self, "_prerequisite_programs", [])

    @prerequisite_programs.setter
    def prerequisite_programs(self, value: list[dict[str, Any]]) -> None:
        self._prerequisite_programs = value

    def __repr__(self):
        return f"<TrainingProgram(name={self.name}, structure={self.structure_type})>"


class ProgramPhase(Base):
    """
    Program Phase model

    Represents a phase/stage within a training program.
    """

    __tablename__ = "program_phases"
    __table_args__ = (
        UniqueConstraint(
            "program_id",
            "phase_number",
            name="uq_program_phases_program_id_phase_number",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    program_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_programs.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Phase Details
    phase_number: Mapped[int] = mapped_column(
        Integer, nullable=False
    )  # Order in program
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Prerequisites
    prerequisite_phase_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Phases that must be completed first

    # Advancement Settings
    requires_manual_advancement: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )  # Officer must approve advancement to next phase

    # Time Limits
    time_limit_days: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Deadline from phase start

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Relationships
    program: Mapped["TrainingProgram"] = relationship(
        "TrainingProgram", back_populates="phases"
    )
    requirements: Mapped[list["ProgramRequirement"]] = relationship(
        "ProgramRequirement", back_populates="phase", cascade="all, delete-orphan"
    )
    milestones: Mapped[list["ProgramMilestone"]] = relationship(
        "ProgramMilestone", back_populates="phase", cascade="all, delete-orphan"
    )

    def __repr__(self):
        return f"<ProgramPhase(program_id={self.program_id}, number={self.phase_number}, name={self.name})>"


class ProgramRequirement(Base):
    """
    Program Requirement model

    Links training requirements to programs/phases.
    """

    __tablename__ = "program_requirements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    program_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_programs.id", ondelete="CASCADE"),
        nullable=False,
    )
    phase_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("program_phases.id", ondelete="CASCADE"),
        nullable=True,
    )  # Null if not phase-based
    requirement_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Requirement Settings
    is_required: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True
    )  # Required vs optional
    is_prerequisite: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )  # Must complete before other requirements
    sort_order: Mapped[Optional[int]] = mapped_column(
        Integer, default=0
    )  # Display order within program/phase

    # Does this link *own* the requirement it points at? True when the
    # requirement was created for this program (the inline "create a new
    # requirement" flow), False when an existing department requirement was
    # linked in. Unlinking deletes the underlying requirement only when the link
    # owned it — otherwise removing CPR from a recruit phase would delete the
    # department's CPR requirement out from under every other user of it.
    # Defaults True because every link that predates this column was created by
    # the inline flow.
    owns_requirement: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=sa_true()
    )

    # Program-Specific Customization
    # Shown to the member on their progress page in place of the requirement's
    # own (department-wide) description.
    program_specific_description: Mapped[Optional[str]] = mapped_column(Text)
    # The requirement is due this many days after the member's cycle began
    # (their enrollment, or the latest reset). The due date is derived on
    # every read from the current value, never stored per member, so an edit
    # here moves every enrolled member's date at once — see
    # app/services/program_requirement_deadlines.py.
    custom_deadline_days: Mapped[Optional[int]] = mapped_column(Integer)

    # Emailed (and put in the bell) to the member when they complete this
    # requirement — once per completion, not on every progress edit.
    notification_message: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    # Relationships
    program: Mapped["TrainingProgram"] = relationship(
        "TrainingProgram", back_populates="program_requirements"
    )
    phase: Mapped[Optional["ProgramPhase"]] = relationship(
        "ProgramPhase", back_populates="requirements"
    )
    requirement: Mapped["TrainingRequirement"] = relationship("TrainingRequirement")

    __table_args__ = (
        Index("idx_prog_req_program", "program_id"),
        Index("idx_prog_req_phase", "phase_id"),
    )

    def __repr__(self):
        return f"<ProgramRequirement(program_id={self.program_id}, requirement_id={self.requirement_id})>"


class ProgramMilestone(Base):
    """
    Program Milestone model

    Defines milestones/checkpoints within a program or phase.
    """

    __tablename__ = "program_milestones"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    program_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_programs.id", ondelete="CASCADE"),
        nullable=False,
    )
    phase_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("program_phases.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )

    # Milestone Details
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Trigger
    completion_percentage_threshold: Mapped[Optional[float]] = mapped_column(
        Float
    )  # Trigger at X% complete (e.g., 50.0)

    # Notification
    notification_message: Mapped[Optional[str]] = mapped_column(
        Text
    )  # Message to display/send when milestone reached

    # Verification
    requires_verification: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )  # Officer must verify
    verification_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Completion items (``items``) are joined to the percentage by AND, always.
    # This only says how the items combine among themselves: every one of them
    # ("all") or at least one ("any"). A department wanting "A or B" as two
    # separate notices creates two milestones.
    item_match_mode: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
        default=MilestoneItemMatchMode.ALL.value,
        server_default=MilestoneItemMatchMode.ALL.value,
    )
    # False: an item counts only when completed on or after the start of the
    # member's current cycle (their enrollment, or the latest reset), so a
    # re-enrolled or reset member earns the milestone again. True: a
    # completion from any time counts.
    counts_prior_completions: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=sa_false()
    )

    # Recipients. The member is notified by default, which is the behavior
    # every milestone had before recipients could be chosen.
    notify_member: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=sa_true()
    )
    # Position ids (Chief, Training Officer, Quartermaster, ...): everyone
    # holding one is told. Resolved when the milestone is reached, so a new
    # holder of the position is included and a former one is not.
    notify_position_ids: Mapped[Optional[list[str]]] = mapped_column(JSON)
    notify_user_ids: Mapped[Optional[list[str]]] = mapped_column(JSON)
    # Added to the officers' notice, which names the member; the member's own
    # notice uses notification_message instead.
    officer_message: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    # Relationships
    phase: Mapped[Optional["ProgramPhase"]] = relationship(
        "ProgramPhase", back_populates="milestones"
    )
    items: Mapped[list["ProgramMilestoneItem"]] = relationship(
        "ProgramMilestoneItem",
        back_populates="milestone",
        cascade="all, delete-orphan",
        order_by="ProgramMilestoneItem.sort_order",
    )

    __table_args__ = (Index("idx_milestone_program", "program_id"),)

    def __repr__(self):
        return f"<ProgramMilestone(name={self.name}, threshold={self.completion_percentage_threshold})>"


class ProgramMilestoneItem(Base):
    """A course, skills test or knowledge test a milestone waits for.

    Exactly one of the three target columns is set, matching ``item_type``;
    the service enforces it on every write. CASCADE on each target: an item
    whose course or test is deleted outright has nothing left to complete, and
    keeping it would leave an "all" milestone that can never be reached.
    """

    __tablename__ = "program_milestone_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    milestone_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("program_milestones.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    item_type: Mapped[str] = mapped_column(String(20), nullable=False)
    course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    skill_template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("skill_templates.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    knowledge_test_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_tests.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    sort_order: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    milestone: Mapped["ProgramMilestone"] = relationship(
        "ProgramMilestone", back_populates="items"
    )

    @property
    def target_id(self) -> Optional[str]:
        return self.course_id or self.skill_template_id or self.knowledge_test_id

    def __repr__(self):
        return f"<ProgramMilestoneItem(type={self.item_type}, id={self.target_id})>"


class ProgramMilestoneAchievement(Base):
    """One enrollment's record of meeting one milestone.

    The unique (milestone, enrollment) pair is what makes a milestone fire at
    most once per enrollment: the progress write, the skills and knowledge test
    hooks and the scheduled sweep can all evaluate the same member at once,
    and only the one whose insert lands sends anything. A cycle reset deletes
    the enrollment's rows so the new cycle earns its milestones again; a new
    enrollment has none to begin with.
    """

    __tablename__ = "program_milestone_achievements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    milestone_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("program_milestones.id", ondelete="CASCADE"),
        nullable=False,
    )
    enrollment_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("program_enrollments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    outcome: Mapped[str] = mapped_column(String(20), nullable=False)
    reached_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        UniqueConstraint(
            "milestone_id", "enrollment_id", name="uq_milestone_achievement"
        ),
    )

    def __repr__(self):
        return (
            f"<ProgramMilestoneAchievement(milestone={self.milestone_id}, "
            f"enrollment={self.enrollment_id}, outcome={self.outcome})>"
        )


class ProgramEnrollment(Base):
    """
    Program Enrollment model

    Tracks member enrollment in training programs.
    """

    __tablename__ = "program_enrollments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    program_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_programs.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Enrollment Details
    enrolled_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=func.now()
    )
    target_completion_date: Mapped[Optional[date]] = mapped_column(
        Date
    )  # Calculated from time_limit_days

    # Current Progress
    current_phase_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("program_phases.id", ondelete="SET NULL"), nullable=True
    )
    progress_percentage: Mapped[Optional[float]] = mapped_column(
        Float, default=0.0
    )  # Overall program completion percentage

    # Status
    status: Mapped[EnrollmentStatus] = mapped_column(
        Enum(EnrollmentStatus, values_callable=lambda x: [e.value for e in x]),
        default=EnrollmentStatus.ACTIVE,
        index=True,
        nullable=False,
        server_default="active",
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    # Why an officer completed the enrollment by hand
    # (TrainingProgramService.complete_enrollment_manually); NULL for an
    # automatic completion. Cleared on every move out of COMPLETED, so a reason
    # never outlives the completion it explains. Also kept in the audit log.
    completion_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    withdrawn_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    withdrawal_reason: Mapped[Optional[str]] = mapped_column(Text)

    # Free-text note captured when an officer enrols the member. Part of the
    # enrollment request/response contract (ProgramEnrollmentBase.notes) since
    # the schema was written, but the column was never added — so
    # enroll_member()'s `notes=` kwarg raised TypeError and every enrollment
    # attempt 500'd.
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # Deadline Tracking
    deadline_warning_sent: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )
    deadline_warning_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )
    # Throttle for "falling behind" alerts so the weekly sweep doesn't re-notify
    # the same struggling member every run.
    struggling_alert_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )

    # Start of the CURRENT cycle. Equal to enrolled_at until a recert reset, then
    # advanced to the reset time so pace/behind-schedule heuristics measure the
    # fresh cycle rather than the original enrollment (which would flag a member
    # as instantly overdue the moment their new cycle begins). Falls back to
    # enrolled_at when null (pre-existing enrollments).
    cycle_started_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )

    # Recertification cycle tracking (see TrainingProgram.recert_enabled).
    # When today reaches next_recert_reset_at, the enrollment is auto-reset for
    # a new cycle and the date is advanced to the following deadline.
    next_recert_reset_at: Mapped[Optional[date]] = mapped_column(Date, index=True)
    last_recert_reset_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    enrolled_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )  # Who enrolled the member

    # Relationships
    program: Mapped["TrainingProgram"] = relationship(
        "TrainingProgram", back_populates="enrollments"
    )
    current_phase: Mapped[Optional["ProgramPhase"]] = relationship(
        "ProgramPhase", foreign_keys=[current_phase_id]
    )
    requirement_progress: Mapped[list["RequirementProgress"]] = relationship(
        "RequirementProgress", back_populates="enrollment", cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index("idx_enrollment_user", "user_id", "status"),
        Index("idx_enrollment_program", "program_id", "status"),
        Index("idx_enrollment_deadline", "target_completion_date"),
    )

    def __repr__(self):
        return f"<ProgramEnrollment(user_id={self.user_id}, program_id={self.program_id}, status={self.status})>"


class RequirementProgress(Base):
    """
    Requirement Progress model

    Tracks individual requirement progress within a program enrollment.
    """

    __tablename__ = "requirement_progress"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    enrollment_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("program_enrollments.id", ondelete="CASCADE"),
        nullable=False,
    )
    requirement_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Progress Tracking
    status: Mapped[RequirementProgressStatus] = mapped_column(
        Enum(RequirementProgressStatus, values_callable=lambda x: [e.value for e in x]),
        default=RequirementProgressStatus.NOT_STARTED,
        index=True,
        nullable=False,
        server_default="not_started",
    )
    progress_value: Mapped[Optional[float]] = mapped_column(
        Float, default=0.0
    )  # Hours completed, calls responded, etc.
    progress_percentage: Mapped[Optional[float]] = mapped_column(
        Float, default=0.0
    )  # Calculated percentage

    # Details
    progress_notes: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON)

    # Completion
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    verified_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    verification_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Per-requirement deadline bookkeeping (ProgramRequirement.custom_deadline_days).
    # Each marker names the due date a notice was sent for rather than
    # recording that "a notice was sent": the due date is derived from the
    # program's current setting, so when an officer changes it the markers
    # stop matching and the reminders resume for the new date.
    due_warning_sent_for: Mapped[Optional[date]] = mapped_column(Date)
    # The days-before offset of that warning, so each step of the program's
    # reminder ramp (30/14/7 …) goes out once and a missed day never replays
    # the earlier, less urgent ones.
    due_warning_days_before: Mapped[Optional[int]] = mapped_column(Integer)
    overdue_notice_sent_for: Mapped[Optional[date]] = mapped_column(Date)
    # Set when the requirement's completion message went out; cleared when the
    # row leaves the completed state, so a re-completion after a reset is
    # announced again but an edit to an already-complete row is not.
    completion_notice_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Relationships
    enrollment: Mapped["ProgramEnrollment"] = relationship(
        "ProgramEnrollment",
        back_populates="requirement_progress",
    )
    # The TrainingRequirement this progress tracks (FK: requirement_id).
    # update_requirement_progress() eager-loads this to compute the
    # type-aware completion percentage, so the relationship must exist.
    requirement: Mapped["TrainingRequirement"] = relationship("TrainingRequirement")

    if TYPE_CHECKING:
        # Not a column. TrainingProgramService flags rows whose requirement is
        # read from compliance rather than hand-entered. Declared only for the
        # type checker: an annotation SQLAlchemy sees would have to be mapped.
        reads_compliance: bool

    __table_args__ = (
        Index(
            "idx_progress_enrollment",
            "enrollment_id",
            "status",
        ),
        Index("idx_progress_requirement", "requirement_id"),
    )

    def __repr__(self):
        return f"<RequirementProgress(enrollment_id={self.enrollment_id}, status={self.status}, progress={self.progress_percentage}%)>"


class ProgressCreditSource(str, enum.Enum):
    """Where a unit of requirement progress originated.

    Every automated feed that accrues numeric progress toward a requirement
    (hours/shifts/calls/courses) tags its credit with one of these. Together
    with the originating record's id, it forms the idempotency key that stops a
    single real training from being counted twice — whether from a retry, a
    re-sync, or a re-finalized session.
    """

    TRAINING_SESSION = "training_session"
    SHIFT_REPORT = "shift_report"
    EXTERNAL_IMPORT = "external_import"
    OFFICER_APPLY = "officer_apply"
    SHIFT_EVALUATION = "shift_evaluation"


class RequirementProgressCredit(Base):
    """Idempotency ledger for automated requirement-progress credit.

    One row per (progress, source record) accrual. The unique constraint on
    (progress_id, source_type, source_id) is the safeguard: an automated feed
    that tries to apply the same source a second time is rejected at the DB
    level, so replays and cross-feed reprocessing cannot double-credit. Each row
    also records the units it contributed, which is what lets an officer cleanly
    un-apply a single credit later (see revoke path) without recomputing the
    whole enrollment by hand.
    """

    __tablename__ = "requirement_progress_credits"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    progress_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("requirement_progress.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_type: Mapped[ProgressCreditSource] = mapped_column(
        Enum(
            ProgressCreditSource,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
    )
    # Id of the originating record (training session, shift report, imported
    # training record, etc.). Kept as a plain string so any feed's identifier
    # fits without a cross-table FK.
    source_id: Mapped[str] = mapped_column(String(64), nullable=False)
    units: Mapped[float] = mapped_column(
        Float, nullable=False, default=0.0, server_default="0.0"
    )

    # Provenance snapshots for zero-unit sign-offs. These let reversal restore
    # only state that this entry actually changed.
    previous_status: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    phase_before_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    phase_after_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    applied_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "progress_id",
            "source_type",
            "source_id",
            name="uq_progress_credit_source",
        ),
    )

    def __repr__(self):
        return (
            f"<RequirementProgressCredit(progress_id={self.progress_id}, "
            f"source={self.source_type}:{self.source_id}, units={self.units})>"
        )


class SkillEvaluation(Base):
    """
    Skill Evaluation model

    Defines skills that require evaluation/checkoff.
    """

    __tablename__ = "skill_evaluations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Skill Details
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    category: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # e.g., "Firefighting", "EMS", "Driver", "Officer"

    # Evaluation Criteria
    evaluation_criteria: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of criteria to evaluate
    passing_requirements: Mapped[Optional[str]] = mapped_column(
        Text
    )  # What constitutes passing

    # Linked Programs
    required_for_programs: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Program IDs that require this skill

    # Configurable evaluator permissions — training officer/chief sets who may sign off
    # Format: {"type": "roles", "roles": ["shift_leader", "driver_trainer"]}
    #      or {"type": "specific_users", "user_ids": ["uuid1", "uuid2"]}
    #      or null → any user with training.manage permission
    allowed_evaluators: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )

    # Status
    active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (Index("idx_skill_org_category", "organization_id", "category"),)

    def __repr__(self):
        return f"<SkillEvaluation(name={self.name}, category={self.category})>"


class SkillCheckoff(Base):
    """
    Skill Checkoff model

    Records individual skill evaluations.
    """

    __tablename__ = "skill_checkoffs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    skill_evaluation_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("skill_evaluations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Evaluation Details
    evaluator_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(
        String(20), nullable=False
    )  # pending, passed, failed

    # Training context — links checkoff to the session and apparatus used
    session_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_sessions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    apparatus_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("apparatus.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    conditions: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )  # Environmental context: {"time_of_day", "weather", "road_conditions", etc.}

    # Results
    evaluation_results: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Detailed results for each criterion
    score: Mapped[Optional[float]] = mapped_column(Float)  # Overall score if applicable
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    evaluated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), default=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        Index("idx_checkoff_user", "user_id"),
        Index("idx_checkoff_skill", "skill_evaluation_id"),
    )

    def __repr__(self):
        return f"<SkillCheckoff(user_id={self.user_id}, skill_id={self.skill_evaluation_id}, status={self.status})>"


# ============================================
# Shift Completion Reports
# ============================================


class ShiftCompletionReport(Base):
    """
    Shift Completion Report model

    Allows shift officers to report on a trainee's experience during a shift.
    Feeds into pipeline requirement progress for shift-based and call-based requirements.
    """

    __tablename__ = "shift_completion_reports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Shift context
    shift_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("shifts.id", ondelete="SET NULL"), nullable=True
    )
    shift_date: Mapped[date] = mapped_column(Date, nullable=False)

    # People
    trainee_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    # SET NULL, not CASCADE: the report is the trainee's record, and the
    # filing officer is only its attribution. Under CASCADE, permanently
    # deleting a field training officer silently deleted every report they had
    # filed on other members. NULL reads as "a former member" (Pitfall #2:
    # SET NULL needs nullable=True).
    officer_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Shift details
    hours_on_shift: Mapped[float] = mapped_column(Float, nullable=False)
    calls_responded: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default="0"
    )
    call_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Array of incident types responded to

    # Performance observations (narratives encrypted at rest via AES-256)
    performance_rating: Mapped[Optional[int]] = mapped_column(Integer)  # 1-5 scale
    areas_of_strength: Mapped[Optional[str]] = mapped_column(EncryptedText)
    areas_for_improvement: Mapped[Optional[str]] = mapped_column(EncryptedText)
    officer_narrative: Mapped[Optional[str]] = mapped_column(
        EncryptedText
    )  # Free-form description of the shift experience

    # Skills observed
    skills_observed: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # Array of { skill_name, demonstrated: bool, notes }
    tasks_performed: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # Array of { task, description }

    # Audit trail for auto-populated fields
    data_sources: Mapped[Optional[dict[str, str]]] = mapped_column(
        JSON
    )  # e.g. {"hours_on_shift": "shift_attendance", "calls_responded": "shift_calls"}

    # Pipeline linkage
    enrollment_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("program_enrollments.id", ondelete="SET NULL"),
        nullable=True,
    )
    requirements_progressed: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # Array of { requirement_progress_id, value_added }

    # Review workflow — reports can require approval before trainee visibility
    review_status: Mapped[str] = mapped_column(
        String(20), default="approved", nullable=False, server_default="approved"
    )  # draft, pending_review, approved, flagged
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reviewer_notes: Mapped[Optional[str]] = mapped_column(
        EncryptedText, nullable=True
    )  # Internal notes from reviewer, never shown to trainee
    review_history: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )  # Array of { status, reviewer_id, reviewer_name, notes, timestamp }

    # Trainee acknowledgment
    trainee_acknowledged: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    trainee_acknowledged_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )
    trainee_comments: Mapped[Optional[str]] = mapped_column(
        EncryptedText(MEDIUMTEXT_LENGTH)
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships for name resolution
    trainee: Mapped["User"] = relationship(
        "User", foreign_keys=[trainee_id], lazy="joined"
    )
    officer: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[officer_id], lazy="joined"
    )
    reviewer: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[reviewed_by], lazy="joined"
    )

    if TYPE_CHECKING:
        # Not columns. ShiftCompletionService stamps the shift's apparatus label
        # and start time on loaded reports for the response. Declared only for
        # the type checker: an annotation SQLAlchemy sees would have to be
        # mapped.
        shift_label: Optional[str]
        shift_start_time: Optional[datetime]
        # Set by update_report when an edit restated the credit of an approved
        # report (review off), for the endpoint's audit entry.
        credit_restatement: Optional[dict[str, Any]]

    __table_args__ = (
        Index("idx_shift_report_trainee", "trainee_id", "shift_date"),
        Index("idx_shift_report_officer", "officer_id"),
        Index("idx_shift_report_enrollment", "enrollment_id"),
        Index(
            "idx_shift_report_org_date",
            "organization_id",
            "shift_date",
        ),
        Index(
            "idx_shift_report_review",
            "organization_id",
            "review_status",
        ),
        UniqueConstraint(
            "shift_id",
            "trainee_id",
            name="uq_shift_report_shift_trainee",
        ),
    )

    @property
    def trainee_name(self) -> str | None:
        return self.trainee.full_name if self.trainee else None

    @property
    def officer_name(self) -> str | None:
        return self.officer.full_name if self.officer else None

    @property
    def reviewer_name(self) -> str | None:
        return self.reviewer.full_name if self.reviewer else None

    def __repr__(self):
        return f"<ShiftCompletionReport(trainee={self.trainee_id}, date={self.shift_date}, officer={self.officer_id})>"


# ============================================
# Training Module Configuration (Member Visibility)
# ============================================


#: The practical-skills systems a department can choose between, the first
#: being what an unset choice reads as.
PRACTICAL_SKILLS_METHODS: tuple[str, ...] = ("skills_testing", "shift_signoffs")
DEFAULT_PRACTICAL_SKILLS_METHOD = PRACTICAL_SKILLS_METHODS[0]


class TrainingModuleConfig(Base):
    """
    Training Module Configuration model

    Organization-level configuration controlling what training data members
    can see about themselves. Each field group can be toggled on/off.
    Training officers and chiefs always see everything regardless of settings.
    """

    __tablename__ = "training_module_configs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )

    # -- Member visibility: what members see on their own training page --

    # Training records & history
    show_training_history: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    show_training_hours: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    show_certification_status: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )

    # Pipeline / program progress
    show_pipeline_progress: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    show_requirement_details: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )

    # Shift completion reports
    show_shift_reports: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    show_shift_stats: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )

    # Officer-written content visibility to members
    show_officer_narrative: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )  # Officer narrative on shift reports
    show_performance_rating: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )  # 1-5 star ratings
    show_areas_of_strength: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    show_areas_for_improvement: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    show_skills_observed: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )

    # Skills-test results: the department-wide default for what the person
    # tested may see of their own scorecard, and when. Templates and individual
    # tests may override both. Defaults preserve the behavior members already
    # have — the full scorecard as soon as the examiner submits — so enabling
    # nothing changes nothing; a department that wants results withheld or
    # redacted opts in.
    skills_result_disclosure: Mapped[Optional[str]] = mapped_column(
        String(20), default="full", server_default="full"
    )
    skills_result_release: Mapped[Optional[str]] = mapped_column(
        String(20), default="on_completion", server_default="on_completion"
    )

    # Which of the two practical-skills systems the department runs:
    # "skills_testing" (station sheets, scored and validated) or
    # "shift_signoffs" (skills ticked as demonstrated on a shift report, which
    # raise competency). The other system's screens are hidden and it records
    # nothing new; its existing data is kept. NULL is "never chosen" and reads
    # as skills_testing — see PRACTICAL_SKILLS_METHODS.
    practical_skills_method: Mapped[Optional[str]] = mapped_column(
        String(30), nullable=True
    )

    # Shift evaluations. The general form is for members in no training
    # program who sat in one of its evaluated seats; NULL mode reads as "off"
    # (GENERAL_EVALUATION_MODES in app/models/shift_evaluation.py), so a
    # department that never chose one evaluates nobody new on upgrade.
    general_shift_evaluation_template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "shift_evaluation_templates.id",
            ondelete="SET NULL",
            name="fk_training_module_configs_general_shift_evaluation_template",
        ),
        nullable=True,
    )
    general_shift_evaluation_mode: Mapped[Optional[str]] = mapped_column(
        String(20), nullable=True
    )
    # Whether one evaluation on a shift counts for every program the member is
    # enrolled in, rather than one evaluation per program.
    one_shift_evaluation_for_multiple_programs: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )
    # Days after an outside shift ends that a preceptor link stays open.
    shift_evaluation_link_days: Mapped[int] = mapped_column(
        Integer, default=7, server_default="7", nullable=False
    )

    # Self-reported submissions
    show_submission_history: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )

    # Reports access
    allow_member_report_export: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )  # Can members download their own data

    # Shift report review workflow
    report_review_required: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )  # Must reports be approved before trainee can see?
    report_review_role: Mapped[str] = mapped_column(
        String(50),
        default="training_officer",
        nullable=False,
        server_default="training_officer",
    )  # Who reviews: training_officer, captain, chief

    # Rating customization
    rating_label: Mapped[str] = mapped_column(
        String(100),
        default="Performance Rating",
        nullable=False,
        server_default="Performance Rating",
    )  # Custom label for the rating field
    rating_scale_type: Mapped[str] = mapped_column(
        String(20), default="stars", nullable=False, server_default="stars"
    )  # stars, competency, custom
    rating_scale_labels: Mapped[Optional[dict[str, str]]] = mapped_column(
        JSON, nullable=True
    )  # {"1":"Unsatisfactory","2":"Developing","3":"Competent","4":"Proficient","5":"Exemplary"}

    # Per-apparatus-type skills and tasks mapping
    # {"engine": ["Pump operations", ...], "ladder": ["Ventilation", ...]}
    apparatus_type_skills: Mapped[Optional[dict[str, list[str]]]] = mapped_column(
        JSON, nullable=True
    )
    apparatus_type_tasks: Mapped[Optional[dict[str, list[str]]]] = mapped_column(
        JSON, nullable=True
    )

    # Report form sections — which optional sections appear on the form
    form_show_performance_rating: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    form_show_areas_of_strength: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    form_show_areas_for_improvement: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    form_show_officer_narrative: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    form_show_skills_observed: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    form_show_tasks_performed: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    form_show_call_types: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )

    # Feature toggles
    shift_reports_enabled: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True, server_default="1"
    )
    shift_reports_include_training: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True, server_default="1"
    )

    # Shift review defaults (configurable by training officers)
    shift_review_call_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # Org-approved incident types, e.g. ["Structure Fire", "EMS/Medical", ...]
    shift_review_default_skills: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # Default skills checklist, e.g. ["SCBA donning/doffing", ...]
    shift_review_default_tasks: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # Default tasks to track, e.g. ["Apparatus check-off", ...]

    # Manual shift entry (fallback for orgs without scheduling module)
    manual_entry_enabled: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False, server_default="0"
    )
    manual_entry_require_apparatus: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True, server_default="1"
    )
    manual_entry_apparatus_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # BasicApparatus IDs available for selection; null = all active
    manual_entry_default_start_time: Mapped[Optional[str]] = mapped_column(
        String(5), nullable=True
    )  # HH:MM format, e.g. "08:00"
    manual_entry_default_duration_hours: Mapped[Optional[float]] = mapped_column(
        Float, nullable=True
    )  # Default shift duration for pre-fill

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    def __repr__(self):
        return f"<TrainingModuleConfig(org_id={self.organization_id})>"

    def to_visibility_dict(self):
        """Return a dictionary of all visibility settings for frontend consumption.

        Boolean columns added after initial rows may be NULL in the DB;
        coerce them to their intended defaults so callers always see
        ``True``/``False``, never ``None``.
        """

        def _b(val, default=True):
            return val if val is not None else default

        return {
            "show_training_history": _b(self.show_training_history),
            "show_training_hours": _b(self.show_training_hours),
            "show_certification_status": _b(self.show_certification_status),
            "show_pipeline_progress": _b(self.show_pipeline_progress),
            "show_requirement_details": _b(self.show_requirement_details),
            "show_shift_reports": _b(self.show_shift_reports),
            "show_shift_stats": _b(self.show_shift_stats),
            "show_officer_narrative": _b(self.show_officer_narrative, False),
            "show_performance_rating": _b(self.show_performance_rating),
            "show_areas_of_strength": _b(self.show_areas_of_strength),
            "show_areas_for_improvement": _b(self.show_areas_for_improvement),
            "show_skills_observed": _b(self.show_skills_observed),
            "show_submission_history": _b(self.show_submission_history),
            "skills_result_disclosure": self.skills_result_disclosure or "full",
            "skills_result_release": self.skills_result_release or "on_completion",
            "allow_member_report_export": _b(self.allow_member_report_export),
            "report_review_required": _b(self.report_review_required, False),
            "report_review_role": self.report_review_role or "training_officer",
            "rating_label": self.rating_label or "Performance Rating",
            "rating_scale_type": self.rating_scale_type or "stars",
            "rating_scale_labels": self.rating_scale_labels,
        }


# ============================================
# Self-Reported Training
# ============================================


class SubmissionStatus(str, enum.Enum):
    """Status of a self-reported training submission"""

    DRAFT = "draft"
    PENDING_REVIEW = "pending_review"
    APPROVED = "approved"
    REJECTED = "rejected"
    REVISION_REQUESTED = "revision_requested"


class SelfReportConfig(Base):
    """
    Self-Report Configuration model

    Organization-level configuration for what fields are required when
    members self-report training, and whether officer approval is needed.
    """

    __tablename__ = "self_report_configs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )

    # Approval Settings
    require_approval: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )  # Require training officer approval
    auto_approve_under_hours: Mapped[Optional[float]] = mapped_column(
        Float, nullable=True
    )  # Auto-approve if under X hours (null = never auto-approve)
    approval_deadline_days: Mapped[int] = mapped_column(
        Integer, default=14, nullable=False, server_default="14"
    )  # Days officers have to review

    # Notification Settings
    notify_officer_on_submit: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )  # Email training officer when submission arrives
    notify_member_on_decision: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )  # Email member when approved/rejected

    # Field Configuration (JSON)
    # Each key is a field name, value is { "visible": bool, "required": bool, "label": str }
    # e.g. {"course_name": {"visible": true, "required": true, "label": "Course/Class Name"}, ...}
    field_config: Mapped[dict[str, dict[str, Any]]] = mapped_column(
        JSON,
        nullable=False,
        default=lambda: {
            "course_name": {
                "visible": True,
                "required": True,
                "label": "Course / Class Name",
            },
            "training_type": {
                "visible": True,
                "required": True,
                "label": "Training Type",
            },
            "completion_date": {
                "visible": True,
                "required": True,
                "label": "Date Completed",
            },
            "hours_completed": {
                "visible": True,
                "required": True,
                "label": "Hours Completed",
            },
            "credit_hours": {
                "visible": True,
                "required": False,
                "label": "Credit Hours",
            },
            "instructor": {
                "visible": True,
                "required": False,
                "label": "Instructor Name",
            },
            "location": {
                "visible": True,
                "required": False,
                "label": "Location / Facility",
            },
            "description": {
                "visible": True,
                "required": False,
                "label": "Description / Notes",
            },
            "category_id": {
                "visible": True,
                "required": False,
                "label": "Training Category",
            },
            "certification_number": {
                "visible": True,
                "required": False,
                "label": "Certificate / ID Number",
            },
            "issuing_agency": {
                "visible": True,
                "required": False,
                "label": "Issuing Agency",
            },
            "attachments": {
                "visible": True,
                "required": False,
                "label": "Supporting Documents",
            },
        },
    )

    # Allowed training types for self-reporting (null = all types allowed)
    allowed_training_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )

    # Maximum hours per submission (null = no limit)
    max_hours_per_submission: Mapped[Optional[float]] = mapped_column(
        Float, nullable=True
    )

    # Instructions displayed to members
    member_instructions: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Days a decided (approved or rejected) submission's certificate files
    # are kept after the decision; null = keep indefinitely, which is what
    # every department had before this setting existed. Read by the
    # self_report_attachment_retention scheduled task
    # (app/services/self_report_attachment_retention.py).
    attachment_retention_days: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    def __repr__(self):
        return f"<SelfReportConfig(org_id={self.organization_id}, require_approval={self.require_approval})>"


class TrainingSubmission(Base):
    """
    Training Submission model

    Tracks self-reported training from members. Once approved, a
    TrainingRecord is created from the submission data.
    """

    __tablename__ = "training_submissions"
    # Lets the two display names below be declared as plain attributes rather
    # than columns. Anything else on this class still needs Mapped[...].
    __allow_unmapped__ = True

    # Not stored. TrainingSubmissionService._attach_submitter_names resolves
    # them for the review queue, which TrainingSubmissionResponse reads with
    # from_attributes; the model has no relationship to User to read them from.
    submitter_name: Optional[str] = None
    recorder_name: Optional[str] = None

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    submitted_by: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Training Details
    course_name: Mapped[str] = mapped_column(String(255), nullable=False)
    course_code: Mapped[Optional[str]] = mapped_column(String(50))
    training_type: Mapped[TrainingType] = mapped_column(
        Enum(TrainingType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Dates and Hours
    completion_date: Mapped[date] = mapped_column(Date, nullable=False)
    # The member reports a start time and a length; hours are derived from the
    # pair. Keeping the start means the officer sees when the class ran, and
    # an edit does not have to invent one.
    start_time: Mapped[Optional[time]] = mapped_column(Time)
    hours_completed: Mapped[float] = mapped_column(Float, nullable=False)
    credit_hours: Mapped[Optional[float]] = mapped_column(Float)

    # Instructor and Location
    instructor: Mapped[Optional[str]] = mapped_column(String(255))
    location: Mapped[Optional[str]] = mapped_column(String(255))

    # Certification Details
    certification_number: Mapped[Optional[str]] = mapped_column(String(100))
    issuing_agency: Mapped[Optional[str]] = mapped_column(String(255))
    expiration_date: Mapped[Optional[date]] = mapped_column(Date)

    # Category Linkage
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Supporting Documents
    # Older rows hold bare file URL strings; uploads store attachment dicts.
    attachments: Mapped[Optional[list[str | dict[str, Any]]]] = mapped_column(JSON)

    # Submission Status
    status: Mapped[SubmissionStatus] = mapped_column(
        Enum(SubmissionStatus, values_callable=lambda x: [e.value for e in x]),
        default=SubmissionStatus.PENDING_REVIEW,
        nullable=False,
        index=True,
        server_default="pending_review",
    )

    # Review Details
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    reviewer_notes: Mapped[Optional[str]] = mapped_column(
        Text
    )  # Officer notes on approval/rejection

    # Link to created TrainingRecord (populated on approval)
    training_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Crew-recorded training. A shift officer who ran (or oversaw) a drill files
    # one submission per member present, all sharing ``crew_batch_id``, so the
    # training officer can approve the crew in one action. ``submitted_by`` is
    # still the member credited; ``recorded_by`` is the officer who vouched for
    # it, and is barred from approving it. NULL on every self-reported row.
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    crew_batch_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True, index=True
    )
    shift_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("shifts.id", ondelete="SET NULL"), nullable=True
    )

    # Timestamps
    submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Chosen by the device before its first attempt to send, and repeated on
    # every resend. A submission queued offline is sent again whenever its
    # answer did not arrive (a dropped connection, the client's 30s timeout),
    # including when the server had already stored it; under auto-approval
    # that second copy became a second training record and the hours counted
    # twice. Unique per member, and NULL for submissions made without one,
    # which MySQL's unique index allows any number of.
    client_request_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # Relationships
    training_record: Mapped[Optional["TrainingRecord"]] = relationship("TrainingRecord")

    __table_args__ = (
        Index("idx_submission_org_status", "organization_id", "status"),
        Index("idx_submission_user", "submitted_by", "status"),
        Index("idx_submission_date", "completion_date"),
        UniqueConstraint(
            "submitted_by",
            "client_request_id",
            name="uq_submission_member_client_request",
        ),
    )

    def __repr__(self):
        return f"<TrainingSubmission(course={self.course_name}, status={self.status}, by={self.submitted_by})>"


# ============================================
# External Training Integration
# ============================================


class ExternalProviderType(str, enum.Enum):
    """Supported external training providers"""

    VECTOR_SOLUTIONS = "vector_solutions"
    TARGET_SOLUTIONS = "target_solutions"
    LEXIPOL = "lexipol"
    I_AM_RESPONDING = "i_am_responding"
    CUSTOM_API = "custom_api"


class SyncStatus(str, enum.Enum):
    """Status of sync operations"""

    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    FAILED = "failed"
    PARTIAL = "partial"  # Some records synced, some failed


class ExternalTrainingProvider(Base):
    """
    External Training Provider model

    Configuration for connecting to external training platforms like
    Vector Solutions, Target Solutions, Lexipol, etc.
    """

    __tablename__ = "external_training_providers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Provider Details
    name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # Display name: "Vector Solutions", "Target Solutions"
    provider_type: Mapped[ExternalProviderType] = mapped_column(
        Enum(ExternalProviderType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    description: Mapped[Optional[str]] = mapped_column(Text)

    # API Configuration (encrypted)
    api_base_url: Mapped[Optional[str]] = mapped_column(
        String(500)
    )  # Base URL for API calls
    api_key: Mapped[Optional[str]] = mapped_column(Text)  # Encrypted API key
    api_secret: Mapped[Optional[str]] = mapped_column(
        Text
    )  # Encrypted API secret (if needed)
    client_id: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # OAuth client ID (if needed)
    client_secret: Mapped[Optional[str]] = mapped_column(
        Text
    )  # Encrypted OAuth client secret (if needed)

    # Authentication Type
    auth_type: Mapped[Optional[str]] = mapped_column(
        String(50), default="api_key"
    )  # api_key, oauth2, basic

    # Additional Configuration (JSON)
    config: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Provider-specific config like endpoints, headers, etc.
    # Example: {"records_endpoint": "/api/v1/records", "page_size": 500}

    # Sync Settings
    auto_sync_enabled: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    sync_interval_hours: Mapped[Optional[int]] = mapped_column(
        Integer, default=24
    )  # How often to auto-sync
    last_sync_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    next_sync_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Default Category Mapping
    default_category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Status
    active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)
    connection_verified: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    last_connection_test: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )
    connection_error: Mapped[Optional[str]] = mapped_column(
        Text
    )  # Last connection error message

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    category_mappings: Mapped[list["ExternalCategoryMapping"]] = relationship(
        "ExternalCategoryMapping",
        back_populates="provider",
        cascade="all, delete-orphan",
    )
    course_mappings: Mapped[list["ExternalCourseMapping"]] = relationship(
        "ExternalCourseMapping",
        back_populates="provider",
        cascade="all, delete-orphan",
    )
    sync_history: Mapped[list["ExternalTrainingSyncLog"]] = relationship(
        "ExternalTrainingSyncLog",
        back_populates="provider",
        cascade="all, delete-orphan",
    )
    imported_records: Mapped[list["ExternalTrainingImport"]] = relationship(
        "ExternalTrainingImport",
        back_populates="provider",
        cascade="all, delete-orphan",
    )

    __table_args__ = (
        Index("idx_ext_provider_org", "organization_id", "active"),
        Index("idx_ext_provider_type", "provider_type"),
    )

    def __repr__(self):
        return (
            f"<ExternalTrainingProvider(name={self.name}, type={self.provider_type})>"
        )


class ExternalCategoryMapping(Base):
    """
    External Category Mapping model

    Maps categories from external training platforms to internal TrainingCategories.
    """

    __tablename__ = "external_category_mappings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    provider_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("external_training_providers.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # External Category Info
    external_category_id: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # ID from external system
    external_category_name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # Name from external system
    external_category_code: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # Code from external system (if available)

    # Internal Category Mapping
    internal_category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Mapping Status
    is_mapped: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )  # Has been mapped to internal category
    auto_mapped: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )  # Was mapped automatically vs manually

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    mapped_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    provider: Mapped["ExternalTrainingProvider"] = relationship(
        "ExternalTrainingProvider", back_populates="category_mappings"
    )
    internal_category: Mapped[Optional["TrainingCategory"]] = relationship(
        "TrainingCategory"
    )

    __table_args__ = (
        Index("idx_ext_mapping_external", "provider_id", "external_category_id"),
    )

    def __repr__(self):
        return f"<ExternalCategoryMapping(external={self.external_category_name}, internal_id={self.internal_category_id})>"


class ExternalCourseMapping(Base):
    """
    Maps a provider's course id to a course in the department's library.

    Target Solutions reissues a course under a new Course ID when it publishes
    a new version (a new HIPAA video, a re-accredited CAPCE course). Requirements
    link to the library course, never to a provider id, so mapping each version
    here keeps one annual requirement satisfied by whichever version a member
    took. Imports set ``TrainingRecord.course_id`` from this mapping.
    """

    __tablename__ = "external_course_mappings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    provider_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("external_training_providers.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    external_course_id: Mapped[str] = mapped_column(String(255), nullable=False)
    external_course_name: Mapped[str] = mapped_column(String(500), nullable=False)

    internal_course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="SET NULL"),
        nullable=True,
    )
    is_mapped: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # When training officers were emailed about this course, so a later sync
    # does not email them again.
    notified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    mapped_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    provider: Mapped["ExternalTrainingProvider"] = relationship(
        "ExternalTrainingProvider", back_populates="course_mappings"
    )

    __table_args__ = (
        Index(
            "idx_ext_course_mapping_external",
            "provider_id",
            "external_course_id",
            unique=True,
        ),
        Index("idx_ext_course_mapping_internal", "internal_course_id"),
    )

    def __repr__(self):
        return (
            f"<ExternalCourseMapping(external={self.external_course_id}, "
            f"internal_id={self.internal_course_id})>"
        )


class ExternalUserMapping(Base):
    """
    External User Mapping model

    Maps users from external training platforms to internal Users.
    """

    __tablename__ = "external_user_mappings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    provider_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("external_training_providers.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # External User Info
    external_user_id: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # ID from external system
    external_username: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # Username from external system
    external_email: Mapped[Optional[str]] = mapped_column(
        EncryptedText
    )  # Email from external system
    external_name: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # Full name from external system

    # Internal User Mapping
    internal_user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Mapping Status
    is_mapped: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    auto_mapped: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False
    )  # Mapped automatically by email match

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    mapped_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        Index("idx_ext_user_external", "provider_id", "external_user_id"),
        Index("idx_ext_user_internal", "internal_user_id"),
    )

    def __repr__(self):
        return f"<ExternalUserMapping(external={self.external_username}, internal_id={self.internal_user_id})>"


class ExternalTrainingSyncLog(Base):
    """
    External Training Sync Log model

    Tracks sync operations with external training providers.
    """

    __tablename__ = "external_training_sync_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    provider_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("external_training_providers.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Sync Details
    sync_type: Mapped[str] = mapped_column(
        String(50), nullable=False
    )  # full, incremental, manual
    status: Mapped[Optional[SyncStatus]] = mapped_column(
        Enum(SyncStatus, values_callable=lambda x: [e.value for e in x]),
        default=SyncStatus.PENDING,
        index=True,
    )

    # Timing
    started_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), default=func.now()
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Results
    records_fetched: Mapped[Optional[int]] = mapped_column(
        Integer, default=0
    )  # Records retrieved from external system
    records_imported: Mapped[Optional[int]] = mapped_column(
        Integer, default=0
    )  # Records successfully imported
    records_updated: Mapped[Optional[int]] = mapped_column(
        Integer, default=0
    )  # Existing records updated
    records_skipped: Mapped[Optional[int]] = mapped_column(
        Integer, default=0
    )  # Records skipped (duplicates, etc.)
    records_failed: Mapped[Optional[int]] = mapped_column(
        Integer, default=0
    )  # Records that failed to import

    # Error Information
    error_message: Mapped[Optional[str]] = mapped_column(Text)
    error_details: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Detailed error info for debugging

    # Date Range Synced
    sync_from_date: Mapped[Optional[date]] = mapped_column(
        Date
    )  # Records from this date
    sync_to_date: Mapped[Optional[date]] = mapped_column(Date)  # Records to this date

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    initiated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )  # Null for auto-sync

    # Relationships
    provider: Mapped["ExternalTrainingProvider"] = relationship(
        "ExternalTrainingProvider", back_populates="sync_history"
    )

    __table_args__ = (
        Index("idx_sync_log_provider", "provider_id", "status"),
        Index("idx_sync_log_date", "started_at"),
    )

    def __repr__(self):
        return f"<ExternalTrainingSyncLog(provider_id={self.provider_id}, status={self.status})>"


class ExternalTrainingImport(Base):
    """
    External Training Import model

    Stores imported training records from external providers.
    Links external records to internal TrainingRecords.
    """

    __tablename__ = "external_training_imports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    provider_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("external_training_providers.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    sync_log_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("external_training_sync_logs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    # External Record Data
    external_record_id: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # ID from external system
    external_user_id: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # User ID from external system
    external_course_id: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # Course ID from external system
    external_category_id: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # Category ID from external system

    # Training Details (from external system)
    course_title: Mapped[str] = mapped_column(
        String(500), nullable=False
    )  # Title/name of the training
    course_code: Mapped[Optional[str]] = mapped_column(String(100))
    description: Mapped[Optional[str]] = mapped_column(Text)
    duration_minutes: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Duration in minutes
    credit_hours: Mapped[Optional[float]] = mapped_column(
        Float
    )  # Credit hours (from providers that report hours directly)
    # The hours this completion's training record took from its mapped
    # library course because the provider reported none; null when it took
    # none. A course's hours can be edited after crediting, so re-mapping
    # compares a record against this rather than the course's current
    # settings to tell a credit it gave from one an officer entered
    # (app.services.external_course_mapping.apply_course_mapping).
    course_hours_credited: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    completion_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )  # When completed
    score: Mapped[Optional[float]] = mapped_column(Float)  # Score if applicable
    passed: Mapped[Optional[bool]] = mapped_column(Boolean)

    # External Category Info
    external_category_name: Mapped[Optional[str]] = mapped_column(String(255))

    # Raw Data (JSON) - Store complete response for reference
    raw_data: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON)

    # Internal Record Link
    training_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )  # Mapped internal user

    # Import Status
    import_status: Mapped[Optional[str]] = mapped_column(
        String(50), default="pending", index=True
    )  # pending, imported, failed, skipped, duplicate
    import_error: Mapped[Optional[str]] = mapped_column(Text)
    imported_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    provider: Mapped["ExternalTrainingProvider"] = relationship(
        "ExternalTrainingProvider", back_populates="imported_records"
    )
    training_record: Mapped[Optional["TrainingRecord"]] = relationship("TrainingRecord")

    __table_args__ = (
        Index("idx_ext_import_provider", "provider_id", "import_status"),
        # One staged row per provider record: sync and manual upload both
        # key on it, and the index is what stops two concurrent runs from
        # each inserting the same completion.
        Index(
            "idx_ext_import_external",
            "provider_id",
            "external_record_id",
            unique=True,
        ),
        Index("idx_ext_import_user", "user_id"),
    )

    def __repr__(self):
        return f"<ExternalTrainingImport(title={self.course_title}, status={self.import_status})>"


# ============================================
# Shift Module (Framework Only)
# ============================================


class ShiftDutyType(str, enum.Enum):
    """Where a shift's crew is while on duty (``Shift.duty_type``)."""

    IN_STATION = "in_station"
    # A recall shift: at home, responding if paged.
    ON_CALL = "on_call"


class ShiftStatus(str, enum.Enum):
    """Lifecycle status of a shift.

    ``is_finalized`` tracks the separate "closed after review" step; a shift
    can be finalized only while ``scheduled``. ``cancelled`` preserves the
    record (and its history) instead of a destructive delete.
    """

    SCHEDULED = "scheduled"
    CANCELLED = "cancelled"


class Shift(Base):
    """
    Shift model (Framework)

    Records shift information for tracking member participation and activities.
    """

    __tablename__ = "shifts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Shift Details
    shift_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    start_time: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    end_time: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Assignment
    apparatus_id: Mapped[Optional[str]] = mapped_column(
        String(36)
    )  # Link to apparatus (future)
    station_id: Mapped[Optional[str]] = mapped_column(
        String(36)
    )  # Link to station (future)

    # The ShiftTemplate this shift was created from, when it came from one.
    #
    # Shifts have always *copied* a template's fields (color, positions,
    # min_staffing, apparatus_id) and kept no reference back, which was fine
    # while nothing needed to ask the question later. Equipment checklists do:
    # a shift template names the checklists its shifts carry, and resolving
    # those at check time means knowing which template a shift came from.
    #
    # SET NULL and nullable (pitfall #2 — SET NULL requires nullable): a
    # template may be retired long after the shifts it generated, and losing
    # the link must not take the shift with it. Shifts created before this
    # column existed carry NULL and fall back to apparatus-based checklist
    # resolution, which is the behaviour they have today.
    template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("shift_templates.id", ondelete="SET NULL"),
        nullable=True,
    )
    # Duty platoon this shift belongs to (A/B/C…) when generated from a platoon
    # rotation. Lets the UI label the shift and show the platoon roster.
    platoon: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)

    # Leadership
    shift_officer_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Display
    color: Mapped[Optional[str]] = mapped_column(
        String(7)
    )  # Hex color from shift template, e.g. "#4f46e5"

    # Staffing (from template)
    # Canonical form includes position, required, and the opt-in
    # allow_administrative_members flag — one entry per seat. See
    # app/utils/positions.py.
    positions: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(JSON)
    min_staffing: Mapped[Optional[int]] = mapped_column(Integer)

    # Training seats, which make this a training shift (owner decision,
    # 2026-12-10). One entry per seat, ``[{"position": "driver"}]``, naming the
    # seat it trains for; the member in it is assigned under
    # ``training_seat_token`` ("training:driver"). ``in_place_of`` beside it
    # names the crew seat the trainee rides in (owner decision, 2026-12-22);
    # an entry without one uses a spare seat on the apparatus. Kept out of ``positions`` on
    # purpose: that list is the crew the shift needs, and every reader of it
    # (required coverage, min staffing, a shift with no named seats) would
    # count a seat added there. NULL on every shift that is not a training
    # shift. Written only through ``normalize_training_positions`` (Pitfall
    # #20), always as a fresh list (Pitfall #12).
    training_positions: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # Notes
    notes: Mapped[Optional[str]] = mapped_column(Text)
    activities: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Training, station duties, etc.
    # Crew-to-crew handoff / pass-down captured at finalization and surfaced to
    # the next crew on the same apparatus (staffing changes, apparatus issues,
    # ongoing incidents, etc.).
    pass_down_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # The evaluations each crew member was due when the shift ended (owner
    # decision, 2026-11-14), so a setting changed or a program joined later
    # does not re-scope a shift that is over. NULL means not stored yet: it is
    # written on the first read after ``end_time``. One canonical shape
    # (Pitfall #20), written by ShiftEvaluationService only, always as a fresh
    # dict (Pitfall #12):
    #   {"<member_id>": [{"scope_key": str, "required": bool,
    #                     "seat": str | None, "enrollment_ids": [str],
    #                     "program_names": [str], "template_ids": [str]}]}
    # A member due nothing is stored with an empty list.
    evaluation_requirements: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )

    # When True, all members (including non-operational types) can self-signup.
    # Copied from ShiftTemplate when a shift is created from a template.
    open_to_all_members: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # A community-outreach signup sheet opened from an event request, not a
    # duty shift. Standing claims skip these: "every Saturday day shift" is a
    # commitment to the department's regular coverage, and honouring it here
    # would seat a member on a school visit they never volunteered for and
    # spend one of the sheet's limited seats doing it.
    is_outreach: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # Where the crew spent the shift. ``in_station`` is every shift the
    # schedule has ever had; ``on_call`` is a recall shift, the crew at home
    # and responding if paged. Both count toward shift hours — the department
    # credits a recall shift like any other — but they are told apart wherever
    # hours are broken down, because an hour at home is not an hour on the
    # floor. See ``ShiftDutyType``.
    duty_type: Mapped[str] = mapped_column(
        String(20), default="in_station", nullable=False, server_default="in_station"
    )

    # Summary totals — computed on finalization, also served live via API
    call_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    total_hours: Mapped[Optional[float]] = mapped_column(Float, nullable=True)

    # How far the officer got through the close-out wizard. NULL/0 = not
    # started, 1 = attendance times saved, 2 = calls saved; finalizing clears
    # it. Each step writes its real records as it goes — attendance rows, call
    # rows — so this marker only says where to resume, never what was entered.
    # Without it a phone locking on step 2 sends the officer back to step 1,
    # and a shift with a genuine zero calls is indistinguishable from one whose
    # count was never asked for.
    closeout_step: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # The apparatus whose equipment checklists were recorded for this shift
    # (``equipment_check_occasions``), NULL until they are. Compared with
    # ``apparatus_id``, so a shift moved to another truck is recorded again.
    checks_recorded_for: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True
    )

    # Leadership reopening signup after the department's cutoff has passed:
    # an absolute UTC instant until which this shift still accepts additions,
    # from members and officers alike. NULL — every shift, until somebody
    # opens one — means "use the organization's grace window".
    #
    # Stored as an instant rather than a duration because the officer's
    # decision is "until quarter past", not "for fifteen minutes from whenever
    # this row is next read".
    late_signup_until: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Finalization — officer formally closes the shift after review
    is_finalized: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    finalized_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    finalized_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Lifecycle — a cancelled shift is kept (with its history) instead of
    # being hard-deleted, so assigned crew can be notified and reporting
    # can distinguish "called off" from "never existed".
    status: Mapped[ShiftStatus] = mapped_column(
        Enum(ShiftStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=ShiftStatus.SCHEDULED,
        server_default=ShiftStatus.SCHEDULED.value,
    )
    cancelled_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    cancelled_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (Index("idx_shift_date", "organization_id", "shift_date"),)

    def __repr__(self):
        return f"<Shift(date={self.shift_date}, officer={self.shift_officer_id})>"


class ShiftAttendance(Base):
    """
    Shift Attendance model (Framework)

    Tracks individual member attendance on shifts.
    """

    __tablename__ = "shift_attendance"

    #: Not a column. Set on the row a self check-out returns when the time
    #: was counted to an hour past the shift's end, so the endpoint can tell
    #: the member; every row read from the database reports False.
    check_out_capped = False

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    shift_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shifts.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Timing
    checked_in_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    checked_out_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    duration_minutes: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Calculated from check-in/check-out
    call_count: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # Snapshotted at finalization

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        Index("idx_shift_att_shift", "shift_id"),
        Index("idx_shift_att_user", "user_id"),
        # One attendance row per member per shift. The service paths lock the
        # shift and check first; this is what holds when two requests race.
        UniqueConstraint("shift_id", "user_id", name="uq_shift_attendance_shift_user"),
    )

    def __repr__(self):
        return f"<ShiftAttendance(shift_id={self.shift_id}, user_id={self.user_id})>"


class PreWorkStatus(str, enum.Enum):
    """Lifecycle of a pre-shift work session.

    ``active`` while the member is still working, ``pending`` once they end it
    and it awaits an officer, then ``approved`` or ``rejected``. Only
    ``approved`` time is ever credited as hours.
    """

    ACTIVE = "active"
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class ShiftPreWorkSession(Base):
    """Time a member spent preparing for a shift before its check-in opened.

    Kept apart from ``ShiftAttendance`` on purpose. Attendance is read as one
    row per member per shift in many places (check-in, check-out, close-out,
    shift counts for compliance), so a second row for the prep hour would
    either raise ``MultipleResultsFound`` or count the member's shift twice.
    A session here adds approved *hours* to the shift and never a shift.
    """

    __tablename__ = "shift_pre_work_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    shift_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shifts.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The vehicle whose QR code or NFC tag started the session, for context in
    # the officer's review. No foreign key, like ``Shift.apparatus_id``: the id
    # names a row in either ``apparatus`` or ``basic_apparatus`` depending on
    # the department (see utils/apparatus_ref), so the service validates it
    # in-org instead.
    apparatus_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    ended_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    duration_minutes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    status: Mapped[PreWorkStatus] = mapped_column(
        Enum(PreWorkStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=PreWorkStatus.ACTIVE,
        server_default=PreWorkStatus.ACTIVE.value,
    )
    # What the officer credited, which may differ from the measured duration.
    approved_minutes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    review_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        Index("idx_pre_work_shift", "shift_id"),
        Index("idx_pre_work_user_status", "user_id", "status"),
        Index("idx_pre_work_org_status", "organization_id", "status"),
    )

    def __repr__(self):
        return (
            f"<ShiftPreWorkSession(shift_id={self.shift_id}, "
            f"user_id={self.user_id}, status={self.status})>"
        )


class ShiftCall(Base):
    """
    Shift Call model (Framework)

    Records calls/incidents responded to during a shift.
    """

    __tablename__ = "shift_calls"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    shift_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shifts.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Incident Details
    incident_number: Mapped[Optional[str]] = mapped_column(String(100))
    incident_type: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # Structure fire, medical, MVA, etc.

    # Timing
    dispatched_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    on_scene_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    cleared_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Outcome
    cancelled_en_route: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    medical_refusal: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)

    # Responding Members
    responding_members: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Array of user IDs

    # Notes
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        Index("idx_call_shift", "shift_id"),
        Index("idx_call_type", "incident_type"),
    )

    def __repr__(self):
        return (
            f"<ShiftCall(incident={self.incident_number}, type={self.incident_type})>"
        )


# ============================================
# Shift Scheduling Enums
# ============================================


class ShiftPosition(str, enum.Enum):
    """The built-in crew seats.

    Must stay the same set as ``ShiftPosition`` in app/schemas/scheduling.py and
    ``CANONICAL_POSITIONS`` in app/utils/positions.py;
    ``tests/test_position_slots.py`` asserts all three agree. It names the seats
    code refers to by name (the officer seat the shift officer is synced into,
    the default firefighter seat). It is no longer the stored vocabulary: the
    position columns are ``SeatName`` (VARCHAR) so a department's own seats can
    be assigned too (SCHED-CUSTOM-SEAT).
    """

    OFFICER = "officer"
    DRIVER = "driver"
    FIREFIGHTER = "firefighter"
    EMS = "ems"
    PARAMEDIC = "paramedic"
    CAPTAIN = "captain"
    LIEUTENANT = "lieutenant"
    PROBATIONARY = "probationary"
    VOLUNTEER = "volunteer"
    OTHER = "other"


class SeatName(TypeDecorator):
    """A crew seat token, stored as VARCHAR.

    Built-in seats arrive in code as ``ShiftPosition`` members, and a str-mixin
    enum is not bound as its value: the MySQL driver renders it through
    ``str()``, which writes ``'ShiftPosition.OFFICER'`` into a VARCHAR column
    and compares against the same string in a WHERE clause. The ENUM column this
    replaced converted members for us; this does the same for every insert,
    update and query, so no call site has to remember ``.value``.
    """

    impl = String(100)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        return str(getattr(value, "value", value))


class AssignmentStatus(str, enum.Enum):
    """Status of a shift assignment"""

    ASSIGNED = "assigned"
    CONFIRMED = "confirmed"
    DECLINED = "declined"
    PENDING = "pending"
    CANCELLED = "cancelled"
    NO_SHOW = "no_show"


# Crew who took the shift: what close-out credits with attendance and calls,
# and the only crew asked for a trainee report or a shift evaluation (owner
# decision, 2026-11-14). NO_SHOW and PENDING still hold a seat but did not
# work it.
WORKING_ASSIGNMENT_STATUSES = (AssignmentStatus.ASSIGNED, AssignmentStatus.CONFIRMED)


class SwapRequestStatus(str, enum.Enum):
    """Status of a shift swap request"""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    CANCELLED = "cancelled"


class TimeOffStatus(str, enum.Enum):
    """Status of a time-off request"""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    CANCELLED = "cancelled"


class PatternType(str, enum.Enum):
    """Type of shift pattern/rotation"""

    DAILY = "daily"
    WEEKLY = "weekly"
    PLATOON = "platoon"
    CUSTOM = "custom"


# ============================================
# Shift Template
# ============================================


class ShiftTemplate(Base):
    """
    Reusable shift template for quick shift creation.
    E.g., "Day Shift", "Night Shift", "Weekend Duty"
    """

    __tablename__ = "shift_templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    start_time_of_day: Mapped[str] = mapped_column(
        String(5), nullable=False
    )  # "07:00" HH:MM format
    end_time_of_day: Mapped[str] = mapped_column(String(5), nullable=False)  # "19:00"
    duration_hours: Mapped[float] = mapped_column(Float, nullable=False)  # 12.0
    color: Mapped[Optional[str]] = mapped_column(
        String(7)
    )  # Hex color for calendar display

    # Staffing
    # Canonical form includes position, required, and the opt-in
    # allow_administrative_members flag — see app/utils/positions.py.
    # Event-category templates instead store event
    # metadata here ({"event_type", "resources", "flat_positions"}).
    positions: Mapped[Optional[list[dict[str, Any]] | dict[str, Any]]] = mapped_column(
        JSON
    )
    min_staffing: Mapped[int] = mapped_column(
        Integer, default=1, nullable=False, server_default="1"
    )

    # Categorization
    category: Mapped[Optional[str]] = mapped_column(
        String(20), default="standard"
    )  # "standard", "specialty", "event"
    apparatus_type: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # Links template to a vehicle type (e.g., "engine", "ambulance")
    apparatus_id: Mapped[Optional[str]] = mapped_column(
        String(36)
    )  # Links template to a specific vehicle (BasicApparatus or full Apparatus)

    # Defaults
    is_default: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )

    # When True, all members (including non-operational membership types)
    # can self-signup for positions defined on this template/shift.
    open_to_all_members: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (Index("idx_shift_template_org", "organization_id"),)

    # Which equipment checklists the shifts from this template carry.
    #
    # selectin, not lazy: ShiftTemplateResponse is a from_attributes model, and
    # a lazy load during serialization raises MissingGreenlet under async
    # SQLAlchemy.
    equipment_check_links: Mapped[list["ShiftTemplateEquipmentCheck"]] = relationship(
        "ShiftTemplateEquipmentCheck",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="ShiftTemplateEquipmentCheck.sort_order",
    )

    @property
    def equipment_check_template_ids(self) -> list:
        """The linked checklist ids, in the order an officer arranged them."""
        return [
            str(link.equipment_check_template_id) for link in self.equipment_check_links
        ]

    def __repr__(self):
        return f"<ShiftTemplate(name={self.name}, duration={self.duration_hours}h)>"


class ShiftTemplateEquipmentCheck(Base):
    """One equipment checklist a shift template puts on the shifts it creates.

    Deliberately thin: the two sides, the org, and an order. Timing
    (start/end of shift) and position eligibility stay on
    ``EquipmentCheckTemplate``, which is where they are edited and where every
    other reader already looks — duplicating either here is how the two come to
    disagree with no way to tell which is right.

    Presence is meaningful. A template with **no** links falls back to
    apparatus-based resolution, which is how every shift worked before this
    table existed. A template **with** links carries exactly those, so an
    officer can also deliberately give a shift a checklist its apparatus would
    not have suggested.

    Both foreign keys CASCADE rather than SET NULL, so pitfall #2 does not
    apply: a link row with either side missing describes nothing.
    """

    __tablename__ = "shift_template_equipment_checks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    shift_template_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shift_templates.id", ondelete="CASCADE"),
        nullable=False,
    )
    equipment_check_template_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("equipment_check_templates.id", ondelete="CASCADE"),
        nullable=False,
    )
    sort_order: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default="0"
    )

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_stec_org_template", "organization_id", "shift_template_id"),
        UniqueConstraint(
            "shift_template_id",
            "equipment_check_template_id",
            name="uq_stec_template_pair",
        ),
    )

    def __repr__(self):
        return (
            "<ShiftTemplateEquipmentCheck("
            f"template={self.shift_template_id}, "
            f"check={self.equipment_check_template_id})>"
        )


# ============================================
# Shift Pattern (Recurring Schedules)
# ============================================


class ShiftPattern(Base):
    """
    Recurring shift pattern for automatic schedule generation.
    Supports platoon rotations, weekly schedules, etc.
    """

    __tablename__ = "shift_patterns"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    pattern_type: Mapped[PatternType] = mapped_column(
        Enum(PatternType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=PatternType.WEEKLY,
    )

    # Pattern definition
    template_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("shift_templates.id", ondelete="SET NULL"), nullable=True
    )
    rotation_days: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Days in the rotation cycle (e.g., 3 for platoon A/B/C)
    days_on: Mapped[Optional[int]] = mapped_column(Integer)  # Days on duty per cycle
    days_off: Mapped[Optional[int]] = mapped_column(Integer)  # Days off per cycle
    schedule_config: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Flexible config: {"platoons": ["A","B","C"], "weekdays": [0,1,2,3,4]}

    # Active period
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[Optional[date]] = mapped_column(Date)  # Null = indefinite

    # Members assigned to this pattern
    assigned_members: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # [{"user_id": "...", "platoon": "A", "position": "firefighter"}]

    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (Index("idx_shift_pattern_org", "organization_id"),)

    def __repr__(self):
        return f"<ShiftPattern(name={self.name}, type={self.pattern_type})>"


class ShiftPatternOccurrence(Base):
    """
    One row per occurrence a pattern has generated: the durable key that stops
    generation recreating it.

    The older guard matches a shift from the pattern's template starting at the
    occurrence's date and time, so deleting a generated shift or moving its
    start left nothing for that guard to find and the next scheduled run put
    the original back with its full crew (KNOWN_LIMITATIONS, shifts-module
    review item 1). This row outlives both: deleting the shift only clears
    ``shift_id``. Removed with its pattern.
    """

    __tablename__ = "shift_pattern_occurrences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    pattern_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shift_patterns.id", ondelete="CASCADE"),
        nullable=False,
    )
    occurrence_date: Mapped[date] = mapped_column(Date, nullable=False)
    # "on" for a single-shift day, or the "day" / "night" side.
    shift_type: Mapped[str] = mapped_column(String(16), nullable=False)
    shift_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("shifts.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        UniqueConstraint(
            "pattern_id",
            "occurrence_date",
            "shift_type",
            name="uq_shift_pattern_occurrence",
        ),
        Index("idx_shift_pattern_occ_org", "organization_id"),
        Index("idx_shift_pattern_occ_shift", "shift_id"),
    )


# ============================================
# Shift Assignment (Duty Roster)
# ============================================


class ShiftAssignment(Base):
    """
    Assigns a specific member to a specific shift with a designated position.
    """

    __tablename__ = "shift_assignments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    shift_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shifts.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # VARCHAR, not ENUM: a department's own seats are assigned verbatim
    # alongside the built-ins. Which seats are valid is decided per shift by
    # ``app.utils.positions.resolve_seat``, not by the column.
    position: Mapped[str] = mapped_column(
        SeatName(),
        nullable=False,
        default=ShiftPosition.FIREFIGHTER.value,
        server_default="firefighter",
    )
    assignment_status: Mapped[AssignmentStatus] = mapped_column(
        Enum(AssignmentStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=AssignmentStatus.ASSIGNED,
        server_default="assigned",
    )

    # The job this member is doing at a community outreach event — tour guide,
    # educator, facilitator — set only on shifts flagged ``is_outreach`` and
    # NULL on every duty shift. It is kept apart from ``position`` because an
    # outreach role is not a crew seat: capacity, coverage and eligibility
    # read ``position``, so it stays ``volunteer`` for these seats and this
    # column carries what the member actually signed up to do.
    outreach_role: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

    # Training slot — when True this seat is a supervised training/rider
    # position. Optionally links the trainee's program and the evaluating
    # officer so shift finalization drafts a completion report against the
    # right program with the right reviewer.
    is_training: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    training_program_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_programs.id", ondelete="SET NULL"),
        nullable=True,
    )
    training_evaluator_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Tracking
    assigned_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        UniqueConstraint("shift_id", "user_id", name="uq_shift_assignment_shift_user"),
        Index("idx_shift_assign_user", "user_id"),
        Index("idx_shift_assign_org", "organization_id"),
        # Active-assignment scans filter on (shift_id, assignment_status):
        # open-shifts staffing checks, attendee counts, compliance reports.
        Index("idx_shift_assign_shift_status", "shift_id", "assignment_status"),
    )

    def __repr__(self):
        return f"<ShiftAssignment(shift={self.shift_id}, user={self.user_id}, position={self.position})>"


@event.listens_for(Session, "before_flush")
def _clear_officer_whose_seat_went(
    session: Session, flush_context: Any, instances: Any
) -> None:
    """A shift's officer who is no longer on its crew stops being its officer.

    Owner decision 2026-12-16 (SCH2-84): the designation clears whenever the
    officer's seat stops being active, whatever the cause. Being the officer
    lets a member manage the shift's crew, close it out and read its records
    without ``scheduling.assign``, so it must not outlive the seat.

    Done on the row and not in each caller, because a seat goes inactive by
    a decline, a removal, approved time off, a swap, a released standing
    claim and a reassignment, and a rule kept in each of them is a rule the
    next one forgets. A bulk ``UPDATE`` or ``DELETE`` of assignments bypasses
    this hook; none of the ones in the tree takes an active seat away.

    A shift being cancelled is the exception. That cancels every seat on it,
    which is the shift ending and not the officer leaving, and the cancelled
    shift keeps the record of who its officer was.
    """
    inactive = (AssignmentStatus.DECLINED, AssignmentStatus.CANCELLED)
    leaving: set[tuple[str, str]] = set()
    for obj in session.deleted:
        if isinstance(obj, ShiftAssignment) and obj.shift_id and obj.user_id:
            leaving.add((str(obj.shift_id), str(obj.user_id)))
    for obj in session.dirty:
        if not isinstance(obj, ShiftAssignment) or obj in session.deleted:
            continue
        if not obj.shift_id:
            continue
        attrs = sa_inspect(obj).attrs
        # Where the seat and its holder were before this flush. An approved
        # one-way move re-points the seat at another shift, and a swap can
        # hand it to another member; either way the earlier holder has left
        # the earlier shift.
        was_on = [sid for sid in attrs.shift_id.history.deleted or () if sid]
        was_held_by = [uid for uid in attrs.user_id.history.deleted or () if uid]
        for previous_shift in was_on:
            for holder in was_held_by or ([obj.user_id] if obj.user_id else []):
                leaving.add((str(previous_shift), str(holder)))
        if not was_on:
            for holder in was_held_by:
                leaving.add((str(obj.shift_id), str(holder)))
        if (
            attrs.assignment_status.history.has_changes()
            and obj.assignment_status in inactive
            and obj.user_id
        ):
            leaving.add((str(obj.shift_id), str(obj.user_id)))
    if not leaving:
        return

    loaded = {
        str(obj.id): obj
        for obj in session.identity_map.values()
        if isinstance(obj, Shift)
    }
    for shift_id, user_id in leaving:
        shift = loaded.get(shift_id)
        if shift is not None:
            # The in-session row is the truth here: a cancellation in this
            # same flush has set its status and not yet written it.
            if (
                shift.status != ShiftStatus.CANCELLED
                and str(shift.shift_officer_id or "") == user_id
            ):
                shift.shift_officer_id = None
            continue
        session.connection().execute(
            update(Shift)
            .where(
                Shift.id == shift_id,
                Shift.shift_officer_id == user_id,
                Shift.status != ShiftStatus.CANCELLED,
            )
            .values(shift_officer_id=None)
        )


async def clear_officers_of_seats_about_to_go(
    db: Any, organization_id: str, assignment_ids: Any
) -> None:
    """Clear the officer designation held through seats a bulk DELETE removes.

    A bulk ``DELETE`` of assignments bypasses the flush hook above, so a
    caller that removes seats that way (the history-import undo) calls this
    first, while the rows can still be read. Same rule as the hook: an
    active seat whose member is the shift's officer, on a shift that is not
    cancelled.
    """
    seat_ids = [str(seat_id) for seat_id in assignment_ids]
    if not seat_ids:
        return
    seats = (
        await db.execute(
            select(ShiftAssignment.shift_id, ShiftAssignment.user_id).where(
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.id.in_(seat_ids),
                ShiftAssignment.assignment_status.notin_(
                    [AssignmentStatus.DECLINED, AssignmentStatus.CANCELLED]
                ),
            )
        )
    ).all()
    for shift_id, user_id in seats:
        await db.execute(
            update(Shift)
            .where(
                Shift.id == str(shift_id),
                Shift.organization_id == str(organization_id),
                Shift.shift_officer_id == str(user_id),
                Shift.status != ShiftStatus.CANCELLED,
            )
            .values(shift_officer_id=None)
        )


class ShiftWaitlistEntry(Base):
    """A member waiting for a role on a full volunteer signup sheet.

    Owner decision, 2026-12-12. Only a signup sheet (``Shift.is_outreach``)
    has a waiting list, and a member waits for one role on it. When a seat in
    that role frees, the member who has waited longest is seated and the row
    is deleted: a row means "still waiting", nothing else. The order is
    ``created_at`` then ``id``.
    """

    __tablename__ = "shift_waitlist_entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    shift_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shifts.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The role waited for, in the sheet's own vocabulary
    # (``ShiftAssignment.outreach_role``).
    outreach_role: Mapped[str] = mapped_column(String(100), nullable=False)
    # To the microsecond: this column is the order of the line, and whole
    # seconds would tie two members who joined in the same one. MySQL refuses
    # a default whose precision differs from the column's, hence
    # CURRENT_TIMESTAMP(6).
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True).with_variant(mysql.DATETIME(fsp=6), "mysql", "mariadb"),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP(6)"),
    )

    __table_args__ = (
        # One place in line per member per sheet.
        UniqueConstraint("shift_id", "user_id", name="uq_shift_waitlist_shift_user"),
        Index("idx_shift_waitlist_org", "organization_id"),
        Index("idx_shift_waitlist_user", "user_id"),
    )

    def __repr__(self):
        return f"<ShiftWaitlistEntry(shift={self.shift_id}, user={self.user_id}, role={self.outreach_role})>"


# ============================================
# Shift Swap Request
# ============================================


class ShiftSwapRequest(Base):
    """
    Request to swap shifts between two members.
    """

    __tablename__ = "shift_swap_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # The member requesting the swap
    requesting_user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # The shift they want to give up
    offering_shift_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("shifts.id", ondelete="CASCADE"), nullable=False
    )
    # The shift they want to pick up (optional — can be open request)
    requesting_shift_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("shifts.id", ondelete="SET NULL"), nullable=True
    )
    # The member they want to swap with (optional — can be open request)
    target_user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # When the named colleague agreed to a two-way exchange. Until then the
    # request is between the two members and has not reached an officer.
    target_accepted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    status: Mapped[SwapRequestStatus] = mapped_column(
        Enum(SwapRequestStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=SwapRequestStatus.PENDING,
        server_default="pending",
    )
    reason: Mapped[Optional[str]] = mapped_column(Text)

    # Review
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    reviewer_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_swap_req_org", "organization_id"),
        Index("idx_swap_req_user", "requesting_user_id"),
        Index("idx_swap_req_status", "status"),
    )

    @hybrid_property
    def awaiting_target(self) -> bool:
        """A two-way exchange its named colleague has not agreed to yet (owner
        decision 2026-12-16, SCH2-87). Officers neither see nor decide it."""
        return bool(
            self.status == SwapRequestStatus.PENDING
            and self.target_user_id
            and self.requesting_shift_id
            and self.target_accepted_at is None
        )

    @awaiting_target.inplace.expression
    @classmethod
    def _awaiting_target_expression(cls) -> ColumnElement[bool]:
        return and_(
            cls.status == SwapRequestStatus.PENDING,
            cls.target_user_id.isnot(None),
            cls.requesting_shift_id.isnot(None),
            cls.target_accepted_at.is_(None),
        )

    @hybrid_property
    def kept_between_members(self) -> bool:
        """An exchange that closed, or is still open, without its colleague
        ever agreeing. It never reached an officer, so neither it nor its
        reason is shown to one who is not in it. ``reviewed_by`` tells the
        colleague's own refusal from an officer's decision made before the
        colleague was asked first."""
        return bool(
            self.target_user_id
            and self.requesting_shift_id
            and self.target_accepted_at is None
            and (
                self.status in (SwapRequestStatus.PENDING, SwapRequestStatus.CANCELLED)
                or self.reviewed_by == self.target_user_id
            )
        )

    @kept_between_members.inplace.expression
    @classmethod
    def _kept_between_members_expression(cls) -> ColumnElement[bool]:
        # Each nullable column is tested for NULL first: the officer list
        # negates this, and NOT NULL would drop the row instead of keeping it.
        return and_(
            cls.target_user_id.isnot(None),
            cls.requesting_shift_id.isnot(None),
            cls.target_accepted_at.is_(None),
            or_(
                cls.status.in_(
                    (SwapRequestStatus.PENDING, SwapRequestStatus.CANCELLED)
                ),
                and_(
                    cls.reviewed_by.isnot(None),
                    cls.reviewed_by == cls.target_user_id,
                ),
            ),
        )

    def __repr__(self):
        return (
            f"<ShiftSwapRequest(user={self.requesting_user_id}, status={self.status})>"
        )


# ============================================
# Shift Time-Off Request
# ============================================


class ShiftTimeOff(Base):
    """
    Member request for time off / unavailability.
    """

    __tablename__ = "shift_time_off"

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

    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    reason: Mapped[Optional[str]] = mapped_column(Text)

    status: Mapped[TimeOffStatus] = mapped_column(
        Enum(TimeOffStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=TimeOffStatus.PENDING,
        server_default="pending",
    )
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    reviewer_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_timeoff_org", "organization_id"),
        Index("idx_timeoff_user", "user_id"),
        Index("idx_timeoff_dates", "start_date", "end_date"),
    )

    def __repr__(self):
        return (
            f"<ShiftTimeOff(user={self.user_id}, {self.start_date} - {self.end_date})>"
        )


# ============================================
# Standing Shift Claim (recurring member self-signup)
# ============================================


class StandingShiftPattern(str, enum.Enum):
    """How often a standing shift claim repeats."""

    WEEKLY = "weekly"
    BIWEEKLY = "biweekly"
    MONTHLY = "monthly"


class StandingShiftPeriod(str, enum.Enum):
    """Which half of the day a standing claim targets.

    Departments define their own templates and times, so a claim cannot name
    one; it names the half of the day it wants and the series matches whatever
    shift starts in that window. ``DAY`` is a local start time before noon,
    ``NIGHT`` is noon or later.
    """

    DAY = "day"
    NIGHT = "night"


class StandingShiftClaim(Base):
    """A member's recurring claim on a shift — "every Tuesday night".

    This is a *member's* commitment, not a department schedule: shift patterns
    (``ShiftPattern``) generate the shifts, and a standing claim seats one
    member on the ones that match it. Giving up a single date leaves the claim
    intact, which is the whole point of storing it rather than just writing
    the assignments once.

    The claim is read in two places, and both must exist for it to mean
    anything: creating one seats the member on the matching shifts that
    already exist, and creating a *shift* seats the members whose active
    claims match it.
    """

    __tablename__ = "standing_shift_claims"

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

    pattern: Mapped[StandingShiftPattern] = mapped_column(
        Enum(StandingShiftPattern, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=StandingShiftPattern.WEEKLY,
        server_default="weekly",
    )
    # 0 = Sunday … 6 = Saturday, matching the weekday picker the member sees
    # (S M T W T F S) rather than Python's Monday-first convention.
    weekday: Mapped[int] = mapped_column(Integer, nullable=False)
    period: Mapped[StandingShiftPeriod] = mapped_column(
        Enum(StandingShiftPeriod, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=StandingShiftPeriod.DAY,
        server_default="day",
    )
    # VARCHAR, not ENUM: a department's own seats are assigned verbatim
    # alongside the built-ins. Which seats are valid is decided per shift by
    # ``app.utils.positions.resolve_seat``, not by the column.
    position: Mapped[str] = mapped_column(
        SeatName(),
        nullable=False,
        default=ShiftPosition.FIREFIGHTER.value,
        server_default="firefighter",
    )
    # Optional narrowing to one unit. NULL means "whichever shift runs in that
    # window", which is the right default for a single-apparatus department.
    apparatus_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)

    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )
    ended_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_standing_claim_org", "organization_id"),
        Index("idx_standing_claim_user", "user_id"),
        # The shift-creation reader looks up active claims by org and weekday.
        Index("idx_standing_claim_lookup", "organization_id", "is_active", "weekday"),
    )

    def __repr__(self):
        return (
            f"<StandingShiftClaim(user={self.user_id}, {self.pattern} "
            f"weekday={self.weekday} {self.period})>"
        )


# ============================================
# Basic Apparatus (Lightweight, for non-module departments)
# ============================================


class BasicApparatus(Base):
    """
    Lightweight apparatus/vehicle definition for shift scheduling.

    Used when the full Apparatus module is not enabled. Provides basic
    vehicle/unit definitions with crew positions for shift staffing.
    """

    __tablename__ = "basic_apparatus"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    unit_number: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    apparatus_type: Mapped[str] = mapped_column(
        String(50), nullable=False, default="engine", server_default="engine"
    )
    min_staffing: Mapped[Optional[int]] = mapped_column(Integer, default=1)
    # Canonical form: [{"position": "officer", "required": True}, ...] — see
    # app/utils/positions.py.
    positions: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(JSON)
    is_active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (Index("idx_basic_apparatus_org", "organization_id"),)

    def __repr__(self):
        return f"<BasicApparatus(unit={self.unit_number}, name={self.name})>"


class TrainingWaiverType(str, enum.Enum):
    LEAVE_OF_ABSENCE = "leave_of_absence"
    MEDICAL = "medical"
    MILITARY = "military"
    PERSONAL = "personal"
    ADMINISTRATIVE = "administrative"
    NEW_MEMBER = "new_member"
    OTHER = "other"


class TrainingWaiver(Base):
    """
    Training Waiver / Leave of Absence

    Records periods where a member is excused from training requirements.
    When a rolling-period requirement is calculated (e.g., average 6 hours
    over 12 months), waived months are excluded from the denominator so the
    member's required average is computed only over months they were active.
    """

    __tablename__ = "training_waivers"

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
        index=True,
    )

    waiver_type: Mapped[TrainingWaiverType] = mapped_column(
        Enum(TrainingWaiverType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=TrainingWaiverType.LEAVE_OF_ABSENCE,
        server_default="leave_of_absence",
    )
    # Encrypted at rest: a MEDICAL waiver's reason is a diagnosis or treatment
    # in the member's own words.
    reason: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)

    # The period the member is excused (inclusive)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True
    )  # None = permanent waiver

    # Which requirements this waiver applies to (null = all requirements)
    requirement_ids: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)

    # Approval
    granted_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    granted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])
    grantor: Mapped[Optional["User"]] = relationship("User", foreign_keys=[granted_by])

    __table_args__ = (
        Index("idx_training_waivers_org_user", "organization_id", "user_id"),
        Index("idx_training_waivers_dates", "start_date", "end_date"),
    )


class TrainingRequirementOverride(Base):
    """A Chief's ruling that a member meets a requirement over a period.

    Distinct from a TrainingWaiver, which excuses days and leaves the member
    to meet the rest: an override counts the member as meeting the
    requirement whenever it is graded as of a date from ``start_date`` to
    ``end_date``, however short they are. Rare by design: only a requirement
    with ``allows_chief_override`` accepts one, and only a member holding a
    Chief position may record or revoke it. Revoked, not deleted, so the
    record of who granted it survives.
    """

    __tablename__ = "training_requirement_overrides"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    requirement_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    # Encrypted at rest: the reason a member could not attend may be medical.
    reason: Mapped[str] = mapped_column(EncryptedText, nullable=False)
    granted_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    granted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    revoked_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    revoked_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    __table_args__ = (
        Index(
            "idx_requirement_override_org_req_user",
            "organization_id",
            "requirement_id",
            "user_id",
        ),
    )


class RollingRequirementLastMet(Base):
    """The last day the daily compliance-notice task found a member meeting a
    rolling requirement.

    A rolling requirement has no period to key a non-compliance notice on:
    its window ends on the grading day. Keying the notice on the requirement
    alone stopped the daily repeat (#4482) but told a member only once ever.
    The notice key carries this date instead (owner decision 2026-11-23), so
    every day of one lapse shares a key and a lapse after a recovery has a new
    one. Written by ``compliance_member_notices`` only; one row per member and
    requirement, moved forward on each run that finds the requirement met.
    """

    __tablename__ = "rolling_requirement_last_met"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    requirement_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The department's date of the run, not a UTC timestamp: the key must not
    # move with the hour the scheduler happened to run.
    last_met_on: Mapped[date] = mapped_column(Date, nullable=False)
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        # One row per member and requirement, so two runs racing past the
        # lookup cannot both insert (pitfall 36).
        UniqueConstraint(
            "user_id", "requirement_id", name="uq_rolling_last_met_user_req"
        ),
    )


class TrainingUnmetSince(Base):
    """The first month-end a member was seen unmet on a requirement for which
    nothing else dates the lapse.

    The monthly training emails count days out of compliance from an expiry
    date, a rolling last-met date or a passed catch-up deadline where one
    exists. A requirement unmet with none of those starts its clock here. Written
    and cleared by ``monthly_training_report`` only: deleted once the
    requirement is met, or in the first month-end report that does not count
    the lapse (the requirement not applying), so a later lapse starts a new
    clock.
    """

    __tablename__ = "training_unmet_since"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    requirement_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=False,
    )
    unmet_since: Mapped[date] = mapped_column(Date, nullable=False)
    # The last month-end whose report counted this lapse. The send rebuilds a
    # month's report every day of its window, so a row reported for this
    # month is kept by a retry even if the requirement was switched off since.
    last_reported_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint("user_id", "requirement_id", name="uq_training_unmet_since"),
    )


# ============================================
# Recertification Pathways
# ============================================


class RecertificationPathway(Base):
    """
    Recertification Pathway model

    Defines how to renew an expiring certification. Maps expiring
    certifications to the courses/hours needed for renewal, with
    support for grace periods and prerequisite chains.

    Industry standard: NREMT recertification requires specific
    category-hours (e.g., 50 CE hours distributed across topics for EMT).
    """

    __tablename__ = "recertification_pathways"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Which certification this pathway renews
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    source_requirement_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=True,
    )  # The certification requirement this renews

    # Renewal requirements
    renewal_type: Mapped[str] = mapped_column(
        String(50), nullable=False, default="hours"
    )  # hours, courses, assessment, combination
    required_hours: Mapped[Optional[float]] = mapped_column(
        Float
    )  # Total renewal hours needed
    required_courses: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Specific course IDs needed for renewal
    category_hour_requirements: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # Category-specific hours: [{"category_id": "...", "hours": 10, "label": "Trauma"}]
    requires_assessment: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    assessment_course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Timing
    renewal_window_days: Mapped[Optional[int]] = mapped_column(
        Integer, default=90
    )  # Days before expiration that renewal opens
    grace_period_days: Mapped[Optional[int]] = mapped_column(
        Integer, default=0
    )  # Days after expiration where renewal is still possible
    max_lapse_days: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Days after which full recertification is needed (null = no limit)

    # Prerequisite pathways (must complete these renewals first)
    prerequisite_pathway_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # e.g., CPR must be current before ACLS

    # What happens on successful renewal
    new_expiration_months: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Months from renewal completion to new expiration
    auto_create_record: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=True
    )  # Auto-create a new TrainingRecord on completion

    # Status
    active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        Index("idx_recert_pathway_org", "organization_id", "active"),
        Index("idx_recert_pathway_source", "source_requirement_id"),
    )

    def __repr__(self):
        return f"<RecertificationPathway(name={self.name})>"


class RenewalTaskStatus(str, enum.Enum):
    """Status of a renewal task"""

    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    EXPIRED = "expired"  # Grace period passed
    LAPSED = "lapsed"  # Full recert needed


class RenewalTask(Base):
    """
    Renewal Task model

    Auto-generated when a certification enters its renewal window.
    Guides the member through the renewal process.
    """

    __tablename__ = "renewal_tasks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Links
    pathway_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("recertification_pathways.id", ondelete="CASCADE"),
        nullable=False,
    )
    training_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="SET NULL"),
        nullable=True,
    )  # The expiring record

    # Status
    status: Mapped[Optional[RenewalTaskStatus]] = mapped_column(
        Enum(RenewalTaskStatus, values_callable=lambda x: [e.value for e in x]),
        default=RenewalTaskStatus.PENDING,
        index=True,
    )

    # Certification dates
    certification_expiration_date: Mapped[date] = mapped_column(Date, nullable=False)
    renewal_window_opens: Mapped[date] = mapped_column(Date, nullable=False)
    grace_period_ends: Mapped[Optional[date]] = mapped_column(Date)

    # Progress
    hours_completed: Mapped[Optional[float]] = mapped_column(Float, default=0)
    courses_completed: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of completed course IDs
    category_hours_completed: Mapped[Optional[dict[str, float]]] = mapped_column(
        JSON
    )  # {"category_id": hours_completed} tracking
    assessment_passed: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    progress_percentage: Mapped[Optional[float]] = mapped_column(Float, default=0.0)

    # Completion
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    new_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="SET NULL"),
        nullable=True,
    )  # The new certification record created

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_renewal_task_user", "user_id", "status"),
        Index("idx_renewal_task_pathway", "pathway_id"),
        Index("idx_renewal_task_expiration", "certification_expiration_date"),
    )

    def __repr__(self):
        return f"<RenewalTask(user_id={self.user_id}, status={self.status})>"


# ============================================
# Competency Levels & Progression
# ============================================


class CompetencyLevel(str, enum.Enum):
    """Dreyfus model of skill acquisition"""

    NOVICE = "novice"
    ADVANCED_BEGINNER = "advanced_beginner"
    COMPETENT = "competent"
    PROFICIENT = "proficient"
    EXPERT = "expert"


class CompetencyMatrix(Base):
    """
    Competency Matrix model

    Maps positions/roles to required skills at specific competency levels.
    Based on NFPA 1021 (Fire Officer) and NFPA 1041 (Instructor) frameworks.
    """

    __tablename__ = "competency_matrices"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Target
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    position: Mapped[str] = mapped_column(
        String(100), nullable=False, index=True
    )  # firefighter, driver, officer, etc.
    role_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True, index=True
    )  # Optional link to role

    # Requirements: list of skill/competency pairs
    # Format: [{"skill_evaluation_id": "...", "required_level": "competent", "priority": "required"}]
    skill_requirements: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False, default=list
    )

    # Status
    active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        Index("idx_competency_matrix_org", "organization_id", "position"),
    )

    def __repr__(self):
        return f"<CompetencyMatrix(name={self.name}, position={self.position})>"


class MemberCompetency(Base):
    """
    Member Competency model

    Tracks a member's current competency level for a specific skill.
    Updated when skill evaluations are completed.
    Supports skill decay tracking (requires re-validation after N months).
    """

    __tablename__ = "member_competencies"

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
    skill_evaluation_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("skill_evaluations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Current level
    current_level: Mapped[CompetencyLevel] = mapped_column(
        Enum(CompetencyLevel, values_callable=lambda x: [e.value for e in x]),
        default=CompetencyLevel.NOVICE,
        nullable=False,
    )
    previous_level: Mapped[Optional[CompetencyLevel]] = mapped_column(
        Enum(CompetencyLevel, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )

    # Evaluation history
    last_evaluated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )
    last_evaluator_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    evaluation_count: Mapped[Optional[int]] = mapped_column(Integer, default=0)
    last_score: Mapped[Optional[float]] = mapped_column(Float)

    # Skill decay tracking
    decay_months: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # After this many months without evaluation, level decays
    decay_warning_sent: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    next_evaluation_due: Mapped[Optional[date]] = mapped_column(
        Date
    )  # When re-evaluation is needed

    # Score trend (last 5 scores for trend analysis)
    score_history: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # [{"date": "...", "score": 85, "level": "competent"}]

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_member_comp_user", "user_id", "skill_evaluation_id"),
        Index("idx_member_comp_org", "organization_id"),
        Index("idx_member_comp_decay", "next_evaluation_due"),
    )

    def __repr__(self):
        return f"<MemberCompetency(user_id={self.user_id}, level={self.current_level})>"


# ============================================
# Instructor Qualifications
# ============================================


class InstructorQualification(Base):
    """
    Instructor Qualification model

    Tracks which users are qualified to instruct or evaluate specific
    courses and skills. Based on NFPA 1041 requirements.
    """

    __tablename__ = "instructor_qualifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # What they're qualified for
    qualification_type: Mapped[str] = mapped_column(
        String(50), nullable=False
    )  # instructor, evaluator, lead_instructor, mentor
    course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="CASCADE"),
        nullable=True,
    )  # Specific course authorization
    skill_evaluation_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("skill_evaluations.id", ondelete="CASCADE"),
        nullable=True,
    )  # Specific skill they can evaluate
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_categories.id", ondelete="CASCADE"),
        nullable=True,
    )  # Broad category authorization

    # Certification details
    certification_number: Mapped[Optional[str]] = mapped_column(String(100))
    issuing_agency: Mapped[Optional[str]] = mapped_column(String(255))
    certification_level: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # e.g., "Fire Instructor I", "Fire Instructor II"
    issued_date: Mapped[Optional[date]] = mapped_column(Date)
    expiration_date: Mapped[Optional[date]] = mapped_column(Date)

    # Status
    active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)
    verified: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    verified_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    if TYPE_CHECKING:
        # Not columns. TrainingEnhancementService stamps the instructor's and
        # course's display names on loaded rows for the list response. Declared
        # only for the type checker: an annotation SQLAlchemy sees would have
        # to be mapped.
        user_name: Optional[str]
        course_name: Optional[str]

    __table_args__ = (
        Index("idx_instructor_qual_user", "user_id", "active"),
        Index("idx_instructor_qual_course", "course_id"),
        Index("idx_instructor_qual_skill", "skill_evaluation_id"),
        Index("idx_instructor_qual_expiration", "expiration_date"),
    )

    def __repr__(self):
        return f"<InstructorQualification(user_id={self.user_id}, type={self.qualification_type})>"


# ============================================
# Training Effectiveness (Kirkpatrick Model)
# ============================================


class EvaluationLevel(str, enum.Enum):
    """Kirkpatrick Model evaluation levels"""

    REACTION = "reaction"  # Level 1: Participant satisfaction
    LEARNING = "learning"  # Level 2: Knowledge/skill gained (pre/post test)
    BEHAVIOR = "behavior"  # Level 3: On-the-job application
    RESULTS = "results"  # Level 4: Organizational impact


class TrainingEffectivenessEvaluation(Base):
    """
    Training Effectiveness Evaluation model

    Implements the Kirkpatrick Model for measuring training effectiveness.
    Level 1 (Reaction): Post-training survey
    Level 2 (Learning): Pre/post assessment scores
    Level 3 (Behavior): On-the-job observation
    Level 4 (Results): Incident performance correlation
    """

    __tablename__ = "training_effectiveness_evaluations"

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

    # What was evaluated
    training_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="CASCADE"),
        nullable=True,
    )
    training_session_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_sessions.id", ondelete="SET NULL"),
        nullable=True,
    )
    course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_courses.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Evaluation details
    evaluation_level: Mapped[EvaluationLevel] = mapped_column(
        Enum(EvaluationLevel, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )

    # Level 1: Reaction (survey responses)
    # Format: {"overall_rating": 4, "relevance": 5, "instructor_quality": 4, "would_recommend": true, "comments": "..."}
    survey_responses: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON)
    overall_rating: Mapped[Optional[float]] = mapped_column(Float)  # 1-5 scale

    # Level 2: Learning (pre/post scores)
    pre_assessment_score: Mapped[Optional[float]] = mapped_column(Float)
    post_assessment_score: Mapped[Optional[float]] = mapped_column(Float)
    knowledge_gain_percentage: Mapped[Optional[float]] = mapped_column(
        Float
    )  # Calculated: (post - pre) / pre * 100

    # Level 3: Behavior (observed application)
    behavior_observations: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # From shift reports, skill checkoffs
    behavior_rating: Mapped[Optional[float]] = mapped_column(Float)  # 1-5 scale

    # Level 4: Results (organizational metrics)
    results_metrics: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # {"response_time_improvement": -5, "incident_outcome_score": 4.2}
    results_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Evaluator
    evaluated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    evaluated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_effectiveness_org", "organization_id"),
        Index("idx_effectiveness_record", "training_record_id"),
        Index("idx_effectiveness_level", "evaluation_level"),
        Index("idx_effectiveness_user", "user_id"),
    )

    def __repr__(self):
        return f"<TrainingEffectivenessEvaluation(level={self.evaluation_level}, rating={self.overall_rating})>"


# ============================================
# Multi-Agency Training
# ============================================


class MultiAgencyTraining(Base):
    """
    Multi-Agency Training model

    Tags training records and sessions as multi-agency exercises,
    records participating organizations, and supports cross-org
    credential verification.

    Industry standard: NFPA 1500 Chapter 5 and FEMA NIMS require
    documented joint training.
    """

    __tablename__ = "multi_agency_trainings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Training link
    training_session_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_sessions.id", ondelete="CASCADE"),
        nullable=True,
    )
    training_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Exercise details
    exercise_name: Mapped[str] = mapped_column(String(255), nullable=False)
    exercise_type: Mapped[str] = mapped_column(
        String(50), nullable=False
    )  # joint_training, mutual_aid_drill, regional_exercise, tabletop
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Participating organizations
    participating_organizations: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False
    )  # [{"name": "...", "role": "host/participant", "contact": "..."}]
    lead_agency: Mapped[Optional[str]] = mapped_column(String(255))
    total_participants: Mapped[Optional[int]] = mapped_column(Integer)

    # NIMS/ICS compliance
    ics_position_assignments: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # [{"position": "IC", "user_id": "...", "agency": "..."}]
    nims_compliant: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    after_action_report: Mapped[Optional[str]] = mapped_column(Text)
    lessons_learned: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON
    )  # [{"area": "communication", "finding": "...", "recommendation": "..."}]

    # Agreement tracking
    mutual_aid_agreement_id: Mapped[Optional[str]] = mapped_column(String(100))

    # Timestamps
    exercise_date: Mapped[date] = mapped_column(Date, nullable=False)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        Index("idx_multi_agency_org", "organization_id"),
        Index("idx_multi_agency_date", "exercise_date"),
        Index("idx_multi_agency_session", "training_session_id"),
    )

    def __repr__(self):
        return f"<MultiAgencyTraining(name={self.exercise_name}, type={self.exercise_type})>"


# ============================================
# SCORM/xAPI Learning Record Store
# ============================================


class XAPIStatement(Base):
    """
    xAPI (Experience API / Tin Can) Statement model

    Stores learning activity statements in xAPI format.
    Enables ingestion from any xAPI-compliant learning platform
    without building provider-specific connectors.
    """

    __tablename__ = "xapi_statements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Actor (who did it)
    actor_email: Mapped[Optional[str]] = mapped_column(EncryptedText)
    actor_name: Mapped[Optional[str]] = mapped_column(String(255))
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )  # Mapped internal user

    # Verb (what they did)
    verb_id: Mapped[str] = mapped_column(
        String(500), nullable=False
    )  # IRI like "http://adlnet.gov/expapi/verbs/completed"
    verb_display: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # Human-readable: "completed", "passed", etc.

    # Object (what they did it to)
    object_id: Mapped[str] = mapped_column(
        String(500), nullable=False
    )  # IRI for the activity
    object_name: Mapped[Optional[str]] = mapped_column(String(500))
    object_type: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # Activity, Agent, etc.

    # Result
    score_scaled: Mapped[Optional[float]] = mapped_column(Float)  # -1 to 1
    score_raw: Mapped[Optional[float]] = mapped_column(Float)
    score_min: Mapped[Optional[float]] = mapped_column(Float)
    score_max: Mapped[Optional[float]] = mapped_column(Float)
    success: Mapped[Optional[bool]] = mapped_column(Boolean)
    completion: Mapped[Optional[bool]] = mapped_column(Boolean)
    duration_seconds: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # ISO 8601 duration converted to seconds

    # Context
    context_registration: Mapped[Optional[str]] = mapped_column(
        String(36)
    )  # Registration UUID
    context_platform: Mapped[Optional[str]] = mapped_column(String(255))  # LMS name
    context_extensions: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON)

    # Full statement (raw JSON for reference)
    raw_statement: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)

    # Processing
    processed: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)
    training_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("training_records.id", ondelete="SET NULL"),
        nullable=True,
    )  # Created training record

    # Source
    source_provider_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("external_training_providers.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Timestamp from xAPI statement
    statement_timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    stored_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        Index("idx_xapi_org", "organization_id"),
        Index("idx_xapi_verb", "verb_id"),
        Index("idx_xapi_timestamp", "statement_timestamp"),
        Index("idx_xapi_processed", "processed"),
    )

    def __repr__(self):
        return f"<XAPIStatement(actor={self.actor_email}, verb={self.verb_display})>"


# =============================================================================
# Shift Equipment Checks
# =============================================================================


class ShiftEquipmentCheck(Base):
    """
    A completed equipment checklist submission for a shift.

    Links to the template that was used, the shift, and the member
    who performed the check. Stores aggregate counts for quick display.
    """

    __tablename__ = "shift_equipment_checks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    shift_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("shifts.id", ondelete="SET NULL"),
        nullable=True,
    )
    template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("equipment_check_templates.id", ondelete="SET NULL"),
        nullable=True,
    )
    # Deliberately unconstrained, matching Shift.apparatus_id, which this is
    # copied from in create_shift_check. That column is a bare String(36) and
    # the reference is polymorphic: it may hold a full Apparatus id or a
    # lightweight basic_apparatus one, resolved by priority in
    # app/utils/apparatus_ref.py. A foreign key to apparatus.id therefore cannot
    # hold for every value the column legitimately carries, and used to fail on
    # every check submitted for a shift with an apparatus assigned.
    apparatus_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    checked_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    checked_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    check_timing: Mapped[str] = mapped_column(
        String(30), nullable=False
    )  # start_of_shift, end_of_shift
    check_context: Mapped[str] = mapped_column(
        String(30), nullable=False, default="shift_based", server_default="shift_based"
    )  # shift_based, standalone
    overall_status: Mapped[str] = mapped_column(
        String(30), nullable=False
    )  # pass, fail, incomplete
    total_items: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completed_items: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_items: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    signature_data: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Stable key generated by the client before the first attempt.  A retry
    # after a lost response can therefore be distinguished from a second,
    # genuinely conflicting submission.
    client_submission_id: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )
    # The checklist's content_revision the answers were given to (EC2-22). A
    # check saved part-way is reopened on this version, whatever has been
    # edited since (EC2-24).
    template_revision: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    items: Mapped[list["ShiftEquipmentCheckItem"]] = relationship(
        "ShiftEquipmentCheckItem",
        back_populates="check",
        cascade="all, delete-orphan",
    )
    seals: Mapped[list["ShiftEquipmentCheckSeal"]] = relationship(
        "ShiftEquipmentCheckSeal",
        back_populates="check",
        cascade="all, delete-orphan",
    )

    if TYPE_CHECKING:
        # Not a column. EquipmentCheckService stamps the signer's display name
        # on a loaded check for the response. Declared only for the type
        # checker: an annotation SQLAlchemy sees would have to be mapped.
        checked_by_name: Optional[str]

    __table_args__ = (
        UniqueConstraint(
            "shift_id",
            "template_id",
            name="uq_shift_equipment_check_shift_template",
        ),
        UniqueConstraint(
            "organization_id",
            "client_submission_id",
            name="uq_shift_equipment_check_client_submission",
        ),
        Index("idx_shift_equip_check_user", "checked_by"),
        Index("idx_shift_equip_check_template", "template_id"),
        Index(
            "idx_shift_equip_check_org_date",
            "organization_id",
            "checked_at",
        ),
        Index(
            "idx_shift_equip_check_shift_timing",
            "shift_id",
            "check_timing",
        ),
    )

    def __repr__(self):
        return (
            f"<ShiftEquipmentCheck(shift_id={self.shift_id}, "
            f"status={self.overall_status})>"
        )


class ShiftEquipmentCheckItem(Base):
    """
    Individual item result within a completed equipment check.

    Snapshots the compartment and item name at the time of the check
    so historical records remain accurate even if the template changes.
    """

    __tablename__ = "shift_equipment_check_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    check_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shift_equipment_checks.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Deliberately unconstrained: it names the question that was answered, and a
    # check filed against an earlier version of its checklist can answer one an
    # officer has since deleted. The id is what matches a later save, or a
    # photo upload, to this row.
    template_item_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    # Full nested storage paths may exceed the per-compartment name limit.
    compartment_name: Mapped[str] = mapped_column(Text, nullable=False)
    item_name: Mapped[str] = mapped_column(String(200), nullable=False)
    check_type: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    status: Mapped[str] = mapped_column(
        String(30), nullable=False
    )  # pass, fail, not_checked
    quantity_found: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Min to Pass at the time of the check; with critical_minimum_quantity it
    # is what the verdict was judged by. Rows filed before par was snapshotted
    # stored the single target (min, else par) here instead, and are read
    # that way.
    required_quantity: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Par at the time of the check — what the shortfall is measured against.
    # NULL on rows filed before it was recorded; readers fall back to
    # required_quantity, which was then the only target.
    expected_quantity: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    count_unit: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    critical_minimum_quantity: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    level_reading: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    level_unit: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    serial_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    lot_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    serial_found: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    lot_found: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    # The expiration printed on the replacement unit the crew put on the truck.
    # Its counterpart to serial_found/lot_found: without it a unit replaced in
    # the field from untracked stock keeps the template's old date, so the item
    # auto-fails every later check and never clears the supply worklist.
    expiration_found: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    updated_serial: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    photo_urls: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    is_expired: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    expiration_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Relationships
    check: Mapped["ShiftEquipmentCheck"] = relationship(
        "ShiftEquipmentCheck", back_populates="items"
    )

    __table_args__ = (
        Index("idx_shift_equip_check_item_check", "check_id"),
        Index("idx_shift_equip_check_item_tmpl", "template_item_id"),
        # One result per checklist line (EC2-21). A deleted line leaves NULL
        # here, and NULLs never collide.
        UniqueConstraint(
            "check_id",
            "template_item_id",
            name="uq_shift_equip_check_item_line",
        ),
    )


class ShiftEquipmentCheckSeal(Base):
    """
    The tamper seal a crew read on one sealed container during a check.

    A seal that still carries the number from the last count is proof nobody
    opened the bag, which is why confirming it clears the contents count in a
    tap. The record is what makes that claim auditable afterwards: the number
    read, whether it was intact, and how many positions the crew therefore did
    not count by hand. Without those, a cleared bag is indistinguishable from
    one nobody looked at.

    The compartment name is snapshotted for the same reason item results are:
    the template may be renamed or restructured, and the record has to keep
    saying which bag was sealed.
    """

    __tablename__ = "shift_equipment_check_seals"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    check_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("shift_equipment_checks.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Unconstrained for the reason ShiftEquipmentCheckItem.template_item_id is.
    template_compartment_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True
    )
    # Full nested storage paths may exceed the per-compartment name limit.
    compartment_name: Mapped[str] = mapped_column(Text, nullable=False)
    seal_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    intact: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )
    #: Positions the seal cleared rather than the crew counting them.
    cleared_item_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    check: Mapped["ShiftEquipmentCheck"] = relationship(
        "ShiftEquipmentCheck", back_populates="seals"
    )

    __table_args__ = (
        Index("idx_shift_equip_check_seal_check", "check_id"),
        Index("idx_shift_equip_check_seal_compartment", "template_compartment_id"),
    )

    def __repr__(self):
        return (
            f"<ShiftEquipmentCheckSeal(compartment={self.compartment_name}, "
            f"intact={self.intact})>"
        )
