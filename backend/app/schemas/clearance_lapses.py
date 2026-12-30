"""Which lapses count against clearance to staff, as a department sets them."""

from typing import List

from pydantic import BaseModel, ConfigDict, Field

from app.services.clearance_lapses import (
    DEFAULT_DAYS,
    DEFAULT_MINIMUM_NOTICE_DAYS,
    MAX_DAYS,
    LapseKind,
    LapseSettings,
)


def _default(kind: LapseKind) -> "LapseRuleSettings":
    warn, grace = DEFAULT_DAYS[kind]
    return LapseRuleSettings(warn_days=warn, grace_days=grace)


def _default_picked(kind: LapseKind) -> "PickedLapseSettings":
    warn, grace = DEFAULT_DAYS[kind]
    return PickedLapseSettings(warn_days=warn, grace_days=grace)


class _Strict(BaseModel):
    # A misspelt choice is refused rather than stored and ignored.
    model_config = ConfigDict(extra="forbid")


class LapseRuleSettings(_Strict):
    enabled: bool = False
    warn_days: int = Field(ge=0, le=MAX_DAYS)
    grace_days: int = Field(ge=0, le=MAX_DAYS)


class PickedLapseSettings(LapseRuleSettings):
    """A lapse read from training requirements the department picks."""

    requirement_ids: List[str] = Field(default_factory=list, max_length=200)


class PhysicalLapseSettings(_Strict):
    """No grace here: each screening requirement has its own."""

    enabled: bool = False
    warn_days: int = Field(
        default=DEFAULT_DAYS[LapseKind.PHYSICAL][0], ge=0, le=MAX_DAYS
    )


class MeetingLapseSettings(_Strict):
    enabled: bool = False
    min_pct: int = Field(default=50, ge=1, le=100)
    months: int = Field(default=12, ge=1, le=36)
    grace_days: int = Field(
        default=DEFAULT_DAYS[LapseKind.MEETINGS][1], ge=0, le=MAX_DAYS
    )


class ClearanceLapseSettings(_Strict):
    """Read by ``app/services/clearance_lapses.py``."""

    minimum_notice_days: int = Field(
        default=DEFAULT_MINIMUM_NOTICE_DAYS,
        ge=1,
        le=MAX_DAYS,
        description="Nobody is proposed until this long after they were told",
    )
    automatic_return: bool = Field(
        default=False,
        description="Clear a member once everything holding them is fixed, "
        "without an officer confirming",
    )
    certification: PickedLapseSettings = Field(
        default_factory=lambda: _default_picked(LapseKind.CERTIFICATION)
    )
    training: PickedLapseSettings = Field(
        default_factory=lambda: _default_picked(LapseKind.TRAINING)
    )
    activity: PickedLapseSettings = Field(
        default_factory=lambda: _default_picked(LapseKind.ACTIVITY)
    )
    physical: PhysicalLapseSettings = Field(default_factory=PhysicalLapseSettings)
    meetings: MeetingLapseSettings = Field(default_factory=MeetingLapseSettings)
    dues: LapseRuleSettings = Field(default_factory=lambda: _default(LapseKind.DUES))

    @classmethod
    def from_stored(cls, stored: LapseSettings) -> "ClearanceLapseSettings":
        """What the daily run reads, so the screen shows what is in force."""

        def picked(kind: LapseKind) -> PickedLapseSettings:
            rule = stored.rules[kind]
            return PickedLapseSettings(
                enabled=rule.enabled,
                warn_days=rule.warn_days,
                grace_days=rule.grace_days,
                requirement_ids=sorted(rule.requirement_ids),
            )

        physical = stored.rules[LapseKind.PHYSICAL]
        meetings = stored.rules[LapseKind.MEETINGS]
        dues = stored.rules[LapseKind.DUES]
        return cls(
            minimum_notice_days=stored.minimum_notice_days,
            automatic_return=stored.automatic_return,
            certification=picked(LapseKind.CERTIFICATION),
            training=picked(LapseKind.TRAINING),
            activity=picked(LapseKind.ACTIVITY),
            physical=PhysicalLapseSettings(
                enabled=physical.enabled, warn_days=physical.warn_days
            ),
            meetings=MeetingLapseSettings(
                enabled=meetings.enabled,
                min_pct=stored.meetings_min_pct,
                months=stored.meetings_months,
                grace_days=meetings.grace_days,
            ),
            dues=LapseRuleSettings(
                enabled=dues.enabled,
                warn_days=dues.warn_days,
                grace_days=dues.grace_days,
            ),
        )
