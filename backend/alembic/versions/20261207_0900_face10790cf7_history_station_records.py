"""History phase 8: station records

The phase 5 list of station names becomes the station records (owner decision
1). ``history_stations`` is upgraded in place, so every entry keeps its id and
every event and apparatus designation that points at it keeps pointing at it.

``history_stations`` gains:

* the station's details: number, address, opened and closed dates (date,
  precision, circa), what became of it, where it stands now, description,
  research notes (encrypted in the application), source, and an optional link
  to a Facilities record (unique per department);
* the publication columns every History record carries.

New tables: ``history_station_names`` (names and numbers over time),
``history_media_station_tags`` and ``history_document_station_tags`` (station
tags on photos and documents), ``history_article_stations`` (article links).
``history_public_settings`` gains ``show_stations``, off.

Existing rows (pitfall #35): every column added NOT NULL has a server default,
so each entry already in the list settles as a draft at revision 1, with
"unknown" as what became of it and year precision on its empty dates. Its
name, sort order, retired flag and creator are untouched. The nullable columns
start empty. No unique or foreign key is added that an existing row could
break: the facility link starts NULL on every row, and NULLs do not collide.

Each step is skipped where its table is missing or the change is already
there, so a database ``create_all`` built first upgrades cleanly (pitfall #26).

Downgrade drops the new tables and columns, and with them every station
detail, name over time, station tag, article link and publication entered
since the upgrade: the list goes back to names only. The ids, names, sort
order and retired flags stay, so events and designation periods keep their
stations. It cannot be undone by upgrading again.

Because the ids stay, downgrade also deletes the stations' change history
(``history_revisions``) and clearance requests with their decisions: a
re-upgrade starts every station again at revision 1, and a request left
behind would read as clearance for content nobody reviewed, or a history
entry as a change to it.

Revision ID: face10790cf7
Revises: 3aa46a733fcb
Create Date: 2026-12-07 09:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "face10790cf7"
down_revision: Union[str, None] = "3aa46a733fcb"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Frozen copies of the enums' values at this revision.
_PRECISION = ("day", "month", "year")
_LEVEL = ("draft", "members", "public")
_FATE = ("in_use", "sold", "demolished", "repurposed", "museum", "unknown")

# Names as module constants, so the migration test can run it on prefixed
# scratch tables in the real database.
USERS = "users"
SOURCES = "history_sources"
FACILITIES = "facilities"
MEDIA = "history_media"
DOCUMENTS = "history_documents"
ARTICLES = "history_articles"
STATIONS = "history_stations"
SETTINGS = "history_public_settings"
STATION_NAMES = "history_station_names"
MEDIA_STATIONS = "history_media_station_tags"
DOCUMENT_STATIONS = "history_document_station_tags"
ARTICLE_STATIONS = "history_article_stations"
REVISIONS = "history_revisions"
CLEARANCE_REQUESTS = "history_clearance_requests"
CLEARANCE_DECISIONS = "history_clearance_decisions"
#: ``record_type`` of a station's revisions and clearance requests.
RECORD_STATION = "station"

UQ_STATION_FACILITY = "uq_history_station_facility"
IX_STATIONS_ORG_LEVEL = "ix_history_stations_org_level"
IX_STATIONS_SOURCE = "ix_history_stations_source"
IX_STATION_NAMES_STATION = "ix_history_station_names_station"
IX_MEDIA_STATIONS_STATION = "ix_history_media_station_station"
IX_DOCUMENT_STATIONS_STATION = "ix_history_document_station_station"
IX_ARTICLE_STATIONS_STATION = "ix_history_article_stations_station"

SWITCH = "show_stations"


def _station_fks() -> tuple[tuple[str, str], ...]:
    """Station columns that point at another table, and the table each names.
    Read when called, so the test's prefixed table names apply."""
    return (
        ("source_id", SOURCES),
        ("facility_id", FACILITIES),
        ("published_by", USERS),
        ("updated_by", USERS),
    )


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return _inspector().has_table(table)


def _columns(table: str) -> set[str]:
    return {c["name"] for c in _inspector().get_columns(table)}


def _indexes(table: str) -> set[str]:
    inspector = _inspector()
    names = {i["name"] for i in inspector.get_indexes(table)}
    names |= {u["name"] for u in inspector.get_unique_constraints(table)}
    return names


def _precision(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.Enum(*_PRECISION, name="dateprecision"),
        nullable=False,
        server_default="year",
    )


def _flag(name: str) -> sa.Column:
    return sa.Column(name, sa.Boolean(), nullable=False, server_default="0")


def _partial_date(prefix: str) -> list[sa.Column]:
    return [
        sa.Column(f"{prefix}_date", sa.Date(), nullable=True),
        _precision(f"{prefix}_precision"),
        _flag(f"{prefix}_circa"),
    ]


def _station_columns() -> list[sa.Column]:
    """The columns phase 8 adds to ``history_stations``, in order. Every NOT
    NULL one has a server default, which is what settles the existing rows."""
    return [
        sa.Column("number", sa.String(20), nullable=True),
        sa.Column("address", sa.String(255), nullable=True),
        *_partial_date("opened"),
        *_partial_date("closed"),
        sa.Column(
            "fate",
            sa.Enum(*_FATE, name="stationfate"),
            nullable=False,
            server_default="unknown",
        ),
        sa.Column("current_use", sa.String(255), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        # Encrypted text.
        sa.Column("research_notes", sa.Text(), nullable=True),
        sa.Column("source_id", sa.String(36), nullable=True),
        sa.Column("facility_id", sa.String(36), nullable=True),
        sa.Column(
            "publication_level",
            sa.Enum(*_LEVEL, name="publicationlevel"),
            nullable=False,
            server_default="draft",
        ),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("published_by", sa.String(36), nullable=True),
        sa.Column("public_snapshot", sa.JSON(), nullable=True),
        sa.Column("public_revision_number", sa.Integer(), nullable=True),
        sa.Column(
            "substantial_revision_number",
            sa.Integer(),
            nullable=False,
            server_default="1",
        ),
        sa.Column("revision_number", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("updated_by", sa.String(36), nullable=True),
    ]


#: The added columns' names, for the test and the downgrade.
STATION_COLUMNS = tuple(column.name for column in _station_columns())


def _fk_name(column: str) -> str:
    return f"fk_{STATIONS}_{column}"


def _upgrade_stations() -> None:
    if not _has_table(STATIONS):
        return
    present = _columns(STATIONS)
    for column in _station_columns():
        if column.name not in present:
            op.add_column(STATIONS, column)
    linked = {
        column
        for fk in _inspector().get_foreign_keys(STATIONS)
        for column in fk["constrained_columns"]
    }
    for column, target in _station_fks():
        if column not in linked:
            op.create_foreign_key(
                _fk_name(column),
                STATIONS,
                target,
                [column],
                ["id"],
                ondelete="SET NULL",
            )
    indexes = _indexes(STATIONS)
    if UQ_STATION_FACILITY not in indexes:
        op.create_unique_constraint(
            UQ_STATION_FACILITY, STATIONS, ["organization_id", "facility_id"]
        )
    if IX_STATIONS_ORG_LEVEL not in indexes:
        op.create_index(
            IX_STATIONS_ORG_LEVEL, STATIONS, ["organization_id", "publication_level"]
        )
    if IX_STATIONS_SOURCE not in indexes:
        op.create_index(IX_STATIONS_SOURCE, STATIONS, ["source_id"])


def _station_key() -> sa.Column:
    return sa.Column(
        "station_id",
        sa.String(36),
        sa.ForeignKey(f"{STATIONS}.id", ondelete="CASCADE"),
        primary_key=True,
    )


def _created_by() -> sa.Column:
    return sa.Column(
        "created_by",
        sa.String(36),
        sa.ForeignKey(f"{USERS}.id", ondelete="SET NULL"),
        nullable=True,
    )


def _created_at() -> sa.Column:
    return sa.Column(
        "created_at",
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
    )


def _create_tables() -> None:
    if not _has_table(STATION_NAMES):
        op.create_table(
            STATION_NAMES,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "station_id",
                sa.String(36),
                sa.ForeignKey(f"{STATIONS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("name", sa.String(150), nullable=False),
            sa.Column("number", sa.String(20), nullable=True),
            *_partial_date("start"),
            *_partial_date("end"),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            _created_at(),
        )
        op.create_index(IX_STATION_NAMES_STATION, STATION_NAMES, ["station_id"])
    if not _has_table(MEDIA_STATIONS):
        op.create_table(
            MEDIA_STATIONS,
            sa.Column(
                "media_id",
                sa.String(36),
                sa.ForeignKey(f"{MEDIA}.id", ondelete="CASCADE"),
                primary_key=True,
            ),
            _station_key(),
            _created_by(),
            _created_at(),
        )
        op.create_index(IX_MEDIA_STATIONS_STATION, MEDIA_STATIONS, ["station_id"])
    if not _has_table(DOCUMENT_STATIONS):
        op.create_table(
            DOCUMENT_STATIONS,
            sa.Column(
                "document_id",
                sa.String(36),
                sa.ForeignKey(f"{DOCUMENTS}.document_id", ondelete="CASCADE"),
                primary_key=True,
            ),
            _station_key(),
            _created_by(),
            _created_at(),
        )
        op.create_index(IX_DOCUMENT_STATIONS_STATION, DOCUMENT_STATIONS, ["station_id"])
    if not _has_table(ARTICLE_STATIONS):
        op.create_table(
            ARTICLE_STATIONS,
            sa.Column(
                "article_id",
                sa.String(36),
                sa.ForeignKey(f"{ARTICLES}.id", ondelete="CASCADE"),
                primary_key=True,
            ),
            _station_key(),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            _created_at(),
        )
        op.create_index(IX_ARTICLE_STATIONS_STATION, ARTICLE_STATIONS, ["station_id"])


def _upgrade_settings() -> None:
    if _has_table(SETTINGS) and SWITCH not in _columns(SETTINGS):
        op.add_column(SETTINGS, _flag(SWITCH))


def upgrade() -> None:
    _upgrade_stations()
    _create_tables()
    _upgrade_settings()


def _downgrade_stations() -> None:
    if not _has_table(STATIONS):
        return
    indexes = _indexes(STATIONS)
    # The foreign keys go first: MySQL refuses to drop a column a constraint
    # still names. Found by column, so a create_all-built table, whose
    # constraints carry generated names, downgrades too.
    added = set(STATION_COLUMNS)
    for fk in _inspector().get_foreign_keys(STATIONS):
        if fk["name"] and set(fk["constrained_columns"]) & added:
            op.drop_constraint(fk["name"], STATIONS, type_="foreignkey")
    for name in (UQ_STATION_FACILITY, IX_STATIONS_ORG_LEVEL, IX_STATIONS_SOURCE):
        if name in indexes:
            op.drop_index(name, table_name=STATIONS)
    present = _columns(STATIONS)
    for column in reversed(STATION_COLUMNS):
        if column in present:
            op.drop_column(STATIONS, column)


def _forget_station_history() -> None:
    station = sa.bindparam("record_type", RECORD_STATION)
    if _has_table(CLEARANCE_REQUESTS):
        # Decisions cascade from their request in the schema, but a table
        # built without the constraint would keep them: delete explicitly.
        if _has_table(CLEARANCE_DECISIONS):
            op.get_bind().execute(
                sa.text(
                    f"DELETE FROM {CLEARANCE_DECISIONS} WHERE request_id IN"
                    f" (SELECT id FROM {CLEARANCE_REQUESTS}"
                    " WHERE record_type = :record_type)"
                ).bindparams(station)
            )
        op.get_bind().execute(
            sa.text(
                f"DELETE FROM {CLEARANCE_REQUESTS} WHERE record_type = :record_type"
            ).bindparams(station)
        )
    if _has_table(REVISIONS):
        op.get_bind().execute(
            sa.text(
                f"DELETE FROM {REVISIONS} WHERE record_type = :record_type"
            ).bindparams(station)
        )


def downgrade() -> None:
    _forget_station_history()
    if _has_table(SETTINGS) and SWITCH in _columns(SETTINGS):
        op.drop_column(SETTINGS, SWITCH)
    for table in (ARTICLE_STATIONS, DOCUMENT_STATIONS, MEDIA_STATIONS, STATION_NAMES):
        if _has_table(table):
            op.drop_table(table)
    _downgrade_stations()
