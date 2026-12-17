"""What a screening visit costs the department.

Owner decisions of 2026-12-16 and 2026-12-17: a screening requirement carries
a standard price and, optionally, different prices for members who hold
particular positions. A price belongs to the requirement, never to a member's
record, so nothing here reads or carries health information.

``ScreeningRequirement.position_costs`` is untyped JSON. Its one stored shape
is ``[{"position": str, "cost": "125.00"}]`` (pitfall #20): written only
through :func:`position_costs_for_storage`, and read only through
:func:`stored_position_costs`, which tolerates a row written any other way.
"""

from decimal import Decimal, InvalidOperation
from typing import Any, Iterable, List, Optional, Tuple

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


def stored_position_costs(raw: Any) -> List[Tuple[str, Decimal]]:
    """The ``(position, cost)`` pairs a stored value holds, in stored order.

    An entry that is not a dict with a non-blank position and a non-negative
    finite cost is skipped: one malformed entry must not take down the
    requirement list, and a price nobody can read is not a price.
    """
    if not isinstance(raw, list):
        return []
    pairs: List[Tuple[str, Decimal]] = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        position = entry.get("position")
        cost = _cost(entry.get("cost"))
        if isinstance(position, str) and position.strip() and cost is not None:
            pairs.append((position.strip(), cost))
    return pairs


def position_costs_for_storage(
    pairs: Iterable[Tuple[str, Decimal]],
) -> Optional[List[dict]]:
    """The canonical stored form of ``pairs``; ``None`` when there are none.

    The cost is stored as a two-place decimal string: JSON has no decimal
    type, and a float would turn $125.10 into 125.09999999999999.
    """
    stored = [
        {"position": position.strip(), "cost": str(Decimal(cost).quantize(_CENTS))}
        for position, cost in pairs
    ]
    return stored or None
