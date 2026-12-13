"""The department's switches and timing for the outreach reminder emails.

Owner decisions, 2026-12-12. Two reminders go to an outreach event's
organizers and the Community Outreach Managers, each switched on by default
and timed in Event settings → Outreach Reminders:

* **Roles still open** — ``unfilled_roles_days_before`` days before the event,
  while its volunteer signup sheet has essential roles open
  (``outreach_unfilled_roles_service``);
* **Close-out** — ``closeout_days_after`` days after it ends, while its guest
  headcount or "How it went" is unrecorded
  (``guest_headcount_reminder_service``).

Read defensively (CLAUDE.md pitfall #19): stored settings are free-form JSON,
and a bad value falls back to the default rather than raising inside a
scheduled task, which would stop every department's reminders.
"""

from dataclasses import dataclass
from typing import Any

SETTINGS_KEY = "outreach_reminders"

# Mirrored by OUTREACH_REMINDER_DAYS_* in frontend/src/constants/config.ts.
DAYS_MIN = 1
DAYS_MAX = 30

DEFAULTS: dict[str, Any] = {
    "unfilled_roles_enabled": True,
    "unfilled_roles_days_before": 3,
    "closeout_enabled": True,
    "closeout_days_after": 1,
}


@dataclass(frozen=True)
class OutreachReminderSettings:
    unfilled_roles_enabled: bool
    unfilled_roles_days_before: int
    closeout_enabled: bool
    closeout_days_after: int


def _flag(value: Any, default: bool) -> bool:
    return value if isinstance(value, bool) else default


def _days(value: Any, default: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        return default
    return value if DAYS_MIN <= value <= DAYS_MAX else default


def outreach_reminder_settings(org: Any) -> OutreachReminderSettings:
    """The organization's reminder settings, with defaults for anything unset
    or unreadable."""
    events = (getattr(org, "settings", None) or {}).get("events") or {}
    stored = events.get(SETTINGS_KEY)
    stored = stored if isinstance(stored, dict) else {}
    return OutreachReminderSettings(
        unfilled_roles_enabled=_flag(
            stored.get("unfilled_roles_enabled"), DEFAULTS["unfilled_roles_enabled"]
        ),
        unfilled_roles_days_before=_days(
            stored.get("unfilled_roles_days_before"),
            DEFAULTS["unfilled_roles_days_before"],
        ),
        closeout_enabled=_flag(
            stored.get("closeout_enabled"), DEFAULTS["closeout_enabled"]
        ),
        closeout_days_after=_days(
            stored.get("closeout_days_after"), DEFAULTS["closeout_days_after"]
        ),
    )
