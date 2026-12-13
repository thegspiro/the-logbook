"""
Tests for the database retry utility (app.utils.db_retry).

These are pure unit tests — they do not need a real database connection.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy.exc import OperationalError

from app.utils import db_retry
from app.utils.db_retry import (
    is_deadlock_error,
    is_transient_db_error,
    retry_on_db_error,
    with_db_retry,
)

# ---------------------------------------------------------------------------
# is_transient_db_error
# ---------------------------------------------------------------------------


class _FakePyMySQLError:
    """Mimics a pymysql OperationalError with a numeric code."""

    def __init__(self, code: int, msg: str = ""):
        self.args = (code, msg)


def _make_operational_error(code: int, msg: str = "error") -> OperationalError:
    orig = _FakePyMySQLError(code, msg)
    exc = OperationalError("stmt", {}, orig)
    return exc


class TestIsTransientDbError:
    def test_connection_refused(self):
        exc = _make_operational_error(2003, "Can't connect to MySQL server on 'mysql'")
        assert is_transient_db_error(exc) is True

    def test_server_gone_away(self):
        exc = _make_operational_error(2006, "MySQL server has gone away")
        assert is_transient_db_error(exc) is True

    def test_lost_connection(self):
        exc = _make_operational_error(
            2013, "Lost connection to MySQL server during query"
        )
        assert is_transient_db_error(exc) is True

    def test_non_transient_operational_error(self):
        exc = _make_operational_error(1045, "Access denied for user")
        assert is_transient_db_error(exc) is False

    def test_connection_error(self):
        assert is_transient_db_error(ConnectionError("refused")) is True

    def test_timeout_error(self):
        assert is_transient_db_error(TimeoutError("timed out")) is True

    def test_os_error(self):
        assert is_transient_db_error(OSError("network unreachable")) is True

    def test_generic_value_error(self):
        assert is_transient_db_error(ValueError("bad value")) is False

    def test_generic_runtime_error(self):
        assert is_transient_db_error(RuntimeError("something")) is False


class TestIsDeadlockError:
    def test_innodb_deadlock(self):
        exc = _make_operational_error(1213, "Deadlock found when trying to get lock")
        assert is_deadlock_error(exc) is True

    def test_lock_wait_timeout_is_not_a_deadlock(self):
        # 1205 rolls back only the statement, not the transaction, so running
        # the whole transaction again is not what it calls for.
        exc = _make_operational_error(1205, "Lock wait timeout exceeded")
        assert is_deadlock_error(exc) is False

    def test_not_an_operational_error(self):
        assert is_deadlock_error(RuntimeError("Deadlock found")) is False


# ---------------------------------------------------------------------------
# with_db_retry
# ---------------------------------------------------------------------------


class TestWithDbRetry:
    async def test_success_on_first_attempt(self):
        fn = AsyncMock(return_value="ok")
        result = await with_db_retry(fn, max_retries=2, base_delay=0.01)
        assert result == "ok"
        assert fn.call_count == 1

    async def test_retries_on_transient_error(self):
        exc = _make_operational_error(2003, "Can't connect")
        fn = AsyncMock(side_effect=[exc, "recovered"])

        with patch("app.utils.db_retry.asyncio.sleep", new_callable=AsyncMock):
            result = await with_db_retry(fn, max_retries=2, base_delay=0.01)

        assert result == "recovered"
        assert fn.call_count == 2

    async def test_raises_after_all_retries_exhausted(self):
        exc = _make_operational_error(2003, "Can't connect")
        fn = AsyncMock(side_effect=exc)

        with patch("app.utils.db_retry.asyncio.sleep", new_callable=AsyncMock):
            with pytest.raises(OperationalError):
                await with_db_retry(fn, max_retries=2, base_delay=0.01)

        # 1 initial + 2 retries = 3 total attempts
        assert fn.call_count == 3

    async def test_non_transient_error_raises_immediately(self):
        fn = AsyncMock(side_effect=ValueError("bad input"))

        with pytest.raises(ValueError, match="bad input"):
            await with_db_retry(fn, max_retries=2, base_delay=0.01)

        assert fn.call_count == 1

    async def test_passes_args_and_kwargs(self):
        fn = AsyncMock(return_value="ok")
        await with_db_retry(fn, "a", "b", max_retries=0, base_delay=0.01, key="val")
        fn.assert_called_once_with("a", "b", key="val")


# ---------------------------------------------------------------------------
# retry_on_db_error decorator
# ---------------------------------------------------------------------------


class TestRetryOnDbErrorDecorator:
    async def test_decorator_retries_transient_errors(self):
        call_count = 0
        exc = _make_operational_error(2006, "MySQL server has gone away")

        @retry_on_db_error(max_retries=1, base_delay=0.01)
        async def flaky_operation():
            nonlocal call_count
            call_count += 1
            if call_count < 2:
                raise exc
            return "success"

        with patch("app.utils.db_retry.asyncio.sleep", new_callable=AsyncMock):
            result = await flaky_operation()

        assert result == "success"
        assert call_count == 2

    async def test_decorator_preserves_function_name(self):
        @retry_on_db_error()
        async def my_special_function():
            pass

        assert my_special_function.__name__ == "my_special_function"


async def test_a_deadlock_retry_waits_after_its_rollback_and_then_reloads(
    monkeypatch,
):
    """The wait comes after the rollback has released the locks, so requests
    that deadlocked together do not start again together; then the user is
    loaded again for the next attempt."""
    order: list = []

    async def _rollback():
        order.append("rollback")

    statements: list = []

    async def _execute(statement):
        order.append("reload")
        statements.append(statement)

    async def _sleep(seconds):
        order.append(("sleep", seconds))

    monkeypatch.setattr(db_retry.asyncio, "sleep", _sleep)
    db = SimpleNamespace(rollback=_rollback, execute=_execute)

    await db_retry.reload_user_after_deadlock(db, "u-1", "o-1")

    assert [step if isinstance(step, str) else step[0] for step in order] == [
        "rollback",
        "sleep",
        "reload",
    ]
    waited = order[1][1]
    assert 0 <= waited <= db_retry.DEADLOCK_RETRY_JITTER
    # The reload is scoped to the organization the request was made in
    # (pitfall #14), for every endpoint that shares this helper.
    where = statements[0].whereclause.compile(compile_kwargs={"literal_binds": True})
    assert str(where) == "users.id = 'u-1' AND users.organization_id = 'o-1'"
