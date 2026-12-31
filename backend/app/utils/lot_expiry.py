"""Whether a change to a lot's expiry date would keep the lot in use longer."""

from datetime import date


def refuse_later_expiry(before: date | None, after: date | None) -> None:
    """Refuse to extend how long a lot counts as usable.

    A lot with no date never expires, so clearing one extends it too. Raises
    ``PermissionError``, worded for the member at a shared station: expired stock
    given a later date is handed out again, under the name of whoever signed in.
    """
    if before is not None and (after is None or after > before):
        raise PermissionError(
            "Move an expiry date later from your own phone or computer, not at a "
            "shared station."
        )
