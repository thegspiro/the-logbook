"""Rounding for scores and grades shown to a member.

``round()`` on a float does not round a half up. An exact half goes to the
even digit (``round(0.25, 1)`` is 0.2) and a decimal half that binary cannot
hold goes whichever way its nearest float lies (``round(4.35, 1)`` is 4.3,
``round(2.45, 1)`` is 2.5). A score is checked by hand against the sheet it
came from, where 4.35 is 4.4, so scores round through :func:`round_half_up`.

Hours have their own rule (:mod:`app.utils.hours`) and money is ``Decimal``.
"""

import math

#: Lifts a decimal half that landed just under itself as a float (4.35 is
#: stored as 4.3499999999999996) back onto the half. Far smaller than any
#: step a score moves in: one point on a 10,000-point test is 1e-2 percent.
_HALF_TOLERANCE = 1e-9


def round_half_up(value: float, places: int) -> float:
    """``value`` to ``places`` decimals, an exact half going up."""
    scale = 10.0**places
    return math.floor(float(value) * scale + 0.5 + _HALF_TOLERANCE) / scale
