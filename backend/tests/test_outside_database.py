"""The read-only connection to another application's MySQL database.

What matters most is what it will not do: send the login unencrypted, connect
to an address on this network, carry a saved password to a new server, or
change anything on the other side.
"""

import asyncio
import struct
from datetime import date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import outside_database as endpoints
from app.api.v1.endpoints.integrations import (
    _require_password_for_server_change,
    _sanitize_config,
    _validate_config,
)
from app.core.config import settings
from app.models.integration import Integration
from app.schemas.integration import MySQLDatabaseConfig
from app.schemas.outside_database import OutsideTableSampleRequest
from app.services.integration_services.outside_database import (
    HIDDEN_VALUE,
    ConnectionSettings,
    OutsideColumn,
    OutsideDatabaseError,
    _sample_value,
    classify_grants,
    connection_settings,
    open_outside_database,
    quote_identifier,
    text_value,
)

# A throwaway CA made for these tests; its key was not kept.
CA_PEM = """-----BEGIN CERTIFICATE-----
MIIDUDCCAjigAwIBAgIUESJd6sI0bgXGtHzbvKJ6gMC9xPAwDQYJKoZIhvcNAQEL
BQAwOTE3MDUGA1UEAwwuTXlTUUxfU2VydmVyXzguMF9BdXRvX0dlbmVyYXRlZF9D
QV9DZXJ0aWZpY2F0ZTAeFw0yNzAxMDIwNDEwMzlaFw0zNjEyMzAwNDEwMzlaMDkx
NzA1BgNVBAMMLk15U1FMX1NlcnZlcl84LjBfQXV0b19HZW5lcmF0ZWRfQ0FfQ2Vy
dGlmaWNhdGUwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDmAeoTkToO
q85s+ddntN5srjbTaumUbfizOXA6LvKXo1M17IEDTH0Aj2Yif0q/2G/hqQRaPxW4
oS+dApQfjpw/YGk9rmWRJqN+zRdhcGD1OKUI5kDePj3DblthrWt1g6LWhkZv+00A
3hKefD3l6RjjQPJxHBowC4Bnu7fRHmOrPqWNdKRl80//VggVOS/JRxLYWibg7S11
hhVy0bZ/jh1vHLJ2PsCJJvxmN6sTIxPtP5F4FfZEB8DETrq4xd9PZXiQOZ01hYFy
ch6u3WR/OeCB5a0V/fy0+5s2HGIv1LHUKSby3ZuOB/wSZiQPhvpeq/1JS/JSurSe
h4ITwA4BHZ2JAgMBAAGjUDBOMB0GA1UdDgQWBBT4YZY8FrKxzE8zVuuk/7Bjxifl
DDAfBgNVHSMEGDAWgBT4YZY8FrKxzE8zVuuk/7BjxiflDDAMBgNVHRMEBTADAQH/
MA0GCSqGSIb3DQEBCwUAA4IBAQC0rnUjNc3XlS7bCejSKeLippVsBlHPb6BCV5np
k4B209Jg+j0L6tA0gSG82VPN+EDrqTTt4MKjlPMgycyPslTFyj67nMLrxUsDDNF/
8rRBJwbK9TGzFdyHcnqXHFwwOsKdxqerSw+UcJToOYhxEvpbHeifc1jUj0XZIOsa
QgnmK89a3mBmR/vPs95R74xr7Au8kcg9Y20PeGaiLh+6czOpkXbodRJk8evETBgO
uo4x8C+TqRcyEra9FLtmTBy6TRqJohQ4BpJZ2uEyfJFbFUyK+BplGO1yylBDelGm
+BUikXq2OItFV9yoiIevLqSKww+RVCIBrmoo3ooQVfPTnsYB
-----END CERTIFICATE-----
"""


def _settings(**changes) -> ConnectionSettings:
    values = {
        "host": "127.0.0.1",
        "port": 3306,
        "database": "otherapp",
        "username": "reader",
        "password": "correct horse",
        "tls_mode": "encrypt_only",
        "ca_certificate": None,
    }
    return ConnectionSettings(**{**values, **changes})


@pytest.fixture
def _private_allowed():
    with patch.object(settings, "OUTSIDE_DATABASE_ALLOW_PRIVATE_ADDRESS", True):
        yield


def _column(name: str, data_type: str = "varchar") -> OutsideColumn:
    return OutsideColumn(
        name=name,
        data_type=data_type,
        column_type=data_type,
        nullable=True,
        primary_key=False,
        comment="",
    )


def _greeting(capabilities: int) -> bytes:
    """The first packet a MySQL 8 server sends."""
    body = (
        b"\x0a8.0.40\x00"
        + struct.pack("<I", 7)
        + b"abcdefgh\x00"
        + struct.pack("<H", capabilities & 0xFFFF)
        + b"\xff"
        + struct.pack("<H", 2)
        + struct.pack("<H", capabilities >> 16)
        + b"\x15"
        + b"\x00" * 10
        + b"ijklmnopqrst\x00"
        + b"mysql_native_password\x00"
    )
    return struct.pack("<I", len(body))[:3] + b"\x00" + body


@pytest.mark.unit
class TestTheConnection:
    @pytest.mark.usefixtures("_private_allowed")
    async def test_a_server_without_tls_is_never_sent_the_login(self):
        """aiomysql itself would carry on in plain text here."""
        received = bytearray()
        hung_up = asyncio.Event()

        async def serve(reader, writer):
            # Everything a server announces except CLIENT_SSL (0x800).
            writer.write(_greeting(0x800FF7FF))
            await writer.drain()
            received.extend(await reader.read())
            writer.close()
            hung_up.set()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        port = server.sockets[0].getsockname()[1]
        async with server:
            with pytest.raises(OutsideDatabaseError, match="login was not sent"):
                async with open_outside_database(_settings(port=port)):
                    pass
            await asyncio.wait_for(hung_up.wait(), 5)
        assert bytes(received) == b""

    async def test_an_address_on_this_network_is_refused_by_default(self):
        with pytest.raises(OutsideDatabaseError, match="private network address"):
            async with open_outside_database(_settings()):
                pass

    @pytest.mark.usefixtures("_private_allowed")
    async def test_a_metadata_address_is_refused_even_when_private_is_allowed(self):
        with pytest.raises(OutsideDatabaseError):
            async with open_outside_database(_settings(host="169.254.169.254")):
                pass

    @pytest.mark.usefixtures("_private_allowed")
    async def test_something_that_is_not_mysql_is_reported_plainly(self):
        async def serve(_reader, writer):
            writer.write(b"SSH-2.0-OpenSSH_9.6\r\n")
            await writer.drain()
            writer.close()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        port = server.sockets[0].getsockname()[1]
        async with server:
            with pytest.raises(OutsideDatabaseError) as refused:
                async with open_outside_database(_settings(port=port)):
                    pass
        assert "SSH" not in str(refused.value)


@pytest.mark.unit
class TestReadingTheLogin:
    @pytest.mark.parametrize(
        ("grants", "expected"),
        [
            (
                [
                    "GRANT USAGE ON *.* TO `r`@`%`",
                    "GRANT SELECT, SHOW VIEW ON `app`.* TO `r`@`%`",
                ],
                "none",
            ),
            (["GRANT SELECT (`a`, `b`) ON `app`.`t` TO `r`@`%`"], "none"),
            (["GRANT SELECT, INSERT ON `app`.* TO `r`@`%`"], "can_write"),
            (["GRANT SELECT (`a`), UPDATE (`b`) ON `app`.`t` TO `r`@`%`"], "can_write"),
            (["GRANT ALL PRIVILEGES ON `app`.* TO `r`@`%`"], "can_write"),
            (["GRANT USAGE ON *.* TO `r`@`%`", "GRANT `w`@`%` TO `r`@`%`"], "unknown"),
            ([], "unknown"),
        ],
    )
    def test_write_access(self, grants, expected):
        assert classify_grants(grants) == expected

    def test_a_backtick_in_a_name_cannot_end_the_quoting(self):
        assert quote_identifier("a`; DROP TABLE x") == "`a``; DROP TABLE x`"


@pytest.mark.unit
class TestValues:
    @pytest.mark.parametrize(
        ("value", "expected"),
        [
            (datetime(2026, 12, 1, 8, 5), "2026-12-01 08:05:00"),
            (date(2026, 12, 1), "2026-12-01"),
            (timedelta(hours=26, minutes=3), "26:03:00"),
            (timedelta(minutes=-90), "-01:30:00"),
            (Decimal("2.50"), "2.50"),
            (b"\x01", "1"),
            ("0000-00-00 00:00:00", ""),
            (None, ""),
            ("Élan", "Élan"),
        ],
    )
    def test_as_an_export_would_hold_it(self, value, expected):
        assert text_value(value) == expected

    @pytest.mark.parametrize(
        "name",
        [
            "password",
            "password_hash",
            "user_pwd",
            "ssn",
            "dob",
            "date_of_birth",
            "api_key",
            "drivers_license",
            "pin",
        ],
    )
    def test_personal_columns_are_hidden_in_a_sample(self, name):
        assert _sample_value(_column(name), 1) == HIDDEN_VALUE
        assert _sample_value(_column(name), 0) is None

    @pytest.mark.parametrize(
        "name", ["passed", "shipping", "opinion", "hours", "license_type", "first_name"]
    )
    def test_ordinary_columns_are_not(self, name):
        assert _sample_value(_column(name), "x") == "x"


@pytest.mark.unit
class TestTheSettings:
    BASE = {"host": "db.example.org", "database": "app", "username": "reader"}

    @pytest.mark.parametrize(
        ("typed", "stored"),
        [
            (" DB.Example.org. ", "db.example.org"),
            ("203.0.113.9", "203.0.113.9"),
            ("2001:DB8::1", "2001:db8::1"),
        ],
    )
    def test_host_is_cleaned(self, typed, stored):
        assert MySQLDatabaseConfig(**{**self.BASE, "host": typed}).host == stored

    @pytest.mark.parametrize(
        "host",
        ["http://db.example.org", "db.example.org:3306", "a b", "", "user@db.org"],
    )
    def test_a_host_that_is_more_than_a_host_is_refused(self, host):
        with pytest.raises(ValidationError):
            MySQLDatabaseConfig(**{**self.BASE, "host": host})

    def test_checking_only_the_certificate_needs_a_certificate(self):
        with pytest.raises(ValidationError, match="Paste the server's CA"):
            MySQLDatabaseConfig(**self.BASE, tls_mode="verify_ca")
        config = MySQLDatabaseConfig(
            **self.BASE, tls_mode="verify_ca", ca_certificate=CA_PEM
        )
        assert config.ca_certificate == CA_PEM.strip()

    @pytest.mark.parametrize(
        "pasted",
        [
            "not a certificate",
            "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
        ],
    )
    def test_what_is_not_a_certificate_is_refused(self, pasted):
        with pytest.raises(ValidationError):
            MySQLDatabaseConfig(**self.BASE, ca_certificate=pasted)

    def _stored(self) -> Integration:
        integration = Integration(
            organization_id="org",
            integration_type="mysql-database",
            name="MySQL Database",
            config=dict(self.BASE),
        )
        integration.set_secret("password", "saved")
        return integration

    @pytest.mark.parametrize(
        "change",
        [{"host": "attacker.example"}, {"port": 3307}, {"username": "root"}],
    )
    def test_a_saved_password_does_not_follow_to_another_server(self, change):
        integration = self._stored()
        config = _validate_config("mysql-database", {**self.BASE, **change})
        with pytest.raises(HTTPException) as refused:
            _require_password_for_server_change(integration, config)
        assert refused.value.status_code == 422
        # Entering it again is the way through.
        _require_password_for_server_change(
            integration, {**config, "password": "typed again"}
        )

    def test_other_changes_keep_the_saved_password(self):
        config = _validate_config(
            "mysql-database", {**self.BASE, "port": 3306, "tls_mode": "encrypt_only"}
        )
        _require_password_for_server_change(self._stored(), config)

    def test_the_password_is_stored_encrypted_and_never_echoed(self):
        integration = self._stored()
        assert "saved" not in str(integration.encrypted_config)
        echoed = _sanitize_config({**self.BASE, "password": "open sesame"})
        assert "open sesame" not in str(echoed)
        assert connection_settings(integration).password == "saved"

    def test_a_missing_password_is_named_before_connecting(self):
        integration = self._stored()
        integration.clear_secret("password")
        with pytest.raises(OutsideDatabaseError, match="incomplete"):
            connection_settings(integration)


async def _own_server(db: AsyncSession) -> ConnectionSettings:
    """This test run's own server, standing in for the other application's."""
    have_ssl = (await db.execute(text("SHOW VARIABLES LIKE 'have_ssl'"))).first()
    if have_ssl is not None and have_ssl[1] != "YES":
        pytest.skip("This database server was started without TLS")
    return _settings(
        host=settings.DB_HOST,
        port=settings.DB_PORT,
        database=(await db.execute(text("SELECT DATABASE()"))).scalar_one(),
        username=settings.DB_USER,
        password=settings.DB_PASSWORD,
    )


@pytest.mark.integration
class TestAgainstARealServer:
    @pytest.mark.usefixtures("_private_allowed")
    async def test_a_login_that_can_write_still_cannot(self, db_session: AsyncSession):
        conn = await _own_server(db_session)
        async with open_outside_database(conn) as database:
            assert await database.write_access() == "can_write"
            for statement in (
                "DELETE FROM organizations",
                "UPDATE organizations SET name = 'changed'",
                "CREATE TABLE outside_database_probe (id INT)",
            ):
                with pytest.raises(OutsideDatabaseError, match="read-only"):
                    await database._fetch(statement)

    @pytest.mark.usefixtures("_private_allowed")
    async def test_lists_tables_and_samples_one(self, db_session: AsyncSession):
        conn = await _own_server(db_session)
        async with open_outside_database(conn) as database:
            overview = await database.overview()
            sample = await database.sample("users")
            with pytest.raises(OutsideDatabaseError, match="no longer"):
                await database.sample("users` UNION SELECT 1 -- ")
        assert overview.seen_as
        assert len(overview.tables) == 300
        assert overview.tables_truncated
        columns = {column.name: column for column in sample.table.columns}
        assert columns["id"].primary_key
        assert columns["password_hash"].sample_hidden
        assert sample.row_count >= 0


@pytest.mark.integration
class TestEndpoints:
    async def _org(self, db: AsyncSession, org_id: str) -> None:
        await db.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug,"
                " timezone) VALUES (:id, :id, 'fire_department', :id,"
                " 'America/New_York')"
            ),
            {"id": org_id},
        )

    def _user(self, org_id: str) -> SimpleNamespace:
        return SimpleNamespace(id=None, organization_id=org_id)

    async def _connect(
        self, db: AsyncSession, org_id: str, conn: ConnectionSettings
    ) -> None:
        integration = Integration(
            organization_id=org_id,
            integration_type="mysql-database",
            name="MySQL Database",
            category="Data",
            status="connected",
            enabled=True,
            config={
                "host": conn.host,
                "port": conn.port,
                "database": conn.database,
                "username": conn.username,
                "tls_mode": conn.tls_mode,
            },
        )
        integration.set_secret("password", conn.password or "x")
        db.add(integration)
        await db.commit()

    async def test_another_departments_connection_is_not_used(
        self, db_session: AsyncSession
    ):
        await self._org(db_session, "outside-db-a")
        await self._org(db_session, "outside-db-b")
        await self._connect(db_session, "outside-db-a", _settings())
        mine = await endpoints.get_outside_database(
            db=db_session, current_user=self._user("outside-db-a")
        )
        theirs = await endpoints.get_outside_database(
            db=db_session, current_user=self._user("outside-db-b")
        )
        assert mine.connected
        assert mine.host == "127.0.0.1"
        assert not theirs.connected
        assert theirs.host is None
        with pytest.raises(HTTPException) as refused:
            await endpoints.look_at_outside_database(
                db=db_session, current_user=self._user("outside-db-b")
            )
        assert refused.value.status_code == 409

    @pytest.mark.usefixtures("_private_allowed")
    async def test_looking_is_audited_and_a_failure_is_readable(
        self, db_session: AsyncSession
    ):
        from app.models.audit import AuditLog

        conn = await _own_server(db_session)
        await self._org(db_session, "outside-db-c")
        await self._connect(db_session, "outside-db-c", conn)
        user = self._user("outside-db-c")
        with patch.object(endpoints, "connection_settings", return_value=conn):
            overview = await endpoints.look_at_outside_database(
                db=db_session, current_user=user
            )
            await endpoints.look_at_outside_table(
                OutsideTableSampleRequest(table="users"),
                db=db_session,
                current_user=user,
            )
        assert overview.tables
        seen = (
            await db_session.execute(
                select(AuditLog.event_type).where(
                    AuditLog.organization_id == "outside-db-c"
                )
            )
        ).scalars()
        assert set(seen) == {
            "integration.outside_database_listed",
            "integration.outside_table_viewed",
        }
        with patch.object(
            endpoints,
            "connection_settings",
            return_value=_settings(port=1),
        ):
            with pytest.raises(HTTPException) as refused:
                await endpoints.look_at_outside_database(
                    db=db_session, current_user=user
                )
        assert refused.value.status_code == 400
        assert "Nothing answered" in refused.value.detail
