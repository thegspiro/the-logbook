"""What a screening visit costs the department.

Owner decisions of 2026-12-16 and 2026-12-17: a screening requirement carries
a standard price and, optionally, different prices for members who hold
particular positions. A price belongs to the requirement, never to a member's
record, so nothing here reads or carries health information.

``ScreeningRequirement.position_costs`` is untyped JSON. Its one stored shape
is ``[{"position_id": str, "position": str, "cost": "125.00"}]`` (pitfall
#20): written only through :func:`position_costs_for_storage`, and read only
through :func:`stored_position_costs`, which tolerates a row written any other
way. ``position_id`` is what the price belongs to, because a position can be
renamed; ``position`` is its name when the price was last saved, for display.
"""

from decimal import Decimal, InvalidOperation
from typing import Any, Iterable, List, NamedTuple, Optional

_CENTS = Decimal("0.01")


def _cost(raw: Any) -> Optional[Decimal]:
    # bool is an int subclass, and a stray ``true`` is not a price of $1.
    if isinstance(raw, bool) or not isinstance(raw, (str, int, float, Decimal)):
        return None
    try:
        value = Decimal(str(raw))
    except InvalidOperation:
        return None
    if not value.is_finite() or value < 0:
        return None
    return value.quantize(_CENTS)


class PositionCost(NamedTuple):
    """One stored position price."""

    position: str
    cost: Decimal
    position_id: Optional[str] = None


def stored_position_costs(raw: Any) -> List[PositionCost]:
    """The position prices a stored value holds, in stored order.

    An entry that is not a dict with a non-blank position and a non-negative
    finite cost is skipped: one malformed entry must not take down the
    requirement list, and a price nobody can read is not a price. A missing
    or non-string ``position_id`` reads as ``None``.
    """
    if not isinstance(raw, list):
        return []
    prices: List[PositionCost] = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        position = entry.get("position")
        cost = _cost(entry.get("cost"))
        position_id = entry.get("position_id")
        if isinstance(position, str) and position.strip() and cost is not None:
            prices.append(
                PositionCost(
                    position.strip(),
                    cost,
                    position_id if isinstance(position_id, str) else None,
                )
            )
    return prices


def position_costs_for_storage(
    prices: Iterable[PositionCost],
) -> Optional[List[dict]]:
    """The canonical stored form of ``prices``; ``None`` when there are none.

    The cost is stored as a two-place decimal string: JSON has no decimal
    type, and a float would turn $125.10 into 125.09999999999999.
    """
    stored = [
        {
            "position_id": price.position_id,
            "position": price.position.strip(),
            "cost": str(Decimal(price.cost).quantize(_CENTS)),
        }
        for price in prices
    ]
    return stored or None
