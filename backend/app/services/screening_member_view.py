"""What a member is shown about their own medical screenings.

Owner decision, 2026-12-14: each department chooses, from three levels.

* ``determination`` — only whether they are cleared for duty. No requirement
  names, dates, counts or appointments, so the member cannot book or mark
  their own physicals; the department's medical officer does.
* ``standing`` — the physicals page as it was before this setting existed:
  each requirement that applies, its due date and the member's appointment,
  with no result, provider or notes. The default, so an installation that
  never opens the setting behaves exactly as before (pitfall #19).
* ``full`` — standing, plus the member's own screening records with their
  clinical detail (provider, result, notes).

Stored in ``organizations.settings["medical_screening"]["member_view"]`` and
read defensively: a missing or unknown value is the default.
"""

import copy
from typing import Any, Literal, Optional, Tuple, cast

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import Organization

MemberView = Literal["determination", "standing", "full"]

MEMBER_VIEWS: Tuple[MemberView, ...] = ("determination", "standing", "full")
DEFAULT_MEMBER_VIEW: MemberView = "standing"

_SECTION = "medical_screening"
_KEY = "member_view"


def member_view_of(org: Optional[Organization]) -> MemberView:
    """The department's member view, or the default for anything unreadable."""
    section = ((org.settings or {}).get(_SECTION) or {}) if org else {}
    value = section.get(_KEY) if isinstance(section, dict) else None
    if value in MEMBER_VIEWS:
        return cast(MemberView, value)
    return DEFAULT_MEMBER_VIEW


async def get_member_view(db: AsyncSession, organization_id: str) -> MemberView:
    org = (
        await db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
    ).scalar_one_or_none()
    return member_view_of(org)


async def set_member_view(
    db: AsyncSession, organization_id: str, view: str
) -> MemberView:
    """Store the department's member view; the caller commits.

    Locks the organization row so a concurrent settings write elsewhere is
    not lost to a stale copy of the JSON column.
    """
    if view not in MEMBER_VIEWS:
        raise ValueError("Unknown member view")
    org = (
        await db.execute(
            select(Organization)
            .where(Organization.id == str(organization_id))
            .with_for_update()
        )
    ).scalar_one_or_none()
    if org is None:
        raise LookupError("Organization not found")
    settings: dict[str, Any] = copy.deepcopy(org.settings or {})  # pitfall #12
    existing = settings.get(_SECTION)
    section: dict[str, Any] = dict(existing) if isinstance(existing, dict) else {}
    section[_KEY] = view
    settings[_SECTION] = section
    org.settings = settings
    await db.flush()
    return cast(MemberView, view)
