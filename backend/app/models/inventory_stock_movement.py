"""
Inventory Stock Movements

The ledger of every change to a supply's on-hand count (owner decision
2026-12-16, INV2-12): what changed, by how much, from what to what, and by
whom. A supply's stock is counted in one of two places, its lots or, for one
that has none, the item's own ``quantity``; both are watched.

**A path that changes stock cannot forget to write here.** They are many --
adding, editing and deleting a lot, issues, returns, deliveries, equipment
check swaps, catalog imports -- and a future one would be another place to
forget. So a session hook compares each lot and item with what it held before
the flush and writes the difference in the same transaction. A Core
``UPDATE`` of either quantity column bypasses the hook; there is none in the
tree, and ``tests/test_stock_movement_ledger.py`` fails if one is added.

**Why and who come from the path.** It calls :func:`note_stock_change` on the
row just before changing it. A change nothing named is still recorded, with
the reason ``other`` and no actor.
"""

import enum
from datetime import datetime, timedelta, timezone
from typing import Any, List, NamedTuple, Optional

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    event,
    insert,
    select,
)
from sqlalchemy.dialects import mysql
from sqlalchemy.orm import Mapped, Session, mapped_column, relationship
from sqlalchemy.orm.attributes import instance_state

from app.core.database import Base
from app.core.utils import generate_uuid
from app.models.inventory import InventoryItem, InventoryLot, TrackingType
from app.models.user import User

DETAIL_MAX_LENGTH = 255

_NOTES = "_stock_change_notes"
_PLANNED = "stock_movements_planned"


class StockMovementReason(str, enum.Enum):
    """Why an on-hand count changed."""

    ITEM_ADDED = "item_added"
    LOT_ADDED = "lot_added"
    RECEIVED = "received"  # a delivery against a reorder request
    CORRECTED = "corrected"  # somebody typed a new count
    LOT_DELETED = "lot_deleted"
    # The item's own count became an opening lot when its first lot arrived:
    # one row out of the item, one into the lot, and no change in total.
    MOVED_TO_LOTS = "moved_to_lots"
    ISSUED = "issued"
    RETURNED = "returned"
    DEPLOYED = "deployed"  # put on an apparatus during an equipment check
    OTHER = "other"


class InventoryStockMovement(Base):
    """One change to one on-hand count.

    ``lot_id`` is NULL when the count is the item's own. It carries no foreign
    key, and ``lot_number`` is copied, so the trail of a deleted lot still
    names it. ``member_id`` is the member stock was issued to or came back
    from; ``actor_id`` is who made the change. Both are SET NULL, so deleting
    a member keeps the counts.
    """

    __tablename__ = "inventory_stock_movements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("inventory_items.id", ondelete="CASCADE"), nullable=False
    )
    lot_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    lot_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    reason: Mapped[str] = mapped_column(String(30), nullable=False)
    quantity_before: Mapped[int] = mapped_column(Integer, nullable=False)
    quantity_after: Mapped[int] = mapped_column(Integer, nullable=False)
    member_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    actor_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    detail: Mapped[Optional[str]] = mapped_column(
        String(DETAIL_MAX_LENGTH), nullable=True
    )
    # Microseconds: one issue can draw on several lots within a second, and
    # the trail has to read back in the order it happened.
    moved_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True).with_variant(mysql.DATETIME(fsp=6), "mysql", "mariadb"),
        nullable=False,
    )

    member: Mapped[Optional[User]] = relationship(User, foreign_keys=[member_id])
    actor: Mapped[Optional[User]] = relationship(User, foreign_keys=[actor_id])

    __table_args__ = (
        Index(
            "ix_inventory_stock_movements_org_item_moved",
            "organization_id",
            "item_id",
            "moved_at",
        ),
    )

    def __repr__(self) -> str:
        return (
            f"<InventoryStockMovement(item={self.item_id}, lot={self.lot_id}, "
            f"{self.quantity_before}->{self.quantity_after}, {self.reason})>"
        )


class _Note(NamedTuple):
    quantity: int
    reason: str
    actor_id: Optional[str]
    member_id: Optional[str]
    detail: Optional[str]


def note_stock_change(
    row: InventoryLot | InventoryItem,
    reason: StockMovementReason,
    *,
    actor_id: Any = None,
    member_id: Any = None,
    detail: Optional[str] = None,
) -> None:
    """Say why *row*'s count is about to change, and who is changing it.

    Called just before the change, or just after building a new row. Two
    changes to one row before a flush, each with its own note, are recorded as
    two movements.
    """
    # A row not yet in the database held nothing, whatever it was built with.
    held = (row.quantity or 0) if instance_state(row).persistent else 0
    notes: List[_Note] = row.__dict__.get(_NOTES) or []
    notes.append(
        _Note(
            quantity=held,
            reason=StockMovementReason(reason).value,
            actor_id=str(actor_id) if actor_id else None,
            member_id=str(member_id) if member_id else None,
            detail=(detail or "").strip()[:DETAIL_MAX_LENGTH] or None,
        )
    )
    setattr(row, _NOTES, notes)


def _held_before(session: Session, row: InventoryLot | InventoryItem) -> int:
    """The count the database holds for a row about to be written."""
    history = instance_state(row).attrs.quantity.history
    if history.deleted:
        return history.deleted[0] or 0
    if history.unchanged:
        return history.unchanged[0] or 0
    # Set without having been loaded, so the session never saw the old count.
    model = type(row)
    stored = session.connection().execute(
        select(model.quantity).where(model.id == row.id)
    )
    return stored.scalar() or 0


def _tracking_change(
    session: Session, item: InventoryItem, notes: List[_Note]
) -> Optional[tuple[InventoryItem, int, int, List[_Note]]]:
    """The stock an item gains or gives up by becoming a pool or ceasing to be.

    Only a pool's count can be issued from, so the count a tracked asset
    carries becomes stock the day it is made a pool, whether or not the number
    was edited. An item with lots is counted from those instead, and its own
    figure is one nothing reads. None when this flush changes no mode.
    """
    history = instance_state(item).attrs.tracking_type.history
    if not history.has_changes() or not history.deleted:
        return None
    was_pool = history.deleted[0] == TrackingType.POOL
    is_pool = item.tracking_type == TrackingType.POOL
    if was_pool == is_pool:
        return None
    has_lots = session.connection().execute(
        select(InventoryLot.id).where(InventoryLot.inventory_item_id == item.id)
    )
    if has_lots.first() is not None:
        return None
    before = _held_before(session, item) if was_pool else 0
    after = (item.quantity or 0) if is_pool else 0
    # One change, however many notes: each noted the raw count, not the stock.
    return item, before, after, [n._replace(quantity=before) for n in notes[-1:]]


@event.listens_for(Session, "before_flush")
def _plan_stock_movements(session: Session, flush_context: Any, instances: Any) -> None:
    """Work out each count's change while the old counts are still known."""
    planned: list[tuple[InventoryLot | InventoryItem, int, int, List[_Note]]] = []
    for row in [*session.new, *session.dirty, *session.deleted]:
        if not isinstance(row, (InventoryLot, InventoryItem)):
            continue
        notes = row.__dict__.pop(_NOTES, None) or []
        state = instance_state(row)
        if row in session.deleted:
            # An item is retired, never deleted; deleting one would take its
            # ledger with it.
            if isinstance(row, InventoryLot):
                planned.append((row, _held_before(session, row), 0, notes))
        elif not state.persistent:
            # A single tracked asset is registered, not stocked.
            if isinstance(row, InventoryLot) or (
                row.tracking_type == TrackingType.POOL
            ):
                planned.append((row, 0, row.quantity or 0, notes))
        elif isinstance(row, InventoryItem) and (
            changed := _tracking_change(session, row, notes)
        ):
            planned.append(changed)
        elif state.attrs.quantity.history.has_changes():
            planned.append((row, _held_before(session, row), row.quantity or 0, notes))
    if planned:
        session.info[_PLANNED] = planned


@event.listens_for(Session, "after_flush")
def _write_stock_movements(session: Session, flush_context: Any) -> None:
    """Write the planned movements, once a new item exists to point at."""
    planned = session.info.pop(_PLANNED, None)
    if not planned:
        return
    now = datetime.now(timezone.utc)
    values: List[dict[str, Any]] = []
    for row, before, after, notes in planned:
        is_lot = isinstance(row, InventoryLot)
        # Each note covers the change from its own count to the next one's;
        # anything before the first was made by a path that named nothing.
        steps = [_Note(before, StockMovementReason.OTHER.value, None, None, None)]
        steps += notes
        ends = [note.quantity for note in notes] + [after]
        for step, end in zip(steps, ends):
            if step.quantity == end:
                continue
            values.append(
                {
                    "id": generate_uuid(),
                    "organization_id": str(row.organization_id),
                    "item_id": str(row.inventory_item_id if is_lot else row.id),
                    "lot_id": str(row.id) if is_lot else None,
                    "lot_number": row.lot_number if is_lot else None,
                    "reason": step.reason,
                    "quantity_before": step.quantity,
                    "quantity_after": end,
                    "member_id": step.member_id,
                    "actor_id": step.actor_id,
                    "detail": step.detail,
                    "moved_at": now + timedelta(microseconds=len(values)),
                }
            )
    if values:
        session.connection().execute(insert(InventoryStockMovement), values)


@event.listens_for(Session, "after_soft_rollback")
def _forget_notes_on_rollback(session: Session, previous_transaction: Any) -> None:
    session.info.pop(_PLANNED, None)
    for row in session.identity_map.values():
        if isinstance(row, (InventoryLot, InventoryItem)):
            row.__dict__.pop(_NOTES, None)
