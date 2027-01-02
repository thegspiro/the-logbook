"""Hours already imported whose row in the other application changed or went."""

from collections.abc import Mapping
from datetime import date
from typing import Optional

from app.models.outside_database import OutsideConflictReason
from app.services import outside_hours_mapping as reading
from app.services.outside_conflict_service import Conflict

# A row that is gone has no contents to fingerprint.
_GONE = "gone"
_MEMBER_HEADERS = (
    reading.MEMBERSHIP_NUMBER,
    reading.MEMBER_NAME,
    reading.FIRST_NAME,
    reading.LAST_NAME,
    reading.EMAIL,
)
_SHOWN_WHEN_GONE = (reading.START_TIME, reading.END_TIME)


def changed(
    source_id: str,
    theirs: Mapping[str, str],
    ours: Mapping[str, str],
    content_hash: str,
) -> Conflict:
    """``theirs`` is the row as it reads now, ``ours`` as it was imported."""
    labels = [
        label
        for label in dict.fromkeys([*ours, *theirs])
        if label != reading.ROW_ID
        and label not in _MEMBER_HEADERS
        and _cell(ours, label) != _cell(theirs, label)
    ]
    there = {label: _cell(theirs, label) for label in labels}
    here = {label: _cell(ours, label) for label in labels}
    if not labels:
        # What else makes two rows differ is whose they are.
        there, here = {"Member": person(theirs)}, {"Member": person(ours)}
    return Conflict(
        source_id=source_id,
        reason=OutsideConflictReason.CHANGED,
        content_hash=content_hash,
        person=person(ours),
        title=_title(ours),
        on_date=day(ours),
        theirs=there,
        ours=here,
    )


def gone(source_id: str, ours: Mapping[str, str]) -> Conflict:
    hours = {label: value for label, value in ours.items() if "Hours" in label}
    times = {label: _cell(ours, label) for label in _SHOWN_WHEN_GONE}
    return Conflict(
        source_id=source_id,
        reason=OutsideConflictReason.GONE,
        content_hash=_GONE,
        person=person(ours),
        title=_title(ours),
        on_date=day(ours),
        theirs={},
        ours={k: v for k, v in {**times, **hours}.items() if v},
    )


def person(raw: Mapping[str, str]) -> str:
    return (
        _cell(raw, reading.MEMBER_NAME)
        or f"{_cell(raw, reading.FIRST_NAME)} {_cell(raw, reading.LAST_NAME)}".strip()
        or _cell(raw, reading.MEMBERSHIP_NUMBER)
        or _cell(raw, reading.EMAIL)
    )


def day(raw: Mapping[str, str]) -> Optional[date]:
    try:
        return date.fromisoformat(_cell(raw, reading.DATE))
    except ValueError:
        return None


def _title(raw: Mapping[str, str]) -> str:
    return _cell(raw, reading.ACTIVITY) or next(
        (label for label, value in raw.items() if "Hours" in label and value), "Hours"
    )


def _cell(raw: Mapping[str, str], label: str) -> str:
    return str(raw.get(label) or "").strip()
