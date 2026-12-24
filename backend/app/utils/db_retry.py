"""
Database operation retry helper for transient connection failures.

Provides a decorator and context manager that transparently retry
database operations when the MySQL server is momentarily unreachable
(e.g. container restart, brief network partition).  Only operational
errors (connection refused, timeout) trigger retries — application-level
exceptions propagate immediately.
"""

import asyncio
import functools
import random
from typing import Awaitable, Callable, TypeVar

from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.user import User

T = TypeVar("T")

# pymysql error codes that indicate a transient connection issue
_TRANSIENT_PYMYSQL_CODES = {
    2003,  # Can't connect to MySQL server
    2006,  # MySQL server has gone away
    2013,  # Lost connection during query
}


def is_transient_db_error(exc: BaseException) -> bool:
    """Return True if *exc* looks like a temporary database connectivity failure."""
    if isinstance(exc, OperationalError):
        # SQLAlchemy wraps pymysql errors; inspect the inner args
        if exc.orig and hasattr(exc.orig, "args") and exc.orig.args:
            code = exc.orig.args[0]
            if isinstance(code, int) and code in _TRANSIENT_PYMYSQL_CODES:
                return True
        # Fallback: match on the string representation
        msg = str(exc).lower()
        return "can't connect" in msg or "server has gone away" in msg

    if isinstance(exc, DBAPIError) and exc.connection_invalidated:
        return True

    if isinstance(exc, (ConnectionError, TimeoutError, OSError)):
        return True

    return False


_DEADLOCK_PYMYSQL_CODE = 1213


def is_deadlock_error(exc: BaseException) -> bool:
    """Return True if *exc* is InnoDB's deadlock (1213), whose victim's whole
    transaction has been rolled back and may be run again."""
    if isinstance(exc, OperationalError) and exc.orig is not None:
        args: tuple[object, ...] = tuple(getattr(exc.orig, "args", ()))
        return bool(args) and args[0] == _DEADLOCK_PYMYSQL_CODE
    return False


# Attempts in all before a deadlock is raised. Two were not enough: rows with
# no children yet share one index gap, and with eight first-primary photo
# filings at once a retry started straight away often met the same cycle.
DEADLOCK_ATTEMPTS = 3
# The most a retry waits, in seconds, after its rollback has released its
# locks, so the requests that deadlocked together do not start again together.
# It has to be several times as long as one attempt's transaction: at 0.05 the
# retries still overlapped on a busy server, and with eight primary photos
# chosen at once about one round in thirteen lost a request on all three
# attempts.
DEADLOCK_RETRY_JITTER = 0.25


async def reload_user_after_deadlock(
    db: AsyncSession, user_id: str, organization_id: str
) -> None:
    """Make a request's session usable for another attempt after a deadlock.

    InnoDB has rolled the whole transaction back, and the rollback expired
    every object the session holds, the signed-in user among them; reading
    an expired attribute would load it lazily, which an async session cannot
    do. The user is loaded again in place, with the positions its rights
    come from, as get_current_user loaded it. Whatever get_current_user
    flushed earlier in the transaction (the session's last activity, a
    notice stamp) is lost with the rollback, as it is from any request that
    fails. The caller re-runs everything it did in the transaction, so a
    retried request must have no side effect outside it (pitfall #36).
    """
    await db.rollback()
    await asyncio.sleep(random.uniform(0, DEADLOCK_RETRY_JITTER))
    await db.execute(
        select(User)
        .where(User.id == user_id, User.organization_id == organization_id)
        .options(selectinload(User.roles))
        .execution_options(populate_existing=True)
    )


async def with_db_retry(
    coro_fn: Callable[..., Awaitable[T]],
    *args,
    max_retries: int = 2,
    base_delay: float = 0.5,
    operation_name: str = "",
    **kwargs,
) -> T:
    """
    Call *coro_fn(*args, **kwargs)* with automatic retry on transient DB errors.

    For reads only. A ``2013 Lost connection during query`` can arrive after the
    server has already committed the statement, so retrying a function that
    writes can apply the write twice. Nothing in the application wraps a write
    in this today; keep it that way unless the write is made idempotent first
    (CLAUDE.md pitfall #36).

    Parameters
    ----------
    coro_fn:
        An async callable to invoke.
    max_retries:
        Number of retries after the first failure (total attempts = max_retries + 1).
    base_delay:
        Initial delay in seconds; doubled on each retry.
    operation_name:
        Human-readable label for log messages.
    """
    last_exc: BaseException | None = None
    delay = base_delay
    label = operation_name or getattr(coro_fn, "__qualname__", None) or repr(coro_fn)

    for attempt in range(1, max_retries + 2):  # +2 because range is exclusive
        try:
            return await coro_fn(*args, **kwargs)
        except Exception as exc:
            if not is_transient_db_error(exc) or attempt == max_retries + 1:
                raise
            last_exc = exc
            logger.warning(
                f"{label}: transient DB error on attempt {attempt}/{max_retries + 1}, "
                f"retrying in {delay:.1f}s — {exc}"
            )
            await asyncio.sleep(delay)
            delay = min(delay * 2, 5.0)  # cap at 5s

    # Should not reach here, but satisfy the type checker
    raise last_exc or RuntimeError("Retry exhausted")  # pragma: no cover


def retry_on_db_error(
    max_retries: int = 2,
    base_delay: float = 0.5,
    operation_name: str = "",
):
    """
    Decorator version of :func:`with_db_retry` for async methods.

    Usage::

        @retry_on_db_error(max_retries=2, operation_name="get_user_from_token")
        async def get_user_from_token(self, token: str):
            ...
    """

    def decorator(fn):
        @functools.wraps(fn)
        async def wrapper(*args, **kwargs):
            return await with_db_retry(
                fn,
                *args,
                max_retries=max_retries,
                base_delay=base_delay,
                operation_name=operation_name or fn.__qualname__,
                **kwargs,
            )

        return wrapper

    return decorator
