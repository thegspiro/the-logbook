"""Quarter-hour reporting for logged time.

Time a member worked or was credited with is reported in quarter-hour
increments — the granularity it is entered at and the granularity a department
reports against. Storage stays in whole minutes; this module is the reporting
rule applied on the way out, so a figure in a CSV export matches the one the
member read on the screen it came from.

Two boundaries matter, and they are the same ones `frontend/src/utils/
hoursFormatting.ts` draws:

* **Averages are not recorded time.** Hours per member, hours per shift — an
  average is not constrained to the increment, and 2.5 hours over three shifts
  is 0.83, not 0.75. Those use :func:`round_hours_exact`.
* **Grading reads the figure shown.** Owner decision of 2026-12-12: a
  pass/fail bar compares the value the member sees, so a total is rounded to
  the quarter before it is compared, through :func:`meets_required_hours`. A
  member can therefore be marked met while up to seven and a half minutes
  short; the department chose that over a screen showing "8 of 8" beside
  "not met". The target itself is compared as entered (prorated targets are
  not on the quarter), with a tolerance for floating-point drift.

Stored columns are likewise untouched: ``hours_completed`` on a training record
and ``duration_minutes`` on an attendance row keep what actually happened.
"""

import math
from fractions import Fraction
from typing import Iterable, List, Optional, Sequence

#: The reporting increment for logged time.
QUARTER_HOUR = 0.25

#: How far below its target, as a fraction of the target, a total may sit and
#: still meet it. Large enough for summation drift: ``hours_completed`` is a
#: MySQL ``FLOAT``, whose ``SUM()`` is off by up to one part in ten million
#: (ten records of 0.7 sum to 6.99999988), and records added one at a time
#: land a few ulps under (0.1, 4.1 and 0.8 accumulate to 4.999999999999999;
#: the built-in ``sum()`` is compensated and does not). Small enough that no
#: entered time is affected:
#: on a 1,000-hour requirement it is 3.6 seconds, while a single minute is
#: 0.0167 hours.
HOURS_TARGET_TOLERANCE = 1e-6


def round_hours_to_quarter(hours: Optional[float]) -> float:
    """Round to the nearest quarter hour, with halfway values going up.

    ``math.floor(x + 0.5)`` breaks ties toward positive infinity, matching the
    frontend's ``Math.round`` so the two never disagree by an increment.
    Quarters are exactly representable in binary floating point, so the result
    carries none of the drift the input may have.
    """
    if hours is None:
        return 0.0
    value = float(hours)
    if not math.isfinite(value):
        return 0.0
    return math.floor(value / QUARTER_HOUR + 0.5) * QUARTER_HOUR


def hours_from_minutes(minutes: Optional[float]) -> float:
    """Stored minutes as reportable hours, on the quarter."""
    if minutes is None:
        return 0.0
    return round_hours_to_quarter(float(minutes) / 60.0)


def sum_hours_to_quarter(values: Iterable[Optional[float]]) -> float:
    """Total the rounded parts, so a total matches the figures beside it.

    Rounding the raw sum instead lets a report state 69.5 over parts reading
    66.75 and 3.
    """
    total = sum(round_hours_to_quarter(value) for value in values)
    return round_hours_to_quarter(total)


def sum_minutes_to_quarter(minutes: Iterable[Optional[float]]) -> float:
    """As :func:`sum_hours_to_quarter`, for values still in minutes."""
    return sum_hours_to_quarter(
        None if value is None else float(value) / 60.0 for value in minutes
    )


def meets_required_hours(total: Optional[float], required: Optional[float]) -> bool:
    """Whether a total of hours, as shown on the quarter, meets a target.

    Every hours requirement is graded through this, so a member never reads
    as short on one screen and met on another (CLAUDE.md pitfall 29). The
    total is rounded to the quarter first because a bar is passed on the
    figure shown (owner decision, 2026-12-12). A whole-number count (shifts,
    calls, courses) can be passed too: rounding leaves it unchanged and the
    tolerance is far below one, so a count meets its target exactly when it
    reaches it.

    Rounding only ever helps: a prorated target is off the quarter (1.83
    hours), and a raw total that reaches it (1.83) rounds *down* to 1.75. A
    total that meets the target as recorded therefore meets it too, or the
    rule would fail a member the old one passed.
    """
    target = float(required or 0)
    floor = target - HOURS_TARGET_TOLERANCE * max(target, 1.0)
    return meets_recorded_hours(total, required) or (
        round_hours_to_quarter(total) >= floor
    )


def meets_recorded_hours(total: Optional[float], required: Optional[float]) -> bool:
    """Whether the recorded total, not the figure shown, meets a target.

    Only for a decision that acts rather than reports: completing a training
    program, which certifies EVOC drivers, needs the full hours (owner
    decision, 2026-12-13). Absorbs floating-point drift and nothing more.
    """
    target = float(required or 0)
    return float(total or 0) >= target - HOURS_TARGET_TOLERANCE * max(target, 1.0)


def round_hours_exact(hours: Optional[float]) -> float:
    """An hours figure that is *not* recorded time — an average, or a credit
    ceiling a percentage mapping produced. Kept off the quarter, with the float
    drift of a raw division trimmed away.
    """
    if hours is None:
        return 0.0
    value = float(hours)
    if not math.isfinite(value):
        return 0.0
    return round(value, 2)


def split_minutes_by_percentage(
    minutes: int, percentages: Sequence[float]
) -> List[int]:
    """Whole-minute shares of a session split between categories.

    Cutting each share down to a whole minute on its own loses the odd
    minute: 45 minutes split 50/50 credited 22 and 22. The session's minutes
    are handed out one at a time instead, each to a category still short of
    its percentage, so the shares add up to the session (45 gives 23
    and 22). The percentages need not total 100; the shares then add up to
    that percentage of the session, cut to a whole minute.

    Three properties the callers rely on:

    * A share is never less than one minute: a category the department
      mapped is credited something for any attendance. Every category gets
      its minute first, so 38 minutes at 99/1 is 37 and 1. Only a session
      with fewer minutes than categories credits more than it ran.
    * A longer session never lowers a share. Minutes are only ever added, so
      correcting an attendance from 74 to 75 minutes cannot take a minute
      off one category to round another. Handing the left-over minutes to
      the largest remainders does not have this property.
    * No share passes its exact figure rounded up, the one-minute minimum
      aside: a category owed exactly 22 minutes gets 22.
    * The result does not depend on the order the categories arrive in,
      beyond which of two equal percentages gets an odd minute. A tie goes
      to the larger percentage, so the event card's preview, which sees the
      mappings in a different order from the crediting, adds up the same.

    Whole numbers throughout: as floats, 7.35 and 21.35 minutes lose
    different amounts to rounding and a tie between them is decided by
    noise.
    """
    exact = [Fraction(str(pct)) for pct in percentages]
    if not exact:
        return []
    target = int(Fraction(minutes) * sum(exact) / 100)
    # The same weights as whole numbers, which is all the comparison below
    # needs and far quicker over a day-long session.
    scale = math.lcm(*(value.denominator for value in exact))
    weights = [int(value * scale) for value in exact]
    shares = [1] * len(weights)
    total_weight = sum(weights)
    # The next minute goes to the category with the largest
    # weight / (2 * share + 1), the priority that keeps each share nearest
    # its exact figure, among those still short of their exact share of the
    # minutes handed out so far. Each half fixes a case the other gets
    # wrong: without the second, 44 minutes at 50/30/10/10 gave the 50%
    # share 23 minutes, one more than the 22 it is exactly owed; with a
    # priority of weight / (share + 1), 39 minutes at 20/80 gave 7 and 32
    # where 7.8 and 31.2 are owed.
    for handed_out in range(len(weights) + 1, target + 1):
        best = -1
        for index, weight in enumerate(weights):
            if shares[index] * total_weight >= handed_out * weight:
                continue
            if best < 0:
                best = index
                continue
            ahead = weight * (2 * shares[best] + 1)
            behind = weights[best] * (2 * shares[index] + 1)
            if ahead > behind or (ahead == behind and weight > weights[best]):
                best = index
        shares[best] += 1
    return shares
