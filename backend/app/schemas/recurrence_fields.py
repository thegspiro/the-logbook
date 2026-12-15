"""What a recurring series may ask for, shared by the event and training forms.

Both feed ``EventService._generate_recurrence_dates``. An ordinal no month has
never matches a day, and a skipped date in another format never matches an
occurrence; either was accepted and then silently ignored, so the series came
out shorter or longer than the request described.
"""

from datetime import date
from typing import Annotated

from pydantic import AfterValidator, Field

WEEK_ORDINALS = (1, 2, 3, 4, 5, -1)


def _check_week_ordinal(value: int) -> int:
    if value not in WEEK_ORDINALS:
        raise ValueError("must be 1 to 5, or -1 for the last one of the month")
    return value


def _check_skipped_date(value: str) -> str:
    # Compared as text with each occurrence's own YYYY-MM-DD, so only the
    # zero-padded form of a real date can match.
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        parsed = None
    if parsed is None or parsed.isoformat() != value:
        raise ValueError("must be a calendar date written YYYY-MM-DD")
    return value


WeekOrdinal = Annotated[int, Field(ge=-1, le=5), AfterValidator(_check_week_ordinal)]
SkippedDate = Annotated[str, AfterValidator(_check_skipped_date)]
