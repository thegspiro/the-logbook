"""What each reason for being not cleared to staff stops, as the department chose.

Stored in ``settings["clearance"]["stops"]`` as ``{reason: {activity: bool}}``
(owner decision 2026-12-27). A crew seat is not in it: every reason but leave
always stops one, which is what "not cleared to staff" means. Leave has one
choice of its own, whether a member may sign themselves up for a shift during
it; an officer cannot assign them during a leave whatever it says.

Read by ``StaffingClearanceService``, which attaches the policy to each answer
it gives. The same section holds how a new probationary member starts and which
training programs clear a member who is in training. Voting is not a choice here yet, and must not be offered until the
election rules read it (CLAUDE.md pitfall #19).
"""

from __future__ import annotations

import enum
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, FrozenSet, Iterable, Mapping, Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import Organization

SETTINGS_KEY = "clearance"

#: Where clearance_lapses.py keeps its settings; here so that
#: organization_service.py can name it without importing that module in a circle.
LAPSE_SETTINGS_KEY = "clearance_lapses"


class ClearanceReason(str, enum.Enum):
    """Every reason a member can be told, including the one read from leave."""

    IN_TRAINING = "in_training"
    ON_LEAVE = "on_leave"
    OUT_OF_COMPLIANCE = "out_of_compliance"
    OFFICER_DECISION = "officer_decision"


class ClearanceActivity(str, enum.Enum):
    """What a department can choose to stop."""

    SHIFT_SIGNUP = "shift_signup"
    TRAINING_SEATS = "training_seats"
    EVENTS = "events"
    REIMBURSEMENTS = "reimbursements"
    STORE_ORDERS = "store_orders"


_EVERY_REASON = frozenset(
    {
        ClearanceActivity.EVENTS,
        ClearanceActivity.REIMBURSEMENTS,
        ClearanceActivity.STORE_ORDERS,
    }
)

#: The choices each reason has. Leave has no training-seat choice because its
#: sign-up choice covers both kinds of seat.
CHOICES: Dict[ClearanceReason, FrozenSet[ClearanceActivity]] = {
    reason: _EVERY_REASON
    | {
        (
            ClearanceActivity.SHIFT_SIGNUP
            if reason is ClearanceReason.ON_LEAVE
            else ClearanceActivity.TRAINING_SEATS
        )
    }
    for reason in ClearanceReason
}

#: What a department that has chosen nothing stops.
DEFAULT_STOPS: Dict[ClearanceReason, FrozenSet[ClearanceActivity]] = {
    ClearanceReason.IN_TRAINING: frozenset(),
    ClearanceReason.ON_LEAVE: frozenset({ClearanceActivity.SHIFT_SIGNUP}),
    ClearanceReason.OUT_OF_COMPLIANCE: frozenset({ClearanceActivity.TRAINING_SEATS}),
    ClearanceReason.OFFICER_DECISION: frozenset({ClearanceActivity.TRAINING_SEATS}),
}


@dataclass(frozen=True)
class ClearancePolicy:
    stopped: Mapping[ClearanceReason, FrozenSet[ClearanceActivity]] = field(
        default_factory=lambda: dict(DEFAULT_STOPS)
    )
    #: Whether a new probationary member starts not cleared, "still in training".
    new_members_start_not_cleared: bool = True
    #: Completing any one of these clears a member who is still in training.
    clearing_program_ids: FrozenSet[str] = frozenset()

    @classmethod
    def from_settings(cls, settings: Optional[Mapping[str, Any]]) -> "ClearancePolicy":
        """Read the stored choices. Settings are free-form JSON, so anything
        that is not a literal true or false keeps that choice's default."""
        section = settings.get(SETTINGS_KEY) if isinstance(settings, Mapping) else None
        section = section if isinstance(section, Mapping) else {}
        stops = section.get("stops")
        stops = stops if isinstance(stops, Mapping) else {}
        stopped = {}
        for reason, choices in CHOICES.items():
            chosen = stops.get(reason.value)
            chosen = chosen if isinstance(chosen, Mapping) else {}
            stopped[reason] = frozenset(
                activity
                for activity in choices
                if (
                    chosen[activity.value]
                    if isinstance(chosen.get(activity.value), bool)
                    else activity in DEFAULT_STOPS[reason]
                )
            )
        starts = section.get("new_members_start_not_cleared")
        programs = section.get("clearing_program_ids")
        return cls(
            stopped,
            starts if isinstance(starts, bool) else True,
            frozenset(
                item
                for item in (programs if isinstance(programs, list) else [])
                if isinstance(item, str)
            ),
        )

    def stops(
        self, reasons: Iterable[ClearanceReason], activity: ClearanceActivity
    ) -> bool:
        """Whether any of *reasons* stops *activity*."""
        return any(activity in self.stopped[reason] for reason in reasons)

    def as_stops(self) -> Dict[ClearanceReason, Dict[ClearanceActivity, bool]]:
        """Every choice, as it is stored and sent."""
        return {
            reason: {
                activity: activity in self.stopped[reason]
                for activity in ClearanceActivity
                if activity in choices
            }
            for reason, choices in CHOICES.items()
        }

    def as_settings(self) -> Dict[str, Any]:
        """The whole section, defaults included, as the API sends it."""
        return {
            "stops": self.as_stops(),
            "new_members_start_not_cleared": self.new_members_start_not_cleared,
            "clearing_program_ids": sorted(
                item for item in self.clearing_program_ids if _is_uuid(item)
            ),
        }


def _is_uuid(value: str) -> bool:
    """Stored settings are free-form; one bad id must not fail every read."""
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True


async def load_clearance_policy(
    db: AsyncSession, organization_id: Any
) -> ClearancePolicy:
    """One department's choices. ``Session.get``, because the organization is
    usually loaded already by the time a gate asks."""
    org = await db.get(Organization, str(organization_id))
    return ClearancePolicy.from_settings(getattr(org, "settings", None))
