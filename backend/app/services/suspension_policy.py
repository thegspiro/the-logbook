"""What a suspension stops a member from doing, as the department decided.

A suspended member is not a current member (``ACTIVE_ACCOUNT_STATUSES``), and
by default a suspension stops everything: signing in, attending training and
events, and being scheduled for shifts. A department can relax each of the
three separately in ``settings["suspension"]`` (owner decision 2026-12-16).
Every switch defaults to off, so a department that never opens the screen
keeps exactly the behaviour it had before the switches existed.

Only ``SUSPENDED`` is affected. Retired, dropped, archived, inactive and
on-leave accounts keep every restriction they had; leave in particular is not
a suspension and must not borrow these switches.

A suspended member who may sign in does not keep the permissions of their
positions or rank: see ``SUSPENDED_MEMBER_PERMISSIONS`` and
``app.api.dependencies._collect_user_permissions``. The switch lets them reach
their own records, not act as an officer.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping, Optional, Tuple

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, UserStatus

SETTINGS_KEY = "suspension"

#: What a suspended member who may sign in can open: their own profile and
#: records, and the read-only screens those records live on. Narrower than the
#: plain-member baseline on purpose: the directory (``members.view``),
#: requests, orders and sign-ups are participation, which a suspension exists
#: to pause.
#:
#: ``scheduling.swap`` is the one non-view grant, because trading is governed
#: by the shifts switch rather than by a permission: the swap endpoints check
#: the grant first, and taking a seat then goes through the eligibility and
#: assignment checks that read the switch. Without it a department that
#: allows suspended members to work shifts would still see their trades
#: refused, and with the switch off a trade still cannot seat them.
SUSPENDED_MEMBER_PERMISSIONS = frozenset(
    {
        "organization.view",
        "documents.view",
        "events.view",
        "training.view",
        "scheduling.view",
        "scheduling.swap",
    }
)


@dataclass(frozen=True)
class SuspensionPolicy:
    """The three department switches. All ``False`` is today's behaviour."""

    may_sign_in: bool = False
    may_attend_events: bool = False
    may_work_shifts: bool = False

    @classmethod
    def from_settings(cls, settings: Optional[Mapping[str, Any]]) -> "SuspensionPolicy":
        """Read the policy from an organization's stored settings.

        Settings are free-form JSON. Anything other than a literal ``True``
        reads as off, so a malformed value fails closed to the default rather
        than opening a door the department did not open.
        """
        if not isinstance(settings, Mapping):
            return cls()
        section = settings.get(SETTINGS_KEY)
        if not isinstance(section, Mapping):
            return cls()
        return cls(
            may_sign_in=section.get("may_sign_in") is True,
            may_attend_events=section.get("may_attend_events") is True,
            may_work_shifts=section.get("may_work_shifts") is True,
        )

    @classmethod
    def for_org(cls, org: Any) -> "SuspensionPolicy":
        """The policy of an ``Organization`` row, or of a stub with no settings."""
        return cls.from_settings(getattr(org, "settings", None))

    def event_statuses(self) -> Tuple[UserStatus, ...]:
        """Account statuses that may be invited to and attend events."""
        return _with_suspended(self.may_attend_events)

    def shift_statuses(self) -> Tuple[UserStatus, ...]:
        """Account statuses that may be scheduled for shifts."""
        return _with_suspended(self.may_work_shifts)


def _with_suspended(allowed: bool) -> Tuple[UserStatus, ...]:
    if allowed:
        return (*ACTIVE_ACCOUNT_STATUSES, UserStatus.SUSPENDED)
    return tuple(ACTIVE_ACCOUNT_STATUSES)


def status_value(user: Any) -> Optional[str]:
    """A member's status as a plain string, whether stored as enum or string."""
    raw = getattr(user, "status", None)
    if raw is None:
        return None
    return str(getattr(raw, "value", raw))


def is_suspended(user: Any) -> bool:
    """Whether ``user`` is a live (not deleted) suspended account."""
    return status_value(user) == UserStatus.SUSPENDED.value and not getattr(
        user, "deleted_at", None
    )


async def load_suspension_policy(
    db: AsyncSession, organization_id: Any
) -> SuspensionPolicy:
    """Read one organization's policy.

    ``Session.get`` rather than a query: the organization row is usually
    already in the session's identity map by the time a gate asks, so most
    reads cost no round trip at all.
    """
    org = await db.get(Organization, str(organization_id))
    return SuspensionPolicy.for_org(org)


async def may_sign_in(db: AsyncSession, user: Any) -> bool:
    """Whether ``user``'s account may hold a session.

    Current members always may. A suspended member may only when their
    department has switched it on; the settings are read only in that case, so
    every other sign-in pays nothing for the check.
    """
    if user is None:
        return False
    if user.is_active:
        return True
    if not is_suspended(user):
        return False
    policy = await load_suspension_policy(db, user.organization_id)
    return policy.may_sign_in


async def may_attend_events(db: AsyncSession, user: Any) -> bool:
    """Whether ``user`` may RSVP to, be added to, or check in to an event.

    Only the suspended case is decided here. Every other status keeps the
    rules its callers already apply.
    """
    if not is_suspended(user):
        return True
    policy = await load_suspension_policy(db, user.organization_id)
    return policy.may_attend_events


async def may_work_shifts(db: AsyncSession, user: Any) -> bool:
    """Whether ``user`` may take part in shifts: sign up, check in, ask for time off.

    Only the suspended case is decided here, as for ``may_attend_events``.
    """
    if not is_suspended(user):
        return True
    policy = await load_suspension_policy(db, user.organization_id)
    return policy.may_work_shifts


SUSPENDED_FROM_SHIFTS = (
    "This member is suspended, and the department does not allow suspended "
    "members to work shifts."
)

SUSPENDED_FROM_EVENTS = (
    "This member is suspended, and the department does not allow suspended "
    "members to attend training or events."
)
