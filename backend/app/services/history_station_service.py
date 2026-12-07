"""
Stations: the firehouses in a department's history, their names and numbers
over time, and their publication (phase 8).

The phase 5 list of station names became these records in place (owner
decision 1), so every event and apparatus designation that pointed at an
entry still does. The settings list keeps adding, renaming, merging and
retiring them; this service adds the record around each entry.

A station's name is shown on events and designation periods to anyone who
can read those, whatever the station's own level (owner decision 4): the
names were never gated while this was a list, and gating them now would
blank them on pages members already read. Only a link to the station page
itself follows the station's level.

A record can be started from, or linked to, a Facilities record. The name,
number and address are copied once; the link is kept only to say so and to
stop a second station linking the same facility, and nothing syncs.

Every query filters ``organization_id``; every client-sent id is resolved
inside the caller's department before it is stored (CLAUDE.md pitfall #14).
"""

import copy
from datetime import date
from typing import Any, Optional

from sqlalchemy import delete, exists, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.models.facilities import Facility, FacilityCategory, FacilityType
from app.models.history import (
    DatePrecision,
    HistoryApparatus,
    HistoryApparatusDesignation,
    HistoryArticleStation,
    HistoryClearanceRequest,
    HistoryDocumentStationTag,
    HistoryEvent,
    HistoryMediaStationTag,
    HistoryRecordRedirect,
    HistoryRevision,
    HistorySource,
    HistoryStation,
    HistoryStationName,
    PublicationLevel,
    RevisionKind,
    StationFate,
)
from app.services.history_lists_service import STATIONS, HistoryListService
from app.services.history_records import (
    READABLE_BY_MEMBERS,
    PublishedRecordService,
    can_read_record,
)
from app.services.history_service import Viewer, normalize_partial_date
from app.utils.model_updates import apply_updates
from app.utils.partial_dates import ends_before_it_starts
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

RECORD_STATION = "station"

#: The record's own fields. ``name`` is written through the station list, so
#: its duplicate check and key stay in one place.
CATALOGUE_FIELDS = (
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
    "current_use",
    "description",
    "research_notes",
    "source_id",
)

#: Everything a reader sees. A change to any of these needs clearing again
#: before the public sees it; the research notes and source are the
#: archive's own housekeeping.
SUBSTANTIAL_FIELDS = frozenset(CATALOGUE_FIELDS) - {"research_notes", "source_id"}

_TEXT_FIELDS = (
    "name",
    "number",
    "address",
    "current_use",
    "description",
    "research_notes",
)

_SEARCHED = (
    HistoryStation.name,
    HistoryStation.number,
    HistoryStation.address,
    HistoryStation.description,
    HistoryStation.current_use,
)

#: The most names over time one station may carry.
MAX_NAMES = 50


def _enum_value(value: Any) -> Any:
    return getattr(value, "value", value)


def _iso(value: Any) -> Any:
    return value.isoformat() if isinstance(value, date) else _enum_value(value)


def _clean(values: dict[str, Any]) -> dict[str, Any]:
    cleaned = dict(values)
    for field in _TEXT_FIELDS:
        if field in cleaned and isinstance(cleaned[field], str):
            cleaned[field] = cleaned[field].strip() or None
    return cleaned


def _year(value: Optional[date], circa: bool) -> Optional[str]:
    if value is None:
        return None
    return f"c. {value.year}" if circa else str(value.year)


def station_span(item: HistoryStation) -> Optional[str]:
    """ "1911–1972", "c. 1890–", "1950–present", or None with no dates."""
    start = _year(item.opened_date, item.opened_circa)
    end = _year(item.closed_date, item.closed_circa)
    if end is None and item.fate == StationFate.IN_USE:
        return f"{start or '?'}–present"
    if start is None and end is None:
        return None
    if end is None:
        return f"{start}–"
    if start is None:
        return f"?–{end}"
    return start if start == end else f"{start}–{end}"


def _name_order(entry: HistoryStationName) -> tuple:
    return (entry.start_date or date.min, entry.sort_order)


def facility_address(facility: Facility) -> Optional[str]:
    """One line from the facility's address parts: "12 Main St, Suite 2,
    Springfield, IL 62701"."""
    locality = " ".join(
        part
        for part in (
            ", ".join(p for p in (facility.city, facility.state) if p),
            facility.zip_code,
        )
        if part
    )
    parts = [
        p.strip()
        for p in (facility.address_line1, facility.address_line2, locality)
        if p and p.strip()
    ]
    return ", ".join(parts)[:255] or None


class HistoryStationService(PublishedRecordService[HistoryStation]):
    record_type = RECORD_STATION
    noun = "station"

    def __init__(self, db: AsyncSession):
        super().__init__(db)
        self.list = HistoryListService(db, STATIONS)

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------

    @staticmethod
    def _options():
        return (
            selectinload(HistoryStation.source),
            selectinload(HistoryStation.names),
        )

    async def get_station(
        self, organization_id: str, station_id: str
    ) -> Optional[HistoryStation]:
        return await self.db.scalar(
            select(HistoryStation)
            .options(*self._options())
            .where(
                HistoryStation.id == str(station_id),
                HistoryStation.organization_id == str(organization_id),
            )
            .execution_options(populate_existing=True)
        )

    async def _reload(self, item: HistoryStation) -> HistoryStation:
        reloaded = await self.get_station(item.organization_id, item.id)
        if reloaded is None:
            raise ValueError("This station could not be read back")
        return reloaded

    @staticmethod
    def can_read(viewer: Viewer, item: HistoryStation) -> bool:
        return can_read_record(viewer.can_view_archive, item)

    async def get_readable_station(
        self, viewer: Viewer, station_id: str
    ) -> Optional[HistoryStation]:
        item = await self.get_station(viewer.organization_id, station_id)
        if item is None or not self.can_read(viewer, item):
            return None
        return item

    async def redirected_id(self, organization_id: str, old_id: str) -> Optional[str]:
        """Where a station merged into another now lives, if it was."""
        found = await self.db.scalar(
            select(HistoryRecordRedirect.new_id).where(
                HistoryRecordRedirect.organization_id == str(organization_id),
                HistoryRecordRedirect.record_type == RECORD_STATION,
                HistoryRecordRedirect.old_id == str(old_id),
            )
        )
        return str(found) if found else None

    async def list_stations(
        self,
        viewer: Viewer,
        *,
        search: Optional[str] = None,
        decade: Optional[int] = None,
        level: Optional[PublicationLevel] = None,
        retired: Optional[bool] = None,
        limit: int = 60,
        offset: int = 0,
    ) -> tuple[list[HistoryStation], int]:
        conditions = [HistoryStation.organization_id == viewer.organization_id]
        if not viewer.can_view_archive:
            conditions.append(HistoryStation.publication_level.in_(READABLE_BY_MEMBERS))
        elif level is not None:
            conditions.append(HistoryStation.publication_level == level)
        if retired is not None:
            conditions.append(HistoryStation.is_retired.is_(retired))
        if search and search.strip():
            pattern = like_pattern(search.strip())
            names = HistoryStationName
            conditions.append(
                or_(
                    *(
                        column.ilike(pattern, escape=LIKE_ESCAPE_CHAR)
                        for column in _SEARCHED
                    ),
                    exists(
                        select(names.id).where(
                            names.station_id == HistoryStation.id,
                            or_(
                                names.name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                                names.number.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                            ),
                        )
                    ),
                )
            )
        if decade is not None:
            conditions.append(self._open_in_decade(decade))
        total = int(
            await self.db.scalar(
                select(func.count()).select_from(HistoryStation).where(*conditions)
            )
            or 0
        )
        result = await self.db.execute(
            select(HistoryStation)
            .options(*self._options())
            .where(*conditions)
            .order_by(
                HistoryStation.sort_order,
                HistoryStation.name,
                HistoryStation.id,
            )
            .limit(limit)
            .offset(offset)
        )
        return list(result.scalars().unique().all()), total

    @staticmethod
    def _open_in_decade(decade: int):
        """Open at some point during the decade: opened by its end, and not
        closed before it began. A station with no opening date is not
        placed."""
        start = date(decade, 1, 1)
        end = date(decade + 9, 12, 31)
        item = HistoryStation
        return (
            item.opened_date.is_not(None)
            & (item.opened_date <= end)
            & (
                (item.closed_date >= start)
                | (
                    item.closed_date.is_(None)
                    & ((item.fate == StationFate.IN_USE) | (item.opened_date >= start))
                )
            )
        )

    async def is_used(self, item: HistoryStation) -> bool:
        """Whether anything points at the station: an event, a designation
        period, a photo or document tag, or an article."""
        checks = (
            select(HistoryEvent.id).where(
                HistoryEvent.organization_id == item.organization_id,
                HistoryEvent.station_id == item.id,
            ),
            select(HistoryApparatusDesignation.id)
            .join(
                HistoryApparatus,
                HistoryApparatus.id == HistoryApparatusDesignation.apparatus_id,
            )
            .where(
                HistoryApparatus.organization_id == item.organization_id,
                HistoryApparatusDesignation.station_id == item.id,
            ),
            select(HistoryMediaStationTag.media_id).where(
                HistoryMediaStationTag.station_id == item.id
            ),
            select(HistoryDocumentStationTag.document_id).where(
                HistoryDocumentStationTag.station_id == item.id
            ),
            select(HistoryArticleStation.article_id).where(
                HistoryArticleStation.station_id == item.id
            ),
        )
        for check in checks:
            if await self.db.scalar(select(exists(check))):
                return True
        return False

    # ------------------------------------------------------------------
    # Views
    # ------------------------------------------------------------------

    @staticmethod
    def name_view(entry: HistoryStationName) -> dict[str, Any]:
        return {
            "id": entry.id,
            "name": entry.name,
            "number": entry.number,
            "start_date": entry.start_date,
            "start_precision": entry.start_precision,
            "start_circa": entry.start_circa,
            "end_date": entry.end_date,
            "end_precision": entry.end_precision,
            "end_circa": entry.end_circa,
        }

    def _names(self, item: HistoryStation) -> list[dict[str, Any]]:
        return [self.name_view(n) for n in sorted(item.names, key=_name_order)]

    @staticmethod
    def summary(item: HistoryStation) -> dict[str, Any]:
        return {
            "id": item.id,
            "name": item.name,
            "number": item.number,
            "address": item.address,
            "span": station_span(item),
            "fate": item.fate,
            "is_retired": item.is_retired,
            "publication_level": item.publication_level,
        }

    def _catalogue(self, item: HistoryStation) -> dict[str, Any]:
        view: dict[str, Any] = {
            field: getattr(item, field)
            for field in CATALOGUE_FIELDS
            if field != "research_notes"
        }
        view.update(
            {
                "id": item.id,
                "source_name": item.source.name if item.source is not None else None,
                "names": self._names(item),
                "span": station_span(item),
                "is_retired": item.is_retired,
                "publication_level": item.publication_level,
            }
        )
        return view

    def member_view(self, item: HistoryStation) -> dict[str, Any]:
        view = self._catalogue(item)
        view["view"] = "member"
        return view

    def full_view(
        self,
        viewer: Viewer,
        item: HistoryStation,
        clearance: Optional[dict[str, Any]],
        *,
        clearance_required: bool,
        cleared_for_public: bool,
        facility_label: Optional[str],
    ) -> dict[str, Any]:
        view = self._catalogue(item)
        view.update(
            {
                "view": "full",
                "research_notes": item.research_notes,
                "facility_id": item.facility_id,
                "facility_label": facility_label,
                "published_at": item.published_at,
                "revision_number": item.revision_number,
                "public_revision_number": item.public_revision_number,
                "public_changes_pending": self.public_changes_pending(item),
                "clearance": clearance,
                "clearance_required": clearance_required,
                "cleared_for_public": cleared_for_public,
                "can_edit": viewer.can_manage,
                "can_publish": viewer.can_publish,
                "created_at": item.created_at,
                "updated_at": item.updated_at,
            }
        )
        return view

    async def facility_label(self, item: HistoryStation) -> Optional[str]:
        if not item.facility_id:
            return None
        found = await self.db.scalar(
            select(Facility.name).where(
                Facility.id == item.facility_id,
                Facility.organization_id == item.organization_id,
            )
        )
        return str(found) if found else None

    # ------------------------------------------------------------------
    # Change history
    # ------------------------------------------------------------------

    def _snapshot(self, item: HistoryStation) -> dict[str, Any]:
        data = {field: _iso(getattr(item, field)) for field in CATALOGUE_FIELDS}
        data["facility_id"] = item.facility_id
        data["names"] = [
            {
                "name": n.name,
                "number": n.number,
                "start_date": _iso(n.start_date),
                "start_precision": _enum_value(n.start_precision),
                "start_circa": n.start_circa,
                "end_date": _iso(n.end_date),
                "end_precision": _enum_value(n.end_precision),
                "end_circa": n.end_circa,
            }
            for n in sorted(item.names, key=_name_order)
        ]
        return data

    def _public_snapshot(self, item: HistoryStation) -> dict[str, Any]:
        """What the public may see: the catalogue without the research notes
        or the Facilities link, with the source by name."""
        snapshot = copy.deepcopy(
            {
                key: value
                for key, value in self._snapshot(item).items()
                if key not in ("research_notes", "source_id", "facility_id")
            }
        )
        snapshot["source_name"] = item.source.name if item.source else None
        return snapshot

    # ------------------------------------------------------------------
    # Validation
    # ------------------------------------------------------------------

    async def _validated_source_id(
        self, organization_id: str, source_id: Optional[str]
    ) -> Optional[str]:
        if not source_id:
            return None
        found = await self.db.scalar(
            select(HistorySource.id).where(
                HistorySource.id == str(source_id),
                HistorySource.organization_id == str(organization_id),
            )
        )
        if found is None:
            raise ValueError("That source is not on this department's list")
        return str(found)

    @staticmethod
    def _settle_dates(item: HistoryStation) -> None:
        item.opened_date = normalize_partial_date(
            item.opened_date, item.opened_precision or DatePrecision.YEAR
        )
        item.closed_date = normalize_partial_date(
            item.closed_date, item.closed_precision or DatePrecision.YEAR
        )
        if ends_before_it_starts(
            item.opened_date,
            item.opened_precision,
            item.closed_date,
            item.closed_precision,
        ):
            raise ValueError("A station cannot close before it opens")

    async def _write_names(
        self, item: HistoryStation, names: list[dict[str, Any]]
    ) -> None:
        if len(names) > MAX_NAMES:
            raise ValueError(f"A station can list at most {MAX_NAMES} names")
        for existing in list(item.names):
            await self.db.delete(existing)
        await self.db.flush()
        for index, values in enumerate(names):
            text = (values.get("name") or "").strip()
            if not text:
                raise ValueError("Enter the name for each name over time")
            self.db.add(
                HistoryStationName(
                    station_id=item.id,
                    name=text[:150],
                    number=(values.get("number") or "").strip()[:20] or None,
                    start_date=normalize_partial_date(
                        values.get("start_date"), values.get("start_precision")
                    ),
                    start_precision=values.get("start_precision") or DatePrecision.YEAR,
                    start_circa=bool(values.get("start_circa")),
                    end_date=normalize_partial_date(
                        values.get("end_date"), values.get("end_precision")
                    ),
                    end_precision=values.get("end_precision") or DatePrecision.YEAR,
                    end_circa=bool(values.get("end_circa")),
                    sort_order=index,
                )
            )
        await self.db.flush()

    # ------------------------------------------------------------------
    # Writes
    # ------------------------------------------------------------------

    async def create(
        self,
        organization_id: str,
        values: dict[str, Any],
        names: list[dict[str, Any]],
        actor_id: str,
        *,
        facility_id: Optional[str] = None,
    ) -> HistoryStation:
        values = _clean(values)
        if not values.get("name"):
            raise ValueError("Enter a name")
        if "source_id" in values:
            values["source_id"] = await self._validated_source_id(
                organization_id, values["source_id"]
            )
        # Through the list, so the duplicate check and sort order are the
        # settings list's own.
        entry = await self.list.create_entry(organization_id, values["name"], actor_id)
        item = await self._reload(entry)
        for field in CATALOGUE_FIELDS:
            if field != "name" and values.get(field) is not None:
                setattr(item, field, values[field])
        item.facility_id = facility_id
        item.updated_by = actor_id
        item.revision_number = 1
        item.substantial_revision_number = 1
        self._settle_dates(item)
        await self.db.flush()
        await self._write_names(item, names)
        created = await self._reload(item)
        await self._log(created, RevisionKind.CREATED, actor_id, with_snapshot=True)
        return created

    async def update(
        self,
        item: HistoryStation,
        values: dict[str, Any],
        names: Optional[list[dict[str, Any]]],
        *,
        edit_kind: str,
        edit_note: Optional[str],
        actor_id: str,
    ) -> HistoryStation:
        values = _clean(values)
        if "name" in values and not values["name"]:
            raise ValueError("Enter a name")
        if "source_id" in values:
            values["source_id"] = await self._validated_source_id(
                item.organization_id, values["source_id"]
            )
        before = self._snapshot(item)
        if values.get("name") is not None:
            await self.list.update_entry(item, {"name": values["name"]})
        apply_updates(
            item,
            {k: v for k, v in values.items() if k in CATALOGUE_FIELDS and k != "name"},
            skip=set(),
        )
        self._settle_dates(item)
        item.updated_by = actor_id
        await self.db.flush()
        if names is not None:
            await self._write_names(item, names)
        reloaded = await self._reload(item)
        after = self._snapshot(reloaded)
        changed = before["names"] != after["names"] or any(
            before[field] != after[field] for field in SUBSTANTIAL_FIELDS
        )
        return await self._after_edit(
            reloaded, edit_kind == "substantial" or changed, edit_note, actor_id
        )

    async def rename_or_retire(
        self, item: HistoryStation, updates: dict[str, Any], actor_id: str
    ) -> HistoryStation:
        """The settings list's rename and retire. A rename changes what every
        reader sees, so it goes into the change history as a substantial
        edit, and waits for clearance on a public station. Retiring only
        stops the station being offered in pickers, which no reader sees."""
        before = item.name
        await self.list.update_entry(item, updates)
        if item.name != before:
            item.updated_by = actor_id
            reloaded = await self._reload(item)
            return await self._after_edit(
                reloaded, True, f'Renamed from "{before}"', actor_id
            )
        return item

    async def delete(self, item: HistoryStation) -> None:
        """A draft station nothing points at. One in use is retired or merged
        instead, so no event or photo loses its station."""
        if await self.is_used(item):
            raise ValueError(
                "This station is used by events, apparatus, photos, documents "
                "or articles; retire it or merge it into another instead"
            )
        await super().delete(item)

    async def merge(
        self, item: HistoryStation, target: HistoryStation, actor_id: str
    ) -> HistoryStation:
        """Move everything that points at *item* to *target*, then remove
        *item*: its events and designation periods (through the list), its
        photo and document tags, its article links and its names over time.
        Its own details are not carried over, so only a draft may be merged
        away: merging a published station would drop cleared text without
        anyone seeing it go."""
        if item.id == target.id:
            raise ValueError("Choose a different station to merge into")
        if item.organization_id != target.organization_id:
            raise ValueError("Station not found")
        if item.publication_level != PublicationLevel.DRAFT:
            raise ValueError(
                "Return this station to draft before merging it into another; "
                "its own details are not carried over"
            )
        moved_names = bool(item.names)
        await self._move_links(item, target)
        await self._move_names(item, target)
        await self._redirect(item, target, actor_id)
        for model in (HistoryRevision, HistoryClearanceRequest):
            await self.db.execute(
                delete(model).where(
                    model.organization_id == item.organization_id,
                    model.record_type == RECORD_STATION,
                    model.record_id == item.id,
                )
            )
        # The names were moved by a bulk UPDATE. Without emptying the removed
        # station's loaded collection, its delete-orphan cascade would delete
        # them by their ids; expiring it instead would make the delete lazy-
        # load it, which an async session cannot do.
        for entry in item.names:
            self.db.expire(entry)
        set_committed_value(item, "names", [])
        merged_name = item.name
        target = await self.list.merge_entry(item, target)
        reloaded = await self._reload(target)
        return await self._after_edit(
            reloaded, moved_names, f'Merged in "{merged_name}"', actor_id
        )

    async def _move_links(self, item: HistoryStation, target: HistoryStation) -> None:
        """Re-point the tag and link rows. A row the target already has is
        dropped rather than duplicated."""
        for model, key in (
            (HistoryMediaStationTag, HistoryMediaStationTag.media_id),
            (HistoryDocumentStationTag, HistoryDocumentStationTag.document_id),
            (HistoryArticleStation, HistoryArticleStation.article_id),
        ):
            # Read first, not a subquery: MySQL refuses a DELETE or UPDATE
            # whose WHERE selects from its own table (error 1093).
            already = list(
                (
                    await self.db.execute(
                        select(key).where(model.station_id == target.id)
                    )
                ).scalars()
            )
            if already:
                await self.db.execute(
                    delete(model)
                    .where(model.station_id == item.id, key.in_(already))
                    .execution_options(synchronize_session=False)
                )
            await self.db.execute(
                update(model)
                .where(model.station_id == item.id)
                .values(station_id=target.id)
                .execution_options(synchronize_session=False)
            )

    async def _move_names(self, item: HistoryStation, target: HistoryStation) -> None:
        highest = await self.db.scalar(
            select(func.max(HistoryStationName.sort_order)).where(
                HistoryStationName.station_id == target.id
            )
        )
        offset = int(highest if highest is not None else -1) + 1
        for entry in sorted(item.names, key=lambda n: n.sort_order):
            await self.db.execute(
                update(HistoryStationName)
                .where(HistoryStationName.id == entry.id)
                .values(station_id=target.id, sort_order=offset + entry.sort_order)
                .execution_options(synchronize_session=False)
            )

    async def _redirect(
        self, item: HistoryStation, target: HistoryStation, actor_id: str
    ) -> None:
        org = item.organization_id
        # Never a chain: whatever led to the removed station now leads
        # straight to the kept one.
        await self.db.execute(
            update(HistoryRecordRedirect)
            .where(
                HistoryRecordRedirect.organization_id == org,
                HistoryRecordRedirect.record_type == RECORD_STATION,
                HistoryRecordRedirect.new_id == item.id,
            )
            .values(new_id=target.id)
            .execution_options(synchronize_session=False)
        )
        await self.db.execute(
            delete(HistoryRecordRedirect).where(
                HistoryRecordRedirect.organization_id == org,
                HistoryRecordRedirect.record_type == RECORD_STATION,
                HistoryRecordRedirect.old_id.in_((target.id, item.id)),
            )
        )
        self.db.add(
            HistoryRecordRedirect(
                organization_id=org,
                record_type=RECORD_STATION,
                old_id=item.id,
                new_id=target.id,
                merged_by=actor_id,
            )
        )
        await self.db.flush()

    # ------------------------------------------------------------------
    # Facilities
    # ------------------------------------------------------------------

    async def _linked_facility_ids(self, organization_id: str) -> dict[str, str]:
        result = await self.db.execute(
            select(HistoryStation.facility_id, HistoryStation.id).where(
                HistoryStation.organization_id == str(organization_id),
                HistoryStation.facility_id.is_not(None),
            )
        )
        return {str(f): str(s) for f, s in result.all()}

    async def facility_options(self, organization_id: str) -> list[dict[str, Any]]:
        """The department's Facilities records, stations first, each with the
        History station already linked to it, if any. Archived facilities
        are included: a building no longer in use is often the one with the
        history."""
        linked = await self._linked_facility_ids(organization_id)
        result = await self.db.execute(
            select(Facility)
            .options(selectinload(Facility.facility_type))
            .where(Facility.organization_id == str(organization_id))
        )

        def is_station(facility: Facility) -> bool:
            kind: Optional[FacilityType] = facility.facility_type
            return kind is not None and kind.category == FacilityCategory.STATION

        facilities = sorted(
            result.scalars().all(),
            key=lambda f: (not is_station(f), f.name.casefold(), f.id),
        )
        return [
            {
                "id": f.id,
                "name": f.name,
                "facility_number": f.facility_number,
                "address": facility_address(f),
                "is_station": is_station(f),
                "is_archived": bool(f.is_archived),
                "history_station_id": linked.get(str(f.id)),
            }
            for f in facilities
        ]

    async def _facility(self, organization_id: str, facility_id: str) -> Facility:
        facility = await self.db.scalar(
            select(Facility).where(
                Facility.id == str(facility_id),
                Facility.organization_id == str(organization_id),
            )
        )
        if facility is None:
            raise ValueError("Facility not found")
        return facility

    async def create_from_facility(
        self, organization_id: str, facility_id: str, actor_id: str
    ) -> HistoryStation:
        """Start a station from a Facilities record, copying its name, number
        and address once. Refused when the facility already has a station."""
        facility = await self._facility(organization_id, facility_id)
        if str(facility.id) in await self._linked_facility_ids(organization_id):
            raise ValueError("This facility already has a History station")
        existing = await self.list.by_name(organization_id, facility.name)
        if existing is not None:
            raise ValueError(
                f'"{existing.name}" is already a station; open it and link the '
                "facility to it instead"
            )
        return await self.create(
            organization_id,
            {
                "name": facility.name,
                "number": (facility.facility_number or "")[:20] or None,
                "address": facility_address(facility),
            },
            [],
            actor_id,
            facility_id=str(facility.id),
        )

    async def link_facility(
        self, item: HistoryStation, facility_id: Optional[str], actor_id: str
    ) -> HistoryStation:
        """Link the station to a facility, or unlink it with None. Copies
        nothing: the link only says where the building is managed today."""
        if facility_id:
            facility = await self._facility(item.organization_id, facility_id)
            linked = await self._linked_facility_ids(item.organization_id)
            holder = linked.get(str(facility.id))
            if holder is not None and holder != item.id:
                raise ValueError("This facility is already linked to another station")
            item.facility_id = str(facility.id)
            note = "Linked to a Facilities record"
        else:
            item.facility_id = None
            note = "Unlinked from its Facilities record"
        item.updated_by = actor_id
        await self.db.flush()
        reloaded = await self._reload(item)
        return await self._after_edit(reloaded, False, note, actor_id)
