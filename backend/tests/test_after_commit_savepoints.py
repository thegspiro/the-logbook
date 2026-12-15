"""After-commit work runs once the outermost transaction commits, and only then.

SQLAlchemy fires the Session ``after_commit`` event for a savepoint's release
too (a ``begin_nested()`` block exiting normally), while the outer transaction
is still open and may yet roll back. Two listeners read it as "the transaction
committed":

* the directory-account departure hook ran its staged suspensions, renames and
  hard-delete suspensions on another session when a savepoint was released.
  That session could not see the change yet, and if the outer transaction then
  rolled back, a deleted member's Google account had been suspended for a
  deletion that never happened;
* the audit sealer was asked to seal when a savepoint was released, on a
  session that could not see the new rows yet, and the real commit then found
  no request, leaving the rows unsealed until the periodic task.

The reverse also held: work staged inside a savepoint that was rolled back
(or closed by a failed flush) still ran after the outer commit.

REAL, independently committing sessions: the ``db_session`` fixture never
commits, and both listeners deliberately skip a Connection-bound session.
Everything created is removed explicitly.
"""

import asyncio
import uuid
from collections.abc import Awaitable, Callable
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import audit as audit_module
from app.core.audit import audit_logger
from app.core.database import database_manager
from app.models import directory_account_departure as departure_hook
from app.models.directory_account import (
    DirectoryAccountProvision,
    DirectoryAccountStatus,
)
from app.models.notification import NotificationLog
from app.models.user import Organization, User, UserStatus
from app.services.directory_account_service import DirectoryAccountService
from tests.audit_cleanup import discard_committed_audit_rows

pytestmark = pytest.mark.integration

Step = Callable[[AsyncSession], Awaitable[None]]


async def _refuse_a_flush(db: AsyncSession, org_id: str) -> None:
    """Flush a row whose foreign key is refused, so the flush fails."""
    db.add(
        NotificationLog(
            organization_id=org_id,
            recipient_id=str(uuid.uuid4()),
            channel="in_app",
            subject="No such member",
            message="The foreign key refuses this row.",
            delivered=True,
        )
    )
    await db.flush()


# ---------------------------------------------------------------------------
# Directory-account departure hook
# ---------------------------------------------------------------------------


async def _make_member(count: int = 1) -> dict[str, Any]:
    """An organization with ``count`` members, each with a directory account
    The Logbook created. ``user_id`` is the first of ``user_ids``."""
    setup = database_manager.session_factory()
    try:
        org = Organization(
            id=str(uuid.uuid4()),
            name="Savepoint VFD",
            slug=f"savepoint-{uuid.uuid4().hex[:8]}",
        )
        setup.add(org)
        await setup.flush()
        user_ids: list[str] = []
        for _ in range(count):
            name = f"u-{uuid.uuid4().hex[:8]}"
            user = User(
                organization_id=org.id,
                username=name,
                email=f"{name}@example.com",
                first_name="Pat",
                last_name="Engine",
                status=UserStatus.ACTIVE,
            )
            setup.add(user)
            await setup.flush()
            setup.add(
                DirectoryAccountProvision(
                    organization_id=org.id,
                    user_id=user.id,
                    primary_email=f"{name}@firedept.example",
                    status=DirectoryAccountStatus.CREATED.value,
                    external_user_id=f"g-{uuid.uuid4().hex[:12]}",
                )
            )
            user_ids.append(str(user.id))
        await setup.commit()
        return {"org_id": str(org.id), "user_id": user_ids[0], "user_ids": user_ids}
    finally:
        await setup.close()


async def _remove(ids: dict[str, Any]) -> None:
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM notification_logs WHERE organization_id = :org",
            "DELETE FROM directory_account_provisions WHERE organization_id = :org",
            "DELETE FROM users WHERE organization_id = :org",
            "DELETE FROM organizations WHERE id = :org",
        ):
            await cleanup.execute(text(statement), {"org": ids["org_id"]})
        await cleanup.commit()
    finally:
        await cleanup.close()


@pytest.fixture
async def member(_initialize_database):
    """A member with a directory account The Logbook created."""
    ids = await _make_member()
    try:
        yield ids
    finally:
        await _settle_directory()
        await _remove(ids)


@pytest.fixture
def directory_calls():
    """Every call the after-commit task makes, without a directory."""
    with (
        patch.object(
            DirectoryAccountService, "reconcile_suspension", AsyncMock()
        ) as reconcile,
        patch.object(
            DirectoryAccountService, "suspend_detached", AsyncMock(return_value=True)
        ) as detached,
        patch.object(DirectoryAccountService, "sync_name", AsyncMock()) as rename,
    ):
        yield {"drop": reconcile, "delete": detached, "rename": rename}


async def _settle_directory() -> None:
    """Wait for the after-commit tasks the hook scheduled."""
    pending = departure_hook._tasks
    while pending:
        await asyncio.wait_for(asyncio.gather(*list(pending)), timeout=10)
        # A finished task leaves the set from a done-callback, which runs only
        # once the loop gets a turn.
        await asyncio.sleep(0)


def _change(kind: str, user_id: str, flush: bool = True) -> Step:
    """The change to the member that stages ``kind``'s after-commit call."""

    async def _apply(db: AsyncSession) -> None:
        user = (await db.execute(select(User).where(User.id == user_id))).scalar_one()
        if kind == "drop":
            user.status = UserStatus.DROPPED_VOLUNTARY
        elif kind == "rename":
            user.first_name = "Patricia"
        else:
            await db.delete(user)
        if flush:
            await db.flush()

    return _apply


async def _calls(mocks: dict[str, AsyncMock], kind: str) -> int:
    await _settle_directory()
    return mocks[kind].await_count


KINDS = ["drop", "delete", "rename"]


@pytest.mark.parametrize("kind", KINDS)
async def test_a_released_savepoint_runs_nothing_until_the_outer_commit(
    member, directory_calls, kind
):
    db = database_manager.session_factory()
    try:
        async with db.begin_nested():
            await _change(kind, member["user_id"])(db)
        assert await _calls(directory_calls, kind) == 0
        await db.commit()
    finally:
        await db.close()
    assert await _calls(directory_calls, kind) == 1


@pytest.mark.parametrize("kind", KINDS)
async def test_a_released_savepoint_the_outer_transaction_rolls_back_runs_nothing(
    member, directory_calls, kind
):
    db = database_manager.session_factory()
    try:
        async with db.begin_nested():
            await _change(kind, member["user_id"])(db)
        await db.rollback()
    finally:
        await db.close()
    assert await _calls(directory_calls, kind) == 0


@pytest.mark.parametrize("kind", KINDS)
async def test_a_rolled_back_savepoint_runs_nothing_at_the_outer_commit(
    member, directory_calls, kind
):
    db = database_manager.session_factory()
    try:
        savepoint = await db.begin_nested()
        await _change(kind, member["user_id"])(db)
        await savepoint.rollback()
        await db.commit()
    finally:
        await db.close()
    assert await _calls(directory_calls, kind) == 0


async def _change_in_a_savepoint_a_failed_flush_closes(
    db: AsyncSession, kind: str, member: dict[str, str]
) -> None:
    """Make the change in a savepoint, in the same flush as a row the foreign
    key refuses: that flush's ``before_flush`` stages the work, then fails."""
    async with db.begin_nested():
        await _change(kind, member["user_id"], flush=False)(db)
        await _refuse_a_flush(db, member["org_id"])


@pytest.mark.parametrize("kind", KINDS)
async def test_a_savepoint_a_failed_flush_closed_runs_nothing_at_the_outer_commit(
    member, directory_calls, kind
):
    """The failed flush ends its own subtransaction, not the savepoint, so the
    rollback listener never sees the savepoint the work was staged in."""
    db = database_manager.session_factory()
    try:
        with pytest.raises(IntegrityError):
            await _change_in_a_savepoint_a_failed_flush_closes(db, kind, member)
        await db.commit()
    finally:
        await db.close()

    check = database_manager.session_factory()
    try:
        stored = (
            await check.execute(select(User).where(User.id == member["user_id"]))
        ).scalar_one()
        assert stored.status == UserStatus.ACTIVE
        assert stored.first_name == "Pat"
    finally:
        await check.close()
    assert await _calls(directory_calls, kind) == 0


@pytest.mark.parametrize("kind", KINDS)
async def test_a_plain_commit_runs_the_work_once(member, directory_calls, kind):
    db = database_manager.session_factory()
    try:
        await _change(kind, member["user_id"])(db)
        await db.commit()
    finally:
        await db.close()
    assert await _calls(directory_calls, kind) == 1


@pytest.mark.parametrize("kind", KINDS)
async def test_a_plain_rollback_runs_nothing(member, directory_calls, kind):
    db = database_manager.session_factory()
    try:
        await _change(kind, member["user_id"])(db)
        await db.rollback()
    finally:
        await db.close()
    assert await _calls(directory_calls, kind) == 0


async def test_the_staged_member_is_the_one_reconciled(member, directory_calls):
    db = database_manager.session_factory()
    try:
        async with db.begin_nested():
            await _change("drop", member["user_id"])(db)
        await db.commit()
    finally:
        await db.close()
    await _settle_directory()
    directory_calls["drop"].assert_awaited_once_with(
        member["user_id"], member["org_id"]
    )


# ---------------------------------------------------------------------------
# The same work staged more than once
# ---------------------------------------------------------------------------


@pytest.fixture
async def two_members(_initialize_database):
    """Two members of one department, each with a directory account."""
    ids = await _make_member(count=2)
    try:
        yield ids
    finally:
        await _settle_directory()
        await _remove(ids)


async def _user(db: AsyncSession, user_id: str) -> User:
    return (await db.execute(select(User).where(User.id == user_id))).scalar_one()


def _members_called(mock: AsyncMock) -> list[tuple[Any, ...]]:
    return sorted(call.args for call in mock.await_args_list)


async def test_a_member_renamed_more_than_once_is_renamed_once(
    two_members, directory_calls
):
    """The member is renamed twice at the root with the other member's rename
    in between, and again inside a released savepoint."""
    first, second = two_members["user_ids"]
    org = two_members["org_id"]
    db = database_manager.session_factory()
    try:
        a, b = await _user(db, first), await _user(db, second)
        a.first_name = "Patricia"
        await db.flush()
        b.first_name = "Robin"
        await db.flush()
        a.first_name = "Patty"
        await db.flush()
        async with db.begin_nested():
            a.first_name = "Trish"
            b.first_name = "Rob"
            await db.flush()
        await db.commit()
    finally:
        await db.close()
    await _settle_directory()
    assert _members_called(directory_calls["rename"]) == sorted(
        [(first, org), (second, org)]
    )


@pytest.mark.parametrize("last_drop_in_a_savepoint", [False, True])
async def test_a_member_dropped_reinstated_and_dropped_is_reconciled_once(
    two_members, directory_calls, last_drop_in_a_savepoint
):
    """Every crossing stages the member again, with the other member's drop in
    between. With no savepoint the repeats reach the commit as they are; with
    one, its release folds them first."""
    first, second = two_members["user_ids"]
    org = two_members["org_id"]
    db = database_manager.session_factory()
    try:
        a, b = await _user(db, first), await _user(db, second)
        a.status = UserStatus.DROPPED_VOLUNTARY
        await db.flush()
        b.status = UserStatus.DROPPED_VOLUNTARY
        await db.flush()
        a.status = UserStatus.ACTIVE
        await db.flush()
        if last_drop_in_a_savepoint:
            async with db.begin_nested():
                a.status = UserStatus.DROPPED_VOLUNTARY
                await db.flush()
        else:
            a.status = UserStatus.DROPPED_VOLUNTARY
            await db.flush()
        await db.commit()
    finally:
        await db.close()
    await _settle_directory()
    assert _members_called(directory_calls["drop"]) == sorted(
        [(first, org), (second, org)]
    )


async def test_two_hard_deletes_suspend_two_accounts(two_members, directory_calls):
    """Folding repeats must not fold two different accounts into one."""
    first, second = two_members["user_ids"]
    db = database_manager.session_factory()
    try:
        await db.delete(await _user(db, first))
        await db.flush()
        async with db.begin_nested():
            await db.delete(await _user(db, second))
            await db.flush()
        await db.commit()
    finally:
        await db.close()
    assert await _calls(directory_calls, "delete") == 2
    accounts = {call.args[2] for call in directory_calls["delete"].await_args_list}
    assert len(accounts) == 2


async def test_run_staged_now_runs_each_member_once(
    two_members, directory_calls, db_session
):
    """The test fixture's commits only release a savepoint, so what they
    commit is kept for ``run_staged_now``. A member renamed again after such a
    commit is held twice, once committed and once in the open transaction."""
    from app.models.directory_account_departure import run_staged_now

    first, second = two_members["user_ids"]
    org = two_members["org_id"]
    a, b = await _user(db_session, first), await _user(db_session, second)
    a.first_name = "Patricia"
    await db_session.commit()
    a.first_name = "Patty"
    b.first_name = "Robin"
    await db_session.flush()

    await run_staged_now(db_session)
    assert _members_called(directory_calls["rename"]) == sorted(
        [(first, org), (second, org)]
    )


# ---------------------------------------------------------------------------
# Audit sealer
# ---------------------------------------------------------------------------


@pytest.fixture
async def audit_tag(_initialize_database):
    """A tag for the audit rows a test writes, removed afterwards."""
    tag = uuid.uuid4().hex[:12]
    try:
        yield tag
    finally:
        await _settle_sealer()
        await discard_committed_audit_rows(
            "event_type LIKE :pattern", {"pattern": f"savepoint_seal_{tag}%"}
        )


@pytest.fixture
def sealer():
    """Every seal the after-commit hook asks for, without sealing."""
    with patch.object(audit_module, "seal_audit_chain", AsyncMock()) as seal:
        yield seal


async def _settle_sealer() -> None:
    task = audit_module._seal_task
    if task is not None and not task.done():
        await asyncio.wait_for(task, timeout=10)


async def _seals(sealer: AsyncMock) -> int:
    await _settle_sealer()
    return sealer.await_count


async def _audit(db: AsyncSession, tag: str) -> None:
    row = await audit_logger.create_log_entry(
        db,
        event_type=f"savepoint_seal_{tag}",
        event_category="security",
        severity="info",
        event_data={"tag": tag},
    )
    assert row is not None


async def test_a_later_savepoint_release_does_not_take_the_seal_request(
    audit_tag, sealer
):
    """The most common shape: an audit row, then any savepoint later in the
    same transaction (another service's, or anything nested)."""
    db = database_manager.session_factory()
    try:
        await _audit(db, audit_tag)
        async with db.begin_nested():
            await db.execute(text("SELECT 1"))
        assert await _seals(sealer) == 0
        await db.commit()
    finally:
        await db.close()
    assert await _seals(sealer) == 1


async def test_an_audit_row_in_a_released_savepoint_is_sealed_after_the_commit(
    audit_tag, sealer
):
    db = database_manager.session_factory()
    try:
        async with db.begin_nested():
            await _audit(db, audit_tag)
        assert await _seals(sealer) == 0
        await db.commit()
    finally:
        await db.close()
    assert await _seals(sealer) == 1


async def test_a_released_savepoint_the_outer_transaction_rolls_back_seals_nothing(
    audit_tag, sealer
):
    db = database_manager.session_factory()
    try:
        async with db.begin_nested():
            await _audit(db, audit_tag)
        await db.rollback()
    finally:
        await db.close()
    assert await _seals(sealer) == 0


async def test_an_audit_row_in_a_rolled_back_savepoint_asks_for_no_seal(
    audit_tag, sealer
):
    db = database_manager.session_factory()
    try:
        savepoint = await db.begin_nested()
        await _audit(db, audit_tag)
        await savepoint.rollback()
        await db.commit()
    finally:
        await db.close()
    assert await _seals(sealer) == 0


async def test_an_audit_row_before_a_rolled_back_savepoint_is_still_sealed(
    audit_tag, sealer
):
    """A savepoint rolled back after the audit write leaves the row to be
    committed, so the request it made stands."""
    db = database_manager.session_factory()
    try:
        await _audit(db, audit_tag)
        savepoint = await db.begin_nested()
        await db.execute(text("SELECT 1"))
        await savepoint.rollback()
        await db.commit()
    finally:
        await db.close()
    assert await _seals(sealer) == 1


async def _audit_in_a_savepoint_a_failed_flush_closes(
    db: AsyncSession, tag: str, member: dict[str, str]
) -> None:
    async with db.begin_nested():
        await _audit(db, tag)
        await _refuse_a_flush(db, member["org_id"])


async def test_an_audit_row_in_a_savepoint_a_failed_flush_closed_asks_for_no_seal(
    audit_tag, sealer, member
):
    db = database_manager.session_factory()
    try:
        with pytest.raises(IntegrityError):
            await _audit_in_a_savepoint_a_failed_flush_closes(db, audit_tag, member)
        await db.commit()
    finally:
        await db.close()
    assert await _seals(sealer) == 0


async def test_a_plain_commit_asks_for_one_seal(audit_tag, sealer):
    db = database_manager.session_factory()
    try:
        await _audit(db, audit_tag)
        await db.commit()
    finally:
        await db.close()
    assert await _seals(sealer) == 1


async def test_a_plain_rollback_asks_for_no_seal(audit_tag, sealer):
    db = database_manager.session_factory()
    try:
        await _audit(db, audit_tag)
        await db.rollback()
    finally:
        await db.close()
    assert await _seals(sealer) == 0


async def test_repeated_seal_requests_hold_one_entry(audit_tag, sealer):
    """Every audit write asks for a seal. A transaction writing many rows, at
    the root and in released savepoints, holds one request, not one per row:
    each savepoint's release folds its request into its parent's."""
    db = database_manager.session_factory()
    try:
        for _ in range(3):
            await _audit(db, audit_tag)
        assert len(db.info[audit_module._SEAL_REQUESTED]) == 1
        for _ in range(2):
            async with db.begin_nested():
                await _audit(db, audit_tag)
                await _audit(db, audit_tag)
        assert len(db.info[audit_module._SEAL_REQUESTED]) == 1
        await db.commit()
    finally:
        await db.close()
    assert await _seals(sealer) == 1
