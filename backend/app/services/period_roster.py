"""The members a report covering a period lists: everyone serving during it.

A report on a period lists the members who were serving during it, not only
those still serving today (owner decision 2026-12-15). A member who has left
appears when their last day of service falls on or after the period's start,
and their figures run only through that day, so a member who returns finds
what they left with. The department's figures count the members serving on
the day the report is graded as of. The live matrix and dashboard keep
listing current members only.
"""

from dataclasses import dataclass, field
from datetime import date
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.services.member_service_history_service import (
    MemberServiceHistoryService,
    last_day_of_service,
)
from app.utils.org_timezone import resolve_scheduling_timezone, today_in

# Appended to a former member's name in a report's member table, so every
# screen, CSV and PDF that prints the name says so without a new column.
FORMER_MEMBER_SUFFIX = " (former member)"


@dataclass(frozen=True)
class PeriodRoster:
    members: List[User]
    # A former member's last day of service, by user id. Absent for a
    # current member.
    left_on: Dict[str, date] = field(default_factory=dict)
    # A former member's stints of service, oldest first: (first day, last
    # day). A first day of None is unknown and read as open-ended.
    served: Dict[str, List[Tuple[Optional[date], date]]] = field(default_factory=dict)

    def is_former(self, user_id: Any) -> bool:
        return str(user_id) in self.left_on

    def counts(self, user_id: Any, day: date | None) -> bool:
        """Whether something dated ``day`` falls inside the member's service."""
        last = self.left_on.get(str(user_id))
        return last is None or day is None or day <= last

    def as_of(self, user_id: Any, day: date) -> date:
        """``day``, or the member's last day of service if that is earlier."""
        last = self.left_on.get(str(user_id))
        return day if last is None else min(day, last)

    def serving_on(self, user_id: Any, closed_on: date | None) -> bool:
        """Whether the member counts in a report's department figures.

        ``closed_on`` is the last day of a period that has ended, or None
        for one still running. A running period's figures (member count,
        averages, compliance percentage) count the members serving now; an
        ended one's count everyone still serving on its last day, so a
        member who left after it ended counts in the period they served.
        """
        if str(user_id) not in self.left_on:
            return True
        if closed_on is None:
            return False
        return any(
            (first is None or first <= closed_on) and closed_on <= last
            for first, last in self.served.get(str(user_id), [])
        )

    def serving_ids(self, closed_on: date | None) -> List[str]:
        return [str(m.id) for m in self.members if self.serving_on(m.id, closed_on)]

    def display_name(self, user_id: Any, name: str) -> str:
        return f"{name}{FORMER_MEMBER_SUFFIX}" if self.is_former(user_id) else name


async def members_during(
    db: AsyncSession,
    organization_id: str,
    period_start: date,
    period_end: Optional[date] = None,
    *,
    criteria: Sequence[Any] = (),
    options: Iterable[Any] = (),
) -> PeriodRoster:
    """Every member serving at some point in ``[period_start, period_end]``.

    A former member is listed when one of their stints of service overlaps
    the period: their recorded service periods, or with none recorded, from
    their hire date to their last day of service. An unknown first day is
    read as open-ended, rather than guessed from the day the account was
    created, which for an imported roster is the import. ``period_end`` of
    None is open-ended.

    ``criteria`` narrows both the current and the former members (for
    example, leaving out exempt members); ``options`` are loader options for
    the query. Deleted members are never listed.
    """
    base = (
        User.organization_id == str(organization_id),
        User.deleted_at.is_(None),
        *criteria,
    )
    options = list(options)
    current = list(
        (
            await db.execute(
                select(User)
                .options(*options)
                .where(*base, User.status.in_(ACTIVE_ACCOUNT_STATUSES))
            )
        )
        .scalars()
        .all()
    )
    candidates = list(
        (
            await db.execute(
                select(User)
                .options(*options)
                .where(*base, User.status.not_in(ACTIVE_ACCOUNT_STATUSES))
            )
        )
        .scalars()
        .all()
    )
    left_on: Dict[str, date] = {}
    served: Dict[str, List[Tuple[Optional[date], date]]] = {}
    former: List[User] = []
    if candidates:
        periods = await MemberServiceHistoryService(db).periods_by_user(
            str(organization_id), [str(m.id) for m in candidates]
        )
        tz = await resolve_scheduling_timezone(db, organization_id)
        today = today_in(tz)
        for member in candidates:
            stints = periods.get(str(member.id), [])
            last = last_day_of_service(member, stints, today, tz)
            spans = _service_spans(member, stints, last)
            if any(
                end >= period_start
                and (start is None or period_end is None or start <= period_end)
                for start, end in spans
            ):
                left_on[str(member.id)] = last
                served[str(member.id)] = spans
                former.append(member)
    return PeriodRoster(members=current + former, left_on=left_on, served=served)


def _service_spans(
    member: User, stints: Sequence[Any], last: date
) -> List[Tuple[Optional[date], date]]:
    """A former member's stints as (first day, last day), never past ``last``."""
    hire_date: Optional[date] = getattr(member, "hire_date", None)
    if not stints:
        return [(hire_date, last)]
    return [
        (stint.start_date or hire_date, min(stint.end_date or last, last))
        for stint in stints
    ]
