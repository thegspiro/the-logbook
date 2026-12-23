"""What one unit of an inventory item is worth to the department."""

from decimal import Decimal
from typing import Optional

from app.models.inventory import InventoryItem


def unit_value(item: Optional[InventoryItem]) -> Optional[Decimal]:
    """The item's current value per unit, or what it cost when none is on file.

    A current value of 0 is an answer, not a gap: gear written down to nothing
    must not be charged to a departing member at its purchase price. ``None``
    means neither figure is recorded.
    """
    if item is None:
        return None
    value = (
        item.current_value if item.current_value is not None else item.purchase_price
    )
    return None if value is None else Decimal(str(value))
