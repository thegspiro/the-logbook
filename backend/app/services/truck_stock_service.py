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

from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple, Union

from sqlalchemy import select
from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.core.utils import generate_uuid
from app.models.apparatus import (
    CheckItemDeployedLot,
    CheckItemTruckStock,
    CheckTemplateCompartment,
    CheckTemplateItem,
)
from app.services.equipment_readiness_service import EquipmentReadinessService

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
# The checklist's own value stands until this truck records one.
_STOCK_OR_ITEM_FIELDS = frozenset({"lot_number", "expiration_date"})


class TruckPosition:
    """One position of a shared checklist, as one truck carries it.

    Reads and writes the truck's own figures on ``CheckItemTruckStock`` and
    everything that defines the position on its ``CheckTemplateItem``.
    """

    __slots__ = ("item", "stock", "apparatus_id", "apparatus_name")

    def __init__(
        self,
        item: CheckTemplateItem,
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
            return own if own is not None else getattr(self.item, name)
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


Position = Union[CheckTemplateItem, TruckPosition]
# (checklist item id, apparatus id), the apparatus only on a shared checklist.
PositionKey = Tuple[str, Optional[str]]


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

    async def for_trucks(
        self,
        organization_id: str,
        items: Iterable[CheckTemplateItem],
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

        The trucks each published shared checklist is offered to: those of its
        type with no checklist of their own. A checklist with no type reaches
        a truck only through a shift template, so its trucks are the ones that
        have recorded something on it.
        """
        readiness = EquipmentReadinessService(self.db)
        by_apparatus, by_type, by_id = await readiness._load_templates(organization_id)
        shared = {tid for tid, tmpl in by_id.items() if not tmpl.apparatus_id}
        if not shared:
            return {}
        fleet = await readiness._load_fleet(organization_id)
        found: Dict[str, Dict[str, Optional[str]]] = {}
        for key, unit in fleet.items():
            for tmpl in readiness._templates_for(unit, by_apparatus, by_type):
                if not tmpl.apparatus_id:
                    found.setdefault(str(tmpl.id), {})[key] = unit.name or unit.label
        untyped = {tid for tid in shared if not by_id[tid].apparatus_type}
        if untyped and fleet:
            for template_id, apparatus_id in await self._recorded_on(
                organization_id, untyped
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
        rows = await self.db.execute(
            select(
                CheckTemplateCompartment.template_id, CheckItemTruckStock.apparatus_id
            )
            .join(
                CheckTemplateItem,
                CheckTemplateItem.compartment_id == CheckTemplateCompartment.id,
            )
            .join(
                CheckItemTruckStock,
                CheckItemTruckStock.template_item_id == CheckTemplateItem.id,
            )
            .where(
                CheckItemTruckStock.organization_id == organization_id,
                CheckTemplateCompartment.template_id.in_(template_ids),
            )
            .distinct()
        )
        return [(str(tid), str(aid)) for tid, aid in rows.all()]

    async def expand(
        self,
        organization_id: str,
        placed: Sequence[Tuple[CheckTemplateItem, str, Optional[str]]],
    ) -> Dict[str, List[Position]]:
        """``{item id: positions}``, one per truck for a shared checklist.

        ``placed`` is (item, template id, the template's apparatus id). An item
        of a checklist written for one apparatus is its own position, and so is
        one on a shared checklist no truck uses yet.
        """
        trucks: Dict[str, Dict[str, Optional[str]]] = {}
        if any(not apparatus_id for _, _, apparatus_id in placed):
            trucks = await self.trucks_by_checklist(organization_id)
        shared: Dict[str, List[CheckTemplateItem]] = {}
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
