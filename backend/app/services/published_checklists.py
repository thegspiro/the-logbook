"""
Published Checklists

An edit takes a checklist off the crews' list until it is published again
(EC2-22). Its truck is still loaded, so the supply views go on reading the
version last published (owner decision 2026-12-15, EC2-41): the lines that
were on it, with the names, catalog links and pars they had then. Counts, lots
and dates are not versioned. They say what is aboard now, whichever version of
the checklist is being written.

``EquipmentCheckTemplate.published_items`` holds that version. It is written
when a checklist is published and emptied when it is taken out of use.
"""

from typing import Any, Dict, Iterable, List, Sequence, Set, Tuple, Union

from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.apparatus import (
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)

_VERSIONED_FIELDS = (
    "name",
    "check_type",
    "inventory_item_id",
    "required_quantity",
    "expected_quantity",
    "critical_minimum_quantity",
    "has_expiration",
)


def in_supply_use() -> ColumnElement[bool]:
    """Checklists the supply views read: published, or being edited since."""
    return or_(
        EquipmentCheckTemplate.is_active.is_(True),
        EquipmentCheckTemplate.published_items.isnot(None),
    )


def linked_to(item_ids: Iterable[str]) -> ColumnElement[bool]:
    """Lines that may be linked to one of ``item_ids`` as published.

    A line being edited can carry a different link in the draft, so those are
    all let through; ``as_published`` gives the link to decide by.
    """
    return or_(
        CheckTemplateItem.inventory_item_id.in_(list(item_ids)),
        EquipmentCheckTemplate.is_active.is_(False),
    )


class PublishedLine:
    """A checklist line as last published, with what is aboard it now.

    Read-only: the supply views show it, and every change to a position is
    made on the line itself.
    """

    __slots__ = ("item", "published")

    def __init__(self, item: CheckTemplateItem, published: Dict[str, Any]):
        object.__setattr__(self, "item", item)
        object.__setattr__(self, "published", published)

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError(f"{name} is changed on the checklist line itself")

    def __getattr__(self, name: str) -> Any:
        # A crew can date a unit on a line that had no expiry when it was
        # published, and that date is about the truck.
        if name == "has_expiration":
            return bool(self.published.get(name) or self.item.has_expiration)
        if name in _VERSIONED_FIELDS and name in self.published:
            return self.published[name]
        return getattr(self.item, name)


Line = Union[CheckTemplateItem, PublishedLine]


def published_version(
    items: Iterable[CheckTemplateItem],
) -> Dict[str, Dict[str, Any]]:
    """What ``published_items`` records for these lines."""
    return {
        str(item.id): {field: getattr(item, field) for field in _VERSIONED_FIELDS}
        for item in items
    }


class PublishedChecklists:
    """Reads and records the version of a checklist last published."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def record(self, template_id: str) -> Dict[str, Dict[str, Any]]:
        """The version to store for a checklist being published now."""
        rows = await self.db.scalars(
            select(CheckTemplateItem)
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .where(CheckTemplateCompartment.template_id == template_id)
        )
        return published_version(rows.all())

    async def as_published(
        self, placed: Sequence[Tuple[CheckTemplateItem, str]]
    ) -> Dict[str, Line]:
        """``{item id: line}`` for (item, template id) pairs.

        A line added since the checklist was published is left out: it is not
        on any truck's list yet.
        """
        template_ids: Set[str] = {str(tid) for _, tid in placed}
        if not template_ids:
            return {}
        edited = await self.db.execute(
            select(
                EquipmentCheckTemplate.id, EquipmentCheckTemplate.published_items
            ).where(
                EquipmentCheckTemplate.id.in_(template_ids),
                EquipmentCheckTemplate.is_active.is_(False),
            )
        )
        versions: Dict[str, Dict[str, Any]] = {
            str(tid): items or {} for tid, items in edited.all()
        }
        lines: Dict[str, Line] = {}
        for item, template_id in placed:
            key = str(item.id)
            version = versions.get(str(template_id))
            if version is None:
                lines[key] = item
            elif key in version:
                lines[key] = PublishedLine(item, version[key])
        return lines


def only(lines: Dict[str, Line], rows: Iterable[Any]) -> List[Any]:
    """Query rows led by a checklist item, with each item as published."""
    return [
        (lines[str(row[0].id)], *row[1:]) for row in rows if str(row[0].id) in lines
    ]
