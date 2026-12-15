"""Work held in ``session.info`` until the transaction that staged it commits.

SQLAlchemy fires the Session ``after_commit`` event when a savepoint is
released (a ``begin_nested()`` block that exits normally) as well as when the
outermost transaction commits. A release commits nothing: the outer
transaction can still roll back, and no other session can see the savepoint's
rows yet. Audit writes go through a savepoint, so nearly every request
releases one.

So each staged item is kept with the transaction it was staged in, the
innermost savepoint if there is one:

* a savepoint's release hands its items to its parent;
* a rollback (``after_soft_rollback``) drops what the rolled-back transaction
  staged, and an outermost rollback drops everything;
* the outermost commit returns only the items that reached it. One still tied
  to a savepoint was staged in a savepoint that ended without being released:
  a failed flush inside ``async with db.begin_nested()`` rolls it back through
  the flush's own subtransaction, which is what the rollback listener sees,
  and the context manager then closes the savepoint rather than rolling it
  back.

``app.api.dependencies._stage_grace_notice`` follows the same rule with its
own copy, written before this module existed.
"""

from typing import Any, Hashable, Optional

from sqlalchemy.orm import Session, SessionTransaction

# The owner of an item a Connection-bound session has committed (see
# ``keep_committed``): no transaction, and every later commit returns it.
COMMITTED = None

_Held = list[tuple[Optional[SessionTransaction], Any]]


def _deduplicated(held: _Held) -> _Held:
    # Transactions compare by identity; ``id`` is stable while ``held`` keeps
    # them alive.
    seen: set[tuple[int, Any]] = set()
    kept: _Held = []
    for tx, item in held:
        if (id(tx), item) not in seen:
            seen.add((id(tx), item))
            kept.append((tx, item))
    return kept


def stage(session: Session, key: str, item: Hashable) -> None:
    """Hold ``item`` under ``key`` until the current transaction commits.

    Repeating the item just staged for the same transaction adds nothing, so
    a caller can stage on every write (the audit sealer does) without the
    list growing with them; other repeats are folded at release and commit.
    """
    staged_in = session.get_nested_transaction() or session.get_transaction()
    held: _Held = session.info.setdefault(key, [])
    if not any(tx is staged_in and kept == item for tx, kept in held[-1:]):
        held.append((staged_in, item))


def committed(session: Session, key: str) -> Optional[list[Any]]:
    """From an ``after_commit`` listener: what this commit committed.

    ``None`` for a savepoint's release, which commits nothing; what it staged
    is now its parent's. Otherwise the items are removed from the session and
    those that reached the committing transaction are returned, in the order
    they were staged and without repeats.
    """
    held: Optional[_Held] = session.info.get(key)
    if not held:
        return []
    # During a release the savepoint is still the innermost transaction.
    released = session.get_nested_transaction()
    if released is not None:
        session.info[key] = _deduplicated(
            [(released.parent if tx is released else tx, item) for tx, item in held]
        )
        return None
    del session.info[key]
    committing = session.get_transaction()
    result: list[Any] = []
    seen: set[Any] = set()
    for tx, item in held:
        if (tx is committing or tx is COMMITTED) and item not in seen:
            seen.add(item)
            result.append(item)
    return result


def keep_committed(session: Session, key: str, items: list[Any]) -> None:
    """Put back what a commit returned, as committed.

    For a session bound to a Connection someone else began a transaction on
    (the test fixture, a migration), whose "commit" only releases a savepoint
    at the connection: the work cannot run yet, and an outermost rollback of
    the session still drops it.
    """
    if items:
        session.info.setdefault(key, []).extend((COMMITTED, item) for item in items)


def forget(session: Session, key: str, previous_transaction: Any) -> None:
    """From an ``after_soft_rollback`` listener: drop what the rolled-back
    transaction staged, or everything if it was the outermost."""
    held: Optional[_Held] = session.info.get(key)
    if not held:
        return
    if previous_transaction.parent is None and not previous_transaction.nested:
        del session.info[key]
        return
    session.info[key] = [
        (tx, item) for tx, item in held if tx is not previous_transaction
    ]
