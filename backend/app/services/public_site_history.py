"""
History on the department's public website.

The website decides nothing about History. Which parts are shown is read from
History's own "public website" switches, and every value comes from
:class:`HistoryPublicService`, which reads each record's cleared public copy.
This module only chooses which of those parts the website has pages for and
turns the service's answers into words for a template: the same records the
portal API serves, so the two cannot disagree (CLAUDE.md pitfall #29).
"""

from datetime import date, datetime, timezone, tzinfo
from typing import Any, Iterable, Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.history import DatePrecision, MediaKind
from app.services import history_public_links as links
from app.services.history_public_service import (
    _DISPOSITION_TEXT,
    TYPE_APPARATUS,
    TYPE_ARTICLES,
    TYPE_DOCUMENTS,
    TYPE_EVENTS,
    TYPE_HONOR_ROLL,
    TYPE_PEOPLE,
    TYPE_PHOTOS,
    TYPE_STATIONS,
    TYPE_TIMELINE,
    TYPE_TODAY,
    HistoryPublicService,
    PublicRecords,
)
from app.services.history_timeline_service import station_fate_text
from app.services.public_site_service import paragraphs

HISTORY_MODULE = "history"

#: The parts of History whose records each have a list and a page of their
#: own: the part, its name on the website, and the last piece of its address.
SECTIONS: tuple[tuple[str, str, str], ...] = (
    (TYPE_ARTICLES, "Articles", "articles"),
    (TYPE_EVENTS, "Events", "events"),
    (TYPE_PHOTOS, "Photos and recordings", "photos"),
    (TYPE_DOCUMENTS, "Documents", "documents"),
    (TYPE_APPARATUS, "Apparatus", "apparatus"),
    (TYPE_STATIONS, "Stations", "stations"),
)
SECTION_BY_SLUG = {slug: (kind, label) for kind, label, slug in SECTIONS}
_SLUG = {kind: slug for kind, _, slug in SECTIONS}

#: The parts of History the website has pages for.
WEBSITE_PARTS = (
    TYPE_TODAY,
    TYPE_TIMELINE,
    TYPE_HONOR_ROLL,
    TYPE_PEOPLE,
    *(kind for kind, _, _ in SECTIONS),
)

RECORDS_PER_PAGE = 24

#: Where the website serves a file History's signed link names. The link is
#: issued for the portal API's address, which the website's port does not
#: carry; the token after it is the same.
FILES_PATH = "/history/files/"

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


def _entry_path(entry: dict[str, Any], records: PublicRecords) -> Optional[str]:
    """The page of the record a timeline entry is about, when it has one the
    website may open."""
    record_type, record_id = entry["record_type"], entry["record_id"]
    if record_type == "member":
        on = HistoryPublicService.is_on(records.settings, TYPE_PEOPLE)
        return f"/history/people/{record_id}" if on else None
    if record_type == "event" and record_id in records.events:
        return f"/history/events/{record_id}"
    if record_type == "apparatus" and record_id in records.apparatus:
        return f"/history/apparatus/{record_id}"
    if record_type == "station" and record_id in records.stations:
        return f"/history/stations/{record_id}"
    return None


def _entry_view(entry: dict[str, Any], records: PublicRecords) -> dict[str, Any]:
    start = written_date(entry["date"], entry["precision"], entry["circa"])
    end = written_date(entry["end_date"], entry["end_precision"], entry["end_circa"])
    return {
        "when": f"{start} to {end}" if end and end != start else start,
        "label": entry["label"],
        "detail": _text(entry["detail"]),
        "kind": _text(entry["event_type_name"]),
        "path": _entry_path(entry, records),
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
    return {
        "heading": (
            "Today in history" if answer["mode"] == "today" else "This week in history"
        ),
        "week": answer["mode"] == "week",
        "entries": [
            {
                **_entry_view(entry, records),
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
        "entries": [_entry_view(entry, records) for entry in entries],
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


# ----------------------------------------------------------------------
# Records with a list and a page of their own
# ----------------------------------------------------------------------


def file_path(url: Any) -> Optional[str]:
    """A signed file link, as the website addresses it."""
    if not isinstance(url, str) or not url.startswith(links.FILES_PATH):
        return None
    return FILES_PATH + url[len(links.FILES_PATH) :]


def _names(values: Any) -> list[str]:
    return [v.strip() for v in values or [] if isinstance(v, str) and v.strip()]


def _span(view: dict[str, Any], start: str, end: str) -> str:
    opening = written_date(
        view.get(f"{start}_date"),
        view.get(f"{start}_precision"),
        view.get(f"{start}_circa"),
    )
    closing = written_date(
        view.get(f"{end}_date"), view.get(f"{end}_precision"), view.get(f"{end}_circa")
    )
    return f"{opening} to {closing}" if closing and closing != opening else opening


def _taken(view: dict[str, Any]) -> str:
    return written_date(
        view.get("taken_date"),
        view.get("taken_date_precision"),
        view.get("taken_date_circa"),
    )


def _joined(*parts: Any) -> Optional[str]:
    return " · ".join(str(p) for p in parts if p) or None


def _facts(*pairs: tuple[str, Any]) -> list[tuple[str, str]]:
    return [(label, str(value)) for label, value in pairs if value]


def _section(heading: str, **content: Any) -> Optional[dict[str, Any]]:
    """A headed part of a record's page, or nothing when it would be empty."""
    if not any(content.values()):
        return None
    return {"heading": heading, "paragraphs": [], "items": [], "links": [], **content}


_MEDIA_KIND = {MediaKind.AUDIO.value: "Recording", MediaKind.VIDEO.value: "Film"}


def _media_brief(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": _text(item.get("title")) or "Untitled",
        "path": f"/history/photos/{item['id']}",
        "meta": _joined(_MEDIA_KIND.get(str(item.get("kind"))), _taken(item)),
        "summary": None,
        "thumb": file_path(item.get("thumbnail_url")),
    }


def _document_brief(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": _text(item.get("title")) or "Untitled",
        "path": f"/history/documents/{item['id']}",
        "meta": _joined(_text(item.get("document_type_name")), _taken(item)),
        "summary": None,
        "thumb": file_path(item.get("thumbnail_url")),
    }


def _event_brief(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": _text(item.get("title")) or "Untitled",
        "path": f"/history/events/{item['id']}",
        "meta": _joined(
            _text(item.get("event_type_name")),
            _span(item, "start", "end"),
            _text(item.get("place")),
        ),
        "summary": None,
        "thumb": None,
    }


def _apparatus_brief(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": _text(item.get("name")) or "Unnamed",
        "path": f"/history/apparatus/{item['id']}",
        "meta": _joined(
            _text(item.get("apparatus_type_name")),
            item.get("year"),
            ", ".join(_names(item.get("designations"))),
        ),
        "summary": None,
        "thumb": None,
    }


def _station_brief(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": _text(item.get("name")) or "Unnamed",
        "path": f"/history/stations/{item['id']}",
        "meta": _joined(_text(item.get("number")), _span(item, "opened", "closed")),
        "summary": _text(item.get("address")),
        "thumb": None,
    }


def _local_day(moment: Optional[datetime], zone: tzinfo) -> Optional[str]:
    """The department's calendar date for a stored instant, written out.
    Stored as UTC; MySQL hands it back without a zone."""
    if moment is None:
        return None
    aware = moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)
    return written_date(aware.astimezone(zone).date(), DatePrecision.DAY)


def _article_brief(item: dict[str, Any], zone: tzinfo) -> dict[str, Any]:
    return {
        "title": _text(item.get("title")) or "Untitled",
        "path": f"/history/articles/{item['id']}",
        "meta": _joined(
            _text(item.get("byline")),
            _local_day(item.get("published_at"), zone),
        ),
        "summary": _text(item.get("summary")),
        "thumb": file_path((item.get("cover") or {}).get("thumbnail_url")),
    }


async def section_list(
    service: HistoryPublicService,
    records: PublicRecords,
    kind: str,
    page: int,
    zone: tzinfo,
) -> tuple[list[dict[str, Any]], int]:
    """One page of a part's public records, in the order the portal API gives
    them, and how many there are in all."""
    offset = (page - 1) * RECORDS_PER_PAGE
    if kind == TYPE_ARTICLES:
        listed = await service.list_articles(records, RECORDS_PER_PAGE, offset)
        return [_article_brief(item, zone) for item in listed["items"]], listed["total"]
    lister, brief = {
        TYPE_PHOTOS: (service.list_media, _media_brief),
        TYPE_DOCUMENTS: (service.list_documents, _document_brief),
        TYPE_EVENTS: (service.list_events, _event_brief),
        TYPE_APPARATUS: (service.list_apparatus, _apparatus_brief),
        TYPE_STATIONS: (service.list_stations, _station_brief),
    }[kind]
    listed = await lister(records, None, RECORDS_PER_PAGE, offset)
    return [brief(item) for item in listed["items"]], listed["total"]


def _record(title: Any, fallback: str = "Untitled", **parts: Any) -> dict[str, Any]:
    return {
        "title": _text(title) or fallback,
        "subtitle": None,
        "meta": None,
        "summary": None,
        "image": None,
        "file": None,
        "facts": [],
        # A fact's value links here when its label has an entry.
        "fact_paths": {},
        "blocks": [],
        **parts,
        "sections": [s for s in parts.get("sections", []) if s],
    }


def _catalogue(view: dict[str, Any]) -> list[Optional[dict[str, Any]]]:
    """What a photo and a document say alike."""
    return [
        _section("Description", paragraphs=paragraphs(view.get("description"))),
        _section("Transcription", paragraphs=paragraphs(view.get("transcription"))),
        _section("People", items=_names(view.get("tags"))),
        _section("Apparatus", items=_names(view.get("apparatus"))),
        _section("Stations", items=_names(view.get("stations"))),
    ]


def _media_record(view: dict[str, Any]) -> dict[str, Any]:
    title = _text(view.get("title")) or "Untitled"
    display = file_path(view.get("image_url"))
    return _record(
        title,
        meta=_joined(_MEDIA_KIND.get(str(view.get("kind"))), _taken(view)),
        image={"src": display, "alt": title} if display else None,
        facts=_facts(
            ("Place", _text(view.get("place"))),
            ("Made by", _text(view.get("creator"))),
            ("Source", _text(view.get("source_name"))),
            ("Rights", _text(view.get("rights_note"))),
        ),
        sections=_catalogue(view),
    )


def _document_record(view: dict[str, Any]) -> dict[str, Any]:
    readable = file_path(view.get("file_url"))
    return _record(
        view.get("title"),
        meta=_joined(_text(view.get("document_type_name")), _taken(view)),
        file={"label": "Open the document", "href": readable} if readable else None,
        facts=_facts(
            ("Author", _text(view.get("author"))),
            ("Recipient", _text(view.get("recipient"))),
            ("Place", _text(view.get("place"))),
            ("Made by", _text(view.get("creator"))),
            ("Source", _text(view.get("source_name"))),
            ("Rights", _text(view.get("rights_note"))),
        ),
        sections=_catalogue(view),
    )


def _station_path(station_id: Any) -> Optional[str]:
    """The station's page, when the view gives an id to link to: the portal
    gives one only while the station is public and its part is on."""
    return f"/history/stations/{station_id}" if station_id else None


def _event_record(view: dict[str, Any]) -> dict[str, Any]:
    people = [
        _joined(_text(p.get("display_name")), _text(p.get("role")))
        for p in view.get("people") or []
        if isinstance(p, dict)
    ]
    return _record(
        view.get("title"),
        meta=_joined(_text(view.get("event_type_name")), _span(view, "start", "end")),
        facts=_facts(
            ("Place", _text(view.get("place"))),
            ("Station", _text(view.get("station_name"))),
            ("Source", _text(view.get("source_name"))),
        ),
        fact_paths={
            label: path
            for label, path in (("Station", _station_path(view.get("station_id"))),)
            if path
        },
        sections=[
            _section("Description", paragraphs=paragraphs(view.get("description"))),
            _section("People", items=[p for p in people if p]),
            _section("Apparatus", items=_names(view.get("apparatus"))),
            _section("Photos", links=[_media_brief(p) for p in view["photos"]]),
            _section(
                "Documents", links=[_document_brief(d) for d in view["documents"]]
            ),
        ],
    )


def _designation(held: dict[str, Any]) -> Optional[dict[str, Any]]:
    """One designation period, as the parts of a list item: the station's
    name links to its page when the view gives an id."""
    station = _text(held.get("station_name"))
    parts = [
        (text, path)
        for text, path in (
            (_text(held.get("designation")), None),
            (station, _station_path(held.get("station_id")) if station else None),
            (_span(held, "start", "end"), None),
        )
        if text
    ]
    return {"parts": parts} if parts else None


def _apparatus_record(view: dict[str, Any]) -> dict[str, Any]:
    def measure(key: str, unit: str) -> Optional[str]:
        return f"{view[key]} {unit}" if view.get(key) else None

    held = [_designation(d) for d in view.get("designations") or []]
    return _record(
        view.get("name"),
        "Unnamed",
        meta=_joined(_text(view.get("apparatus_type_name")), view.get("year")),
        facts=_facts(
            ("Make", _text(view.get("make"))),
            ("Model", _text(view.get("model"))),
            ("Body builder", _text(view.get("body_builder"))),
            ("Pump", measure("pump_gpm", "gallons a minute")),
            ("Tank", measure("tank_gallons", "gallons")),
            ("Ladder", measure("ladder_feet", "feet")),
            ("Entered service", _span(view, "in_service", "in_service")),
            ("Left service", _span(view, "out_of_service", "out_of_service")),
            ("What became of it", _DISPOSITION_TEXT.get(str(view.get("disposition")))),
            ("Where it is now", _text(view.get("current_location"))),
            ("Source", _text(view.get("source_name"))),
        ),
        sections=[
            _section("Description", paragraphs=paragraphs(view.get("description"))),
            _section("Designations", items=[d for d in held if d]),
        ],
    )


def _station_name(held: dict[str, Any]) -> Optional[str]:
    return _joined(
        _text(held.get("name")), _text(held.get("number")), _span(held, "start", "end")
    )


def _station_record(view: dict[str, Any], zone: tzinfo) -> dict[str, Any]:
    names = [_station_name(n) for n in view.get("names") or []]
    return _record(
        view.get("name"),
        "Unnamed",
        meta=_joined(_text(view.get("number")), _span(view, "opened", "closed")),
        facts=_facts(
            ("Address", _text(view.get("address"))),
            ("Opened", _span(view, "opened", "opened")),
            ("Closed", _span(view, "closed", "closed")),
            (
                "What became of it",
                station_fate_text(view.get("fate")),
            ),
            ("In use today as", _text(view.get("current_use"))),
            ("Source", _text(view.get("source_name"))),
        ),
        sections=[
            _section("Description", paragraphs=paragraphs(view.get("description"))),
            _section("Names and numbers", items=[n for n in names if n]),
            _section("Events", links=[_event_brief(e) for e in view["events"]]),
            _section(
                "Apparatus", links=[_apparatus_brief(a) for a in view["apparatus"]]
            ),
            _section("Photos", links=[_media_brief(p) for p in view["photos"]]),
            _section(
                "Documents", links=[_document_brief(d) for d in view["documents"]]
            ),
            _section(
                "Articles", links=[_article_brief(a, zone) for a in view["articles"]]
            ),
        ],
    )


def _photo_in_article(photo: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    display = file_path((photo or {}).get("image_url"))
    if photo is None or display is None:
        return None
    return {"src": display, "alt": _text(photo.get("title")) or "Photograph"}


def _article_record(view: dict[str, Any], zone: tzinfo) -> dict[str, Any]:
    blocks: list[dict[str, Any]] = []
    for block in view["blocks"]:
        if block["kind"] == "text":
            # Cleaned by the service against the archive's allowlist.
            blocks.append({"kind": "text", "html": block["html"]})
            continue
        image = _photo_in_article(block["photo"])
        if image is not None:
            blocks.append(
                {"kind": "photo", "image": image, "caption": _text(block["caption"])}
            )
    pdf = file_path(view.get("pdf_url"))
    return _record(
        view.get("title"),
        subtitle=_text(view.get("subtitle")),
        meta=_joined(
            _text(view.get("byline")),
            _local_day(view.get("published_at"), zone),
        ),
        summary=_text(view.get("summary")),
        image=_photo_in_article(view.get("cover")),
        file={"label": "Open as a PDF", "href": pdf} if pdf else None,
        blocks=blocks,
        sections=[
            _section("People", items=_names(view.get("people"))),
            _section("Apparatus", items=_names(view.get("apparatus"))),
            _section("Stations", items=_names(view.get("stations"))),
            _section("Events", links=[_event_brief(e) for e in view["events"]]),
            _section(
                "Documents", links=[_document_brief(d) for d in view["documents"]]
            ),
            _section("Sources", items=_names(view.get("citations"))),
        ],
    )


async def section_record(
    service: HistoryPublicService,
    records: PublicRecords,
    kind: str,
    record_id: str,
    zone: tzinfo,
) -> Optional[dict[str, Any]]:
    """One public record's page, or ``None`` when the website may not show
    it. A part that is switched off loaded no records, so it has none."""
    if kind == TYPE_PHOTOS:
        media = records.media.get(record_id)
        return _media_record(service.media_view(media)) if media else None
    if kind == TYPE_DOCUMENTS:
        document = records.documents.get(record_id)
        return _document_record(service.document_view(document)) if document else None
    if kind == TYPE_EVENTS:
        event = records.events.get(record_id)
        return _event_record(service.event_view(event, records)) if event else None
    if kind == TYPE_APPARATUS:
        truck = records.apparatus.get(record_id)
        return (
            _apparatus_record(service.apparatus_view(truck, records)) if truck else None
        )
    if kind == TYPE_STATIONS:
        station = records.stations.get(record_id)
        if station is None:
            return None
        return _station_record(await service.station_view(station, records), zone)
    article = records.articles.get(record_id)
    if article is None:
        return None
    return _article_record(await service.article_view(article, records), zone)


def section_paths(records: PublicRecords) -> list[str]:
    """The address of each public record that has a page, for the sitemap.
    A part that is switched off loaded no records and adds none."""
    by_kind: dict[str, dict[str, Any]] = {
        TYPE_ARTICLES: records.articles,
        TYPE_EVENTS: records.events,
        TYPE_PHOTOS: records.media,
        TYPE_DOCUMENTS: records.documents,
        TYPE_APPARATUS: records.apparatus,
        TYPE_STATIONS: records.stations,
    }
    return [
        f"/history/{_SLUG[kind]}/{record_id}"
        for kind, found in by_kind.items()
        for record_id in sorted(found)
    ][:SITEMAP_PEOPLE]
