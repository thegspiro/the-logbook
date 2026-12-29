"""The dashboard's "Your work" section, and a member's choice of its areas.

An *area* is one part of the department's work (shifts, training, gear). Which
areas a member can have is decided by their permissions and the department's
modules (``app/services/dashboard_work_service.py``). ``User.dashboard_work``
only records the member's preference among those: the order, and which to hide.

The stored JSON is free-form, so it is read through ``normalize_work_layout``,
which drops a bad entry rather than raising: this is read on every dashboard
load (pitfall #19).
"""

from typing import Any, Literal, Optional, Sequence, get_args

from pydantic import BaseModel, ConfigDict, Field, field_validator

WorkAreaId = Literal[
    "scheduling",
    "apparatus",
    "training",
    "events",
    "members",
    "gear",
    "facilities",
    "finance",
    "grants",
    "communications",
]

#: The built-in order, used after a member's own choice and their positions'.
WORK_AREA_IDS: tuple[WorkAreaId, ...] = get_args(WorkAreaId)


class WorkAreaPreference(BaseModel):
    """One area's place in a member's layout."""

    id: WorkAreaId
    visible: bool = True

    model_config = ConfigDict(extra="forbid")


class DashboardWorkLayout(BaseModel):
    """A member's areas in display order, written as a whole."""

    areas: list[WorkAreaPreference] = Field(default_factory=list)

    model_config = ConfigDict(extra="forbid")

    @field_validator("areas")
    @classmethod
    def _validate_areas(cls, v: list[WorkAreaPreference]) -> list[WorkAreaPreference]:
        ids = [area.id for area in v]
        if len(set(ids)) != len(ids):
            raise ValueError("An area can appear only once in a layout")
        return v


class WorkItem(BaseModel):
    """Something waiting on the member, and the page that settles it."""

    key: str
    area: WorkAreaId
    title: str
    detail: str = ""
    action_label: str
    href: str
    severity: Literal["critical", "warning"] = "warning"
    count: int


class WorkFigure(BaseModel):
    """A number that asks for follow-up or is measured against a target."""

    key: str
    area: WorkAreaId
    label: str
    #: Pre-formatted, because the unit belongs with the number.
    value: str
    context: str = ""


class DashboardWork(BaseModel):
    """The whole section for the calling member.

    ``areas`` lists every area the member may have, hidden ones included, so
    the choosing screen can offer them. It is empty for a member with no
    department duties, and the dashboard then shows no section.
    ``unavailable`` names the areas something could not be read for: an area
    missing from ``items`` is clear only if it is not in there.
    """

    titles: list[str]
    areas: list[WorkAreaPreference]
    personal: bool
    items: list[WorkItem]
    figures: list[WorkFigure]
    unavailable: list[WorkAreaId]


def normalize_work_layout(stored: object) -> Optional[DashboardWorkLayout]:
    """The stored value as a layout, or ``None`` when nothing usable is there."""
    if not isinstance(stored, dict):
        return None
    raw = stored.get("areas")
    areas: list[WorkAreaPreference] = []
    seen: set[str] = set()
    for entry in raw if isinstance(raw, list) else []:
        if not isinstance(entry, dict):
            continue
        area_id = entry.get("id")
        if area_id not in WORK_AREA_IDS or area_id in seen:
            continue
        visible = entry.get("visible", True)
        areas.append(
            WorkAreaPreference(
                id=area_id, visible=visible if type(visible) is bool else True
            )
        )
        seen.add(area_id)
    return DashboardWorkLayout(areas=areas) if areas else None


def resolve_work_areas(
    available: set[WorkAreaId], default_order: Sequence[WorkAreaId], stored: object
) -> list[WorkAreaPreference]:
    """The areas a member may have, in their order.

    An area the saved layout does not name (gained with a new position) is
    appended visible, so a new duty is never silently hidden.
    """
    personal = normalize_work_layout(stored)
    chosen = personal.areas if personal else []
    present = {area.id for area in chosen}
    areas = chosen + [
        WorkAreaPreference(id=area_id)
        for area_id in default_order
        if area_id not in present
    ]
    return [area for area in areas if area.id in available]


def merged_work_layout(layout: DashboardWorkLayout, stored: object) -> dict[str, Any]:
    """The dict to store: what was sent, then earlier choices it left out.

    The screen lists only the areas the member can have today. Keeping the
    rest means a module switched off and on again, or a position given back,
    finds the member's choice intact.
    """
    earlier = normalize_work_layout(stored)
    sent = {area.id for area in layout.areas}
    kept = [area for area in earlier.areas if area.id not in sent] if earlier else []
    return DashboardWorkLayout(areas=[*layout.areas, *kept]).model_dump(mode="json")
