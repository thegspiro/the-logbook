"""``face10790cf7`` turns History's station list into station records.

Run for real against MySQL/MariaDB on uniquely prefixed scratch tables in the
test database (DDL cannot ride in a rolled-back transaction; the pattern of
``test_history_public_settings_migration.py``). The scratch station table is
built in its phase 5 shape and filled before the upgrade (pitfall #35), with
an event and a designation period pointing at a station. Pinned:

* every existing entry settles as a draft at revision 1, "unknown" fate,
  keeping its id, name, sort order, retired flag and creator;
* the event's and designation's links survive upgrade, downgrade and upgrade;
* re-running either step changes nothing;
* one station per facility, deleting the facility clears the link, and
  deleting a station takes its names over time and its tags;
* downgrade deletes the stations' revisions and clearance requests, and
  nothing else's: the ids stay, so a re-upgrade would read them as its own;
* the switch starts off;
* the columns and enum values are the model's.
"""

import importlib.util
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.models.history import (
    DatePrecision,
    HistoryArticleStation,
    HistoryClearanceDecision,
    HistoryClearanceRequest,
    HistoryDocumentStationTag,
    HistoryMediaStationTag,
    HistoryPublicSettings,
    HistoryRevision,
    HistoryStation,
    HistoryStationName,
    PublicationLevel,
    StationFate,
)
from app.services.history_station_service import RECORD_STATION

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_face10790cf7_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_history_station_records", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
_TABLES = (
    "USERS",
    "SOURCES",
    "FACILITIES",
    "MEDIA",
    "DOCUMENTS",
    "ARTICLES",
    "STATIONS",
    "SETTINGS",
    "STATION_NAMES",
    "MEDIA_STATIONS",
    "DOCUMENT_STATIONS",
    "ARTICLE_STATIONS",
    "REVISIONS",
    "CLEARANCE_REQUESTS",
    "CLEARANCE_DECISIONS",
)


@pytest.mark.unit
class TestTheShapeIsTheModels:
    def test_table_names(self):
        m = MIGRATION
        assert m.STATIONS == HistoryStation.__tablename__
        assert m.STATION_NAMES == HistoryStationName.__tablename__
        assert m.MEDIA_STATIONS == HistoryMediaStationTag.__tablename__
        assert m.DOCUMENT_STATIONS == HistoryDocumentStationTag.__tablename__
        assert m.ARTICLE_STATIONS == HistoryArticleStation.__tablename__
        assert m.SETTINGS == HistoryPublicSettings.__tablename__
        assert m.REVISIONS == HistoryRevision.__tablename__
        assert m.CLEARANCE_REQUESTS == HistoryClearanceRequest.__tablename__
        assert m.CLEARANCE_DECISIONS == HistoryClearanceDecision.__tablename__
        assert m.RECORD_STATION == RECORD_STATION

    def test_the_enums_are_frozen_copies_of_the_models(self):
        assert MIGRATION._FATE == tuple(e.value for e in StationFate)
        assert MIGRATION._LEVEL == tuple(e.value for e in PublicationLevel)
        assert MIGRATION._PRECISION == tuple(e.value for e in DatePrecision)

    def test_the_added_columns_are_the_models_new_ones(self):
        phase5 = {
            "id",
            "organization_id",
            "name",
            "name_key",
            "sort_order",
            "is_retired",
            "created_by",
            "created_at",
            "updated_at",
        }
        model = {c.name for c in HistoryStation.__table__.columns}
        assert set(MIGRATION.STATION_COLUMNS) == model - phase5


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    for attr in _TABLES:
        monkeypatch.setattr(MIGRATION, attr, f"{prefix}{getattr(MIGRATION, attr)}")
    m = MIGRATION
    events = f"{prefix}history_events"
    designations = f"{prefix}history_apparatus_designations"
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for table in (m.USERS, m.SOURCES, m.FACILITIES, m.MEDIA, m.ARTICLES):
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(
            f"CREATE TABLE {m.DOCUMENTS} (document_id VARCHAR(36) PRIMARY KEY)"
            " ENGINE=InnoDB"
        )
        # The phase 5 shape of the station list.
        conn.exec_driver_sql(
            f"CREATE TABLE {m.STATIONS} ("
            "id VARCHAR(36) PRIMARY KEY, organization_id VARCHAR(36) NOT NULL,"
            " name VARCHAR(150) NOT NULL, name_key VARCHAR(150) NOT NULL,"
            " sort_order INT NOT NULL DEFAULT 0,"
            " is_retired BOOL NOT NULL DEFAULT 0,"
            f" created_by VARCHAR(36) NULL REFERENCES {m.USERS}(id),"
            " created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
            " updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
            " UNIQUE KEY uq_history_station_key (organization_id, name_key)"
            ") ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"CREATE TABLE {m.SETTINGS} (id VARCHAR(36) PRIMARY KEY,"
            " organization_id VARCHAR(36) NOT NULL) ENGINE=InnoDB"
        )
        for table in (events, designations):
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY,"
                f" station_id VARCHAR(36) NULL,"
                f" FOREIGN KEY (station_id) REFERENCES {m.STATIONS}(id)"
                " ON DELETE SET NULL) ENGINE=InnoDB"
            )
        # Revisions and clearance, as far as the downgrade reads them.
        for table in (m.REVISIONS, m.CLEARANCE_REQUESTS):
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY,"
                " record_type VARCHAR(30) NOT NULL,"
                " record_id VARCHAR(36) NOT NULL) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(
            f"CREATE TABLE {m.CLEARANCE_DECISIONS} (id VARCHAR(36) PRIMARY KEY,"
            f" request_id VARCHAR(36) NOT NULL REFERENCES {m.CLEARANCE_REQUESTS}(id))"
            " ENGINE=InnoDB"
        )
        conn.exec_driver_sql(f"INSERT INTO {m.USERS} VALUES ('u1')")
        conn.exec_driver_sql(
            f"INSERT INTO {m.STATIONS} (id, organization_id, name, name_key,"
            " sort_order, is_retired, created_by) VALUES"
            " ('s1', 'org1', 'Station 3', 'station 3', 2, 1, 'u1'),"
            " ('s2', 'org1', 'Central', 'central', 0, 0, NULL)"
        )
        conn.exec_driver_sql(f"INSERT INTO {events} VALUES ('e1', 's1')")
        conn.exec_driver_sql(f"INSERT INTO {designations} VALUES ('d1', 's1')")
        conn.exec_driver_sql(
            f"INSERT INTO {m.SETTINGS} (id, organization_id) VALUES ('p1', 'org1')"
        )
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine, events=events, designations=designations)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 0")
            for table in (
                events,
                designations,
                *(getattr(MIGRATION, attr) for attr in _TABLES),
            ):
                conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 1")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _execute(engine, *statements) -> None:
    with engine.connect() as conn:
        for statement in statements:
            conn.exec_driver_sql(statement)
        conn.commit()


def _rows(engine, sql) -> list[tuple]:
    with engine.connect() as conn:
        return [tuple(row) for row in conn.exec_driver_sql(sql)]


def _columns(engine, table) -> set[str]:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(table)}


def _has(engine, table) -> bool:
    with engine.connect() as conn:
        return sa.inspect(conn).has_table(table)


def _links(scratch) -> list[tuple]:
    return _rows(
        scratch.engine,
        f"SELECT e.station_id, d.station_id FROM {scratch.events} e,"
        f" {scratch.designations} d",
    )


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_existing_entries_settle_as_drafts_and_keep_what_they_had(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        rows = _rows(
            scratch.engine,
            "SELECT id, name, sort_order, is_retired, created_by,"
            " publication_level, revision_number, substantial_revision_number,"
            " fate, opened_precision, opened_circa, closed_precision,"
            f" public_snapshot, facility_id FROM {m.STATIONS} ORDER BY id",
        )
        assert rows == [
            (
                "s1",
                "Station 3",
                2,
                1,
                "u1",
                "draft",
                1,
                1,
                "unknown",
                "year",
                0,
                "year",
                None,
                None,
            ),
            (
                "s2",
                "Central",
                0,
                0,
                None,
                "draft",
                1,
                1,
                "unknown",
                "year",
                0,
                "year",
                None,
                None,
            ),
        ]

    def test_links_survive_upgrade_downgrade_upgrade_and_reruns(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _run(scratch.engine, m.upgrade)
        assert _links(scratch) == [("s1", "s1")]
        assert set(m.STATION_COLUMNS) <= _columns(scratch.engine, m.STATIONS)
        assert _has(scratch.engine, m.STATION_NAMES)
        assert m.SWITCH in _columns(scratch.engine, m.SETTINGS)

        _run(scratch.engine, m.downgrade)
        _run(scratch.engine, m.downgrade)
        assert _links(scratch) == [("s1", "s1")]
        assert not set(m.STATION_COLUMNS) & _columns(scratch.engine, m.STATIONS)
        for table in (
            m.STATION_NAMES,
            m.MEDIA_STATIONS,
            m.DOCUMENT_STATIONS,
            m.ARTICLE_STATIONS,
        ):
            assert not _has(scratch.engine, table)
        assert m.SWITCH not in _columns(scratch.engine, m.SETTINGS)
        assert _rows(
            scratch.engine, f"SELECT id, name FROM {m.STATIONS} ORDER BY id"
        ) == [("s1", "Station 3"), ("s2", "Central")]

        _run(scratch.engine, m.upgrade)
        assert _links(scratch) == [("s1", "s1")]
        assert set(m.STATION_COLUMNS) <= _columns(scratch.engine, m.STATIONS)

    def test_downgrade_forgets_only_the_stations_changes_and_clearance(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            f"INSERT INTO {m.REVISIONS} VALUES"
            " ('r1', 'station', 's1'), ('r2', 'event', 'e1')",
            f"INSERT INTO {m.CLEARANCE_REQUESTS} VALUES"
            " ('q1', 'station', 's1'), ('q2', 'event', 'e1')",
            f"INSERT INTO {m.CLEARANCE_DECISIONS} VALUES ('c1', 'q1'), ('c2', 'q2')",
        )
        _run(scratch.engine, m.downgrade)
        assert _rows(scratch.engine, f"SELECT id FROM {m.REVISIONS}") == [("r2",)]
        assert _rows(scratch.engine, f"SELECT id FROM {m.CLEARANCE_REQUESTS}") == [
            ("q2",)
        ]
        assert _rows(scratch.engine, f"SELECT id FROM {m.CLEARANCE_DECISIONS}") == [
            ("c2",)
        ]
        _run(scratch.engine, m.downgrade)

    def test_the_switch_starts_off(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        assert _rows(scratch.engine, f"SELECT {m.SWITCH} FROM {m.SETTINGS}") == [(0,)]

    def test_one_station_per_facility_and_the_link_clears(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            f"INSERT INTO {m.FACILITIES} VALUES ('f1')",
            f"UPDATE {m.STATIONS} SET facility_id = 'f1' WHERE id = 's1'",
        )
        with pytest.raises(sa.exc.IntegrityError):
            _execute(
                scratch.engine,
                f"UPDATE {m.STATIONS} SET facility_id = 'f1' WHERE id = 's2'",
            )
        _execute(scratch.engine, f"DELETE FROM {m.FACILITIES} WHERE id = 'f1'")
        assert _rows(
            scratch.engine, f"SELECT facility_id FROM {m.STATIONS} WHERE id = 's1'"
        ) == [(None,)]

    def test_deleting_a_station_takes_its_names_and_tags(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _execute(
            scratch.engine,
            f"INSERT INTO {m.MEDIA} VALUES ('m1')",
            f"INSERT INTO {m.DOCUMENTS} VALUES ('d1')",
            f"INSERT INTO {m.ARTICLES} VALUES ('a1')",
            f"INSERT INTO {m.STATION_NAMES} (id, station_id, name)"
            " VALUES ('n1', 's2', 'Hose Co. 1')",
            f"INSERT INTO {m.MEDIA_STATIONS} (media_id, station_id)"
            " VALUES ('m1', 's2')",
            f"INSERT INTO {m.DOCUMENT_STATIONS} (document_id, station_id)"
            " VALUES ('d1', 's2')",
            f"INSERT INTO {m.ARTICLE_STATIONS} (article_id, station_id)"
            " VALUES ('a1', 's2')",
            f"DELETE FROM {m.STATIONS} WHERE id = 's2'",
        )
        for table in (
            m.STATION_NAMES,
            m.MEDIA_STATIONS,
            m.DOCUMENT_STATIONS,
            m.ARTICLE_STATIONS,
        ):
            assert _rows(scratch.engine, f"SELECT COUNT(*) FROM {table}") == [(0,)]
