"""
Historical Data Import

A department moving onto the platform brings years of activity with it, usually
as one export from whatever it used before, holding every kind of hour a member
logged in a single file: shifts on a unit, time on call from home, training,
administrative work. This module stores such a file while it is mapped and
sorted, before any of it is written anywhere.

The import does not write records itself. It reads the file once, settles which
column means what, routes each row to the kind of record it describes, and
hands each kind to the import built for it — shifts and on-call time go to the
shift history import as review batches (``ShiftHistoryImport`` rows carrying
``historical_import_id``). Each of those is reviewed and committed on its own.

``ImportedSourceRecord`` is the ledger that makes the whole thing safe to run
twice. Every record a historical import writes is entered against the source
system's own row id, under a unique key, so a second run of the same file — or a
restarted one — finds the row already accounted for instead of writing it again
(pitfall #36).
"""

from datetime import datetime
from enum import Enum
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedText
from app.core.utils import generate_uuid


class HistoricalImportStatus(str, Enum):
    # Columns and routing may still change.
    DRAFT = "draft"
    # Shift review batches exist; what they were built from is fixed.
    ROUTED = "routed"


class HistoricalRecordType(str, Enum):
    """What a row's hours become. Stored in ``hour_columns`` and the ledger."""

    SHIFT = "shift"
    ON_CALL = "on_call"
    TRAINING = "training"
    ADMIN = "admin"
    IGNORE = "ignore"


class ImportedRecordKind(str, Enum):
    """The table a ledger entry's ``record_id`` points into."""

    SHIFT_ATTENDANCE = "shift_attendance"
    EXTERNAL_SHIFT_HOURS = "external_shift_hours"
    ADMIN_HOURS_ENTRY = "admin_hours_entry"
    TRAINING_RECORD = "training_record"
    # A drill date the import turned into a held training session; its
    # source_id is engine.drill_source_id(date) and record_id the session.
    TRAINING_SESSION = "training_session"
    # The staffing roster: a duty shift or outreach sheet it filled or made,
    # a member's seat on one, a calendar event, and a check-in at one. The
    # source ids are historical_staffing_plan's staff-* keys.
    SHIFT = "shift"
    SHIFT_ASSIGNMENT = "shift_assignment"
    EVENT = "event"
    EVENT_RSVP = "event_rsvp"
    # A business meeting the import made from the export's meeting rows; its
    # source_id is engine.meeting_source_id(its rows' UTC start, or its file
    # date when no row wrote a start). Its event is not
    # ledgered: it is reached through meeting.event_id, so the staffing
    # roster's undo, which removes every EVENT entry, never touches it.
    MEETING = "meeting"


class HistoricalImport(Base):
    """One uploaded export and the decisions about how to read it."""

    __tablename__ = "historical_imports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=HistoricalImportStatus.DRAFT.value,
        server_default=HistoricalImportStatus.DRAFT.value,
    )
    source_filename: Mapped[str] = mapped_column(String(255), nullable=False)

    # The name of the system the file came from. It namespaces the ledger: the
    # same row id in two different systems is two different rows, and the same
    # id in two exports of one system is one. A department re-importing a file
    # must therefore give the same name, which the screen pre-fills.
    source_system: Mapped[str] = mapped_column(String(100), nullable=False)

    # IANA zone the file's wall-clock times are in. Passed to every batch.
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)

    headers: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    # ``{field: header}`` for the shared fields (member, date, times, unit...).
    column_mapping: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    # ``{header: HistoricalRecordType value}``: each column holding hours, and
    # what a nonzero value in it makes the row.
    hour_columns: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    # ``{header: call type slug}``: columns counting calls, by the
    # department's configured call types.
    call_columns: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)

    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # How the rows route under the current settings (counts, examples of each
    # problem and clean-up). Recomputed whenever the settings change, so the
    # screen does not re-read every row of a large file on each visit.
    summary: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    # How administrative rows become Admin Hours entries:
    # ``{"description_columns": [header...],
    #   "flag_categories": [{"column": header, "category_id": id}, ...],
    #   "default_categories": {hours header: category id}}``.
    # Flag rules apply in list order; the first whose column is set wins.
    admin_settings: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    # Who a member the file names is, for rows outside the shift review:
    # keyed and shaped like ``ShiftHistoryImport.member_mappings``.
    member_mappings: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    # How training rows become training records: the subject, instructor and
    # taught-flag columns, each subject's course, and what to do with rows a
    # training provider may already have synced. See
    # ``historical_import_engine.TrainingSettings``.
    training_settings: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    # How the staffing roster is read: what each activity is (shift, event or
    # left out) and which of the department's seats or outreach roles each
    # seat title means. See ``historical_staffing_mapping.Decisions``. Kept on
    # the import, not the staffing file, so replacing a file keeps them.
    # How business meetings are found in the export: engine.MeetingSettings.
    # NULL means detect from the headers.
    meeting_settings: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    staffing_settings: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    # What each step committed, by step: ``{"admin": {...counts...}}``.
    results: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    routed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    routed_at: Mapped[Optional[datetime]] = mapped_column(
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
        Index("ix_historical_imports_org_status", "organization_id", "status"),
        CheckConstraint(
            "status IN ('draft', 'routed')",
            name="ck_historical_imports_status",
        ),
    )


class HistoricalImportRow(Base):
    """One data row of the file, exactly as read.

    Tenant-scoped only through its import (no tenant column of its own), so a
    lookup must constrain ``import_id`` to an import already resolved in the
    caller's organization (pitfall #14, the parent-resolution shape).
    """

    __tablename__ = "historical_import_rows"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    import_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_imports.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The spreadsheet line, counting the header as line 1.
    line_number: Mapped[int] = mapped_column(Integer, nullable=False)
    # ``{header: cell}`` as read. Never rewritten, so a changed mapping
    # re-reads the original cells.
    raw: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)

    __table_args__ = (
        Index("ix_historical_import_rows_import_line", "import_id", "line_number"),
    )


class ImportedSourceRecord(Base):
    """A source row that an import has turned into a record.

    The unique key is what makes a re-run a no-op: the row is looked up before
    it is written, and two commits racing past that lookup collide here rather
    than both writing. Several source rows may name one record — a member's
    back-to-back entries joined into one attendance — so ``record_id`` is not
    unique.
    """

    __tablename__ = "imported_source_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    source_system: Mapped[str] = mapped_column(String(100), nullable=False)
    source_id: Mapped[str] = mapped_column(String(100), nullable=False)
    record_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    # No foreign key: it points into whichever table ``record_kind`` names.
    record_id: Mapped[str] = mapped_column(String(36), nullable=False)
    historical_import_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("historical_imports.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "source_system",
            "source_id",
            name="uq_imported_source_records_org_system_id",
        ),
        Index("ix_imported_source_records_record", "record_kind", "record_id"),
    )


class HistoricalStaffingFileKind(str, Enum):
    """The two halves of a staffing export.

    ``seats`` holds one row per seat at an event: the seat's title and who held
    it. ``events`` holds one row per event: when and what it was. A system that
    writes the date on every seat row needs only the seats file.
    """

    SEATS = "seats"
    EVENTS = "events"


class HistoricalStaffingFile(Base):
    """A staffing export attached to a historical import, while it is mapped.

    Staffing is the roster: who was scheduled into which seat. It credits no
    hours (the hours file did that), so it is kept beside the import rather
    than routed with its rows. It shares the import's source system, time zone
    and member decisions. One file of each kind per import; uploading another
    replaces it.
    """

    __tablename__ = "historical_staffing_files"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    historical_import_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_imports.id", ondelete="CASCADE"),
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    source_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    headers: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    # ``{field: header}``; the fields are ``historical_staffing_engine``'s
    # SEAT_FIELDS or EVENT_FIELDS, by kind.
    column_mapping: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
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
            "historical_import_id", "kind", name="uq_historical_staffing_files_kind"
        ),
        Index("ix_historical_staffing_files_org", "organization_id"),
        CheckConstraint(
            "kind IN ('seats', 'events')", name="ck_historical_staffing_files_kind"
        ),
    )


class HistoricalStaffingRow(Base):
    """One data row of a staffing file, exactly as read.

    Tenant-scoped only through its file, which is resolved through an import
    already in the caller's organization (pitfall #14, parent resolution).
    """

    __tablename__ = "historical_staffing_rows"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    file_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("historical_staffing_files.id", ondelete="CASCADE"),
        nullable=False,
    )
    line_number: Mapped[int] = mapped_column(Integer, nullable=False)
    raw: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)

    __table_args__ = (
        Index("ix_historical_staffing_rows_file_line", "file_id", "line_number"),
    )


class SignupReviewKind(str, Enum):
    """Which officers a flagged sign-up is for."""

    # A crew seat on a duty shift: scheduling managers.
    SHIFT = "shift"
    # Attendance or an outreach role at a calendar event: event managers.
    EVENT = "event"


class SignupReviewStatus(str, Enum):
    # No recorded time backs the sign-up, and nobody has settled it.
    OPEN = "open"
    # Time of another kind (training, administrative, outside agency) backs it.
    # Kept rather than dropped, so undoing the import of that time reopens it.
    MATCHED = "matched"
    # An officer's answers.
    RECORDED = "recorded"
    ABSENT = "absent"
    COVERED = "covered"
    DISMISSED = "dismissed"


class ImportedSignupReview(Base):
    """An imported sign-up that no recorded shift time backs.

    Written with the staffing roster, one row per roster seat, so officers who
    cannot open the import can settle what it could not (owner decisions,
    2026-12-28): a sign-up alone is not attendance, and credits no hours until
    an officer says what happened. Rows outlive the import they came from.
    """

    __tablename__ = "imported_signup_reviews"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    historical_import_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("historical_imports.id", ondelete="SET NULL"),
        nullable=True,
    )
    source_system: Mapped[str] = mapped_column(String(100), nullable=False)
    # The seat's ledger key, or "cover:<review id>" for the member an officer
    # said covered another's sign-up. Unique, so a second commit of the roster
    # flags nothing twice (pitfall #36).
    seat_key: Mapped[str] = mapped_column(String(100), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=SignupReviewStatus.OPEN.value,
        server_default=SignupReviewStatus.OPEN.value,
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # The seat, event and answer the roster wrote. A record deleted since takes
    # its question with it.
    shift_assignment_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("shift_assignments.id", ondelete="CASCADE"),
        nullable=True,
    )
    event_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=True
    )
    event_rsvp_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("event_rsvps.id", ondelete="CASCADE"), nullable=True
    )
    activity: Mapped[str] = mapped_column(String(200), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # False when the roster gave only a date, so the times above are fillers.
    has_times: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )

    # What backs a matched sign-up: an ImportedRecordKind and that row's id.
    # No foreign key: it points into whichever table the kind names.
    matched_kind: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    matched_record_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    covered_by_user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # What settling this wrote, so reopening it can take exactly that back. On
    # a matched role, ``created_seat_id`` is the event answer matching wrote. On
    # any matched sign-up at an event, ``created_time_id`` is the answer matching
    # checked in; without it somebody else did, and the check-in is not its to clear.
    # Ids without foreign keys: the records can be deleted on their own.
    created_seat_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    created_time_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    # What the answer recorded. Different values on the record now mean somebody
    # has corrected it since, and taking the answer back must not erase that.
    recorded_start_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    recorded_end_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    previous_status: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    # The officer's own words, encrypted because they can be medical.
    note: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    resolved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    resolved_at: Mapped[Optional[datetime]] = mapped_column(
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
        UniqueConstraint(
            "organization_id",
            "source_system",
            "seat_key",
            name="uq_imported_signup_reviews_seat",
        ),
        Index(
            "ix_imported_signup_reviews_list",
            "organization_id",
            "kind",
            "status",
            "starts_at",
        ),
        CheckConstraint(
            "kind IN ('shift', 'event')", name="ck_imported_signup_reviews_kind"
        ),
        CheckConstraint(
            "status IN ('open', 'matched', 'recorded', 'absent', 'covered', "
            "'dismissed')",
            name="ck_imported_signup_reviews_status",
        ),
    )
