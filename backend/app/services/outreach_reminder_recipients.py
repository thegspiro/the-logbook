"""Who the outreach reminders go to (owner decision, 2026-12-12).

Shared by the close-out reminder (``guest_headcount_reminder_service``) and
the roles-still-open reminder (``outreach_unfilled_roles_service``): the
event's organizer and alternate who hold ``events.manage``, failing both its
creator if they do, and always the Community Outreach Managers, each once.
``events.manage`` because everything either reminder asks for — a headcount,
a close-out, a volunteer call, an assigned seat — needs it, and a reminder
about a card the recipient cannot see would only confuse them.
"""

from typing import Dict, Iterable, List, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import user_has_permission
from app.models.event import Event
from app.models.user import Position, User, user_positions
from app.services.event_organizer_service import (
    EVENT_MANAGER_PERMISSION,
    eligible_member_clause,
    organizer_ids,
)

# The Community Outreach Manager position, asked about every outreach event.
OUTREACH_MANAGER_SLUG = "public_outreach"


def can_record_headcount(user: User) -> bool:
    """Whether *user* holds the permission ``set_guest_headcount`` requires.

    Resolved the same way ``require_permission`` resolves it (CLAUDE.md #29) —
    a hand-rolled loop over ``user.roles`` alone missed a grant that reaches a
    user only through their operational rank's defaults, not a position of
    their own (see ``_collect_user_permissions``), which silently dropped that
    organizer from their own event's reminder.
    """
    return user_has_permission(user, EVENT_MANAGER_PERMISSION)


async def load_event_people(
    db: AsyncSession, events: Iterable[Event], org_id: str
) -> Dict[str, User]:
    """Every organizer, alternate and creator of *events* who can still run one."""
    events = list(events)
    ids = {i for e in events for i in organizer_ids(e)}
    ids.update(str(e.created_by) for e in events if e.created_by)
    if not ids:
        return {}
    users = (
        (
            await db.execute(
                select(User)
                .where(
                    User.id.in_(list(ids)),
                    User.organization_id == org_id,
                    eligible_member_clause(),
                )
                .options(selectinload(User.roles))
            )
        )
        .scalars()
        .all()
    )
    return {str(u.id): u for u in users}


async def load_outreach_managers(db: AsyncSession, org_id: str) -> List[User]:
    """The Community Outreach Managers who can record a close-out."""
    users = (
        (
            await db.execute(
                select(User)
                .join(user_positions, user_positions.c.user_id == User.id)
                .join(Position, Position.id == user_positions.c.position_id)
                .where(
                    User.organization_id == org_id,
                    Position.organization_id == org_id,
                    Position.slug == OUTREACH_MANAGER_SLUG,
                    eligible_member_clause(),
                )
                .options(selectinload(User.roles))
                .distinct()
            )
        )
        .scalars()
        .all()
    )
    return [u for u in users if can_record_headcount(u)]


def outreach_reminder_recipients(
    event: Event, people: Dict[str, User], managers: Optional[List[User]] = None
) -> List[User]:
    """The organizer and alternate who can record it, or failing both, the
    creator if they can; and the Community Outreach Managers, once each."""
    chosen = [
        people[i]
        for i in organizer_ids(event)
        if i in people and can_record_headcount(people[i])
    ]
    if not chosen:
        creator = people.get(str(event.created_by)) if event.created_by else None
        if creator is not None and can_record_headcount(creator):
            chosen = [creator]
    seen = {str(u.id) for u in chosen}
    for manager in managers or []:
        if str(manager.id) not in seen:
            seen.add(str(manager.id))
            chosen.append(manager)
    return chosen
