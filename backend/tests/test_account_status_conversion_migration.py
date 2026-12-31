"""Migration d6f18b3a7c42: Inactive and On Leave become clearance, Retired
becomes Deceased. Run with members present (CLAUDE.md pitfall #35)."""

import importlib.util
import json
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy import text

pytestmark = pytest.mark.integration

_PREFIX = "statusconv_"

_TABLES = (
    "CREATE TABLE organizations (id VARCHAR(36) PRIMARY KEY, settings JSON, "
    "timezone VARCHAR(50))",
    "CREATE TABLE users (id VARCHAR(36) PRIMARY KEY, "
    "organization_id VARCHAR(36), status ENUM('active','inactive','suspended',"
    "'probationary','leave','retired','dropped_voluntary',"
    "'dropped_involuntary','archived') NOT NULL DEFAULT 'active', "
    "member_status VARCHAR(50), status_change_reason TEXT, deleted_at DATETIME)",
    "CREATE TABLE staffing_holds (id VARCHAR(36) PRIMARY KEY, "
    "organization_id VARCHAR(36), user_id VARCHAR(36), reason VARCHAR(30), "
    "state VARCHAR(30), cause VARCHAR(64), open_key VARCHAR(128) UNIQUE, "
    "note TEXT, effective_at DATETIME)",
    "CREATE TABLE member_leaves_of_absence (id INT AUTO_INCREMENT PRIMARY KEY, "
    "user_id VARCHAR(36), active BOOL, start_date DATE, end_date DATE)",
    "CREATE TABLE member_service_periods (user_id VARCHAR(36), "
    "separation_status VARCHAR(32))",
    "CREATE TABLE nfc_tags (id VARCHAR(36) PRIMARY KEY, user_id VARCHAR(36), "
    "status VARCHAR(20), auto_suspended BOOL, revoked_at DATETIME, "
    "revoked_reason TEXT)",
    "CREATE TABLE audit_logs (id INT AUTO_INCREMENT PRIMARY KEY, "
    "timestamp DATETIME, timestamp_nanos BIGINT, event_type VARCHAR(100), "
    "event_category VARCHAR(50), severity VARCHAR(20), "
    "organization_id VARCHAR(36), event_data JSON)",
    "CREATE TABLE department_messages (id VARCHAR(36), target_statuses JSON)",
    "CREATE TABLE reimbursement_request_types (id VARCHAR(36), gates JSON)",
    "CREATE TABLE saved_reports (id VARCHAR(36), report_type VARCHAR(50), "
    "filters JSON)",
    "CREATE TABLE admin_hub_metric_preferences (id VARCHAR(36), metric_keys JSON)",
    "CREATE TABLE directory_account_provisions (id VARCHAR(36) PRIMARY KEY, "
    "organization_id VARCHAR(36), user_id VARCHAR(36), status VARCHAR(30), "
    "suspension_wanted BOOL NOT NULL DEFAULT 0, "
    "suspension_settled BOOL NOT NULL DEFAULT 1, "
    "suspension_error TEXT, suspension_requested_at DATETIME)",
)

_NAMES = [re.search(r"CREATE TABLE (\w+)", table).group(1) for table in _TABLES]
_NAME = re.compile(rf"\b({'|'.join(_NAMES)})\b")


def _use_own_tables(_conn, _cursor, statement, parameters, _context, _many):
    """CI's database user may not CREATE DATABASE and the migration goes by its
    tables' real names, so each name is prefixed on its way to the server."""
    return _NAME.sub(rf"{_PREFIX}\1", statement), parameters


_MEMBERS = (
    # id, status, standing, reason
    ("inactive", "inactive", "regular", "$gcm2$old-reason"),
    ("no-reason", "inactive", "regular", None),
    ("probie", "inactive", "probationary", "$gcm2$x"),
    ("tier", "inactive", "Candidate", "$gcm2$x"),
    ("held", "inactive", "regular", "$gcm2$x"),
    ("leave-dated", "leave", "regular", "$gcm2$away"),
    ("leave-over", "leave", "regular", "$gcm2$away"),
    ("leave-none", "leave", "regular", "$gcm2$away"),
    ("died", "retired", "life", "$gcm2$x"),
    ("suspended", "suspended", "regular", "$gcm2$x"),
    ("dropped", "dropped_voluntary", "regular", None),
    ("active", "active", "regular", None),
)


def _load():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    [path] = versions.glob("*_d6f18b3a7c42_*.py")
    spec = importlib.util.spec_from_file_location("status_conversion", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def conn():
    """The tables the migration reads, as copies: the real ones must not be
    touched."""
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    sa.event.listen(engine, "before_cursor_execute", _use_own_tables, retval=True)
    today = date.today()
    with engine.begin() as connection:
        for name in _NAMES:
            connection.execute(text(f"DROP TABLE IF EXISTS {name}"))
        for table in _TABLES:
            connection.execute(text(table))
        connection.execute(
            text("INSERT INTO organizations VALUES ('org', :settings, NULL)"),
            {
                "settings": json.dumps(
                    {
                        "membership_tiers": {
                            "tiers": [
                                {"id": "candidate", "ranks_as": "probationary"},
                                {"id": "senior", "ranks_as": "regular"},
                            ]
                        }
                    }
                )
            },
        )
        for member in _MEMBERS:
            connection.execute(
                text("INSERT INTO users VALUES (:i, 'org', :s, :m, :r, NULL)"),
                dict(zip(("i", "s", "m", "r"), member)),
            )
        for user, start, end in (
            ("leave-dated", today - timedelta(days=3), None),
            (
                "leave-over",
                today - timedelta(days=30),
                today - timedelta(days=9),
            ),
        ):
            connection.execute(
                text(
                    "INSERT INTO member_leaves_of_absence "
                    "(user_id, active, start_date, end_date) VALUES (:u, 1, :s, :e)"
                ),
                {"u": user, "s": start, "e": end},
            )
        connection.execute(
            text(
                "INSERT INTO staffing_holds VALUES ('mine', 'org', 'held', "
                "'officer_decision', 'in_effect', '', "
                "'held:officer_decision:', 'kept', UTC_TIMESTAMP())"
            )
        )
        connection.execute(
            text(
                "INSERT INTO member_service_periods VALUES "
                "('died', 'retired'), ('dropped', 'dropped_voluntary')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO nfc_tags VALUES "
                "('auto', 'inactive', 'suspended', 1, UTC_TIMESTAMP(), 'x'), "
                "('by-hand', 'inactive', 'suspended', 0, UTC_TIMESTAMP(), 'x'), "
                "('died', 'died', 'active', 0, NULL, NULL)"
            )
        )
        for sql, value in (
            ("department_messages VALUES ('m', :v)", ["inactive", "retired"]),
            (
                "reimbursement_request_types VALUES ('g', :v)",
                {"allowed_statuses": {"value": ["leave"], "mode": "block"}},
            ),
            ("saved_reports VALUES ('r', 'member_roster', :v)", {"status": "retired"}),
            # Another report's "status" is not a member's.
            ("saved_reports VALUES ('o', 'other', :v)", {"status": "retired"}),
            (
                "admin_hub_metric_preferences VALUES ('h', :v)",
                ["active_members", "inactive_members"],
            ),
        ):
            connection.execute(text(f"INSERT INTO {sql}"), {"v": json.dumps(value)})
        with Operations.context(MigrationContext.configure(connection)):
            yield connection
    with engine.begin() as connection:
        for name in _NAMES:
            connection.execute(text(f"DROP TABLE {name}"))
    engine.dispose()


def _statuses(conn):
    return {
        row[0]: row[1] for row in conn.execute(text("SELECT id, status FROM users"))
    }


def _json(conn, table, column, row_id):
    value = conn.execute(
        text(f"SELECT {column} FROM {table} WHERE id = :id"), {"id": row_id}
    ).scalar_one()
    return json.loads(value)


def test_members_keep_their_access_and_the_reason_they_were_held(conn):
    from app.core.security import decrypt_data

    module = _load()
    module.upgrade()
    module.upgrade()

    assert _statuses(conn) == {
        "inactive": "active",
        "no-reason": "active",
        "probie": "probationary",
        "tier": "probationary",
        "held": "active",
        "leave-dated": "active",
        "leave-over": "active",
        "leave-none": "active",
        "died": "deceased",
        "suspended": "suspended",
        "dropped": "dropped_voluntary",
        "active": "active",
    }
    holds = {
        row.user_id: row
        for row in conn.execute(text("SELECT * FROM staffing_holds")).fetchall()
    }
    assert {user: hold.cause for user, hold in holds.items()} == {
        "inactive": "converted_inactive",
        "no-reason": "converted_inactive",
        "probie": "converted_inactive",
        "tier": "converted_inactive",
        # An officer had already placed this one.
        "held": "",
        "leave-over": "converted_leave",
        "leave-none": "converted_leave",
    }
    assert holds["inactive"].note == "$gcm2$old-reason"
    assert holds["held"].note == "kept"
    assert decrypt_data(holds["no-reason"].note) == module._NOTES["converted_inactive"]
    assert "Record the leave's dates" in decrypt_data(holds["leave-none"].note)
    assert holds["inactive"].open_key == "inactive:officer_decision:"

    audited = conn.execute(text("SELECT event_data FROM audit_logs")).scalars().all()
    assert len(audited) == 9
    assert {"inactive": "active"}.items() <= {
        entry["target_user_id"]: entry["new_status"]
        for entry in map(json.loads, audited)
    }.items()


def test_cards_service_and_saved_settings_follow(conn):
    _load().upgrade()

    cards = dict(conn.execute(text("SELECT id, status FROM nfc_tags")).fetchall())
    assert cards == {"auto": "active", "by-hand": "suspended", "died": "suspended"}
    ends = dict(conn.execute(text("SELECT * FROM member_service_periods")).fetchall())
    assert ends == {"died": "deceased", "dropped": "dropped_voluntary"}

    # Retired is now the mark on a Life member, which a message can still reach.
    assert _json(conn, "department_messages", "target_statuses", "m") == ["retired"]
    assert _json(conn, "reimbursement_request_types", "gates", "g") == {
        "allowed_statuses": {"value": ["active"], "mode": "block"}
    }
    assert _json(conn, "saved_reports", "filters", "r") == {"status": "deceased"}
    assert _json(conn, "saved_reports", "filters", "o") == {"status": "retired"}
    assert _json(conn, "admin_hub_metric_preferences", "metric_keys", "h") == [
        "active_members",
        "not_cleared_members",
    ]


def test_a_leave_is_read_on_the_departments_calendar(conn):
    """At every hour one of these two zones is on another date than UTC."""
    utc = datetime.now(timezone.utc)
    zone, theirs = next(
        (name, day)
        for name in ("Pacific/Kiritimati", "Etc/GMT+12")
        if (day := utc.astimezone(ZoneInfo(name)).date()) != utc.date()
    )
    conn.execute(text("UPDATE organizations SET timezone = :z"), {"z": zone})
    conn.execute(text("INSERT INTO organizations VALUES ('typo', NULL, 'Mars/Base')"))
    conn.execute(
        text(
            "INSERT INTO users VALUES "
            "('one-day', 'org', 'leave', 'regular', NULL, NULL), "
            "('elsewhere', 'typo', 'leave', 'regular', NULL, NULL)"
        )
    )
    conn.execute(
        text(
            "INSERT INTO member_leaves_of_absence "
            "(user_id, active, start_date, end_date) VALUES ('one-day', 1, :d, :d)"
        ),
        {"d": theirs},
    )
    _load().upgrade()

    held = set(conn.execute(text("SELECT user_id FROM staffing_holds")).scalars())
    assert "one-day" not in held
    assert "elsewhere" in held


def test_a_deceased_members_directory_account_is_queued(conn):
    for row in (
        # id, member, status, wanted, settled
        ("theirs", "died", "created", 0, 1),
        ("linked", "died", "linked_existing", 0, 1),
        ("never-made", "died", "failed", 0, 1),
        ("done", "died", "created", 1, 1),
        ("other", "inactive", "created", 0, 1),
    ):
        conn.execute(
            text(
                "INSERT INTO directory_account_provisions VALUES "
                "(:i, 'org', :u, :s, :w, :d, 'old', NULL)"
            ),
            dict(zip("iuswd", row)),
        )
    module = _load()
    module.upgrade()
    module.upgrade()

    rows = {
        row.id: row
        for row in conn.execute(text("SELECT * FROM directory_account_provisions"))
    }
    queued = {
        name
        for name, row in rows.items()
        if row.suspension_wanted and not row.suspension_settled
    }
    assert queued == {"theirs", "linked"}
    assert rows["theirs"].suspension_error is None
    assert rows["theirs"].suspension_requested_at is not None
    assert rows["done"].suspension_requested_at is None


def test_the_downgrade_puts_back_whoever_is_still_held(conn):
    module = _load()
    module.upgrade()
    conn.execute(
        text(
            "UPDATE staffing_holds SET state = 'ended', open_key = NULL "
            "WHERE user_id = 'no-reason'"
        )
    )
    module.downgrade()

    statuses = _statuses(conn)
    assert statuses["inactive"] == statuses["probie"] == "inactive"
    assert statuses["leave-none"] == statuses["leave-over"] == "leave"
    assert statuses["died"] == "retired"
    # Cleared since by an officer, held by an officer, or on a dated leave.
    assert statuses["no-reason"] == statuses["held"] == "active"
    assert statuses["leave-dated"] == "active"
    assert statuses["suspended"] == "suspended"
    ends = dict(conn.execute(text("SELECT * FROM member_service_periods")).fetchall())
    assert ends["died"] == "retired"
    cards = dict(conn.execute(text("SELECT id, status FROM nfc_tags")).fetchall())
    assert cards == {"auto": "suspended", "by-hand": "suspended", "died": "active"}
    column = conn.execute(text("SHOW COLUMNS FROM users LIKE 'status'")).one()[1]
    assert "'deceased'" not in column
    assert "'inactive'" in column
