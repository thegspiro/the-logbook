"""
Records pulled from another application's database

A department running The Logbook beside another application reads that
application's MySQL database (``app/services/integration_services/
outside_database.py``). Nothing is written from there directly: each pull
of hours becomes a ``HistoricalImport``, reviewed and committed like an uploaded
export. Sign-ups are recorded on the department's own matching events. Either
way the ``imported_source_records`` ledger keeps a row from being written twice.

These tables hold what an upload does not need: how the other database is read,
what each of its rows looked like when it was pulled, and which of the
department's events each of its events is.
"""

from datetime import date, datetime
from enum import Enum
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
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


class OutsidePullKind(str, Enum):
    HOURS = "hours"
    SIGNUPS = "signups"


class OutsideEventLinkStatus(str, Enum):
    # Its sign-ups are recorded on ``event_id``.
    LINKED = "linked"
    # No clear match, and nobody has chosen one.
    UNDECIDED = "undecided"
    # Somebody said its sign-ups do not belong in The Logbook.
    LEFT_OUT = "left_out"


class OutsideConflictReason(str, Enum):
    # Theirs changed after it came over, and no longer agrees with ours.
    CHANGED = "changed"
    # Theirs was deleted or withdrawn after it came over.
    GONE = "gone"
    # The member had already answered differently here.
    ANSWER_DIFFERS = "answer_differs"


class OutsideConflictStatus(str, Enum):
    OPEN = "open"
    KEPT_OURS = "kept_ours"
    USED_THEIRS = "used_theirs"


class OutsideDatabasePull(Base):
    """How one kind of record is read from the other database."""

    __tablename__ = "outside_database_pulls"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    # Namespaces the ledger, as ``HistoricalImport.source_system`` does.
    source_system: Mapped[str] = mapped_column(String(100), nullable=False)
    # ``HoursMapping`` or ``SignupsMapping``, by ``kind``, as dumped.
    mapping: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    # A digest of the mapping the stored row hashes were made under. Under a
    # different mapping every row reads differently, which is not a change in
    # the other application.
    hashed_under: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    nightly: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Who turned nightly pulls on: what a nightly pull writes is in their name.
    nightly_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    last_run_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Counts from the last pull that read the other database.
    last_result: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    # Why the last pull could not read it; cleared by one that can.
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    last_import_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("historical_imports.id", ondelete="SET NULL"),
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
        UniqueConstraint(
            "organization_id", "kind", name="uq_outside_database_pulls_org_kind"
        ),
    )


class OutsideSourceRow(Base):
    """One row of the other database, as it was when it was pulled.

    The ledger says a row was imported; this says what it held then, so a
    later pull can tell a row that changed from one that did not.
    """

    __tablename__ = "outside_source_rows"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    pull_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("outside_database_pulls.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The ledger's source_id for the same row.
    source_id: Mapped[str] = mapped_column(String(100), nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    # The import it was put in. Cleared when that import is discarded, which is
    # what lets an unimported row be pulled again.
    historical_import_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("historical_imports.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint("pull_id", "source_id", name="uq_outside_source_rows_pull_id"),
        Index("ix_outside_source_rows_org", "organization_id"),
        Index("ix_outside_source_rows_import", "historical_import_id"),
    )


class OutsideEventLink(Base):
    """Which of the department's events one of the other application's is."""

    __tablename__ = "outside_event_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    pull_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("outside_database_pulls.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_event_id: Mapped[str] = mapped_column(String(100), nullable=False)
    # As the last pull read them, for the person deciding.
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    signups: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Ids of the department's events it might be, likeliest first.
    suggestions: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    event_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="SET NULL"), nullable=True
    )
    # True when a person chose, rather than the matching.
    decided: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    decided_by: Mapped[Optional[str]] = mapped_column(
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
            "pull_id", "source_event_id", name="uq_outside_event_links_event"
        ),
        Index("ix_outside_event_links_org", "organization_id"),
        Index("ix_outside_event_links_event", "event_id"),
    )


class OutsideConflict(Base):
    """A record of the other application that disagrees with The Logbook's.

    One for each record of theirs. A settled one is kept, so the same
    difference is not asked about again.
    """

    __tablename__ = "outside_conflicts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    pull_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("outside_database_pulls.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The ledger's source_id for the same record.
    source_id: Mapped[str] = mapped_column(String(100), nullable=False)
    reason: Mapped[str] = mapped_column(String(20), nullable=False)
    # What theirs held when it was found. Settled, it opens again only when
    # this changes.
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    person: Mapped[str] = mapped_column(String(255), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    on_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # ``{label: value}``, only what differs.
    theirs: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False)
    ours: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False)
    # ``{event_id, member_id, status}``: what to record if theirs is used. Null
    # for hours, which are corrected on the member's own record.
    answer: Mapped[Optional[dict[str, str]]] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    found_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    emailed_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    settled_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    settled_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        UniqueConstraint("pull_id", "source_id", name="uq_outside_conflicts_record"),
        Index("ix_outside_conflicts_org_status", "organization_id", "status"),
    )
