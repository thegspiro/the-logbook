"""
Records pulled from another application's database

A department running The Logbook beside another application reads that
application's MySQL database (``app/services/integration_services/
outside_database.py``). Nothing is written from there directly: each pull
becomes a ``HistoricalImport``, reviewed and committed like an uploaded export,
and the ``imported_source_records`` ledger keeps a row from being written twice.

These two tables hold what an upload does not need: how the other database is
read, and what each of its rows looked like when it was pulled.
"""

from datetime import datetime
from enum import Enum
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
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
    # ``app.schemas.outside_database.HoursMapping``, as dumped.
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
