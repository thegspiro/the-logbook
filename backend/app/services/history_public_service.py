"""
The department's History, as its website may show it (phase 7).

Everything here is built from each record's **cleared public copy**
(``public_snapshot``), never from the live record: a draft edit waiting for
the clearance list, a member-only field, research notes or a tag on someone
who is not public cannot reach the website, because none of them is in that
copy. A record is served only while it is published to the public and its
kind is switched on in :class:`HistoryPublicSettings`.

Each view names its fields one by one rather than passing the copy through,
so a field added to a record's copy later is not published by accident.

A link to another record (an event's photos, an article's documents) is given
only when that record is itself public **and** its kind is switched on. Names
the copy holds as text (the people on an event, the apparatus on a photo) were
cleared with the record and are given as text.

Files are named by signed links (``history_public_links``); the endpoint that
serves one re-checks the record with :meth:`HistoryPublicService.file_allowed`.
"""

import calendar
import hashlib
import json
import secrets
from dataclasses import dataclass
from dataclasses import field as dataclass_field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable, Optional, Sequence

from sqlalchemy import and_, case, collate, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.models.history import (
    ApparatusDisposition,
    HistoricalMember,
    HistoryApparatus,
    HistoryArticle,
    HistoryDocument,
    HistoryEvent,
    HistoryMedia,
    HistoryPublicSettings,
    HistoryStation,
    HistoryTitle,
    MediaFileRole,
    MediaKind,
    PublicationLevel,
    PublicWidgetTheme,
    StationFate,
)
from app.services import history_public_links as links
from app.services.history_timeline_service import (
    RECORD_START,
    order_timeline,
    station_fate_text,
    today_days,
)
from app.utils.markdown_render import render_markdown
from app.utils.rich_text import sanitize_html

PUBLIC = PublicationLevel.PUBLIC

TYPE_PEOPLE = "people"
TYPE_HONOR_ROLL = "honor_roll"
TYPE_PHOTOS = "photos"
TYPE_DOCUMENTS = "documents"
TYPE_EVENTS = "events"
TYPE_APPARATUS = "apparatus"
TYPE_ARTICLES = "articles"
TYPE_STATIONS = "stations"
TYPE_TIMELINE = "timeline"
TYPE_TODAY = "today"

#: Each part of the public History API and the switch that opens it.
SWITCHES = {
    TYPE_PEOPLE: "show_people",
    TYPE_HONOR_ROLL: "show_honor_roll",
    TYPE_PHOTOS: "show_photos",
    TYPE_DOCUMENTS: "show_documents",
    TYPE_EVENTS: "show_events",
    TYPE_APPARATUS: "show_apparatus",
    TYPE_ARTICLES: "show_articles",
    TYPE_STATIONS: "show_stations",
    TYPE_TIMELINE: "show_timeline",
    TYPE_TODAY: "show_today",
}

#: "This week in history" looks this many days ahead when today has nothing.
WEEK_AHEAD_DAYS = 7

_DISPOSITION_TEXT = {
    ApparatusDisposition.SOLD.value: "sold",
    ApparatusDisposition.TRADED.value: "traded",
    ApparatusDisposition.SCRAPPED.value: "scrapped",
    ApparatusDisposition.PRESERVED.value: "preserved",
    ApparatusDisposition.MUSEUM.value: "went to a museum",
}


def hash_widget_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _iso_date(value: Any) -> Optional[date]:
    if isinstance(value, date):
        return value
    if isinstance(value, str) and value:
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def _pick(snapshot: dict[str, Any], fields: Iterable[str]) -> dict[str, Any]:
    return {field: snapshot.get(field) for field in fields}


_PERSON_FIELDS = (
    "display_name",
    "first_name",
    "middle_name",
    "last_name",
    "suffix",
    "nickname",
    "badge_number",
    "service_years",
    "titles",
    "is_memorial",
    "is_line_of_duty_death",
    # Present in the copy only when each was set to public itself.
    "death_date",
    "death_date_precision",
    "death_date_circa",
    "death_circumstances",
    "burial_location",
)
_PERIOD_FIELDS = (
    "start_date",
    "start_precision",
    "start_circa",
    "end_date",
    "end_precision",
    "end_circa",
    "is_ongoing",
)
_MEDIA_FIELDS = (
    "title",
    "description",
    "taken_date",
    "taken_date_precision",
    "taken_date_circa",
    "place",
    "creator",
    "source_name",
    "rights_note",
    "tags",
    "apparatus",
    "stations",
)
_DOCUMENT_FIELDS = (
    *_MEDIA_FIELDS[:-3],
    "document_type_name",
    "author",
    "recipient",
    "transcription",
    "tags",
    "apparatus",
    "stations",
)
_EVENT_FIELDS = (
    "title",
    "description",
    "start_date",
    "start_precision",
    "start_circa",
    "end_date",
    "end_precision",
    "end_circa",
    "place",
    "station_name",
    "event_type_name",
    "source_name",
)
_APPARATUS_FIELDS = (
    "name",
    "apparatus_type_name",
    "year",
    "make",
    "model",
    "body_builder",
    "pump_gpm",
    "tank_gallons",
    "ladder_feet",
    "in_service_date",
    "in_service_precision",
    "in_service_circa",
    "out_of_service_date",
    "out_of_service_precision",
    "out_of_service_circa",
    "disposition",
    "current_location",
    "description",
    "source_name",
)
_DESIGNATION_FIELDS = (
    "designation",
    "station_name",
    "start_date",
    "start_precision",
    "start_circa",
    "end_date",
    "end_precision",
    "end_circa",
)
_ARTICLE_FIELDS = ("title", "subtitle", "byline", "summary")
_STATION_SUMMARY_FIELDS = (
    "name",
    "number",
    "address",
    "opened_date",
    "opened_precision",
    "opened_circa",
    "closed_date",
    "closed_precision",
    "closed_circa",
    "fate",
)
_STATION_FIELDS = (
    *_STATION_SUMMARY_FIELDS,
    "current_use",
    "description",
    "source_name",
)
_STATION_NAME_FIELDS = ("name", "number", *_PERIOD_FIELDS[:-1])


@dataclass
class PublicRecords:
    """The records one request needs, of those the website may show right
    now, by kind, each with its cleared copy. A kind nobody asked for, and one
    that is switched off, is empty."""

    settings: HistoryPublicSettings
    people: dict[str, HistoricalMember] = dataclass_field(default_factory=dict)
    media: dict[str, HistoryMedia] = dataclass_field(default_factory=dict)
    documents: dict[str, HistoryDocument] = dataclass_field(default_factory=dict)
    events: dict[str, HistoryEvent] = dataclass_field(default_factory=dict)
    apparatus: dict[str, HistoryApparatus] = dataclass_field(default_factory=dict)
    articles: dict[str, HistoryArticle] = dataclass_field(default_factory=dict)
    stations: dict[str, HistoryStation] = dataclass_field(default_factory=dict)


@dataclass(frozen=True)
class _Kind:
    """How one kind of record is stored: its model, the attribute holding its
    record id, and the part of :class:`PublicRecords` it loads into."""

    model: Any
    key: str
    attribute: str
    options: tuple[Any, ...] = ()

    @property
    def id(self) -> Any:
        return getattr(self.model, self.key)


_KINDS = {
    TYPE_PEOPLE: _Kind(HistoricalMember, "id", "people"),
    TYPE_PHOTOS: _Kind(
        HistoryMedia, "id", "media", (selectinload(HistoryMedia.files),)
    ),
    TYPE_DOCUMENTS: _Kind(
        HistoryDocument,
        "document_id",
        "documents",
        (selectinload(HistoryDocument.files),),
    ),
    TYPE_EVENTS: _Kind(HistoryEvent, "id", "events"),
    TYPE_APPARATUS: _Kind(HistoryApparatus, "id", "apparatus"),
    TYPE_ARTICLES: _Kind(HistoryArticle, "id", "articles"),
    TYPE_STATIONS: _Kind(HistoryStation, "id", "stations"),
}

#: The kinds whose dated entries make up the timeline and "Today".
TIMELINE_KINDS = (TYPE_PEOPLE, TYPE_EVENTS, TYPE_APPARATUS, TYPE_STATIONS)

# ----------------------------------------------------------------------
# Reading a cleared copy in SQL
#
# Lists are ordered and filtered by what the copy says, never by the live
# columns, which may hold an edit nobody has cleared. Dates in a copy are ISO
# text, so their text order is their date order.
# ----------------------------------------------------------------------

#: Sorts an undated record last, as ``date.max`` does.
_NO_DATE = "9999-12-31"


def _copy_text(model: Any, name: str) -> ColumnElement[str]:
    return func.coalesce(model.public_snapshot[name].as_string(), "")


def _copy_name(model: Any, name: str) -> ColumnElement[str]:
    """A name to sort by, whatever its capitals. Compared by code point, as
    Python compares text, so every page agrees on the order."""
    return collate(func.lower(_copy_text(model, name)), "utf8mb4_bin")


def _copy_date(model: Any, name: str) -> ColumnElement[Any]:
    """A date's first ten characters, or NULL when the copy has none."""
    return func.nullif(func.left(_copy_text(model, name), 10), "")


def _dated(model: Any, name: str) -> ColumnElement[Any]:
    return func.coalesce(_copy_date(model, name), _NO_DATE)


def _covers_decade(
    start: ColumnElement[Any], end: ColumnElement[Any], decade: int
) -> ColumnElement[bool]:
    """Whether the span touches the decade; one end stands for both when the
    other is missing, and a record with neither is in no decade."""
    return and_(
        func.coalesce(start, end) <= f"{decade + 9}-12-31",
        func.coalesce(end, start) >= f"{decade}-01-01",
    )


def _copy_has(model: Any, value: Any, path: str) -> ColumnElement[bool]:
    """Whether the array (or value) at *path* of the copy holds *value*. NULL
    where the path is missing, which ``== 1`` makes false."""
    return func.json_contains(model.public_snapshot, json.dumps(value), path) == 1


def _is_line_of_duty() -> ColumnElement[bool]:
    return _copy_has(HistoricalMember, True, "$.is_line_of_duty_death")


def _served_in(decade: int) -> ColumnElement[bool]:
    """People whose service, first day to last across every period, touches
    the decade. The periods are a list inside the copy, so they are read as
    rows."""
    return HistoricalMember.id.in_(
        text("""
            SELECT m.id
            FROM historical_members AS m,
                 JSON_TABLE(
                     m.public_snapshot, '$.service_periods[*]'
                     COLUMNS (
                         starts VARCHAR(10) PATH '$.start_date' NULL ON ERROR,
                         ends VARCHAR(10) PATH '$.end_date' NULL ON ERROR
                     )
                 ) AS period
            WHERE m.public_snapshot IS NOT NULL
            GROUP BY m.id
            HAVING MIN(COALESCE(period.starts, period.ends)) <= :decade_end
               AND MAX(COALESCE(period.ends, period.starts)) >= :decade_start
            """).bindparams(
            decade_start=f"{decade}-01-01",
            decade_end=f"{decade + 9}-12-31",
        )
    )


class HistoryPublicService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Settings
    # ------------------------------------------------------------------

    async def settings(self, organization_id: str) -> HistoryPublicSettings:
        """The department's row, or an unsaved one with every switch off."""
        row = await self.db.scalar(
            select(HistoryPublicSettings).where(
                HistoryPublicSettings.organization_id == str(organization_id)
            )
        )
        if row is not None:
            return row
        return HistoryPublicSettings(
            organization_id=str(organization_id),
            **{field: False for field in SWITCHES.values()},
            widget_theme=PublicWidgetTheme.AUTO,
            widget_show_branding=True,
        )

    async def _saved_settings(self, organization_id: str) -> HistoryPublicSettings:
        row = await self.settings(organization_id)
        if row.id is None:
            self.db.add(row)
            await self.db.flush()
        return row

    async def update_settings(
        self, organization_id: str, values: dict[str, Any], actor_id: str
    ) -> HistoryPublicSettings:
        row = await self._saved_settings(organization_id)
        for name, field in SWITCHES.items():
            if name in values and values[name] is not None:
                setattr(row, field, bool(values[name]))
        if values.get("widget_theme") is not None:
            row.widget_theme = PublicWidgetTheme(values["widget_theme"])
        if values.get("widget_show_branding") is not None:
            row.widget_show_branding = bool(values["widget_show_branding"])
        row.updated_by = actor_id
        await self.db.flush()
        return row

    async def make_widget_token(self, organization_id: str, actor_id: str) -> str:
        """A new secret for the widget's link, replacing any before it. Only
        its hash is kept; the caller shows the secret once."""
        row = await self._saved_settings(organization_id)
        token = secrets.token_urlsafe(32)
        row.widget_token_hash = hash_widget_token(token)
        row.widget_token_created_at = datetime.now(timezone.utc)
        row.updated_by = actor_id
        await self.db.flush()
        return token

    async def remove_widget_token(self, organization_id: str, actor_id: str) -> None:
        row = await self._saved_settings(organization_id)
        row.widget_token_hash = None
        row.widget_token_created_at = None
        row.updated_by = actor_id
        await self.db.flush()

    async def settings_for_widget(self, token: str) -> Optional[HistoryPublicSettings]:
        """The settings whose widget link this is. Looked up by the token's
        hash, which is unique, so the secret itself is never compared."""
        if not token or not 32 <= len(token) <= 64:
            return None
        return await self.db.scalar(
            select(HistoryPublicSettings).where(
                HistoryPublicSettings.widget_token_hash == hash_widget_token(token)
            )
        )

    @staticmethod
    def is_on(settings: HistoryPublicSettings, kind: str) -> bool:
        return bool(getattr(settings, SWITCHES[kind]))

    # ------------------------------------------------------------------
    # Loading what is public
    # ------------------------------------------------------------------

    def _may_load(self, settings: HistoryPublicSettings, kind: str) -> bool:
        # The Honor Roll and the timeline's line-of-duty entries read people
        # while the people section itself is off.
        return self.is_on(settings, kind) or (
            kind == TYPE_PEOPLE and self.is_on(settings, TYPE_HONOR_ROLL)
        )

    @staticmethod
    def _is_public(kind: _Kind, organization_id: str) -> tuple[Any, ...]:
        return (
            kind.model.organization_id == str(organization_id),
            kind.model.publication_level == PUBLIC,
            kind.model.public_snapshot.is_not(None),
        )

    async def _load(
        self, records: PublicRecords, name: str, *where: ColumnElement[bool]
    ) -> None:
        """Add a kind's public records matching *where* to *records*, or
        nothing while the kind is switched off."""
        if not self._may_load(records.settings, name):
            return
        kind = _KINDS[name]
        result = await self.db.execute(
            select(kind.model)
            .options(*kind.options)
            .where(*self._is_public(kind, records.settings.organization_id), *where)
        )
        getattr(records, kind.attribute).update(
            {str(getattr(row, kind.key)): row for row in result.scalars()}
        )

    async def _load_ids(
        self, records: PublicRecords, name: str, ids: Iterable[Any]
    ) -> None:
        wanted = {str(i) for i in ids if i}
        if wanted:
            await self._load(records, name, _KINDS[name].id.in_(wanted))

    async def records(
        self, organization_id: str, kinds: Iterable[str]
    ) -> PublicRecords:
        """Every public record of the *kinds* named. For what reads a whole
        kind at once, such as the timeline; a list pages in SQL and a page
        about one record uses :meth:`records_for`. With no kinds, only the
        settings."""
        records = PublicRecords(settings=await self.settings(organization_id))
        for name in kinds:
            await self._load(records, name)
        return records

    async def records_for(
        self, organization_id: str, name: str, record_id: str
    ) -> PublicRecords:
        """One public record, and the public records its page links to."""
        records = PublicRecords(settings=await self.settings(organization_id))
        await self._load_ids(records, name, [record_id])
        found = getattr(records, _KINDS[name].attribute).get(record_id)
        if found is None:
            return records
        snap = found.public_snapshot or {}
        if name == TYPE_EVENTS:
            await self._load_ids(records, TYPE_STATIONS, [snap.get("station_id")])
            await self._load_ids(records, TYPE_PHOTOS, snap.get("media_ids") or [])
            await self._load_ids(
                records, TYPE_DOCUMENTS, snap.get("document_ids") or []
            )
        elif name == TYPE_APPARATUS:
            await self._load_ids(
                records,
                TYPE_STATIONS,
                [
                    d.get("station_id")
                    for d in snap.get("designations") or []
                    if isinstance(d, dict)
                ],
            )
        elif name == TYPE_ARTICLES:
            await self._load_ids(records, TYPE_EVENTS, snap.get("event_ids") or [])
            await self._load_ids(
                records, TYPE_DOCUMENTS, snap.get("document_ids") or []
            )
        elif name == TYPE_STATIONS:
            await self._load(
                records,
                TYPE_EVENTS,
                _copy_text(HistoryEvent, "station_id") == record_id,
            )
            await self._load(
                records,
                TYPE_APPARATUS,
                _copy_has(
                    HistoryApparatus, {"station_id": record_id}, "$.designations"
                ),
            )
            for tagged in (TYPE_PHOTOS, TYPE_DOCUMENTS, TYPE_ARTICLES):
                await self._load(
                    records,
                    tagged,
                    _copy_has(_KINDS[tagged].model, record_id, "$.station_ids"),
                )
        return records

    async def public_ids(
        self, settings: HistoryPublicSettings, name: str, limit: int
    ) -> list[str]:
        """The ids of a kind's public records, for a sitemap. Unlike
        :meth:`_load`, the kind's own switch must be on."""
        if not self.is_on(settings, name):
            return []
        kind = _KINDS[name]
        result = await self.db.scalars(
            select(kind.id)
            .where(*self._is_public(kind, settings.organization_id))
            .order_by(kind.id)
            .limit(limit)
        )
        return [str(record_id) for record_id in result]

    # ------------------------------------------------------------------
    # Views, one per kind
    # ------------------------------------------------------------------

    @staticmethod
    def _has_file(item: Any, role: MediaFileRole) -> bool:
        return any(f.role == role for f in item.files)

    def media_summary(
        self, item: HistoryMedia, *, context: Optional[str] = None
    ) -> dict[str, Any]:
        snap = item.public_snapshot or {}
        org = item.organization_id
        is_photo = item.kind == MediaKind.PHOTO
        return {
            "id": item.id,
            "kind": item.kind.value,
            "title": snap.get("title"),
            "taken_date": snap.get("taken_date"),
            "taken_date_precision": snap.get("taken_date_precision"),
            "taken_date_circa": snap.get("taken_date_circa"),
            "thumbnail_url": (
                links.link(org, links.KIND_PHOTO, item.id, "thumbnail", context=context)
                if self._has_file(item, MediaFileRole.THUMBNAIL)
                else None
            ),
            # Recordings and films are listed but not streamed (owner
            # decision, 2026-11-24): a photo alone has a viewing link.
            "image_url": (
                links.link(org, links.KIND_PHOTO, item.id, "display", context=context)
                if is_photo and self._has_file(item, MediaFileRole.DISPLAY)
                else None
            ),
        }

    def media_view(self, item: HistoryMedia) -> dict[str, Any]:
        view = self.media_summary(item)
        view.update(_pick(item.public_snapshot or {}, _MEDIA_FIELDS))
        return view

    def document_summary(self, item: HistoryDocument) -> dict[str, Any]:
        snap = item.public_snapshot or {}
        org = item.organization_id
        return {
            "id": item.document_id,
            "kind": item.kind.value,
            "title": snap.get("title"),
            "document_type_name": snap.get("document_type_name"),
            "taken_date": snap.get("taken_date"),
            "taken_date_precision": snap.get("taken_date_precision"),
            "taken_date_circa": snap.get("taken_date_circa"),
            "thumbnail_url": (
                links.link(org, links.KIND_DOCUMENT, item.document_id, "thumbnail")
                if self._has_file(item, MediaFileRole.THUMBNAIL)
                else None
            ),
            "file_url": (
                links.link(org, links.KIND_DOCUMENT, item.document_id, "file")
                if self._has_file(item, MediaFileRole.DISPLAY)
                else None
            ),
        }

    def document_view(self, item: HistoryDocument) -> dict[str, Any]:
        view = self.document_summary(item)
        view.update(_pick(item.public_snapshot or {}, _DOCUMENT_FIELDS))
        return view

    @staticmethod
    def person_summary(person: HistoricalMember) -> dict[str, Any]:
        snap = person.public_snapshot or {}
        return {
            "id": person.id,
            "display_name": snap.get("display_name"),
            "service_years": snap.get("service_years"),
            "titles": list(snap.get("titles") or []),
            "is_line_of_duty_death": bool(snap.get("is_line_of_duty_death")),
        }

    def person_view(self, person: HistoricalMember) -> dict[str, Any]:
        snap = person.public_snapshot or {}
        view = {"id": person.id, **_pick(snap, _PERSON_FIELDS)}
        view["titles"] = list(snap.get("titles") or [])
        view["biography_html"] = render_markdown(snap.get("biography")) or None
        view["service_periods"] = [
            _pick(period, _PERIOD_FIELDS)
            for period in snap.get("service_periods") or []
            if isinstance(period, dict)
        ]
        return view

    @staticmethod
    def event_summary(item: HistoryEvent) -> dict[str, Any]:
        snap = item.public_snapshot or {}
        return {
            "id": item.id,
            **_pick(
                snap,
                (
                    "title",
                    "start_date",
                    "start_precision",
                    "start_circa",
                    "end_date",
                    "end_precision",
                    "end_circa",
                    "place",
                    "event_type_name",
                ),
            ),
        }

    def event_view(self, item: HistoryEvent, records: PublicRecords) -> dict[str, Any]:
        snap = item.public_snapshot or {}
        view = {"id": item.id, **_pick(snap, _EVENT_FIELDS)}
        view["station_id"] = self._station_link(snap.get("station_id"), records)
        view["people"] = [
            {"display_name": m.get("display_name"), "role": m.get("role")}
            for m in snap.get("members") or []
            if isinstance(m, dict)
        ]
        view["apparatus"] = list(snap.get("apparatus") or [])
        view["photos"] = [
            self.media_summary(records.media[media_id])
            for media_id in snap.get("media_ids") or []
            if media_id in records.media
        ]
        view["documents"] = [
            self.document_summary(records.documents[document_id])
            for document_id in snap.get("document_ids") or []
            if document_id in records.documents
        ]
        return view

    @staticmethod
    def apparatus_summary(item: HistoryApparatus) -> dict[str, Any]:
        snap = item.public_snapshot or {}
        designations = [
            d for d in snap.get("designations") or [] if isinstance(d, dict)
        ]
        return {
            "id": item.id,
            **_pick(
                snap,
                (
                    "name",
                    "apparatus_type_name",
                    "year",
                    "in_service_date",
                    "in_service_precision",
                    "out_of_service_date",
                    "out_of_service_precision",
                ),
            ),
            "designations": [d.get("designation") for d in designations],
        }

    @staticmethod
    def _station_link(station_id: Any, records: PublicRecords) -> Optional[str]:
        """A station id to link to, only while the station is public and the
        Stations part is on. A copy cleared before phase 8 holds no id, and
        shows the station's name without a link until it is republished."""
        return str(station_id) if str(station_id) in records.stations else None

    def apparatus_view(
        self, item: HistoryApparatus, records: PublicRecords
    ) -> dict[str, Any]:
        snap = item.public_snapshot or {}
        view = {"id": item.id, **_pick(snap, _APPARATUS_FIELDS)}
        view["designations"] = [
            {
                **_pick(d, _DESIGNATION_FIELDS),
                "station_id": self._station_link(d.get("station_id"), records),
            }
            for d in snap.get("designations") or []
            if isinstance(d, dict)
        ]
        return view

    @staticmethod
    def station_summary(item: HistoryStation) -> dict[str, Any]:
        return {
            "id": item.id,
            **_pick(item.public_snapshot or {}, _STATION_SUMMARY_FIELDS),
        }

    @staticmethod
    def _tagged(record: Any, station_id: str) -> bool:
        return station_id in ((record.public_snapshot or {}).get("station_ids") or [])

    async def station_view(
        self, item: HistoryStation, records: PublicRecords
    ) -> dict[str, Any]:
        """A public station with the public records at it: events held there,
        apparatus with a designation there, and the photos, documents and
        articles tagged with it, each only while its own part is on."""
        snap = item.public_snapshot or {}
        view = {"id": item.id, **_pick(snap, _STATION_FIELDS)}
        view["names"] = [
            _pick(n, _STATION_NAME_FIELDS)
            for n in snap.get("names") or []
            if isinstance(n, dict)
        ]
        events = sorted(
            (
                e
                for e in records.events.values()
                if (e.public_snapshot or {}).get("station_id") == item.id
            ),
            key=lambda e: (
                _iso_date((e.public_snapshot or {}).get("start_date")) or date.max,
                e.id,
            ),
        )
        view["events"] = [self.event_summary(e) for e in events]
        view["apparatus"] = [
            self.apparatus_summary(a)
            for a in sorted(
                records.apparatus.values(),
                key=lambda a: (
                    str((a.public_snapshot or {}).get("name") or "").casefold(),
                    a.id,
                ),
            )
            if any(
                isinstance(d, dict) and d.get("station_id") == item.id
                for d in (a.public_snapshot or {}).get("designations") or []
            )
        ]
        view["photos"] = [
            self.media_summary(m)
            for m in sorted(
                records.media.values(),
                key=lambda m: (*self._dated_title(m.public_snapshot or {}), m.id),
            )
            if self._tagged(m, item.id)
        ]
        view["documents"] = [
            self.document_summary(d)
            for d in sorted(
                records.documents.values(),
                key=lambda d: (
                    *self._dated_title(d.public_snapshot or {}),
                    d.document_id,
                ),
            )
            if self._tagged(d, item.id)
        ]
        view["articles"] = await self.article_summaries(
            [
                a
                for a in sorted(records.articles.values(), key=lambda a: a.id)
                if self._tagged(a, item.id)
            ]
        )
        return view

    def _article_photo(
        self, article: HistoryArticle, media_id: Optional[str], extra: Any
    ) -> Optional[dict[str, Any]]:
        """A photo shown in an article, linked through the article. It need
        not be listed in the photo section, but it must still be public."""
        if not media_id:
            return None
        item = extra.get(media_id)
        if item is None:
            return None
        return self.media_summary(item, context=article.id)

    async def _article_media(
        self, *articles: HistoryArticle, covers_only: bool = False
    ) -> dict[str, HistoryMedia]:
        """The public photos the articles show, whether or not the photo
        section is switched on: they are part of the article. All of one
        department's; loaded together, so a list asks once."""
        wanted: set[str] = set()
        for article in articles:
            snap = article.public_snapshot or {}
            if snap.get("cover_media_id"):
                wanted.add(str(snap["cover_media_id"]))
            if not covers_only:
                wanted.update(
                    str(b["media_id"])
                    for b in snap.get("blocks") or []
                    if isinstance(b, dict) and b.get("media_id")
                )
        if not wanted:
            return {}
        result = await self.db.execute(
            select(HistoryMedia)
            .options(selectinload(HistoryMedia.files))
            .where(
                HistoryMedia.organization_id == articles[0].organization_id,
                HistoryMedia.id.in_(wanted),
                HistoryMedia.publication_level == PUBLIC,
                HistoryMedia.public_snapshot.is_not(None),
                HistoryMedia.kind == MediaKind.PHOTO,
            )
        )
        return {item.id: item for item in result.scalars().all()}

    async def article_summaries(
        self, articles: Sequence[HistoryArticle]
    ) -> list[dict[str, Any]]:
        media = await self._article_media(*articles, covers_only=True)
        return [self._article_summary(article, media) for article in articles]

    def _article_summary(
        self, article: HistoryArticle, media: dict[str, HistoryMedia]
    ) -> dict[str, Any]:
        snap = article.public_snapshot or {}
        return {
            "id": article.id,
            **_pick(snap, _ARTICLE_FIELDS),
            "published_at": article.published_at,
            "cover": self._article_photo(article, snap.get("cover_media_id"), media),
        }

    async def article_view(
        self, article: HistoryArticle, records: PublicRecords
    ) -> dict[str, Any]:
        snap = article.public_snapshot or {}
        media = await self._article_media(article)
        blocks: list[dict[str, Any]] = []
        for block in snap.get("blocks") or []:
            if not isinstance(block, dict):
                continue
            if block.get("kind") == "text":
                blocks.append(
                    {"kind": "text", "html": sanitize_html(block.get("html"))}
                )
                continue
            photo = self._article_photo(article, block.get("media_id"), media)
            # A photo withdrawn from the public since the article was cleared
            # is left out rather than shown as a broken image.
            if photo is not None:
                blocks.append(
                    {
                        "kind": "photo",
                        "photo": photo,
                        "caption": block.get("caption"),
                        "size": block.get("size") or "full",
                    }
                )
        return {
            "id": article.id,
            **_pick(snap, _ARTICLE_FIELDS),
            "published_at": article.published_at,
            "cover": self._article_photo(article, snap.get("cover_media_id"), media),
            "blocks": blocks,
            "people": list(snap.get("members") or []),
            "apparatus": list(snap.get("apparatus") or []),
            "stations": list(snap.get("stations") or []),
            "events": [
                self.event_summary(records.events[event_id])
                for event_id in snap.get("event_ids") or []
                if event_id in records.events
            ],
            "documents": [
                self.document_summary(records.documents[document_id])
                for document_id in snap.get("document_ids") or []
                if document_id in records.documents
            ],
            "citations": list(snap.get("citations") or []),
            "pdf_url": links.link(
                article.organization_id, links.KIND_ARTICLE, article.id, "pdf"
            ),
        }

    # ------------------------------------------------------------------
    # Lists
    # ------------------------------------------------------------------

    async def _page(
        self,
        records: PublicRecords,
        name: str,
        order_by: Iterable[Any],
        limit: int,
        offset: int,
        where: Optional[ColumnElement[bool]] = None,
    ) -> tuple[Sequence[Any], int]:
        """One page of a kind's public records, and how many there are in
        all. Only the page's own records are loaded."""
        if not self._may_load(records.settings, name):
            return [], 0
        kind = _KINDS[name]
        matching = [*self._is_public(kind, records.settings.organization_id)]
        if where is not None:
            matching.append(where)
        total = await self.db.scalar(
            select(func.count()).select_from(kind.model).where(*matching)
        )
        result = await self.db.scalars(
            select(kind.model)
            .options(*kind.options)
            .where(*matching)
            .order_by(*order_by)
            .limit(limit)
            .offset(offset)
        )
        return result.all(), total or 0

    async def list_people(
        self, records: PublicRecords, decade: Optional[int], limit: int, offset: int
    ) -> dict[str, Any]:
        people, total = await self._page(
            records,
            TYPE_PEOPLE,
            (
                _copy_name(HistoricalMember, "last_name"),
                _copy_name(HistoricalMember, "first_name"),
                HistoricalMember.id,
            ),
            limit,
            offset,
            None if decade is None else _served_in(decade),
        )
        return {"items": [self.person_summary(p) for p in people], "total": total}

    async def honor_roll(self, records: PublicRecords) -> list[dict[str, Any]]:
        loaded = PublicRecords(settings=records.settings)
        await self._load(loaded, TYPE_PEOPLE, _is_line_of_duty())
        fallen = list(loaded.people.values())
        fallen.sort(
            key=lambda p: (
                _iso_date((p.public_snapshot or {}).get("death_date")) or date.max,
                str((p.public_snapshot or {}).get("last_name") or "").casefold(),
            )
        )
        return [
            {
                **self.person_summary(p),
                **_pick(
                    p.public_snapshot or {},
                    (
                        "death_date",
                        "death_date_precision",
                        "death_date_circa",
                        "death_circumstances",
                    ),
                ),
            }
            for p in fallen
        ]

    @staticmethod
    def _dated_title(snap: dict[str, Any]) -> tuple[date, str]:
        return (
            _iso_date(snap.get("taken_date")) or date.max,
            str(snap.get("title") or "").casefold(),
        )

    async def _list_dated(
        self,
        records: PublicRecords,
        name: str,
        dates: tuple[str, str],
        title: str,
        decade: Optional[int],
        limit: int,
        offset: int,
    ) -> tuple[Sequence[Any], int]:
        """A page of a kind in the order of its first date, undated last, then
        by *title*. ``decade`` keeps the records whose dates touch it."""
        kind = _KINDS[name]
        start, end = (_copy_date(kind.model, field_name) for field_name in dates)
        return await self._page(
            records,
            name,
            (_dated(kind.model, dates[0]), _copy_name(kind.model, title), kind.id),
            limit,
            offset,
            None if decade is None else _covers_decade(start, end, decade),
        )

    async def list_media(
        self, records: PublicRecords, decade: Optional[int], limit: int, offset: int
    ) -> dict[str, Any]:
        items, total = await self._list_dated(
            records,
            TYPE_PHOTOS,
            ("taken_date", "taken_date"),
            "title",
            decade,
            limit,
            offset,
        )
        return {"items": [self.media_summary(m) for m in items], "total": total}

    async def list_documents(
        self, records: PublicRecords, decade: Optional[int], limit: int, offset: int
    ) -> dict[str, Any]:
        items, total = await self._list_dated(
            records,
            TYPE_DOCUMENTS,
            ("taken_date", "taken_date"),
            "title",
            decade,
            limit,
            offset,
        )
        return {"items": [self.document_summary(d) for d in items], "total": total}

    async def list_events(
        self, records: PublicRecords, decade: Optional[int], limit: int, offset: int
    ) -> dict[str, Any]:
        items, total = await self._list_dated(
            records,
            TYPE_EVENTS,
            ("start_date", "end_date"),
            "title",
            decade,
            limit,
            offset,
        )
        return {"items": [self.event_summary(e) for e in items], "total": total}

    async def list_apparatus(
        self, records: PublicRecords, decade: Optional[int], limit: int, offset: int
    ) -> dict[str, Any]:
        items, total = await self._list_dated(
            records,
            TYPE_APPARATUS,
            ("in_service_date", "out_of_service_date"),
            "name",
            decade,
            limit,
            offset,
        )
        return {"items": [self.apparatus_summary(a) for a in items], "total": total}

    async def list_stations(
        self, records: PublicRecords, decade: Optional[int], limit: int, offset: int
    ) -> dict[str, Any]:
        """Public stations, by the date each opened. ``decade`` keeps those
        open during it."""
        opened = _copy_date(HistoryStation, "opened_date")
        # Still standing as a station: open to this day. Otherwise, with no
        # closing date, only its opening year is known.
        closed = func.coalesce(
            _copy_date(HistoryStation, "closed_date"),
            case(
                (
                    _copy_text(HistoryStation, "fate") == StationFate.IN_USE.value,
                    _NO_DATE,
                ),
                else_=opened,
            ),
        )
        items, total = await self._page(
            records,
            TYPE_STATIONS,
            (
                _dated(HistoryStation, "opened_date"),
                _copy_name(HistoryStation, "name"),
                HistoryStation.id,
            ),
            limit,
            offset,
            (
                None
                if decade is None
                else and_(opened.is_not(None), _covers_decade(opened, closed, decade))
            ),
        )
        return {"items": [self.station_summary(s) for s in items], "total": total}

    async def list_articles(
        self, records: PublicRecords, limit: int, offset: int
    ) -> dict[str, Any]:
        """Public articles, newest first; MySQL sorts one with no publishing
        time last in this order."""
        page, total = await self._page(
            records,
            TYPE_ARTICLES,
            (HistoryArticle.published_at.desc(), HistoryArticle.id.desc()),
            limit,
            offset,
        )
        return {"items": await self.article_summaries(page), "total": total}

    # ------------------------------------------------------------------
    # What's new
    # ------------------------------------------------------------------

    async def feed(
        self, records: PublicRecords, before: Optional[datetime], limit: int
    ) -> list[dict[str, Any]]:
        """What was most recently published to the public, across every
        switched-on kind, newest first."""
        entries: list[tuple[datetime, dict[str, Any]]] = []

        async def newest(name: str) -> Sequence[Any]:
            """The most a kind could add: its own newest *limit*."""
            if not self.is_on(records.settings, name):
                return []
            published_at = _KINDS[name].model.published_at
            where = published_at.is_not(None)
            if before is not None:
                where = and_(where, published_at < before.astimezone(timezone.utc))
            page, _ = await self._page(
                records,
                name,
                (published_at.desc(), _KINDS[name].id.desc()),
                limit,
                0,
                where,
            )
            return page

        def add(record: Any, kind: str, title: Any, extra: dict[str, Any]) -> None:
            when = record.published_at
            if when.tzinfo is None:
                when = when.replace(tzinfo=timezone.utc)
            entries.append(
                (
                    when,
                    {
                        "type": kind,
                        "id": extra.pop("id"),
                        "title": title,
                        "published_at": when,
                        **extra,
                    },
                )
            )

        for person in await newest(TYPE_PEOPLE):
            summary = self.person_summary(person)
            add(person, "person", summary.pop("display_name"), summary)
        for item in await newest(TYPE_PHOTOS):
            summary = self.media_summary(item)
            add(item, "photo", summary.pop("title"), summary)
        for paper in await newest(TYPE_DOCUMENTS):
            summary = self.document_summary(paper)
            add(paper, "document", summary.pop("title"), summary)
        for event in await newest(TYPE_EVENTS):
            summary = self.event_summary(event)
            add(event, "event", summary.pop("title"), summary)
        for truck in await newest(TYPE_APPARATUS):
            summary = self.apparatus_summary(truck)
            add(truck, "apparatus", summary.pop("name"), summary)
        articles = await newest(TYPE_ARTICLES)
        for article, summary in zip(articles, await self.article_summaries(articles)):
            add(article, "article", summary.pop("title"), summary)
        for station in await newest(TYPE_STATIONS):
            summary = self.station_summary(station)
            add(station, "station", summary.pop("name"), summary)
        entries.sort(key=lambda pair: (pair[0], pair[1]["id"]), reverse=True)
        return [entry for _, entry in entries[:limit]]

    # ------------------------------------------------------------------
    # The timeline and "Today in history"
    # ------------------------------------------------------------------

    async def _title_names(self, organization_id: str) -> dict[str, str]:
        """Titles switched onto the timeline, by id."""
        result = await self.db.execute(
            select(HistoryTitle.id, HistoryTitle.name).where(
                HistoryTitle.organization_id == str(organization_id),
                HistoryTitle.show_on_timeline.is_(True),
            )
        )
        return {str(i): str(n) for i, n in result.all()}

    async def timeline_entries(self, records: PublicRecords) -> list[dict[str, Any]]:
        """Every dated entry the website may show, oldest first: events,
        apparatus entering and leaving service, stations opening and closing,
        line-of-duty deaths and the titles switched onto the timeline, each
        read from its cleared copy."""
        entries: list[dict[str, Any]] = []

        def entry(
            kind: str,
            record_type: Optional[str],
            record_id: str,
            when: Any,
            precision: Any,
            circa: Any,
            label: str,
            *,
            key_suffix: str = "",
            detail: Optional[str] = None,
            end: tuple[Any, Any, Any] = (None, None, False),
            event_type_name: Optional[str] = None,
            record_start: Any = None,
        ) -> None:
            day = _iso_date(when)
            if day is None:
                return
            end_day = _iso_date(end[0])
            entries.append(
                {
                    "key": f"{kind}:{record_id}{key_suffix}",
                    "kind": kind,
                    "date": day,
                    "precision": precision or "year",
                    "circa": bool(circa),
                    "end_date": end_day,
                    "end_precision": (end[1] or "year") if end_day else None,
                    "end_circa": bool(end[2]) if end_day else False,
                    "label": label,
                    "detail": detail,
                    "record_type": record_type,
                    "record_id": record_id if record_type else None,
                    "event_type_name": event_type_name,
                    RECORD_START: _iso_date(record_start),
                }
            )

        for event in records.events.values():
            snap = event.public_snapshot or {}
            entry(
                "event",
                "event",
                event.id,
                snap.get("start_date"),
                snap.get("start_precision"),
                snap.get("start_circa"),
                str(snap.get("title") or ""),
                detail=snap.get("place"),
                end=(
                    snap.get("end_date"),
                    snap.get("end_precision"),
                    snap.get("end_circa"),
                ),
                event_type_name=snap.get("event_type_name"),
            )
        for truck in records.apparatus.values():
            snap = truck.public_snapshot or {}
            name = str(snap.get("name") or "")
            entry(
                "apparatus_in",
                "apparatus",
                truck.id,
                snap.get("in_service_date"),
                snap.get("in_service_precision"),
                snap.get("in_service_circa"),
                f"{name} entered service",
            )
            entry(
                "apparatus_out",
                "apparatus",
                truck.id,
                snap.get("out_of_service_date"),
                snap.get("out_of_service_precision"),
                snap.get("out_of_service_circa"),
                f"{name} left service",
                detail=_DISPOSITION_TEXT.get(str(snap.get("disposition"))),
                record_start=snap.get("in_service_date"),
            )
        # Loaded only while the Stations part is on, so an entry needs that
        # switch as well as the timeline's or today's own.
        for station in records.stations.values():
            snap = station.public_snapshot or {}
            name = str(snap.get("name") or "")
            entry(
                "station_opened",
                "station",
                station.id,
                snap.get("opened_date"),
                snap.get("opened_precision"),
                snap.get("opened_circa"),
                f"{name} opened",
                detail=snap.get("address"),
            )
            fate = snap.get("fate")
            entry(
                "station_closed",
                "station",
                station.id,
                snap.get("closed_date"),
                snap.get("closed_precision"),
                snap.get("closed_circa"),
                f"{name} closed",
                detail=station_fate_text(fate),
                record_start=snap.get("opened_date"),
            )
        people_on = self.is_on(records.settings, TYPE_PEOPLE)
        title_names = (
            await self._title_names(records.settings.organization_id)
            if people_on
            else {}
        )
        for person in records.people.values():
            snap = person.public_snapshot or {}
            name = str(snap.get("display_name") or "")
            # The death date is in the copy only when it was set to public.
            if snap.get("is_line_of_duty_death"):
                entry(
                    "line_of_duty",
                    # The Honor Roll can be on with the people section off;
                    # then the entry names no record a website cannot open.
                    "member" if people_on else None,
                    person.id,
                    snap.get("death_date"),
                    snap.get("death_date_precision"),
                    snap.get("death_date_circa"),
                    f"{name} died in the line of duty",
                )
            if not people_on:
                continue
            for period in snap.get("service_periods") or []:
                for held in (period or {}).get("titles") or []:
                    title = title_names.get(str((held or {}).get("title_id")))
                    if title is None:
                        continue
                    entry(
                        "title",
                        "member",
                        person.id,
                        held.get("held_from_date"),
                        held.get("held_from_precision"),
                        held.get("held_from_circa"),
                        f"{name} became {title}",
                        key_suffix=f":{held.get('title_id')}",
                    )
        return order_timeline(entries)

    async def decades(self, records: PublicRecords) -> list[dict[str, int]]:
        counts: dict[int, int] = {}
        for item in await self.timeline_entries(records):
            decade = item["date"].year // 10 * 10
            counts[decade] = counts.get(decade, 0) + 1
        return [{"decade": d, "count": counts[d]} for d in sorted(counts)]

    async def timeline(
        self, records: PublicRecords, decade: int
    ) -> list[dict[str, Any]]:
        return [
            e
            for e in await self.timeline_entries(records)
            if decade <= e["date"].year <= decade + 9
            or (
                e["end_date"] is not None
                and e["date"].year < decade
                and e["end_date"].year >= decade
            )
        ]

    @staticmethod
    def _on_day(entries: list[dict[str, Any]], day: date) -> list[dict[str, Any]]:
        days = set(today_days(day))
        found = [
            {
                **e,
                "years_ago": day.year - e["date"].year,
                "anniversary": day,
                # Written out here so the widget needs no date formatter: a
                # calendar date, the same words on every viewer's screen.
                "anniversary_label": f"{day:%B} {day.day}",
            }
            for e in entries
            if e["precision"] == "day"
            and (e["date"].month, e["date"].day) in days
            and e["date"].year < day.year
        ]
        return sorted(found, key=lambda e: (e["date"], e["label"], e["key"]))

    async def today(self, records: PublicRecords, today: date) -> dict[str, Any]:
        """Day-precise entries on the department's date in earlier years. On a
        day with none, the anniversaries of the next seven days ("This week in
        history"); with none of those either, nothing."""
        entries = await self.timeline_entries(records)
        found = self._on_day(entries, today)
        if found:
            return {"mode": "today", "date": today, "entries": found}
        week: list[dict[str, Any]] = []
        for offset in range(1, WEEK_AHEAD_DAYS + 1):
            day = today + timedelta(days=offset)
            if (day.month, day.day) == (2, 29) and not calendar.isleap(day.year):
                continue
            week += self._on_day(entries, day)
        if week:
            return {"mode": "week", "date": today, "entries": week}
        return {"mode": "none", "date": today, "entries": []}

    # ------------------------------------------------------------------
    # Files
    # ------------------------------------------------------------------

    async def file_allowed(self, claim: links.FileClaim) -> Optional[Any]:
        """The record a signed link names, if the website may still have its
        file: public, its kind switched on (or, for a photo reached through an
        article, the article public and showing it). None otherwise."""
        settings = await self.settings(claim.organization_id)
        org = claim.organization_id
        if claim.kind == links.KIND_PHOTO:
            item = await self.db.scalar(
                select(HistoryMedia)
                .options(selectinload(HistoryMedia.files))
                .where(
                    HistoryMedia.id == claim.record_id,
                    HistoryMedia.organization_id == org,
                    HistoryMedia.publication_level == PUBLIC,
                    HistoryMedia.public_snapshot.is_not(None),
                )
            )
            if item is None:
                return None
            if claim.variant == links.VARIANT_DISPLAY and item.kind != MediaKind.PHOTO:
                return None
            if claim.context is None:
                return item if self.is_on(settings, TYPE_PHOTOS) else None
            article = await self._public_article(org, claim.context, settings)
            if article is None:
                return None
            shown = await self._article_media(article)
            return item if item.id in shown else None
        if claim.kind == links.KIND_DOCUMENT:
            if not self.is_on(settings, TYPE_DOCUMENTS):
                return None
            return await self.db.scalar(
                select(HistoryDocument)
                .options(selectinload(HistoryDocument.files))
                .where(
                    HistoryDocument.document_id == claim.record_id,
                    HistoryDocument.organization_id == org,
                    HistoryDocument.publication_level == PUBLIC,
                    HistoryDocument.public_snapshot.is_not(None),
                )
            )
        if claim.kind == links.KIND_ARTICLE:
            return await self._public_article(org, claim.record_id, settings)
        return None

    async def _public_article(
        self, organization_id: str, article_id: str, settings: HistoryPublicSettings
    ) -> Optional[HistoryArticle]:
        if not self.is_on(settings, TYPE_ARTICLES):
            return None
        return await self.db.scalar(
            select(HistoryArticle).where(
                HistoryArticle.id == str(article_id),
                HistoryArticle.organization_id == str(organization_id),
                HistoryArticle.publication_level == PUBLIC,
                HistoryArticle.public_snapshot.is_not(None),
            )
        )

    async def article_pdf_view(
        self, article: HistoryArticle
    ) -> tuple[dict[str, Any], dict[str, HistoryMedia]]:
        """The public article in the shape the phase 6 exporter prints, and
        the public photos it shows."""
        records = await self.records_for(
            article.organization_id, TYPE_ARTICLES, article.id
        )
        view = await self.article_view(article, records)
        media = await self._article_media(article)

        def photo(entry: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
            return {"id": entry["id"], "title": entry["title"]} if entry else None

        blocks = [
            (
                {"kind": "text", "html": b["html"]}
                if b["kind"] == "text"
                else {
                    "kind": "photo",
                    "media": photo(b["photo"]),
                    "caption": b["caption"],
                    "size": b["size"],
                }
            )
            for b in view["blocks"]
        ]
        sources = [
            {"kind": "document", "id": d["id"], "title": d["title"]}
            for d in view["documents"]
        ] + [
            {"kind": "event", "id": e["id"], "title": e["title"]}
            for e in view["events"]
        ]
        printed = {
            "title": view["title"],
            "subtitle": view["subtitle"],
            "byline": view["byline"],
            "summary": view["summary"],
            "cover": photo(view["cover"]),
            "blocks": blocks,
            "members": [{"display_name": name} for name in view["people"]],
            "apparatus": [{"name": name} for name in view["apparatus"]],
            "sources": sources,
            "citations": view["citations"],
        }
        return printed, media
