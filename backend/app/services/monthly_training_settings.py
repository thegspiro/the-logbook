"""The monthly training email settings on ``ComplianceConfig.monthly_emails``.

One canonical shape (pitfall #20), produced by :func:`normalize_monthly_emails`
on every write and on every read::

    {
      "member_summary":   {"enabled": bool, "expiring_within_days": int},
      "officer_report":   {"enabled": bool, "positions": [str, ...]},
      "chief_escalation": {"enabled": bool, "positions": [str, ...]},
    }

The column is free-form JSON, so the reader never trusts it: anything
malformed turns an email off or falls back to a default rather than raising
inside the scheduled task, where an exception would cost the department every
email instead of one setting (pitfall #19). NULL — every department before
this feature — reads as all three off.
"""

from typing import Any, Literal, Optional

from app.models.compliance_config import ComplianceConfig

MonthlyEmailKey = Literal["member_summary", "officer_report", "chief_escalation"]

MONTHLY_EMAIL_KEYS: tuple[MonthlyEmailKey, ...] = (
    "member_summary",
    "officer_report",
    "chief_escalation",
)

#: Office keys or position slugs, as ``position_recipients.current_holder_ids``
#: takes them; ``chief`` expands to the seeded ``fire_chief`` slug.
DEFAULT_POSITIONS: dict[str, list[str]] = {
    "officer_report": ["training_officer"],
    "chief_escalation": ["chief"],
}

DEFAULT_EXPIRING_WITHIN_DAYS = 90
MIN_EXPIRING_WITHIN_DAYS = 1
MAX_EXPIRING_WITHIN_DAYS = 365


def _enabled(section: Any) -> bool:
    return isinstance(section, dict) and section.get("enabled") is True


def _expiring_within_days(section: Any) -> int:
    days = section.get("expiring_within_days") if isinstance(section, dict) else None
    # bool is an int subclass; True must not read as one day.
    if (
        isinstance(days, int)
        and not isinstance(days, bool)
        and MIN_EXPIRING_WITHIN_DAYS <= days <= MAX_EXPIRING_WITHIN_DAYS
    ):
        return days
    return DEFAULT_EXPIRING_WITHIN_DAYS


def _positions(section: Any, key: str) -> list[str]:
    raw = section.get("positions") if isinstance(section, dict) else None
    positions: list[str] = []
    if isinstance(raw, list):
        for entry in raw:
            if (
                isinstance(entry, str)
                and entry.strip()
                and entry.strip() not in positions
            ):
                positions.append(entry.strip())
    return positions or list(DEFAULT_POSITIONS[key])


def normalize_monthly_emails(raw: Any) -> dict[str, Any]:
    """The canonical settings for any stored or submitted value. Never raises."""
    source = raw if isinstance(raw, dict) else {}
    member = source.get("member_summary")
    officer = source.get("officer_report")
    chief = source.get("chief_escalation")
    return {
        "member_summary": {
            "enabled": _enabled(member),
            "expiring_within_days": _expiring_within_days(member),
        },
        "officer_report": {
            "enabled": _enabled(officer),
            "positions": _positions(officer, "officer_report"),
        },
        "chief_escalation": {
            "enabled": _enabled(chief),
            "positions": _positions(chief, "chief_escalation"),
        },
    }


def monthly_email_enabled(
    config: Optional[ComplianceConfig], key: MonthlyEmailKey
) -> bool:
    """Whether the department has turned on the monthly email *key*."""
    if config is None:
        return False
    settings = normalize_monthly_emails(getattr(config, "monthly_emails", None))
    return bool(settings[key]["enabled"])
