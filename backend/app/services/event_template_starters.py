"""Starter outreach templates a department can add to its own (2026-12-11).

Event templates were empty on a new installation: the programmes most
departments run (a station tour, a school visit) were described in the wiki
and had to be typed in by hand. These are offered on the templates page and
copied into the department's templates only when a manager adds one, so
nothing is written to a department that did not ask for it, and an added
template is the department's own to edit or remove.

Roles are named by the default ``events.outreach_roles`` values. A department
that removed or renamed one gets the starter without that role
(``available_roles``): adding a starter never fails over a vocabulary the
department changed, and the listing says which roles it will leave out.
"""

from typing import Any, Iterable, Optional

from app.models.event import EventType
from app.models.user import Organization
from app.services.event_request_service import describe_roles, get_outreach_roles
from app.utils.outreach_roles import normalize_staffing_roles, role_label

_PUBLIC_EDUCATION = EventType.PUBLIC_EDUCATION.value

STARTER_TEMPLATES: list[dict[str, Any]] = [
    {
        "key": "station_tour",
        "name": "Station Tour",
        "description": (
            "A guided walk through the station and its apparatus for a "
            "school, scout or community group."
        ),
        "event_type": _PUBLIC_EDUCATION,
        "default_duration_minutes": 60,
        "default_volunteer_setup_minutes": 15,
        "staffing_roles": [
            {"role": "tour_guide", "count": 2, "essential": True},
            {"role": "greeter", "count": 1, "essential": False},
        ],
    },
    {
        "key": "school_visit",
        "name": "School Fire Safety Visit",
        "description": (
            "A classroom or assembly visit: fire safety basics, gear "
            "demonstration and a look at the apparatus."
        ),
        "event_type": _PUBLIC_EDUCATION,
        "default_duration_minutes": 90,
        "default_volunteer_setup_minutes": 30,
        "staffing_roles": [
            {"role": "educator", "count": 2, "essential": True},
            {"role": "apparatus_operator", "count": 1, "essential": True},
            {"role": "demonstrator", "count": 1, "essential": False},
        ],
    },
    {
        "key": "cpr_class",
        "name": "CPR / First Aid Class",
        "description": (
            "A hands-on community class led by an instructor, with helpers "
            "at the practice stations."
        ),
        "event_type": _PUBLIC_EDUCATION,
        "default_duration_minutes": 180,
        "default_volunteer_setup_minutes": 30,
        "staffing_roles": [
            {"role": "educator", "count": 1, "essential": True},
            {"role": "facilitator", "count": 2, "essential": True},
            {"role": "setup_teardown", "count": 1, "essential": False},
        ],
    },
    {
        "key": "smoke_alarm_install",
        "name": "Smoke Alarm Install Day",
        "description": (
            "Crews visit homes to fit smoke alarms and talk through a home "
            "escape plan."
        ),
        "event_type": _PUBLIC_EDUCATION,
        "default_duration_minutes": 240,
        "default_volunteer_setup_minutes": 60,
        "staffing_roles": [
            {"role": "facilitator", "count": 4, "essential": True},
            {"role": "educator", "count": 2, "essential": True},
        ],
    },
    {
        "key": "open_house",
        "name": "Open House",
        "description": (
            "The station opens to the public: tours, demonstrations and "
            "apparatus on display."
        ),
        "event_type": _PUBLIC_EDUCATION,
        "default_duration_minutes": 240,
        "default_volunteer_setup_minutes": 60,
        "staffing_roles": [
            {"role": "greeter", "count": 2, "essential": True},
            {"role": "tour_guide", "count": 3, "essential": True},
            {"role": "demonstrator", "count": 2, "essential": True},
            {"role": "apparatus_operator", "count": 2, "essential": True},
            {"role": "setup_teardown", "count": 2, "essential": False},
        ],
    },
]


def get_starter(key: str) -> Optional[dict[str, Any]]:
    """The starter with this key, or None."""
    return next((s for s in STARTER_TEMPLATES if s["key"] == key), None)


def _split_roles(
    org: Optional[Organization], starter: dict[str, Any]
) -> tuple[list[dict[str, Any]], list[str]]:
    """The starter's roles this department still has, and the ones it does not."""
    configured = get_outreach_roles(org)
    known = {entry["value"] for entry in configured if entry.get("value")}
    roles = normalize_staffing_roles(starter["staffing_roles"])
    available = [role for role in roles if role["role"] in known]
    unavailable = [
        role_label(configured, role["role"])
        for role in roles
        if role["role"] not in known
    ]
    return available, unavailable


def list_starters(
    org: Optional[Organization], active_template_names: Iterable[str]
) -> list[dict[str, Any]]:
    """Every starter as the templates page offers it to this department."""
    taken = {name.strip().casefold() for name in active_template_names}
    listed = []
    for starter in STARTER_TEMPLATES:
        available, unavailable = _split_roles(org, starter)
        listed.append(
            {
                **starter,
                "staffing_roles": available,
                "roles_summary": describe_roles(org, available) if available else "",
                "unavailable_roles": unavailable,
                "already_added": starter["name"].casefold() in taken,
            }
        )
    return listed


def starter_template_data(
    org: Optional[Organization], starter: dict[str, Any]
) -> dict[str, Any]:
    """The template a starter becomes, as ``EventService.create_template`` takes it."""
    available, _unavailable = _split_roles(org, starter)
    data: dict[str, Any] = {
        "name": starter["name"],
        "description": starter["description"],
        "event_type": starter["event_type"],
        "default_title": starter["name"],
        "default_description": starter["description"],
        "default_duration_minutes": starter["default_duration_minutes"],
        "default_volunteer_setup_minutes": starter["default_volunteer_setup_minutes"],
    }
    if available:
        data["staffing_roles"] = available
    return data
