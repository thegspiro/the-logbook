"""
Truck Stock Service

What each truck carries at each position of a checklist several trucks share
(EC2-49; see ``CheckItemTruckStock``).

A checklist written for one apparatus keeps its counts, lots, dates and
restock reports on its own items. For a shared one they are kept per truck, and
``TruckPosition`` presents one truck's as if they were the item's, so every
rule about a position (how many are aboard, whether it is short, which lot
goes first) is written once in ``EquipmentCheckService`` and holds for both.
"""

from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple, Union

from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.core.utils import generate_uuid
from app.models.apparatus import (
    CheckItemDeployedLot,
    CheckItemTruckStock,
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.training import Shift, ShiftTemplateEquipmentCheck
from app.services.equipment_readiness_service import EquipmentReadinessService
from app.services.published_checklists import Line, PublishedLine

_STOCK_FIELDS = frozenset(
    {
        "quantity_on_truck",
        "restock_needed",
        "restock_reported_at",
        "restock_reported_by",
        "restock_note",
        "deployed_lots",
    }
)
_COUNT_FIELDS = (
    "quantity_on_truck",
    "restock_needed",
    "restock_reported_at",
    "restock_reported_by",
    "restock_note",
)
# The checklist's own value stands until this truck records one, or a lot.
_STOCK_OR_ITEM_FIELDS = frozenset({"lot_number", "expiration_date"})


class TruckPosition:
    """One position of a shared checklist, as one truck carries it.

    Reads and writes the truck's own figures on ``CheckItemTruckStock`` and
    everything that defines the position on its ``CheckTemplateItem``.
    """

    __slots__ = ("item", "stock", "apparatus_id", "apparatus_name")

    def __init__(
        self,
        item: Line,
        stock: CheckItemTruckStock,
        apparatus_id: str,
        apparatus_name: Optional[str] = None,
    ):
        object.__setattr__(self, "item", item)
        object.__setattr__(self, "stock", stock)
        object.__setattr__(self, "apparatus_id", apparatus_id)
        object.__setattr__(self, "apparatus_name", apparatus_name)

    def __getattr__(self, name: str) -> Any:
        if name in _STOCK_FIELDS:
            return getattr(self.stock, name)
        if name in _STOCK_OR_ITEM_FIELDS:
            own = getattr(self.stock, name)
            if own is not None or self.stock.lots_recorded:
                return own
            return getattr(self.item, name)
        if name == "has_expiration":
            return bool(
                self.item.has_expiration
                or self.stock.expiration_date
                or any(lot.expiration_date for lot in self.stock.deployed_lots)
            )
        return getattr(self.item, name)

    def __setattr__(self, name: str, value: Any) -> None:
        if name in _STOCK_FIELDS or name in _STOCK_OR_ITEM_FIELDS:
            setattr(self.stock, name, value)
        elif name == "has_expiration":
            # Follows from the truck's own date; the checklist's flag also
            # governs the other trucks and is the officer's to set.
            return
        else:
            setattr(self.item, name, value)


Position = Union[CheckTemplateItem, PublishedLine, TruckPosition]
# (checklist item id, apparatus id), the apparatus only on a shared checklist.
PositionKey = Tuple[str, Optional[str]]


def _holds_figures(stock: CheckItemTruckStock) -> bool:
    """Whether a crew has recorded anything in this row."""
    return bool(
        stock.quantity_on_truck is not None
        or stock.lot_number
        or stock.expiration_date
        or stock.restock_needed
        or stock.lots_recorded
        or stock.deployed_lots
    )


class TruckStockService:
    """Finds and creates each truck's stock rows for shared checklists."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def for_update(
        self,
        organization_id: str,
        items: Iterable[CheckTemplateItem],
        apparatus_id: str,
        apparatus_name: Optional[str] = None,
    ) -> Dict[str, TruckPosition]:
        """One truck's positions, locked, creating the rows it lacks.

        The insert settles two first counts arriving together, which would
        otherwise both find no row; the locking read then sees what the other
        committed rather than this transaction's older snapshot (pitfall #27).
        Sorted, so two requests over the same items lock them in one order.
        """
        by_id = {str(i.id): i for i in items}
        if not by_id:
            return {}
        statement = mysql_insert(CheckItemTruckStock).values(
            [
                {
                    "id": generate_uuid(),
                    "organization_id": organization_id,
                    "template_item_id": item_id,
                    "apparatus_id": apparatus_id,
                    "restock_needed": False,
                }
                for item_id in sorted(by_id)
            ]
        )
        await self.db.execute(
            statement.on_duplicate_key_update(id=CheckItemTruckStock.id)
        )
        rows = await self.db.scalars(
            select(CheckItemTruckStock)
            .where(
                CheckItemTruckStock.organization_id == organization_id,
                CheckItemTruckStock.apparatus_id == apparatus_id,
                CheckItemTruckStock.template_item_id.in_(by_id),
            )
            .order_by(CheckItemTruckStock.template_item_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        stocks = rows.all()
        lots = await self.db.scalars(
            select(CheckItemDeployedLot)
            .where(CheckItemDeployedLot.truck_stock_id.in_([s.id for s in stocks]))
            .order_by(CheckItemDeployedLot.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        aboard: Dict[str, List[CheckItemDeployedLot]] = {}
        for lot in lots.all():
            aboard.setdefault(str(lot.truck_stock_id), []).append(lot)
        for stock in stocks:
            set_committed_value(stock, "deployed_lots", aboard.get(str(stock.id), []))
        return {
            str(row.template_item_id): TruckPosition(
                by_id[str(row.template_item_id)], row, apparatus_id, apparatus_name
            )
            for row in stocks
        }

    def off_apparatus(
        self, organization_id: str, items: Iterable[CheckTemplateItem]
    ) -> Dict[str, TruckPosition]:
        """Positions for a check of a shared checklist that names no truck.

        Judged like any other, but what it finds is not saved: it would land
        on the checklist's own items, whose dates stand for every truck that
        has recorded none.
        """
        return {
            str(item.id): TruckPosition(
                item,
                CheckItemTruckStock(
                    organization_id=organization_id,
                    template_item_id=str(item.id),
                    restock_needed=False,
                    deployed_lots=[],
                ),
                "",
                "Not on an apparatus",
            )
            for item in items
        }

    async def move_with_checklist(
        self,
        organization_id: str,
        template_id: str,
        *,
        shared: bool,
        apparatus_id: str,
    ) -> None:
        """Carry one truck's stock across a change in who a checklist covers.

        ``shared`` says it is about to be shared, having been this truck's
        alone, and its figures move off the items onto the truck's own rows;
        otherwise it is about to be this truck's alone and they move back.
        Units aboard were already taken off the shelf, so figures left where
        the checklist no longer reads them would be stock nobody can find.
        Other trucks' rows stay, and are read again if it is shared again.
        """
        # Re-read: a template fetched to be shown has its items overlaid with
        # one truck's figures (``EquipmentCheckService._show_one_truck``).
        items = (
            await self.db.scalars(
                select(CheckTemplateItem)
                .join(
                    CheckTemplateCompartment,
                    CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
                )
                .where(CheckTemplateCompartment.template_id == template_id)
                .order_by(CheckTemplateItem.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
        if shared:
            stocks = {
                key: position.stock
                for key, position in (
                    await self.for_update(organization_id, items, apparatus_id)
                ).items()
            }
        else:
            rows = await self.db.scalars(
                select(CheckItemTruckStock)
                .where(
                    CheckItemTruckStock.organization_id == organization_id,
                    CheckItemTruckStock.apparatus_id == apparatus_id,
                    CheckItemTruckStock.template_item_id.in_([i.id for i in items]),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            stocks = {str(row.template_item_id): row for row in rows.all()}

        for item in items:
            stock = stocks.get(str(item.id))
            if stock is None:
                continue
            source, target = (item, stock) if shared else (stock, item)
            # Asked before its lots leave it: on the shared checklist a dated
            # lot made this truck's position track expiry, whatever the
            # checklist's own flag said.
            tracks_expiry = TruckPosition(item, stock, apparatus_id).has_expiration
            for name in _COUNT_FIELDS:
                setattr(target, name, getattr(source, name))
            for name in _STOCK_OR_ITEM_FIELDS:
                own = getattr(source, name)
                if shared or own is not None or stock.lots_recorded:
                    setattr(target, name, own)
            # Core, not the relationships: each side deletes a lot taken out
            # of its collection. The target's old lots are out of date; what
            # it holds is the count being moved in.
            of_item = CheckItemDeployedLot.template_item_id == item.id
            on_truck = CheckItemDeployedLot.truck_stock_id == stock.id
            on_item = CheckItemDeployedLot.truck_stock_id.is_(None)
            held, moving = (on_truck, on_item) if shared else (on_item, on_truck)
            await self.db.execute(
                delete(CheckItemDeployedLot)
                .where(of_item, held)
                .execution_options(synchronize_session=False)
            )
            await self.db.execute(
                update(CheckItemDeployedLot)
                .where(of_item, moving)
                .values(truck_stock_id=stock.id if shared else None)
                .execution_options(synchronize_session=False)
            )
            if shared:
                for name in (*_COUNT_FIELDS, *_STOCK_OR_ITEM_FIELDS):
                    setattr(item, name, False if name == "restock_needed" else None)
            elif tracks_expiry:
                item.has_expiration = True
        await self.db.flush()
        if not shared:
            await self.db.execute(
                delete(CheckItemTruckStock)
                .where(CheckItemTruckStock.id.in_([s.id for s in stocks.values()]))
                .execution_options(synchronize_session=False)
            )
        for row in stocks.values():
            self.db.expunge(row)
        for item in items:
            self.db.expire(item)

    async def move_to_apparatus(
        self, organization_id: str, from_ids: Iterable[str], apparatus_id: str
    ) -> int:
        """Carry a truck's stock to the record that replaces its old ones.

        A position already counted under ``apparatus_id`` keeps that count, and
        the old row stays where it is. A blank row, which opening a check is
        enough to create, gives way. Returns how many positions moved.
        """
        rows = (
            await self.db.scalars(
                select(CheckItemTruckStock)
                .where(
                    CheckItemTruckStock.organization_id == organization_id,
                    CheckItemTruckStock.apparatus_id.in_([*from_ids, apparatus_id]),
                )
                .order_by(CheckItemTruckStock.template_item_id, CheckItemTruckStock.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
        present = {
            str(r.template_item_id): r for r in rows if r.apparatus_id == apparatus_id
        }
        moving: Dict[str, CheckItemTruckStock] = {}
        for row in rows:
            item_id = str(row.template_item_id)
            there = present.get(item_id)
            if (
                row.apparatus_id == apparatus_id
                or not _holds_figures(row)
                or item_id in moving
                or (there is not None and _holds_figures(there))
            ):
                continue
            moving[item_id] = row
        blanks = [present[item_id] for item_id in moving if item_id in present]
        # Before the move: one truck has one row per position.
        for blank in blanks:
            await self.db.delete(blank)
        await self.db.flush()
        for row in moving.values():
            row.apparatus_id = apparatus_id
        await self.db.flush()
        return len(moving)

    async def dated_items(
        self, organization_id: str, item_ids: Iterable[str]
    ) -> Set[str]:
        """Which of these items some truck has a date of its own recorded on."""
        rows = await self.db.scalars(
            select(CheckItemTruckStock.template_item_id)
            .where(
                CheckItemTruckStock.organization_id == organization_id,
                CheckItemTruckStock.template_item_id.in_(item_ids),
                or_(
                    CheckItemTruckStock.expiration_date.is_not(None),
                    CheckItemTruckStock.deployed_lots.any(
                        CheckItemDeployedLot.expiration_date.is_not(None)
                    ),
                ),
            )
            .distinct()
        )
        return {str(item_id) for item_id in rows.all()}

    async def for_trucks(
        self,
        organization_id: str,
        items: Iterable[Line],
        trucks: Dict[str, Optional[str]],
    ) -> Dict[Tuple[str, str], TruckPosition]:
        """Positions to read, by (item id, apparatus id).

        ``trucks`` maps apparatus id to name. A truck with nothing recorded
        gets an empty row that is never saved, and so reads as uncounted.
        """
        by_id = {str(i.id): i for i in items}
        if not by_id or not trucks:
            return {}
        rows = await self.db.scalars(
            select(CheckItemTruckStock).where(
                CheckItemTruckStock.organization_id == organization_id,
                CheckItemTruckStock.apparatus_id.in_(trucks),
                CheckItemTruckStock.template_item_id.in_(by_id),
            )
        )
        stored = {(str(r.template_item_id), str(r.apparatus_id)): r for r in rows.all()}
        positions: Dict[Tuple[str, str], TruckPosition] = {}
        for item_id, item in by_id.items():
            for apparatus_id, name in trucks.items():
                key = (item_id, apparatus_id)
                stock = stored.get(key) or CheckItemTruckStock(
                    organization_id=organization_id,
                    template_item_id=item_id,
                    apparatus_id=apparatus_id,
                    restock_needed=False,
                    deployed_lots=[],
                )
                positions[key] = TruckPosition(item, stock, apparatus_id, name)
        return positions

    async def trucks_by_checklist(
        self, organization_id: str
    ) -> Dict[str, Dict[str, Optional[str]]]:
        """``{template id: {apparatus id: name}}`` for shared checklists.

        Published ones, and those being edited since, which the supply views
        still read (EC2-41). The trucks each is offered to, those of its
        type with no checklist of their own, and any truck that carries stock
        recorded on it. A shift template can name a shared checklist for any
        truck, whatever its type and whether or not it has its own.
        """
        readiness = EquipmentReadinessService(self.db)
        by_apparatus, by_type, by_id = await readiness._load_templates(
            organization_id, supply_use=True
        )
        shared = {tid for tid, tmpl in by_id.items() if not tmpl.apparatus_id}
        if not shared:
            return {}
        fleet = await readiness._load_fleet(organization_id)
        found: Dict[str, Dict[str, Optional[str]]] = {}
        for key, unit in fleet.items():
            for tmpl in readiness._templates_for(unit, by_apparatus, by_type):
                if not tmpl.apparatus_id:
                    found.setdefault(str(tmpl.id), {})[key] = unit.name or unit.label
        if fleet:
            for template_id, apparatus_id in await self._recorded_on(
                organization_id, shared
            ):
                recorded = fleet.get(apparatus_id)
                if recorded is not None:
                    found.setdefault(template_id, {})[apparatus_id] = (
                        recorded.name or recorded.label
                    )
        return found

    async def trucks_to_check(
        self, organization_id: str, template_id: str
    ) -> List[Dict[str, str]]:
        """The trucks a shared checklist can be filled in for outside a shift.

        Empty for a checklist written for one truck, which names its own. A
        checklist with no type fits any truck. Only full apparatus records are
        listed: a check with no shift can be filed against nothing else.
        """
        readiness = EquipmentReadinessService(self.db)
        by_apparatus, by_type, by_id = await readiness._load_templates(organization_id)
        template = by_id.get(template_id)
        if template is None or template.apparatus_id:
            return []
        fleet = await readiness._load_fleet(organization_id)
        fits = [
            unit
            for unit in fleet.values()
            if unit.full_id
            and (
                not template.apparatus_type
                or template in readiness._templates_for(unit, by_apparatus, by_type)
            )
        ]
        return [
            {"id": unit.key, "name": unit.label or unit.name or "Unnamed apparatus"}
            for unit in sorted(fits, key=lambda unit: unit.label)
        ]

    async def _recorded_on(
        self, organization_id: str, template_ids: Iterable[str]
    ) -> List[Tuple[str, str]]:
        """(template id, apparatus id) for each truck stocked through one.

        A checklist with a type needs something aboard, or a shift template
        that names it for the truck, and not just a row: a truck that once
        answered it and now has its own would otherwise be short for good of
        everything it last counted at none.
        """
        named_for_truck = (
            select(Shift.id)
            .join(
                ShiftTemplateEquipmentCheck,
                ShiftTemplateEquipmentCheck.shift_template_id == Shift.template_id,
            )
            .where(
                Shift.organization_id == organization_id,
                Shift.apparatus_id == CheckItemTruckStock.apparatus_id,
                ShiftTemplateEquipmentCheck.equipment_check_template_id
                == CheckTemplateCompartment.template_id,
            )
            .exists()
        )
        rows = await self.db.execute(
            select(
                CheckTemplateCompartment.template_id, CheckItemTruckStock.apparatus_id
            )
            .join(
                CheckTemplateItem,
                CheckTemplateItem.compartment_id == CheckTemplateCompartment.id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .join(
                CheckItemTruckStock,
                CheckItemTruckStock.template_item_id == CheckTemplateItem.id,
            )
            .where(
                CheckItemTruckStock.organization_id == organization_id,
                CheckTemplateCompartment.template_id.in_(template_ids),
                or_(
                    EquipmentCheckTemplate.apparatus_type.is_(None),
                    EquipmentCheckTemplate.apparatus_type == "",
                    CheckItemTruckStock.quantity_on_truck > 0,
                    CheckItemTruckStock.deployed_lots.any(),
                    # A line that is dated and never counted, as AED pads are.
                    and_(
                        CheckItemTruckStock.quantity_on_truck.is_(None),
                        or_(
                            CheckItemTruckStock.expiration_date.is_not(None),
                            CheckItemTruckStock.lot_number.is_not(None),
                        ),
                    ),
                    named_for_truck,
                ),
            )
            .distinct()
        )
        return [(str(tid), str(aid)) for tid, aid in rows.all()]

    async def expand(
        self,
        organization_id: str,
        placed: Sequence[Tuple[Line, str, Optional[str]]],
    ) -> Dict[str, List[Position]]:
        """``{item id: positions}``, one per truck for a shared checklist.

        ``placed`` is (item, template id, the template's apparatus id). An item
        of a checklist written for one apparatus is its own position, and so is
        one on a shared checklist no truck uses yet.
        """
        trucks: Dict[str, Dict[str, Optional[str]]] = {}
        if any(not apparatus_id for _, _, apparatus_id in placed):
            trucks = await self.trucks_by_checklist(organization_id)
        shared: Dict[str, List[Line]] = {}
        for item, template_id, apparatus_id in placed:
            if not apparatus_id and trucks.get(str(template_id)):
                shared.setdefault(str(template_id), []).append(item)
        found: Dict[str, List[Position]] = {
            str(item.id): [item] for item, _, _ in placed
        }
        for template_id, items in shared.items():
            positions = await self.for_trucks(
                organization_id, items, trucks[template_id]
            )
            for item in items:
                found[str(item.id)] = [
                    positions[(str(item.id), key)] for key in trucks[template_id]
                ]
        return found
