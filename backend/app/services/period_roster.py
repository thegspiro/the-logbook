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
from typing import Any, Dict, Iterable, List, Sequence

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
        last = self.left_on.get(str(user_id))
        if last is None:
            return True
        return closed_on is not None and last >= closed_on

    def serving_ids(self, closed_on: date | None) -> List[str]:
        return [str(m.id) for m in self.members if self.serving_on(m.id, closed_on)]

    def display_name(self, user_id: Any, name: str) -> str:
        return f"{name}{FORMER_MEMBER_SUFFIX}" if self.is_former(user_id) else name


async def members_during(
    db: AsyncSession,
    organization_id: str,
    period_start: date,
    *,
    criteria: Sequence[Any] = (),
    options: Iterable[Any] = (),
) -> PeriodRoster:
    """Every member serving at some point from ``period_start`` on.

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
    former: List[User] = []
    if candidates:
        periods = await MemberServiceHistoryService(db).periods_by_user(
            str(organization_id), [str(m.id) for m in candidates]
        )
        tz = await resolve_scheduling_timezone(db, organization_id)
        today = today_in(tz)
        for member in candidates:
            last = last_day_of_service(
                member, periods.get(str(member.id), []), today, tz
            )
            if last >= period_start:
                left_on[str(member.id)] = last
                former.append(member)
    return PeriodRoster(members=current + former, left_on=left_on)
