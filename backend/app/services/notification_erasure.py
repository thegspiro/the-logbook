"""An erased member's name in the department's notifications.

Owner decision 2026-12-02, on anonymisation and on permanent delete:

* **Other people's notifications** keep their place in the bell, but the
  member's name in their subject and text is replaced with
  :data:`~app.services.instructor_erasure.FORMER_MEMBER`. Notification text
  is written once, with names spelled out ("Waiver request — Jane Doe, …"),
  in every module, so the users row being scrubbed left the name standing
  in every officer's history.
* **The member's own notifications** are deleted. Nobody can sign in as the
  anonymised shell, so its history serves no one, and on a permanent delete
  the rows would otherwise outlive the member with ``recipient_id`` NULL.

The name is matched as a whole, in the forms notifications are written with:
the display name and legal name ("Jane Doe", "Jamie Doe" for a preferred
name), with a middle name, and "Doe, Jane" as rosters print it. Case is
ignored, as the database's collation ignores it. A first or last name on its
own is not matched: "Captain Doe" or "Jane" alone could as easily be someone
else, and replacing it would corrupt notices about them.

Run it before the users row is scrubbed or deleted: the names come from it.
"""

import re
from dataclasses import dataclass
from typing import Any, List, Optional

from sqlalchemy import String, delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from app.models.notification import NotificationLog
from app.models.user import User
from app.services.instructor_erasure import FORMER_MEMBER
from app.utils.member_names import format_display_name, format_legal_name
from app.utils.sql_results import rows_affected
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern


@dataclass
class NotificationErasure:
    scrubbed: int = 0
    deleted: int = 0


def _clean(value: Optional[str]) -> str:
    return (value or "").strip()


def member_name_forms(user: User) -> List[str]:
    """The spellings of *user*'s name a notification may hold, longest first.

    Longest first so "Jane Q Doe" is replaced before "Jane Doe" could match
    inside it. Empty when there is no last name: a first name alone is too
    common to replace safely.
    """
    first = _clean(user.first_name)
    middle = _clean(user.middle_name)
    last = _clean(user.last_name)
    preferred = _clean(user.preferred_name)
    if not last or not (first or preferred):
        return []
    forms = {
        format_legal_name(first, last),
        format_display_name(first, last, preferred),
    }
    for given in {first, preferred} - {""}:
        forms.add(f"{last}, {given}")
        if middle:
            forms.add(f"{given} {middle} {last}")
    # A form missing its given name ("Doe" alone, for a member with only a
    # preferred name) is a single word, which the rule above refuses.
    return sorted((f for f in forms if " " in f), key=len, reverse=True)


def bounded_length(column: "InstrumentedAttribute[Any]") -> int:
    # Read from the model so a widened column widens the cut with it.
    column_type = column.type
    if not isinstance(column_type, String) or column_type.length is None:
        raise RuntimeError(f"{column} must be a bounded String")
    return column_type.length


_SUBJECT_LENGTH = bounded_length(NotificationLog.subject)


def name_pattern(forms: List[str]) -> "re.Pattern[str]":
    """Matches any of *forms*, which must not be empty."""
    # Whole names only: "Jane Doe" is not replaced inside "Jane Doerr".
    alternatives = "|".join(re.escape(f) for f in forms)
    return re.compile(rf"(?<!\w)(?:{alternatives})(?!\w)", re.IGNORECASE)


async def erase_member_from_notifications(
    db: AsyncSession, user: User, organization_id: str
) -> NotificationErasure:
    """Delete *user*'s own notifications and write ``Former member`` over
    their name in everyone else's. Flushes nothing itself and never commits.
    """
    org_id = str(organization_id)
    member = str(user.id)
    erasure = NotificationErasure()

    result = await db.execute(
        delete(NotificationLog).where(
            NotificationLog.organization_id == org_id,
            NotificationLog.recipient_id == member,
        )
    )
    erasure.deleted = rows_affected(result) or 0

    forms = member_name_forms(user)
    if not forms:
        return erasure
    # The database narrows the rows; the pattern decides. LIKE cannot tell
    # "Jane Doe" from "Jane Doerr", and the escape keeps a name holding % or _
    # from widening the match (pitfall #25).
    contains = [
        column.ilike(like_pattern(form), escape=LIKE_ESCAPE_CHAR)
        for form in forms
        for column in (NotificationLog.subject, NotificationLog.message)
    ]
    rows = (
        (
            await db.execute(
                select(NotificationLog)
                .where(NotificationLog.organization_id == org_id, or_(*contains))
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    pattern = name_pattern(forms)
    for row in rows:
        subject = pattern.sub(FORMER_MEMBER, row.subject) if row.subject else None
        # Senders cut a subject at exactly the column's length, and "Former
        # member" is longer than most names: written back unshortened, strict
        # mode refuses the UPDATE and the whole erasure fails with it.
        # ``message`` is TEXT, and no sender writes one near its limit.
        if subject is not None:
            subject = subject[:_SUBJECT_LENGTH]
        message = pattern.sub(FORMER_MEMBER, row.message) if row.message else None
        if subject == row.subject and message == row.message:
            continue
        row.subject = subject
        row.message = message
        erasure.scrubbed += 1
    return erasure
