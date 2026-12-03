"""
History on the department's public website.

The website decides nothing about History. Which parts are shown is read from
History's own "public website" switches, and every value comes from
:class:`HistoryPublicService`, which reads each record's cleared public copy.
This module only chooses which of those parts the website has pages for and
turns the service's answers into words for a template: the same records the
portal API serves, so the two cannot disagree (CLAUDE.md pitfall #29).
"""

from datetime import date
from typing import Any, Iterable, Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.history import DatePrecision
from app.services.history_public_service import (
    TYPE_HONOR_ROLL,
    TYPE_PEOPLE,
    TYPE_TIMELINE,
    TYPE_TODAY,
    HistoryPublicService,
    PublicRecords,
)

HISTORY_MODULE = "history"

#: The parts of History the website has pages for, in the order the History
#: page lists them. Photos, documents, events, apparatus and articles are
#: public through the portal API only until the website can serve their files.
WEBSITE_PARTS = (TYPE_TODAY, TYPE_TIMELINE, TYPE_HONOR_ROLL, TYPE_PEOPLE)

PEOPLE_PER_PAGE = 50

#: The most people the sitemap names; the rest are reached through the list.
SITEMAP_PEOPLE = 1000


async def website_history_parts(
    db: AsyncSession, organization_id: str, enabled_modules: Iterable[str]
) -> frozenset[str]:
    """The parts of History the website may show right now: those History has
    switched on for the public, of the ones the website has pages for. Empty
    while the History module is off."""
    if HISTORY_MODULE not in enabled_modules:
        return frozenset()
    service = HistoryPublicService(db)
    settings = await service.settings(organization_id)
    return frozenset(part for part in WEBSITE_PARTS if service.is_on(settings, part))


def _as_date(value: Any) -> Optional[date]:
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def written_date(value: Any, precision: Any = None, circa: Any = False) -> str:
    """A partly known date in words: "March 4, 1950", "March 1950", "1950",
    each with "c." before it when the date is approximate. A date stored with
    no precision is known to its year, as the archive treats it. Empty for no
    date."""
    day = _as_date(value)
    if day is None:
        return ""
    known = getattr(precision, "value", precision) or DatePrecision.YEAR.value
    if known == DatePrecision.DAY.value:
        # The day number is formatted by hand: strftime's unpadded day is
        # spelled differently on different platforms.
        text = f"{day:%B} {day.day}, {day.year}"
    elif known == DatePrecision.MONTH.value:
        text = f"{day:%B} {day.year}"
    else:
        text = str(day.year)
    return f"c. {text}" if circa else text


def _text(value: Any) -> Optional[str]:
    """A cleared copy is JSON; anything in it that is not text is not shown."""
    if not isinstance(value, str):
        return None
    return value.strip() or None


def _entry_view(entry: dict[str, Any], people_on: bool) -> dict[str, Any]:
    start = written_date(entry["date"], entry["precision"], entry["circa"])
    end = written_date(entry["end_date"], entry["end_precision"], entry["end_circa"])
    person = entry["record_type"] == "member" and people_on
    return {
        "when": f"{start} to {end}" if end and end != start else start,
        "label": entry["label"],
        "detail": _text(entry["detail"]),
        "kind": _text(entry["event_type_name"]),
        "path": f"/history/people/{entry['record_id']}" if person else None,
        "years_ago": entry.get("years_ago"),
        "anniversary": entry.get("anniversary_label"),
    }


async def today_view(
    service: HistoryPublicService, records: PublicRecords, today: date
) -> Optional[dict[str, Any]]:
    """ "Today in history", or this week's anniversaries on a quiet day, or
    ``None`` when there is nothing to say."""
    answer = await service.today(records, today)
    if answer["mode"] == "none":
        return None
    people_on = service.is_on(records.settings, TYPE_PEOPLE)
    return {
        "heading": (
            "Today in history" if answer["mode"] == "today" else "This week in history"
        ),
        "week": answer["mode"] == "week",
        "entries": [
            {
                **_entry_view(entry, people_on),
                # On the day itself every entry falls on today; only a week's
                # worth needs each one's day said.
                **({} if answer["mode"] == "week" else {"anniversary": None}),
            }
            for entry in answer["entries"]
        ],
    }


async def timeline_view(
    service: HistoryPublicService, records: PublicRecords, decade: Optional[int]
) -> Optional[dict[str, Any]]:
    """One decade of the timeline and the decades there are to choose from.

    With no decade named, the earliest one that has entries. ``None`` for a
    decade the timeline has nothing in, which is then no page at all.
    """
    decades = await service.decades(records)
    if not decades:
        return (
            {"decade": None, "decades": [], "entries": []} if decade is None else None
        )
    chosen = decades[0]["decade"] if decade is None else decade
    entries = await service.timeline(records, chosen)
    if not entries:
        return None
    people_on = service.is_on(records.settings, TYPE_PEOPLE)
    return {
        "decade": chosen,
        "decades": [
            {
                "decade": item["decade"],
                "count": item["count"],
                "current": item["decade"] == chosen,
            }
            for item in decades
        ],
        "entries": [_entry_view(entry, people_on) for entry in entries],
    }


def _person_brief(summary: dict[str, Any], linked: bool) -> dict[str, Any]:
    return {
        "name": _text(summary.get("display_name")) or "Name not recorded",
        "service_years": _text(summary.get("service_years")),
        "titles": [t for t in summary.get("titles") or [] if isinstance(t, str)],
        "line_of_duty": bool(summary.get("is_line_of_duty_death")),
        "path": f"/history/people/{summary['id']}" if linked else None,
    }


async def honor_roll_view(
    service: HistoryPublicService, records: PublicRecords
) -> list[dict[str, Any]]:
    """The fallen, in the order of their deaths. A name links to the person's
    page only while the people section is itself public."""
    people_on = service.is_on(records.settings, TYPE_PEOPLE)
    return [
        {
            **_person_brief(item, people_on),
            "died": written_date(
                item.get("death_date"),
                item.get("death_date_precision"),
                item.get("death_date_circa"),
            ),
            "circumstances": _text(item.get("death_circumstances")),
        }
        for item in await service.honor_roll(records)
    ]


async def people_view(
    service: HistoryPublicService, records: PublicRecords, page: int
) -> tuple[list[dict[str, Any]], int]:
    """One page of the people whose records are public, by surname, and how
    many there are in all."""
    listed = await service.list_people(
        records, None, PEOPLE_PER_PAGE, (page - 1) * PEOPLE_PER_PAGE
    )
    return [_person_brief(item, True) for item in listed["items"]], listed["total"]


def _period(period: dict[str, Any]) -> Optional[str]:
    start = written_date(
        period.get("start_date"),
        period.get("start_precision"),
        period.get("start_circa"),
    )
    end = (
        "present"
        if period.get("is_ongoing")
        else written_date(
            period.get("end_date"), period.get("end_precision"), period.get("end_circa")
        )
    )
    if start and end:
        return start if start == end else f"{start} to {end}"
    if start:
        return f"From {start}"
    return f"Until {end}" if end else None


def person_view(
    service: HistoryPublicService, records: PublicRecords, member_id: str
) -> Optional[dict[str, Any]]:
    """One person's public record, or ``None`` when the website may not show
    them."""
    # The people are loaded for the Honor Roll too, so the switch is asked
    # here and not inferred from somebody being in the list.
    person = (
        records.people.get(member_id)
        if service.is_on(records.settings, TYPE_PEOPLE)
        else None
    )
    if person is None:
        return None
    view = service.person_view(person)
    facts = [
        ("Known as", _text(view.get("nickname"))),
        ("Badge number", _text(view.get("badge_number"))),
        ("Years of service", _text(view.get("service_years"))),
        (
            "Died",
            written_date(
                view.get("death_date"),
                view.get("death_date_precision"),
                view.get("death_date_circa"),
            )
            or None,
        ),
        ("Burial", _text(view.get("burial_location"))),
    ]
    return {
        **_person_brief(view, False),
        "memorial": bool(view.get("is_memorial")),
        "facts": [(label, value) for label, value in facts if value],
        "periods": [
            text
            for text in (_period(period) for period in view["service_periods"])
            if text
        ],
        "circumstances": _text(view.get("death_circumstances")),
        # Rendered from the cleared copy's Markdown by the archive's own
        # renderer, which cleans its output against an allowlist.
        "biography_html": view.get("biography_html"),
    }


def people_paths(records: PublicRecords) -> list[str]:
    """The address of each public person, for the sitemap. Called only
    while the people section is public."""
    return [f"/history/people/{member_id}" for member_id in sorted(records.people)][
        :SITEMAP_PEOPLE
    ]
