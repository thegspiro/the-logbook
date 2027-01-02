"""A read-only connection to another application's MySQL database.

For a department running The Logbook beside another application while it moves
over: The Logbook reads the other application's tables and never writes to
them. The login a department can get may be able to write, so nothing here
depends on the login being read-only:

* the session is put in MySQL's own read-only mode before any query, so the
  server refuses a write even if one were sent;
* every statement is a ``SELECT`` or ``SHOW`` written in this module. No SQL
  text comes from a user, and a table or column name is used only after it was
  found in the database's own catalog, and quoted.

The connection crosses the internet, so it is refused unless it is encrypted.
aiomysql continues in plain text when a server does not offer TLS, even when
it was given a TLS context, and ``_PinnedConnection`` is what stops that before
the login is sent. The address is resolved once and the connection made to that
answer, as ``app.utils.ssrf_transport`` does for HTTP.
"""

import asyncio
import re
import ssl
from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any, Literal, Optional

from aiomysql.connection import Connection
from loguru import logger
from pymysql.constants import CLIENT
from pymysql.err import MySQLError

from app.core.config import settings
from app.models.integration import Integration
from app.utils.ssrf_transport import (
    UnsafeDestinationError,
    resolve_public_addresses,
    resolve_trusted_private_addresses,
)

MYSQL_DATABASE_TYPE = "mysql-database"
DEFAULT_MYSQL_PORT = 3306

TlsMode = Literal["verify", "verify_ca", "encrypt_only"]
WriteAccess = Literal["none", "can_write", "unknown"]

CONNECT_TIMEOUT_SECONDS = 15
QUERY_TIMEOUT_SECONDS = 30
# Reading a whole table over the internet: within the minute a web proxy waits
# for an answer, and longer at night, when nobody is waiting.
PULL_TIMEOUT_SECONDS = 45
NIGHTLY_TIMEOUT_SECONDS = 300

# Bounds on one look, so a database with thousands of tables cannot turn a
# page load into a large response.
MAX_TABLES = 300
MAX_COLUMNS_PER_TABLE = 200
MAX_CATALOG_COLUMNS = 20_000
SAMPLE_ROWS = 5
SAMPLE_TEXT_CHARS = 120
MAX_COUNTED_ROWS = 1_000_000
MAX_LISTED_VALUES = 100
MAX_VALUE_CHARS = 255

# Privileges that read. Anything else in SHOW GRANTS means the login could
# change something.
_READING_PRIVILEGES = frozenset(
    {
        "USAGE",
        "SELECT",
        "SHOW VIEW",
        "SHOW DATABASES",
        "PROCESS",
        "REPLICATION CLIENT",
        "BINLOG MONITOR",
        "SLAVE MONITOR",
    }
)

# Column types whose contents mean nothing on a page and can be very large.
_UNREADABLE_TYPES = frozenset(
    {
        "blob",
        "tinyblob",
        "mediumblob",
        "longblob",
        "binary",
        "varbinary",
        "geometry",
        "point",
        "linestring",
        "polygon",
        "multipoint",
        "multilinestring",
        "multipolygon",
        "geometrycollection",
        "geomcollection",
        "vector",
    }
)

# A sample is for recognizing what a column holds. These are recognized by
# name, and their values do not belong on a screen.
_HIDDEN_SAMPLE_NAME = re.compile(
    r"pass(word|wd|code|phrase)?($|_)|^pwd|pwd$|secret|token|api_?key|hash|salt"
    r"|ssn|social_?sec|dob$|^dob|birth|licen[cs]e_?n|driver|medical|diagnos"
    r"|bank|routing|account_?n|card_?n|cvv|(^|_)pin($|_)",
    re.IGNORECASE,
)

HIDDEN_VALUE = "(hidden)"

# The other server names the address it saw in a refusal: "Access denied for
# user 'x'@'203.0.113.9'" and "Host '203.0.113.9' is not allowed".
_SEEN_ADDRESS = re.compile(r"(?:@|Host )'([0-9A-Za-z.:_-]{1,255})'")


class OutsideDatabaseError(Exception):
    """A connection or query failed; the message is written for the reader."""


@dataclass(frozen=True)
class ConnectionSettings:
    host: str
    port: int
    database: str
    username: str
    password: str
    tls_mode: TlsMode
    ca_certificate: Optional[str]


@dataclass(frozen=True)
class OutsideColumn:
    name: str
    data_type: str
    column_type: str
    nullable: bool
    primary_key: bool
    comment: str

    @property
    def readable(self) -> bool:
        return self.data_type not in _UNREADABLE_TYPES

    @property
    def sample_hidden(self) -> bool:
        return bool(_HIDDEN_SAMPLE_NAME.search(self.name))


@dataclass(frozen=True)
class OutsideTable:
    name: str
    is_view: bool
    estimated_rows: Optional[int]
    comment: str
    columns: tuple[OutsideColumn, ...]


@dataclass(frozen=True)
class ForeignKey:
    table: str
    column: str
    referenced_table: str
    referenced_column: str


@dataclass(frozen=True)
class Join:
    """Columns read from the row ``table`` holds under ``key``."""

    table: str
    key: str
    # The column of the first table that holds the key.
    column: str
    columns: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class DatabaseOverview:
    server_version: str
    seen_as: Optional[str]
    write_access: WriteAccess
    tables: tuple[OutsideTable, ...]
    tables_truncated: bool
    foreign_keys: tuple[ForeignKey, ...]


@dataclass(frozen=True)
class TableSample:
    table: OutsideTable
    row_count: int
    row_count_capped: bool
    rows: tuple[dict[str, Optional[str]], ...]


def connection_settings(integration: Integration) -> ConnectionSettings:
    """The stored settings, or a readable refusal when one is missing."""
    config = integration.config or {}
    password = integration.get_secret("password")
    host = str(config.get("host") or "")
    database = str(config.get("database") or "")
    username = str(config.get("username") or "")
    if not (host and database and username and password):
        raise OutsideDatabaseError(
            "The connection settings are incomplete. Enter the server address, "
            "database name, username and password on the Integrations page."
        )
    return ConnectionSettings(
        host=host,
        port=int(config.get("port") or DEFAULT_MYSQL_PORT),
        database=database,
        username=username,
        password=password,
        tls_mode=config.get("tls_mode") or "verify",
        ca_certificate=config.get("ca_certificate") or None,
    )


def build_tls_context(
    tls_mode: TlsMode, ca_certificate: Optional[str]
) -> ssl.SSLContext:
    """The TLS rules for one connection.

    ``verify`` checks the certificate and that it names the server.
    ``verify_ca`` checks it against the certificate the department pasted and
    not the name, because the certificate MySQL creates for itself names no
    server. ``encrypt_only`` checks nothing.
    """
    context = ssl.create_default_context(cadata=ca_certificate or None)
    if ca_certificate:
        # The CA that MySQL and MariaDB create for themselves lacks the
        # extensions Python 3.13's strict mode requires of one. Its signature
        # is still checked.
        context.verify_flags &= ~ssl.VERIFY_X509_STRICT
    if tls_mode == "verify_ca":
        if not ca_certificate:
            raise OutsideDatabaseError(
                "Paste the server's CA certificate, or choose another "
                "encryption setting."
            )
        context.check_hostname = False
    elif tls_mode == "encrypt_only":
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    return context


class _PinnedConnection(Connection):  # type: ignore[misc]
    """aiomysql's connection, made to one approved address and always encrypted."""

    def __init__(self, *args: Any, tls_name: str, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._tls_name = tls_name

    async def _get_server_information(self) -> None:
        # Runs after the server's greeting and before the login is sent.
        await super()._get_server_information()
        if not self.server_capabilities & CLIENT.SSL:
            raise OutsideDatabaseError(
                "The other server does not offer an encrypted connection, so "
                "the login was not sent. Turn on TLS (also called SSL) for "
                "MySQL there, then try again."
            )
        # aiomysql uses one field for the address it dials and the name it
        # checks the certificate against. The dialling is done.
        self._host = self._tls_name


async def _approved_address(host: str, port: int) -> str:
    allow_private = settings.OUTSIDE_DATABASE_ALLOW_PRIVATE_ADDRESS
    resolver = (
        resolve_trusted_private_addresses if allow_private else resolve_public_addresses
    )
    try:
        return (await asyncio.to_thread(resolver, host, port))[0]
    except UnsafeDestinationError as exc:
        if str(exc).startswith("Could not resolve"):
            raise OutsideDatabaseError(
                f"No server was found at {host}. Check the server address."
            ) from exc
        raise OutsideDatabaseError(
            f"{host} is a private network address, which The Logbook does not "
            "connect to by default. Whoever runs this installation can allow it "
            "with OUTSIDE_DATABASE_ALLOW_PRIVATE_ADDRESS."
        ) from exc


def _explain(exc: BaseException, conn: ConnectionSettings) -> str:
    """A MySQL or network failure, in words an administrator can act on."""
    cause: Optional[BaseException] = exc
    while cause is not None:
        if isinstance(cause, ssl.SSLCertVerificationError):
            # OpenSSL's codes for a name or an address that does not match.
            if cause.verify_code in (62, 64):
                return (
                    f"The other server's certificate does not name {conn.host}. "
                    "If that server made its own certificate, choose the "
                    "encryption setting that checks the certificate but not "
                    "the server's name."
                )
            return (
                "The other server's certificate could not be verified "
                f"({cause.verify_message or 'not trusted'}). Paste the "
                "server's CA certificate in the connection settings, or choose "
                "another encryption setting."
            )
        if isinstance(cause, ssl.SSLError):
            return (
                "An encrypted connection could not be set up with the other "
                "server. Check that it offers TLS 1.2 or later."
            )
        if isinstance(cause, TimeoutError):
            return _unreachable(conn)
        cause = cause.__cause__

    code = exc.args[0] if exc.args and isinstance(exc.args[0], int) else 0
    text = str(exc.args[1]) if len(exc.args) > 1 else ""
    seen = _SEEN_ADDRESS.search(text)
    address = f" It sees The Logbook as {seen.group(1)}." if seen else ""
    if code == 1045:
        return (
            "The other server refused the username or password, or does not "
            f"allow this user from The Logbook's address.{address}"
        )
    if code == 1130:
        return (
            "The other server does not accept connections from The Logbook's "
            f"address.{address} Allow that address for this user."
        )
    if code in (1044, 1049):
        return (
            f"The database {conn.database} does not exist on that server, or "
            "this user may not open it."
        )
    if code == 1142:
        return "This user may not read that table. Grant it SELECT."
    if code == 1792:
        return "The Logbook's connection is read-only, so nothing was changed."
    if code in (1317, 1969, 3024):
        return "The other server took too long to answer. Try again later."
    if code == 1129:
        return (
            "The other server has blocked The Logbook after repeated failed "
            "connections. Its administrator can clear that with FLUSH HOSTS."
        )
    if code in (2002, 2003):
        return _unreachable(conn)
    if code in (2006, 2013):
        return "The connection to the other server was lost. Try again."
    logger.warning(
        "Unexplained outside database error {} ({})", code, type(exc).__name__
    )
    return f"The other server reported an error (MySQL code {code or 'unknown'})."


def _unreachable(conn: ConnectionSettings) -> str:
    return (
        f"Nothing answered at {conn.host} port {conn.port}. Check the address "
        "and port, and that the other server's firewall lets The Logbook in."
    )


class OutsideDatabase:
    """One open, read-only session. Use ``open_outside_database``."""

    def __init__(
        self, connection: Connection, conn: ConnectionSettings, server_version: str
    ) -> None:
        self._connection = connection
        self._settings = conn
        self.server_version = server_version

    async def _fetch(
        self,
        sql: str,
        params: Sequence[Any] = (),
        timeout: int = QUERY_TIMEOUT_SECONDS,
    ) -> list[tuple[Any, ...]]:
        """Run one of this module's statements; only these ever run."""
        try:
            async with asyncio.timeout(timeout):
                async with self._connection.cursor() as cursor:
                    await cursor.execute(sql, params or None)
                    return list(await cursor.fetchall())
        except (MySQLError, OSError, TimeoutError) as exc:
            raise OutsideDatabaseError(_explain(exc, self._settings)) from exc

    async def prepare(self) -> None:
        """Put the session in read-only mode before anything is asked of it."""
        await self._fetch("SET SESSION TRANSACTION READ ONLY")
        # TIMESTAMP columns come back in the session's zone; pin it so their
        # values do not depend on how the other server is set up.
        await self._fetch("SET SESSION time_zone = '+00:00'")
        await self._allow(QUERY_TIMEOUT_SECONDS)

    async def _allow(self, seconds: int) -> None:
        # The server gives up too, rather than finishing a query whose client
        # has gone. The two products name and measure the limit differently.
        if "mariadb" in self.server_version.lower():
            await self._fetch(f"SET SESSION max_statement_time = {int(seconds)}")
        elif _mysql_has_execution_limit(self.server_version):
            await self._fetch(f"SET SESSION max_execution_time = {int(seconds) * 1000}")

    async def seen_as(self) -> Optional[str]:
        """The address the other server sees this connection coming from."""
        rows = await self._fetch("SELECT USER()")
        login = str(rows[0][0]) if rows else ""
        return login.rpartition("@")[2] or None

    async def write_access(self) -> WriteAccess:
        try:
            rows = await self._fetch("SHOW GRANTS")
        except OutsideDatabaseError:
            return "unknown"
        return classify_grants([str(row[0]) for row in rows])

    async def tables(
        self, only: Optional[str] = None
    ) -> tuple[tuple[OutsideTable, ...], bool]:
        """The tables this login can see, with their columns."""
        named = " AND table_name = %s" if only is not None else ""
        scope = [self._settings.database, *([only] if only is not None else [])]
        found = await self._fetch(
            "SELECT table_name, table_type, table_rows, table_comment"
            f" FROM information_schema.tables WHERE table_schema = %s{named}"
            " ORDER BY table_name LIMIT %s",
            [*scope, MAX_TABLES + 1],
        )
        columns: dict[str, list[OutsideColumn]] = {}
        for row in await self._fetch(
            "SELECT table_name, column_name, data_type, column_type,"
            " is_nullable, column_key, column_comment"
            f" FROM information_schema.columns WHERE table_schema = %s{named}"
            " ORDER BY table_name, ordinal_position LIMIT %s",
            [*scope, MAX_CATALOG_COLUMNS],
        ):
            listed = columns.setdefault(str(row[0]), [])
            if len(listed) < MAX_COLUMNS_PER_TABLE:
                listed.append(
                    OutsideColumn(
                        name=str(row[1]),
                        data_type=str(row[2]).lower(),
                        column_type=str(row[3])[:200],
                        nullable=str(row[4]).upper() == "YES",
                        primary_key=str(row[5]) == "PRI",
                        comment=str(row[6] or "")[:200],
                    )
                )
        tables = tuple(
            OutsideTable(
                name=str(name),
                is_view=str(kind).upper() != "BASE TABLE",
                # A view has no stored count, and its comment is just "VIEW".
                estimated_rows=int(rows) if rows is not None else None,
                comment="" if str(comment) == "VIEW" else str(comment or "")[:200],
                columns=tuple(columns.get(str(name), ())),
            )
            for name, kind, rows, comment in found[:MAX_TABLES]
        )
        return tables, len(found) > MAX_TABLES

    async def foreign_keys(self) -> tuple[ForeignKey, ...]:
        """The single-column links between tables that the database declares."""
        rows = await self._fetch(
            "SELECT table_name, MIN(column_name), MIN(referenced_table_name),"
            " MIN(referenced_column_name)"
            " FROM information_schema.key_column_usage"
            " WHERE table_schema = %s AND referenced_table_schema = %s"
            " GROUP BY constraint_name, table_name HAVING COUNT(*) = 1"
            " LIMIT %s",
            [self._settings.database, self._settings.database, MAX_CATALOG_COLUMNS],
        )
        return tuple(ForeignKey(*(str(cell) for cell in row)) for row in rows)

    async def values(
        self, table_name: str, column_name: str
    ) -> tuple[list[tuple[str, int]], bool]:
        """What a column holds, most used first, and whether there is more."""
        table = await self.table(table_name)
        column = _column_of(table, column_name)
        if column.sample_hidden:
            raise OutsideDatabaseError(
                f"{column.name} looks like a private column, so its values are "
                "not shown."
            )
        name = quote_identifier(column.name)
        rows = await self._fetch(
            f"SELECT {name}, COUNT(*) AS used FROM {quote_identifier(table.name)}"
            f" GROUP BY {name} ORDER BY used DESC LIMIT {MAX_LISTED_VALUES + 1}"
        )
        listed = [
            (text_value(value)[:MAX_VALUE_CHARS], int(used)) for value, used in rows
        ]
        return listed[:MAX_LISTED_VALUES], len(listed) > MAX_LISTED_VALUES

    async def rows(
        self,
        table_name: str,
        columns: Mapping[str, str],
        *,
        join: Optional[Join] = None,
        limit: int,
        timeout: int = PULL_TIMEOUT_SECONDS,
    ) -> tuple[list[dict[str, Any]], frozenset[str]]:
        """Chosen columns of every row, and which of them MySQL keeps in UTC.

        ``columns`` is ``{name to return: column}``, and ``join`` adds one
        other table's columns by a matching key, as a LEFT JOIN: a row whose
        match is missing is still read.
        """
        table = await self.table(table_name)
        fields: list[str] = []
        names: list[str] = []
        utc: set[str] = set()

        def choose(source: OutsideTable, alias: str, chosen: Mapping[str, str]) -> None:
            for name, column_name in chosen.items():
                column = _column_of(source, column_name)
                fields.append(f"{alias}.{quote_identifier(column.name)}")
                names.append(name)
                if column.data_type == "timestamp":
                    utc.add(name)

        choose(table, "a", columns)
        source = f"{quote_identifier(table.name)} AS a"
        if join is not None:
            other = await self.table(join.table)
            choose(other, "b", join.columns)
            link = quote_identifier(_column_of(table, join.column).name)
            key = quote_identifier(_column_of(other, join.key).name)
            source += (
                f" LEFT JOIN {quote_identifier(other.name)} AS b"
                f" ON a.{link} = b.{key}"
            )
        await self._allow(timeout)
        found = await self._fetch(
            f"SELECT {', '.join(fields)} FROM {source} LIMIT {int(limit)}",
            timeout=timeout,
        )
        return [dict(zip(names, row, strict=True)) for row in found], frozenset(utc)

    async def table(self, name: str) -> OutsideTable:
        """One table by exact name, or a refusal when it is not in the list."""
        tables, _truncated = await self.tables(only=name)
        for table in tables:
            if table.name == name:
                return table
        raise OutsideDatabaseError("That table is no longer in the other database.")

    async def sample(self, name: str) -> TableSample:
        """How many rows a table holds, and its first few."""
        table = await self.table(name)
        source = quote_identifier(table.name)
        counted = await self._fetch(
            f"SELECT COUNT(*) FROM (SELECT 1 FROM {source}"
            f" LIMIT {MAX_COUNTED_ROWS + 1}) AS counted"
        )
        count = int(counted[0][0])
        shown = [column for column in table.columns if column.readable]
        rows: list[dict[str, Optional[str]]] = []
        if shown:
            fields = ", ".join(
                # A hidden column's values are never asked for, only whether
                # there is one.
                (
                    f"{quote_identifier(column.name)} IS NOT NULL"
                    if column.sample_hidden
                    else quote_identifier(column.name)
                )
                for column in shown
            )
            for row in await self._fetch(
                f"SELECT {fields} FROM {source} LIMIT {SAMPLE_ROWS}"
            ):
                rows.append(
                    {
                        column.name: _sample_value(column, value)
                        for column, value in zip(shown, row, strict=True)
                    }
                )
        return TableSample(
            table=table,
            row_count=min(count, MAX_COUNTED_ROWS),
            row_count_capped=count > MAX_COUNTED_ROWS,
            rows=tuple(rows),
        )

    async def overview(self) -> DatabaseOverview:
        tables, truncated = await self.tables()
        return DatabaseOverview(
            server_version=self.server_version,
            seen_as=await self.seen_as(),
            write_access=await self.write_access(),
            tables=tables,
            tables_truncated=truncated,
            foreign_keys=await self.foreign_keys(),
        )


@asynccontextmanager
async def open_outside_database(
    conn: ConnectionSettings,
) -> AsyncIterator[OutsideDatabase]:
    """Connect, encrypted and read-only, and always hang up."""
    context = build_tls_context(conn.tls_mode, conn.ca_certificate)
    address = await _approved_address(conn.host, conn.port)
    connection = _PinnedConnection(
        host=address,
        tls_name=conn.host,
        port=conn.port,
        user=conn.username,
        password=conn.password,
        db=conn.database,
        charset="utf8mb4",
        ssl=context,
        # Refuses a server that answers a query by asking for a file from here.
        local_infile=False,
        autocommit=True,
        connect_timeout=CONNECT_TIMEOUT_SECONDS,
    )
    try:
        try:
            # connect_timeout covers only the dialling; this covers the TLS
            # and login exchange as well.
            async with asyncio.timeout(CONNECT_TIMEOUT_SECONDS):
                await connection._connect()
        except OutsideDatabaseError:
            raise
        except (MySQLError, OSError, TimeoutError) as exc:
            raise OutsideDatabaseError(_explain(exc, conn)) from exc
        except Exception as exc:
            # Something else listening on that port: the driver fails wherever
            # the greeting stops making sense, with whatever error that gives.
            logger.warning("Outside database handshake failed: {}", type(exc).__name__)
            raise OutsideDatabaseError(
                "The other server did not answer as a MySQL server."
            ) from exc
        # MariaDB before 11 announces itself as "5.5.5-10.11.14-MariaDB".
        version = str(connection.get_server_info()).removeprefix("5.5.5-")
        session = OutsideDatabase(connection, conn, version)
        await session.prepare()
        yield session
    finally:
        connection.close()


async def check_outside_database(integration: Integration) -> str:
    """The Integrations page's Test button: connect, and say what was found."""
    async with open_outside_database(connection_settings(integration)) as database:
        overview = await database.overview()
    count = len(overview.tables)
    message = f"Connected. {count} {'table' if count == 1 else 'tables'} found."
    if overview.seen_as:
        message += f" The other server sees The Logbook as {overview.seen_as}."
    if overview.write_access == "can_write":
        message += (
            " This login can also change data there. The Logbook only reads, "
            "but a read-only login is safer."
        )
    return message


def _column_of(table: OutsideTable, name: str) -> OutsideColumn:
    for column in table.columns:
        if column.name == name and column.readable:
            return column
    raise OutsideDatabaseError(
        f"The column {name} is no longer in {table.name}, or cannot be read. "
        "Check the mapping."
    )


def quote_identifier(name: str) -> str:
    return "`" + name.replace("`", "``") + "`"


def classify_grants(grants: Sequence[str]) -> WriteAccess:
    """Whether ``SHOW GRANTS`` allows more than reading.

    A role is granted without an ``ON`` clause and its own privileges are not
    listed, so a login holding one is ``unknown`` unless something else on it
    already writes.
    """
    unknown = not grants
    for grant in grants:
        match = re.match(r"GRANT (.+?) ON ", grant, re.IGNORECASE | re.DOTALL)
        if not match:
            if grant.upper().startswith("GRANT "):
                unknown = True
            continue
        # "SELECT (`a`, `b`), INSERT" -> "SELECT , INSERT"
        privileges = re.sub(r"\([^)]*\)", "", match.group(1))
        for privilege in privileges.split(","):
            if privilege.strip().upper() not in _READING_PRIVILEGES:
                return "can_write"
    return "unknown" if unknown else "none"


def _mysql_has_execution_limit(version: str) -> bool:
    match = re.match(r"(\d+)\.(\d+)\.(\d+)", version)
    if match is None:
        return False
    return tuple(int(part) for part in match.groups()) >= (5, 7, 8)


def text_value(value: Any) -> str:
    """One database value as the text an export of it would hold."""
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, timedelta):
        total = int(value.total_seconds())
        sign = "-" if total < 0 else ""
        hours, rest = divmod(abs(total), 3600)
        return f"{sign}{hours:02d}:{rest // 60:02d}:{rest % 60:02d}"
    if isinstance(value, time):
        return value.strftime("%H:%M:%S")
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, (bytes, bytearray)):
        # Only BIT columns arrive as bytes; the binary types are never read.
        return str(int.from_bytes(value, "big"))
    text = str(value)
    # MySQL's "no date", which its driver passes through as text.
    return "" if text.startswith("0000-00-00") else text


def _sample_value(column: OutsideColumn, value: Any) -> Optional[str]:
    if column.sample_hidden:
        return HIDDEN_VALUE if value else None
    if value is None:
        return None
    text = text_value(value)
    if len(text) > SAMPLE_TEXT_CHARS:
        return text[:SAMPLE_TEXT_CHARS] + "…"
    return text
