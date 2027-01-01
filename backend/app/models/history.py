"""
History Module Database Models

The department's archive: people who served (``historical_members``), the
titles they held, how they were related, and two things every archive record
shares — a change history (``history_revisions``) and the department's
clearance list for putting a record in front of the public.

Revisions and clearance requests point at their record by ``record_type`` and
``record_id`` rather than by a foreign key, because the same machinery serves
photos, documents, events and articles in later phases. Every read of those
tables therefore filters ``organization_id`` as well as the record id.
"""

import enum
from datetime import date, datetime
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
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects import mysql
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedDate, EncryptedJSON, EncryptedText
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.apparatus import Apparatus
    from app.models.document import Document
    from app.models.user import User


def _enum(enum_cls: type[enum.Enum]) -> Enum:
    return Enum(enum_cls, values_callable=lambda members: [m.value for m in members])


# --- Enums ---


class DatePrecision(str, enum.Enum):
    """How much of a stored date is known. A year-only date is stored as 1 Jan."""

    DAY = "day"
    MONTH = "month"
    YEAR = "year"


class PublicationLevel(str, enum.Enum):
    """Who may read a record, in increasing reach."""

    DRAFT = "draft"
    MEMBERS = "members"
    PUBLIC = "public"


class FieldVisibility(str, enum.Enum):
    """Who may read one sensitive field of a record that is itself readable."""

    HISTORIAN = "historian"
    MEMBERS = "members"
    PUBLIC = "public"


class TitleSource(str, enum.Enum):
    """Where a title-list entry came from. Informational only once stored."""

    RANK = "rank"
    POSITION = "position"
    CUSTOM = "custom"


class RelationType(str, enum.Enum):
    """A family link, read from the first person: A is ``parent_of`` B."""

    PARENT_OF = "parent_of"
    GRANDPARENT_OF = "grandparent_of"
    SIBLING = "sibling"
    SPOUSE = "spouse"
    OTHER = "other"


class RevisionKind(str, enum.Enum):
    """One entry in a record's change history."""

    CREATED = "created"
    MINOR = "minor"
    SUBSTANTIAL = "substantial"
    PUBLISHED = "published"
    UNPUBLISHED = "unpublished"
    SUBMITTED = "submitted"
    CLEARED = "cleared"
    RETURNED = "returned"
    WITHDRAWN = "withdrawn"


class ClearancePurpose(str, enum.Enum):
    """Why a record was sent through the clearance list."""

    PUBLIC = "public"
    REVIEW = "review"


class ClearanceStatus(str, enum.Enum):
    PENDING = "pending"
    CLEARED = "cleared"
    RETURNED = "returned"
    WITHDRAWN = "withdrawn"


class ClearanceDecisionKind(str, enum.Enum):
    CLEARED = "cleared"
    RETURNED = "returned"


class HistoryImportStatus(str, enum.Enum):
    DRAFT = "draft"
    COMMITTED = "committed"
    DISCARDED = "discarded"
    EXPIRED = "expired"


class HistoryImportDecision(str, enum.Enum):
    """What one row of an import becomes. Unset until the Historian decides."""

    MATCH = "match"
    MAP = "map"
    CREATE = "create"
    SKIP = "skip"
    SAME_AS = "same_as"


class MediaKind(str, enum.Enum):
    PHOTO = "photo"
    AUDIO = "audio"
    VIDEO = "video"


class MediaFileRole(str, enum.Enum):
    """One stored file of a media item.

    The original is kept exactly as received and only the archive's keepers
    download it; everyone else sees the viewing copy, which has its location
    and camera data stripped (owner decision, 2026-11-13).
    """

    ORIGINAL = "original"
    DISPLAY = "display"
    THUMBNAIL = "thumbnail"


class DocumentKind(str, enum.Enum):
    PDF = "pdf"
    IMAGE = "image"


class AlbumLevel(str, enum.Enum):
    """Albums are draft or shown to members; public album pages arrive with
    the public feed."""

    DRAFT = "draft"
    MEMBERS = "members"


class ApparatusDisposition(str, enum.Enum):
    """What became of a historical apparatus. ``in_service`` is for a record
    made from a fleet truck that is still running."""

    IN_SERVICE = "in_service"
    SOLD = "sold"
    TRADED = "traded"
    SCRAPPED = "scrapped"
    PRESERVED = "preserved"
    MUSEUM = "museum"
    UNKNOWN = "unknown"


class StationFate(str, enum.Enum):
    """What became of a station building."""

    IN_USE = "in_use"
    SOLD = "sold"
    DEMOLISHED = "demolished"
    REPURPOSED = "repurposed"
    MUSEUM = "museum"
    UNKNOWN = "unknown"


class HistoryTitleAction(str, enum.Enum):
    """What an import does with a title it does not recognize."""

    MAP = "map"
    CREATE = "create"
    DROP = "drop"


# --- Title list ---


class HistoryTitle(Base):
    """One entry in a department's managed list of historical titles.

    Records point at the entry rather than copying its text, so correcting a
    spelling here corrects it on every record, and a title that is in use can
    only be merged away, never deleted out from under the records using it.
    """

    __tablename__ = "history_titles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    # Casefolded, whitespace-collapsed copy of ``name``: what uniqueness is
    # decided on, so "Asst. Chief" and "asst.  chief" cannot both be entered.
    name_key: Mapped[str] = mapped_column(String(150), nullable=False)
    source: Mapped[TitleSource] = mapped_column(
        _enum(TitleSource), nullable=False, default=TitleSource.CUSTOM
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Retired rather than deleted: a retired title stays on the records that
    # carry it but is no longer offered. Rows are never removed except by a
    # merge, which is also why a department's list is pre-filled exactly once —
    # an organization with no rows at all has never been seeded.
    is_retired: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Opt-in, off by default (owner decision, phase 5): a title reaches the
    # department timeline only when the Historian asks for it, so the
    # timeline is not cluttered with every rank anyone ever held.
    show_on_timeline: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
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

    __table_args__ = (
        UniqueConstraint("organization_id", "name_key", name="uq_history_title_key"),
    )


# --- People ---


class HistoricalMember(Base):
    """A person who served the department, as the archive records them.

    The record keeps its own copy of the person's identity even when it is
    linked to an account: anonymizing that account later leaves the history
    record as it is (owner decision, recorded in docs/KNOWN_LIMITATIONS.md).

    Restricted fields — birth date, addresses, verification sources, research
    notes — are never sent to members or the public. Encrypted at rest because
    they are personal data about people who may still be living.
    """

    __tablename__ = "historical_members"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    first_name: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    middle_name: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    last_name: Mapped[str] = mapped_column(String(100), nullable=False)
    suffix: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    nickname: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    # Free text that may repeat: departments reissue badge numbers across
    # decades. Reuse is warned about at entry, never refused.
    badge_number: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)

    birth_date: Mapped[Optional[date]] = mapped_column(EncryptedDate, nullable=True)
    birth_date_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.DAY
    )
    birth_date_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    biography: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    addresses: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    verification_sources: Mapped[Optional[str]] = mapped_column(
        EncryptedText, nullable=True
    )
    research_notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)

    is_memorial: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    is_line_of_duty_death: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    death_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    death_date_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.DAY
    )
    death_date_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    death_date_visibility: Mapped[FieldVisibility] = mapped_column(
        _enum(FieldVisibility), nullable=False, default=FieldVisibility.HISTORIAN
    )
    death_circumstances: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    death_circumstances_visibility: Mapped[FieldVisibility] = mapped_column(
        _enum(FieldVisibility), nullable=False, default=FieldVisibility.HISTORIAN
    )
    burial_location: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    burial_location_visibility: Mapped[FieldVisibility] = mapped_column(
        _enum(FieldVisibility), nullable=False, default=FieldVisibility.HISTORIAN
    )

    publication_level: Mapped[PublicationLevel] = mapped_column(
        _enum(PublicationLevel), nullable=False, default=PublicationLevel.DRAFT
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    published_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # The version the public sees: the last one cleared for it. A substantial
    # edit leaves this alone until the edit is cleared in turn, so nothing
    # unreviewed reaches the public and the page does not vanish meanwhile.
    public_snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    public_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    # The latest revision a substantial edit produced. Public changes are
    # pending while this is newer than ``public_revision_number``.
    substantial_revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    # Which import created the record, and the revision it had when created.
    # "Remove this import's records" deletes a record only while its revision
    # is still that one: any later edit, a later import's match included, means
    # someone has worked on it and it is no longer the import's to take back.
    import_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_imports.id", ondelete="SET NULL"), nullable=True
    )
    import_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    # Set when the record was started because the member left, to the revision
    # it had then. While it still has that revision nobody has worked on it, so
    # undoing the drop may take it back.
    departure_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    # The end date the member's latest departure wrote to a service period;
    # NULL when it changed none. Undoing the drop reopens only that period, not
    # one the Historian had already ended on the same day.
    departure_closed_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # The offices that departure ended, as {position term id: ISO date}, so
    # that undoing the drop gives back those and no others.
    departure_closed_offices: Mapped[Optional[dict[str, str]]] = mapped_column(
        JSON, nullable=True
    )

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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

    user: Mapped[Optional["User"]] = relationship("User", foreign_keys=[user_id])
    service_periods: Mapped[list["HistoricalMemberServicePeriod"]] = relationship(
        "HistoricalMemberServicePeriod",
        back_populates="member",
        cascade="all, delete-orphan",
        order_by="HistoricalMemberServicePeriod.sort_order",
    )

    __table_args__ = (
        Index("ix_historical_members_org_last", "organization_id", "last_name"),
        Index(
            "ix_historical_members_org_level", "organization_id", "publication_level"
        ),
        Index(
            "ix_historical_members_org_lodd",
            "organization_id",
            "is_line_of_duty_death",
        ),
        Index("ix_historical_members_import", "import_id"),
    )


class HistoricalMemberServicePeriod(Base):
    """One stretch of service. A person who left and rejoined has several.

    No ``organization_id``: reached only through its member, which is.
    """

    __tablename__ = "historical_member_service_periods"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_members.id", ondelete="CASCADE"),
        nullable=False,
    )
    start_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    start_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    start_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    end_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    end_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Distinguishes "1998–present" from a period whose end is simply unknown;
    # both have no end date.
    is_ongoing: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Periods are replaced as a set on every save, so this is when the current
    # set was written; the change history holds what came before.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    member: Mapped["HistoricalMember"] = relationship(
        "HistoricalMember", back_populates="service_periods"
    )
    titles: Mapped[list["HistoricalMemberPeriodTitle"]] = relationship(
        "HistoricalMemberPeriodTitle",
        back_populates="period",
        cascade="all, delete-orphan",
    )

    __table_args__ = (Index("ix_hist_service_periods_member", "member_id"),)


class HistoricalMemberPeriodTitle(Base):
    """A title held during one service period.

    The held-from and held-to dates are optional (phase 5): a period of
    service often spans several titles, so the period's own start says
    nothing about when this one began. The timeline places a title only by
    its own held-from date, never by guessing from the period.
    """

    __tablename__ = "historical_member_period_titles"

    # Its own id, not the period and title: somebody may hold one office twice
    # in the same stint, with years in between.
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    period_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_member_service_periods.id", ondelete="CASCADE"),
        nullable=False,
    )
    # RESTRICT: a title in use is merged into another, never deleted.
    title_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_titles.id", ondelete="RESTRICT"),
        nullable=False,
    )
    held_from_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    held_from_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision),
        nullable=False,
        default=DatePrecision.YEAR,
        server_default=DatePrecision.YEAR.value,
    )
    held_from_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    held_to_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    held_to_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision),
        nullable=False,
        default=DatePrecision.YEAR,
        server_default=DatePrecision.YEAR.value,
    )
    held_to_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # The office this was copied from, so that it can be ended when the member
    # leaves even if either side's name or end date was corrected since.
    position_term_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "member_position_terms.id",
            ondelete="SET NULL",
            name="fk_history_period_titles_position_term",
        ),
        nullable=True,
    )
    # Likewise the time in a rank it stands for.
    rank_term_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "member_rank_terms.id",
            ondelete="SET NULL",
            name="fk_history_period_titles_rank_term",
        ),
        nullable=True,
    )

    period: Mapped["HistoricalMemberServicePeriod"] = relationship(
        "HistoricalMemberServicePeriod", back_populates="titles"
    )
    title: Mapped["HistoryTitle"] = relationship("HistoryTitle")

    __table_args__ = (
        Index("ix_hist_period_titles_period", "period_id"),
        Index("ix_hist_period_titles_title", "title_id"),
    )


class HistoricalMemberRelation(Base):
    """A family link between two people, stored once and read from both ends."""

    __tablename__ = "historical_member_relations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_members.id", ondelete="CASCADE"),
        nullable=False,
    )
    related_member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_members.id", ondelete="CASCADE"),
        nullable=False,
    )
    relation_type: Mapped[RelationType] = mapped_column(
        _enum(RelationType), nullable=False
    )
    # Required for ``other`` ("cousin", "uncle"), unused otherwise.
    label: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "member_id",
            "related_member_id",
            "relation_type",
            name="uq_historical_member_relation",
        ),
        Index("ix_hist_relations_related", "related_member_id"),
        Index("ix_hist_relations_org_member", "organization_id", "member_id"),
    )


# --- Change history ---


class HistoryRevision(Base):
    """One entry in an archive record's change history.

    Edits carry a snapshot of the whole record as it stood afterwards, restricted
    fields included, so the snapshot is encrypted like those fields are.
    Publication and clearance events carry no snapshot.
    """

    __tablename__ = "history_revisions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    record_type: Mapped[str] = mapped_column(String(30), nullable=False)
    record_id: Mapped[str] = mapped_column(String(36), nullable=False)
    # The record's revision number this entry produced or refers to.
    revision_number: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[RevisionKind] = mapped_column(_enum(RevisionKind), nullable=False)
    snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        EncryptedJSON, nullable=True
    )
    note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    actor_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    actor: Mapped[Optional["User"]] = relationship("User", foreign_keys=[actor_id])

    __table_args__ = (
        Index(
            "ix_history_revisions_record",
            "organization_id",
            "record_type",
            "record_id",
            "created_at",
        ),
    )


# --- Clearance ---


class HistoryClearanceStep(Base):
    """One step in a department's clearance list, in order.

    Any one member holding the step's position clears it. If the position is
    deleted the step keeps its place with no position, which blocks it with a
    message rather than letting records skip a review the department set up.
    """

    __tablename__ = "history_clearance_steps"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    step_order: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    position_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("positions.id", ondelete="SET NULL"), nullable=True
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
        Index("ix_history_clearance_steps_org", "organization_id", "step_order"),
    )


class HistoryClearanceRequest(Base):
    """One submission of one revision through the clearance list.

    ``steps`` is the list as it stood at submission. A request finishes the
    review it started even if the department edits its list meanwhile.
    """

    __tablename__ = "history_clearance_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    record_type: Mapped[str] = mapped_column(String(30), nullable=False)
    record_id: Mapped[str] = mapped_column(String(36), nullable=False)
    revision_number: Mapped[int] = mapped_column(Integer, nullable=False)
    purpose: Mapped[ClearancePurpose] = mapped_column(
        _enum(ClearancePurpose), nullable=False
    )
    status: Mapped[ClearanceStatus] = mapped_column(
        _enum(ClearanceStatus), nullable=False, default=ClearanceStatus.PENDING
    )
    #: [{"step_id", "step_order", "name", "position_id"}], frozen at submission.
    steps: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    #: Index into ``steps`` of the step now awaiting a decision.
    current_step_index: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    submitted_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    closed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    decisions: Mapped[list["HistoryClearanceDecision"]] = relationship(
        "HistoryClearanceDecision",
        back_populates="request",
        cascade="all, delete-orphan",
        order_by="HistoryClearanceDecision.decided_at",
    )

    __table_args__ = (
        Index(
            "ix_history_clearance_requests_record",
            "organization_id",
            "record_type",
            "record_id",
        ),
        Index("ix_history_clearance_requests_status", "organization_id", "status"),
    )


class HistoryClearanceDecision(Base):
    """One step's decision on one request.

    No ``organization_id``: reached only through its request, which is.
    """

    __tablename__ = "history_clearance_decisions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_clearance_requests.id", ondelete="CASCADE"),
        nullable=False,
    )
    step_index: Mapped[int] = mapped_column(Integer, nullable=False)
    step_name: Mapped[str] = mapped_column(String(150), nullable=False)
    decision: Mapped[ClearanceDecisionKind] = mapped_column(
        _enum(ClearanceDecisionKind), nullable=False
    )
    decided_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Owner decision: a member may clear their own submission (a small
    # department's President writes and publishes), and the history says so.
    decided_by_author: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decided_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    request: Mapped["HistoryClearanceRequest"] = relationship(
        "HistoryClearanceRequest", back_populates="decisions"
    )

    __table_args__ = (Index("ix_history_clearance_decisions_req", "request_id"),)


# --- Import ---


class HistoryImport(Base):
    """One uploaded roster file, from draft through commit.

    The record outlives its rows: after a commit it is the audit of what was
    imported and the anchor "Remove this import's records" works from. The rows,
    which hold the file's personal data, are deleted on commit, on discard and
    when an untouched draft expires.
    """

    __tablename__ = "history_imports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[HistoryImportStatus] = mapped_column(
        _enum(HistoryImportStatus),
        nullable=False,
        default=HistoryImportStatus.DRAFT,
    )
    source_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    headers: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    #: {field: header} as detected from the file's header row.
    column_mapping: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    #: Counts written at commit: {"created", "mapped", "matched", "skipped", ...}.
    summary: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    committed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    committed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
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
        Index("ix_history_imports_org_status", "organization_id", "status"),
        Index("ix_history_imports_status_expires", "status", "expires_at"),
    )


class HistoryImportRow(Base):
    """One line of an uploaded file, with the Historian's decision about it.

    The cells and edits are encrypted: a roster file carries birth dates and
    notes about people who may still be living. No ``organization_id``: reached
    only through its import, which is.
    """

    __tablename__ = "history_import_rows"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    import_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("history_imports.id", ondelete="CASCADE"), nullable=False
    )
    line_number: Mapped[int] = mapped_column(Integer, nullable=False)
    #: {field: text} as read from the file.
    cells: Mapped[dict[str, str]] = mapped_column(EncryptedJSON, nullable=False)
    #: {field: text} the Historian corrected on the review screen.
    edits: Mapped[Optional[dict[str, str]]] = mapped_column(
        EncryptedJSON, nullable=True
    )
    #: [{"kind": "match"|"map", "id", "strength"}]: ids only, no names.
    suggestions: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    decision: Mapped[Optional[HistoryImportDecision]] = mapped_column(
        _enum(HistoryImportDecision), nullable=True
    )
    target_member_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("historical_members.id", ondelete="SET NULL"),
        nullable=True,
    )
    target_user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    target_row_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("history_import_rows.id", ondelete="SET NULL"),
        nullable=True,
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
        Index("ix_history_import_rows_import", "import_id", "line_number"),
    )


class HistoryImportTitleMapping(Base):
    """A department's remembered answer for one title text an import met.

    Keyed on the same casefolded form the title list uses, so "asst. chief" in
    next year's file finds the answer given for "Asst. Chief" this year.
    """

    __tablename__ = "history_import_title_mappings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    source_key: Mapped[str] = mapped_column(String(150), nullable=False)
    source_text: Mapped[str] = mapped_column(String(150), nullable=False)
    action: Mapped[HistoryTitleAction] = mapped_column(
        _enum(HistoryTitleAction), nullable=False
    )
    title_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_titles.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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

    __table_args__ = (
        UniqueConstraint(
            "organization_id", "source_key", name="uq_history_import_title_key"
        ),
    )


# --- Merge ---


class HistoryRecordRedirect(Base):
    """Where a merged-away record's address now leads.

    By ``record_type`` and id rather than a foreign key, like revisions, so the
    same table serves every kind of archive record. Never chained: a later
    merge of the surviving record re-points every redirect that led to it.
    """

    __tablename__ = "history_record_redirects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    record_type: Mapped[str] = mapped_column(String(30), nullable=False)
    old_id: Mapped[str] = mapped_column(String(36), nullable=False)
    new_id: Mapped[str] = mapped_column(String(36), nullable=False)
    merged_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id", "record_type", "old_id", name="uq_history_redirect_old"
        ),
        Index("ix_history_redirects_new", "organization_id", "record_type", "new_id"),
    )


# --- Sources ---


class HistorySource(Base):
    """One entry in a department's managed list of sources and donors.

    Managed like the title list (owner decision): records point at the entry,
    an entry in use is retired or merged, never deleted.
    """

    __tablename__ = "history_sources"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    name_key: Mapped[str] = mapped_column(String(150), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_retired: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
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

    __table_args__ = (
        UniqueConstraint("organization_id", "name_key", name="uq_history_source_key"),
    )


# --- Photos and media ---


class HistoryMedia(Base):
    """A photo, audio recording or video in the archive, with its catalogue.

    Published like a person record: draft, members or public, the clearance
    list standing between it and the public, and a change history under
    ``record_type = "media"``.
    """

    __tablename__ = "history_media"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[MediaKind] = mapped_column(_enum(MediaKind), nullable=False)

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    taken_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    taken_date_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    taken_date_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    place: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    creator: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    source_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_sources.id", ondelete="SET NULL"), nullable=True
    )
    rights_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    accession_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    original_location: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    research_notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)

    #: The uploader's file name, shown to keepers; never a path component.
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    width: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    height: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    #: Length of an audio or video item in whole seconds, read by ffprobe.
    duration_seconds: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    #: Groups the files of one batch upload. No foreign key: a batch has no
    #: record of its own.
    batch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    publication_level: Mapped[PublicationLevel] = mapped_column(
        _enum(PublicationLevel), nullable=False, default=PublicationLevel.DRAFT
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    published_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    public_snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    public_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    substantial_revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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

    source: Mapped[Optional["HistorySource"]] = relationship("HistorySource")
    files: Mapped[list["HistoryMediaFile"]] = relationship(
        "HistoryMediaFile", back_populates="media", cascade="all, delete-orphan"
    )
    tags: Mapped[list["HistoryMediaTag"]] = relationship(
        "HistoryMediaTag", back_populates="media", cascade="all, delete-orphan"
    )
    apparatus_tags: Mapped[list["HistoryMediaApparatusTag"]] = relationship(
        "HistoryMediaApparatusTag", cascade="all, delete-orphan"
    )
    station_tags: Mapped[list["HistoryMediaStationTag"]] = relationship(
        "HistoryMediaStationTag", cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index("ix_history_media_org_level", "organization_id", "publication_level"),
        Index("ix_history_media_org_kind", "organization_id", "kind"),
        Index("ix_history_media_org_date", "organization_id", "taken_date"),
        Index("ix_history_media_source", "source_id"),
    )


class HistoryMediaFile(Base):
    """One stored file of a media item: its original, viewing copy or
    thumbnail. A row per file, so every stored path sits in one column that
    the storage tools (rescan, relocation, remote migration) can rewrite.

    No ``organization_id``: reached only through its media item, which is.
    """

    __tablename__ = "history_media_files"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    media_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("history_media.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[MediaFileRole] = mapped_column(_enum(MediaFileRole), nullable=False)
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    media: Mapped["HistoryMedia"] = relationship("HistoryMedia", back_populates="files")

    __table_args__ = (
        UniqueConstraint("media_id", "role", name="uq_history_media_file_role"),
    )


class HistoryMediaTag(Base):
    """A person shown or heard in a media item."""

    __tablename__ = "history_media_tags"

    media_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_media.id", ondelete="CASCADE"),
        primary_key=True,
    )
    member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_members.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    media: Mapped["HistoryMedia"] = relationship("HistoryMedia", back_populates="tags")
    member: Mapped["HistoricalMember"] = relationship("HistoricalMember")

    __table_args__ = (Index("ix_history_media_tags_member", "member_id"),)


class HistoryAlbum(Base):
    """A named group of media items, in an order the Historian sets."""

    __tablename__ = "history_albums"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    cover_media_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_media.id", ondelete="SET NULL"), nullable=True
    )
    level: Mapped[AlbumLevel] = mapped_column(
        _enum(AlbumLevel), nullable=False, default=AlbumLevel.DRAFT
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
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

    __table_args__ = (Index("ix_history_albums_org_level", "organization_id", "level"),)


class HistoryAlbumItem(Base):
    """One media item's place in one album."""

    __tablename__ = "history_album_items"

    album_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_albums.id", ondelete="CASCADE"),
        primary_key=True,
    )
    media_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_media.id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (Index("ix_history_album_items_media", "media_id"),)


# --- Documents ---

#: A PDF's text is read for search up to 2 MB, past TEXT's 64 KB ceiling.
_LONG_TEXT = Text().with_variant(mysql.MEDIUMTEXT(), "mysql")


class HistoryDocumentType(Base):
    """One entry in a department's managed list of document types (letter,
    minutes, newspaper clipping, ...). Managed like sources: retired or
    merged, never deleted."""

    __tablename__ = "history_document_types"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    name_key: Mapped[str] = mapped_column(String(150), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_retired: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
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

    __table_args__ = (
        UniqueConstraint(
            "organization_id", "name_key", name="uq_history_document_type_key"
        ),
    )


class HistoryDocument(Base):
    """The archive's catalogue of one document, one-to-one with its row in the
    Documents module (phase 1 decision: the file lives in the protected History
    folder, the catalogue beside it).

    The ``documents`` row holds the original, which only ``history.manage``
    downloads; everyone else reads the stripped copy in
    ``history_document_files``. Published like a photo, under
    ``record_type = "document"``, with ``document_id`` as the record id.
    """

    __tablename__ = "history_documents"

    document_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("documents.id", ondelete="CASCADE"), primary_key=True
    )
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[DocumentKind] = mapped_column(_enum(DocumentKind), nullable=False)

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Named as on photos so the catalogue form and partial-date rules are
    # shared; for a document it is the date it was written or printed.
    taken_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    taken_date_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    taken_date_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    place: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    document_type_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("history_document_types.id", ondelete="SET NULL"),
        nullable=True,
    )
    author: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    recipient: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    source_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_sources.id", ondelete="SET NULL"), nullable=True
    )
    rights_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    accession_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    original_location: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    research_notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    # Stored as plain text, unlike research notes, because both are searched
    # and encrypted text cannot be (owner-approved spec, 2026-11-14).
    transcription: Mapped[Optional[str]] = mapped_column(_LONG_TEXT, nullable=True)
    #: The text a PDF carries, read from the stripped copy for search.
    extracted_text: Mapped[Optional[str]] = mapped_column(_LONG_TEXT, nullable=True)
    #: True when a PDF ran past the reading limits, so search covers part of it.
    text_truncated: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    page_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    width: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    height: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    #: The uploader's file name, shown to keepers; never a path component.
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    batch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    publication_level: Mapped[PublicationLevel] = mapped_column(
        _enum(PublicationLevel), nullable=False, default=PublicationLevel.DRAFT
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    published_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    public_snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    public_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    substantial_revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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

    @property
    def id(self) -> str:
        """The record id the change history, clearance and the API use: the
        Documents row's id, since the catalogue is one-to-one with it. Read
        only; queries name ``document_id``."""
        return self.document_id

    document: Mapped["Document"] = relationship("Document")
    source: Mapped[Optional["HistorySource"]] = relationship("HistorySource")
    document_type: Mapped[Optional["HistoryDocumentType"]] = relationship(
        "HistoryDocumentType"
    )
    files: Mapped[list["HistoryDocumentFile"]] = relationship(
        "HistoryDocumentFile",
        back_populates="history_document",
        cascade="all, delete-orphan",
    )
    tags: Mapped[list["HistoryDocumentTag"]] = relationship(
        "HistoryDocumentTag",
        back_populates="history_document",
        cascade="all, delete-orphan",
    )
    apparatus_tags: Mapped[list["HistoryDocumentApparatusTag"]] = relationship(
        "HistoryDocumentApparatusTag", cascade="all, delete-orphan"
    )
    station_tags: Mapped[list["HistoryDocumentStationTag"]] = relationship(
        "HistoryDocumentStationTag", cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index("ix_history_documents_org_level", "organization_id", "publication_level"),
        Index("ix_history_documents_org_type", "organization_id", "document_type_id"),
        Index("ix_history_documents_org_date", "organization_id", "taken_date"),
        Index("ix_history_documents_source", "source_id"),
    )


class HistoryDocumentFile(Base):
    """A derived file of a document: the stripped copy readers open, or its
    preview. The original is the ``documents`` row's own file. One row per
    file, so the storage tools can rewrite each path.

    No ``organization_id``: reached only through its document, which has one.
    """

    __tablename__ = "history_document_files"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_documents.document_id", ondelete="CASCADE"),
        nullable=False,
    )
    role: Mapped[MediaFileRole] = mapped_column(_enum(MediaFileRole), nullable=False)
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    history_document: Mapped["HistoryDocument"] = relationship(
        "HistoryDocument", back_populates="files"
    )

    __table_args__ = (
        UniqueConstraint("document_id", "role", name="uq_history_document_file_role"),
    )


class HistoryDocumentTag(Base):
    """A person a document is about, by, to or names."""

    __tablename__ = "history_document_tags"

    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_documents.document_id", ondelete="CASCADE"),
        primary_key=True,
    )
    member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_members.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    history_document: Mapped["HistoryDocument"] = relationship(
        "HistoryDocument", back_populates="tags"
    )
    member: Mapped["HistoricalMember"] = relationship("HistoricalMember")

    __table_args__ = (Index("ix_history_document_tags_member", "member_id"),)


class HistoryAlbumDocument(Base):
    """One document's place in one album. ``position`` shares one sequence
    with ``history_album_items`` so an album interleaves photos and
    documents."""

    __tablename__ = "history_album_documents"

    album_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_albums.id", ondelete="CASCADE"),
        primary_key=True,
    )
    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_documents.document_id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (Index("ix_history_album_documents_document", "document_id"),)


# --- Phase 5: managed lists for apparatus and events ---


class HistoryStation(Base):
    """A station in the department's history: a firehouse, past or present.

    Began in phase 5 as an entry in a managed list of station names, which
    events and designation periods point at so a misspelling is corrected in
    one place and two names for one firehouse can be merged. Phase 8 made the
    list the records (owner decision 1): every entry keeps its id, so those
    links survive, and the settings list still adds, renames, merges and
    retires them.

    ``name`` is the one name shown on events, designation periods and pickers,
    whatever the station's own publication level (owner decision 4: names keep
    showing as they did while this was a list). ``is_retired`` only stops it
    being offered in pickers and is separate from publication, since most
    historic stations are retired.

    Published like an apparatus, under ``record_type = "station"``. A record
    started from a Facilities record copies its name, number and address once
    and keeps ``facility_id`` only to say so and to stop a second station
    linking the same facility; nothing syncs afterwards.
    """

    __tablename__ = "history_stations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    name_key: Mapped[str] = mapped_column(String(150), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_retired: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Text: departments number stations "23A" or "3-1".
    number: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    # One field: the building may be long gone, with no city or ZIP to give.
    address: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    opened_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    opened_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision),
        nullable=False,
        default=DatePrecision.YEAR,
        server_default=DatePrecision.YEAR.value,
    )
    opened_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    closed_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    closed_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision),
        nullable=False,
        default=DatePrecision.YEAR,
        server_default=DatePrecision.YEAR.value,
    )
    closed_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    fate: Mapped[StationFate] = mapped_column(
        _enum(StationFate),
        nullable=False,
        default=StationFate.UNKNOWN,
        server_default=StationFate.UNKNOWN.value,
    )
    current_use: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    research_notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    source_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_sources.id", ondelete="SET NULL"), nullable=True
    )
    facility_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("facilities.id", ondelete="SET NULL"), nullable=True
    )

    # Server defaults so the list entries that existed before phase 8 settle
    # as drafts at revision 1 (pitfall #35).
    publication_level: Mapped[PublicationLevel] = mapped_column(
        _enum(PublicationLevel),
        nullable=False,
        default=PublicationLevel.DRAFT,
        server_default=PublicationLevel.DRAFT.value,
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    published_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    public_snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    public_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    substantial_revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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

    source: Mapped[Optional["HistorySource"]] = relationship("HistorySource")
    names: Mapped[list["HistoryStationName"]] = relationship(
        "HistoryStationName",
        back_populates="station",
        cascade="all, delete-orphan",
        order_by="HistoryStationName.sort_order",
    )

    __table_args__ = (
        UniqueConstraint("organization_id", "name_key", name="uq_history_station_key"),
        # One History station per facility. NULLs do not collide.
        UniqueConstraint(
            "organization_id", "facility_id", name="uq_history_station_facility"
        ),
        Index("ix_history_stations_org_level", "organization_id", "publication_level"),
        Index("ix_history_stations_source", "source_id"),
    )


class HistoryStationName(Base):
    """One name or number a station went by for a while: "Station 3" until
    1972, "Station 23" after. Shown on the station page and searched; the
    station's own ``name`` stays the one shown everywhere else.

    No ``organization_id``: reached only through its station, which is.
    """

    __tablename__ = "history_station_names"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    station_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_stations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    number: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    start_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    start_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    start_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    end_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    end_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    station: Mapped["HistoryStation"] = relationship(
        "HistoryStation", back_populates="names"
    )

    __table_args__ = (Index("ix_history_station_names_station", "station_id"),)


class HistoryApparatusType(Base):
    """One entry in a department's managed list of apparatus types (engine,
    ladder, tanker, ...). Managed like sources: retired or merged, never
    deleted."""

    __tablename__ = "history_apparatus_types"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    name_key: Mapped[str] = mapped_column(String(150), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_retired: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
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

    __table_args__ = (
        UniqueConstraint(
            "organization_id", "name_key", name="uq_history_apparatus_type_key"
        ),
    )


class HistoryEventType(Base):
    """One entry in a department's managed list of event types (fire or
    incident, station, ceremony, ...). Managed like sources."""

    __tablename__ = "history_event_types"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    name_key: Mapped[str] = mapped_column(String(150), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_retired: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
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

    __table_args__ = (
        UniqueConstraint(
            "organization_id", "name_key", name="uq_history_event_type_key"
        ),
    )


# --- Phase 5: historical apparatus ---


class HistoryApparatus(Base):
    """A truck, wagon or engine in the department's history.

    History's own record (owner decision 1, phase 5), so the archive works
    with the Apparatus module off and keeps a truck after the fleet deletes
    it. A record made from a fleet truck copies its descriptive details once
    and keeps ``fleet_apparatus_id`` only to say so and to stop a second
    record being made from the same truck; nothing syncs afterwards. No
    price, VIN, plate, financing or maintenance figure is ever copied.

    Published like a person or photo, under ``record_type = "apparatus"``.
    """

    __tablename__ = "history_apparatus"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    apparatus_type_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("history_apparatus_types.id", ondelete="SET NULL"),
        nullable=True,
    )
    year: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    make: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    model: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    body_builder: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    # US units, as the Apparatus module stores them.
    pump_gpm: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    tank_gallons: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    ladder_feet: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    in_service_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    in_service_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    in_service_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    out_of_service_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    out_of_service_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    out_of_service_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    disposition: Mapped[ApparatusDisposition] = mapped_column(
        _enum(ApparatusDisposition),
        nullable=False,
        default=ApparatusDisposition.UNKNOWN,
        server_default=ApparatusDisposition.UNKNOWN.value,
    )
    current_location: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    research_notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    source_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_sources.id", ondelete="SET NULL"), nullable=True
    )
    accession_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    fleet_apparatus_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("apparatus.id", ondelete="SET NULL"), nullable=True
    )

    publication_level: Mapped[PublicationLevel] = mapped_column(
        _enum(PublicationLevel), nullable=False, default=PublicationLevel.DRAFT
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    published_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    public_snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    public_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    substantial_revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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

    apparatus_type: Mapped[Optional["HistoryApparatusType"]] = relationship(
        "HistoryApparatusType"
    )
    source: Mapped[Optional["HistorySource"]] = relationship("HistorySource")
    fleet_apparatus: Mapped[Optional["Apparatus"]] = relationship("Apparatus")
    designations: Mapped[list["HistoryApparatusDesignation"]] = relationship(
        "HistoryApparatusDesignation",
        back_populates="apparatus",
        cascade="all, delete-orphan",
        order_by="HistoryApparatusDesignation.sort_order",
    )

    __table_args__ = (
        Index("ix_history_apparatus_org_level", "organization_id", "publication_level"),
        Index("ix_history_apparatus_org_type", "organization_id", "apparatus_type_id"),
        Index(
            "ix_history_apparatus_org_in_service", "organization_id", "in_service_date"
        ),
        Index("ix_history_apparatus_source", "source_id"),
        # One History record per fleet truck. NULLs do not collide, so any
        # number of records entered from scratch are allowed.
        UniqueConstraint(
            "organization_id", "fleet_apparatus_id", name="uq_history_apparatus_fleet"
        ),
    )


class HistoryApparatusDesignation(Base):
    """One period under one unit number: Engine 1 from 1924, Engine 3 from
    1951, Reserve Engine from 1968. A station is optional.

    No ``organization_id``: reached only through its apparatus, which is.
    """

    __tablename__ = "history_apparatus_designations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    apparatus_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_apparatus.id", ondelete="CASCADE"),
        nullable=False,
    )
    designation: Mapped[str] = mapped_column(String(100), nullable=False)
    station_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("history_stations.id", ondelete="SET NULL"),
        nullable=True,
    )
    start_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    start_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    start_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    end_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    end_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    apparatus: Mapped["HistoryApparatus"] = relationship(
        "HistoryApparatus", back_populates="designations"
    )
    station: Mapped[Optional["HistoryStation"]] = relationship("HistoryStation")

    __table_args__ = (
        Index("ix_history_designations_apparatus", "apparatus_id"),
        Index("ix_history_designations_station", "station_id"),
    )


# --- Phase 5: events ---


class HistoryEvent(Base):
    """Something that happened: a fire, a station opening, a parade, a
    line-of-duty death. Dated by a start date (required, so it can be placed
    on the timeline) and an optional end date for an event that ran over
    days or years, both partial and "circa".

    No civilian fields (owner decision 7): a civilian's name goes in the
    description, checked by the clearance list before anything is public, or
    in the encrypted research notes.

    Published like a person or photo, under ``record_type = "event"``.
    """

    __tablename__ = "history_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    start_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    start_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    end_precision: Mapped[DatePrecision] = mapped_column(
        _enum(DatePrecision), nullable=False, default=DatePrecision.YEAR
    )
    end_circa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    place: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    station_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("history_stations.id", ondelete="SET NULL"),
        nullable=True,
    )
    event_type_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("history_event_types.id", ondelete="SET NULL"),
        nullable=True,
    )
    research_notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    source_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_sources.id", ondelete="SET NULL"), nullable=True
    )

    publication_level: Mapped[PublicationLevel] = mapped_column(
        _enum(PublicationLevel), nullable=False, default=PublicationLevel.DRAFT
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    published_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    public_snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    public_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    substantial_revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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

    event_type: Mapped[Optional["HistoryEventType"]] = relationship("HistoryEventType")
    station: Mapped[Optional["HistoryStation"]] = relationship("HistoryStation")
    source: Mapped[Optional["HistorySource"]] = relationship("HistorySource")
    members: Mapped[list["HistoryEventMember"]] = relationship(
        "HistoryEventMember", back_populates="event", cascade="all, delete-orphan"
    )
    apparatus_links: Mapped[list["HistoryEventApparatus"]] = relationship(
        "HistoryEventApparatus", back_populates="event", cascade="all, delete-orphan"
    )
    media_links: Mapped[list["HistoryEventMedia"]] = relationship(
        "HistoryEventMedia",
        back_populates="event",
        cascade="all, delete-orphan",
        order_by="HistoryEventMedia.position",
    )
    document_links: Mapped[list["HistoryEventDocument"]] = relationship(
        "HistoryEventDocument",
        back_populates="event",
        cascade="all, delete-orphan",
        order_by="HistoryEventDocument.position",
    )

    __table_args__ = (
        Index("ix_history_events_org_level", "organization_id", "publication_level"),
        Index("ix_history_events_org_start", "organization_id", "start_date"),
        Index("ix_history_events_org_type", "organization_id", "event_type_id"),
        Index("ix_history_events_station", "station_id"),
        Index("ix_history_events_source", "source_id"),
    )


class HistoryEventMember(Base):
    """A past member's part in an event, with an optional role in their own
    words ("commanded", "injured")."""

    __tablename__ = "history_event_members"

    event_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_events.id", ondelete="CASCADE"),
        primary_key=True,
    )
    member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_members.id", ondelete="CASCADE"),
        primary_key=True,
    )
    role: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    event: Mapped["HistoryEvent"] = relationship(
        "HistoryEvent", back_populates="members"
    )
    member: Mapped["HistoricalMember"] = relationship("HistoricalMember")

    __table_args__ = (Index("ix_history_event_members_member", "member_id"),)


class HistoryEventApparatus(Base):
    """An apparatus that took part in an event."""

    __tablename__ = "history_event_apparatus"

    event_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_events.id", ondelete="CASCADE"),
        primary_key=True,
    )
    apparatus_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_apparatus.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    event: Mapped["HistoryEvent"] = relationship(
        "HistoryEvent", back_populates="apparatus_links"
    )
    apparatus: Mapped["HistoryApparatus"] = relationship("HistoryApparatus")

    __table_args__ = (Index("ix_history_event_apparatus_apparatus", "apparatus_id"),)


class HistoryEventMedia(Base):
    """A photo, recording or film of an event, in the event's order."""

    __tablename__ = "history_event_media"

    event_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_events.id", ondelete="CASCADE"),
        primary_key=True,
    )
    media_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("history_media.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    event: Mapped["HistoryEvent"] = relationship(
        "HistoryEvent", back_populates="media_links"
    )
    media: Mapped["HistoryMedia"] = relationship("HistoryMedia")

    __table_args__ = (Index("ix_history_event_media_media", "media_id"),)


class HistoryEventDocument(Base):
    """A document about an event, in the event's order."""

    __tablename__ = "history_event_documents"

    event_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_events.id", ondelete="CASCADE"),
        primary_key=True,
    )
    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_documents.document_id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    event: Mapped["HistoryEvent"] = relationship(
        "HistoryEvent", back_populates="document_links"
    )
    history_document: Mapped["HistoryDocument"] = relationship("HistoryDocument")

    __table_args__ = (Index("ix_history_event_documents_document", "document_id"),)


# --- Phase 5: apparatus tags on photos and documents ---


class HistoryMediaApparatusTag(Base):
    """An apparatus shown or heard in a media item. No consent warning: a
    truck has no say."""

    __tablename__ = "history_media_apparatus_tags"

    media_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("history_media.id", ondelete="CASCADE"), primary_key=True
    )
    apparatus_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_apparatus.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    apparatus: Mapped["HistoryApparatus"] = relationship("HistoryApparatus")

    __table_args__ = (Index("ix_history_media_apparatus_apparatus", "apparatus_id"),)


class HistoryDocumentApparatusTag(Base):
    """An apparatus a document concerns."""

    __tablename__ = "history_document_apparatus_tags"

    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_documents.document_id", ondelete="CASCADE"),
        primary_key=True,
    )
    apparatus_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_apparatus.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    apparatus: Mapped["HistoryApparatus"] = relationship("HistoryApparatus")

    __table_args__ = (Index("ix_history_document_apparatus_apparatus", "apparatus_id"),)


class HistoryMediaStationTag(Base):
    """A station shown or heard in a media item (phase 8)."""

    __tablename__ = "history_media_station_tags"

    media_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("history_media.id", ondelete="CASCADE"), primary_key=True
    )
    station_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_stations.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    station: Mapped["HistoryStation"] = relationship("HistoryStation")

    __table_args__ = (Index("ix_history_media_station_station", "station_id"),)


class HistoryDocumentStationTag(Base):
    """A station a document concerns (phase 8)."""

    __tablename__ = "history_document_station_tags"

    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_documents.document_id", ondelete="CASCADE"),
        primary_key=True,
    )
    station_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_stations.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    station: Mapped["HistoryStation"] = relationship("HistoryStation")

    __table_args__ = (Index("ix_history_document_station_station", "station_id"),)


# --- Phase 6: articles ---


class ArticleBlockKind(str, enum.Enum):
    """What one block of an article holds."""

    TEXT = "text"
    PHOTO = "photo"


class ArticlePhotoSize(str, enum.Enum):
    """How wide a photo block is printed and shown."""

    FULL = "full"
    HALF = "half"


class HistoryArticle(Base):
    """A written piece: a station's history, a past chief's profile, the story
    of a fire. Its body is an ordered list of blocks (text or an archive photo),
    so a photo is referenced by id and every reader's view and every export can
    check whether that reader may see it; the HTML allowlist never carries an
    image.

    Published like an event, under ``record_type = "article"``. ``byline`` is
    free text because a piece may be by a retired member with no account.
    ``citations`` holds the Historian's own references, in order; the archive
    items the article links to are listed beside them, not stored here.
    ``search_text`` is the plain text of the title, summary and text blocks,
    settled on every save so a search never parses HTML per row.
    """

    __tablename__ = "history_articles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    subtitle: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    byline: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    summary: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    cover_media_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_media.id", ondelete="SET NULL"), nullable=True
    )
    citations: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    search_text: Mapped[Optional[str]] = mapped_column(_LONG_TEXT, nullable=True)
    research_notes: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)

    publication_level: Mapped[PublicationLevel] = mapped_column(
        _enum(PublicationLevel), nullable=False, default=PublicationLevel.DRAFT
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    published_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    public_snapshot: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    public_revision_number: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    substantial_revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    revision_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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

    cover_media: Mapped[Optional["HistoryMedia"]] = relationship("HistoryMedia")
    blocks: Mapped[list["HistoryArticleBlock"]] = relationship(
        "HistoryArticleBlock",
        back_populates="article",
        cascade="all, delete-orphan",
        order_by="HistoryArticleBlock.position",
    )
    members: Mapped[list["HistoryArticleMember"]] = relationship(
        "HistoryArticleMember",
        back_populates="article",
        cascade="all, delete-orphan",
        order_by="HistoryArticleMember.position",
    )
    event_links: Mapped[list["HistoryArticleEvent"]] = relationship(
        "HistoryArticleEvent",
        back_populates="article",
        cascade="all, delete-orphan",
        order_by="HistoryArticleEvent.position",
    )
    apparatus_links: Mapped[list["HistoryArticleApparatus"]] = relationship(
        "HistoryArticleApparatus",
        back_populates="article",
        cascade="all, delete-orphan",
        order_by="HistoryArticleApparatus.position",
    )
    document_links: Mapped[list["HistoryArticleDocument"]] = relationship(
        "HistoryArticleDocument",
        back_populates="article",
        cascade="all, delete-orphan",
        order_by="HistoryArticleDocument.position",
    )
    station_links: Mapped[list["HistoryArticleStation"]] = relationship(
        "HistoryArticleStation",
        back_populates="article",
        cascade="all, delete-orphan",
        order_by="HistoryArticleStation.position",
    )

    __table_args__ = (
        Index("ix_history_articles_org_level", "organization_id", "publication_level"),
        Index("ix_history_articles_org_updated", "organization_id", "updated_at"),
        Index("ix_history_articles_cover", "cover_media_id"),
    )


class HistoryArticleBlock(Base):
    """One block of an article, in order: sanitized text (the minutes' HTML
    subset) or an archive photo with its caption.

    ``media_id`` is SET NULL so deleting a photo from the archive leaves the
    block in place with no photo, which every reader's view skips, rather
    than silently renumbering the article.
    """

    __tablename__ = "history_article_blocks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    article_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_articles.id", ondelete="CASCADE"),
        nullable=False,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[ArticleBlockKind] = mapped_column(
        _enum(ArticleBlockKind), nullable=False
    )
    html: Mapped[Optional[str]] = mapped_column(_LONG_TEXT, nullable=True)
    media_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("history_media.id", ondelete="SET NULL"), nullable=True
    )
    caption: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    size: Mapped[ArticlePhotoSize] = mapped_column(
        _enum(ArticlePhotoSize), nullable=False, default=ArticlePhotoSize.FULL
    )

    article: Mapped["HistoryArticle"] = relationship(
        "HistoryArticle", back_populates="blocks"
    )
    media: Mapped[Optional["HistoryMedia"]] = relationship("HistoryMedia")

    __table_args__ = (
        UniqueConstraint(
            "article_id", "position", name="uq_history_article_blocks_position"
        ),
        Index("ix_history_article_blocks_media", "media_id"),
    )


class HistoryArticleMember(Base):
    """A past member an article is about or mentions."""

    __tablename__ = "history_article_members"

    article_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_articles.id", ondelete="CASCADE"),
        primary_key=True,
    )
    member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_members.id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    article: Mapped["HistoryArticle"] = relationship(
        "HistoryArticle", back_populates="members"
    )
    member: Mapped["HistoricalMember"] = relationship("HistoricalMember")

    __table_args__ = (Index("ix_history_article_members_member", "member_id"),)


class HistoryArticleEvent(Base):
    """An event an article tells of."""

    __tablename__ = "history_article_events"

    article_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_articles.id", ondelete="CASCADE"),
        primary_key=True,
    )
    event_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_events.id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    article: Mapped["HistoryArticle"] = relationship(
        "HistoryArticle", back_populates="event_links"
    )
    event: Mapped["HistoryEvent"] = relationship("HistoryEvent")

    __table_args__ = (Index("ix_history_article_events_event", "event_id"),)


class HistoryArticleApparatus(Base):
    """An apparatus an article is about or mentions."""

    __tablename__ = "history_article_apparatus"

    article_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_articles.id", ondelete="CASCADE"),
        primary_key=True,
    )
    apparatus_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_apparatus.id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    article: Mapped["HistoryArticle"] = relationship(
        "HistoryArticle", back_populates="apparatus_links"
    )
    apparatus: Mapped["HistoryApparatus"] = relationship("HistoryApparatus")

    __table_args__ = (Index("ix_history_article_apparatus_apparatus", "apparatus_id"),)


class HistoryArticleStation(Base):
    """A station an article is about or mentions (phase 8)."""

    __tablename__ = "history_article_stations"

    article_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_articles.id", ondelete="CASCADE"),
        primary_key=True,
    )
    station_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_stations.id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    article: Mapped["HistoryArticle"] = relationship(
        "HistoryArticle", back_populates="station_links"
    )
    station: Mapped["HistoryStation"] = relationship("HistoryStation")

    __table_args__ = (Index("ix_history_article_stations_station", "station_id"),)


class HistoryArticleDocument(Base):
    """A document an article draws on."""

    __tablename__ = "history_article_documents"

    article_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_articles.id", ondelete="CASCADE"),
        primary_key=True,
    )
    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("history_documents.document_id", ondelete="CASCADE"),
        primary_key=True,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    article: Mapped["HistoryArticle"] = relationship(
        "HistoryArticle", back_populates="document_links"
    )
    history_document: Mapped["HistoryDocument"] = relationship("HistoryDocument")

    __table_args__ = (Index("ix_history_article_documents_document", "document_id"),)


# --- Phase 7: publishing outward ---


class PublicWidgetTheme(str, enum.Enum):
    """How the "Today in history" widget is drawn on a department's website."""

    AUTO = "auto"
    LIGHT = "light"
    DARK = "dark"


class HistoryPublicSettings(Base):
    """What the department's website may show of its history, one row per
    department.

    Each switch opens one part of the public portal's History API, and all
    start off: publishing a record to the public clears it, but the department
    decides separately when its website starts showing that kind of record.
    Nothing here widens what a record shows; the clearance list decided that,
    and only the cleared public copy is ever served.

    ``widget_token_hash`` is the SHA-256 of the "Today in history" widget's
    secret link. The secret itself is shown once, when it is made, and never
    stored, like the calendar feed's token; replacing it stops the old link.
    """

    __tablename__ = "history_public_settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    show_people: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_honor_roll: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_photos: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_documents: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_events: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_apparatus: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_articles: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_timeline: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_today: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_stations: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    widget_token_hash: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True, unique=True
    )
    widget_token_created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    widget_theme: Mapped[PublicWidgetTheme] = mapped_column(
        _enum(PublicWidgetTheme),
        nullable=False,
        default=PublicWidgetTheme.AUTO,
        server_default="auto",
    )
    widget_show_branding: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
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


# --- Changes of office and rank ---


class HistoryTrackedPosition(Base):
    """Whether the Historian is told when one position changes hands.

    One row for each rank, office and committee the department has, written the
    first time the list is needed. ``tracked_since`` is what keeps a
    department's existing officers from all being reported on that day, and is
    moved to the moment a position is switched back on.
    """

    __tablename__ = "history_tracked_positions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    # Exactly one of the two is set. A rank is named by its code, as
    # ``users.rank`` names it.
    position_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("positions.id", ondelete="CASCADE"), nullable=True
    )
    rank_code: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    is_tracked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    tracked_since: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint("position_id", name="uq_history_tracked_position"),
        UniqueConstraint(
            "organization_id", "rank_code", name="uq_history_tracked_rank"
        ),
    )


class HistoryTermReview(Base):
    """What has been said and settled about one position or rank term.

    The change itself is read from the term; this holds only whether the
    Historian has been told of its start and its end, and has answered. The
    unique keys are what make a second notice, or a second answer, find the
    first (pitfall #36).
    """

    __tablename__ = "history_term_reviews"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    # Exactly one of the two is set.
    position_term_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("member_position_terms.id", ondelete="CASCADE"),
        nullable=True,
    )
    rank_term_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("member_rank_terms.id", ondelete="CASCADE"),
        nullable=True,
    )
    start_notified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    end_notified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    start_settled_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    end_settled_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    settled_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Set when a followed position is deleted, which takes its tracked row with
    # it: since when it was followed.
    followed_since: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint("position_term_id", name="uq_history_review_position_term"),
        UniqueConstraint("rank_term_id", name="uq_history_review_rank_term"),
        Index("ix_history_term_reviews_org", "organization_id"),
    )
