"""
History stations as records (``/api/v1/history/stations/...``, gated on the
module): the station page, its publication, its change history and timeline,
and starting or linking a station from a Facilities record.

The managed-list routes on the same ids (``GET``/``POST /stations``,
``PATCH /stations/{id}``, ``POST /stations/{id}/merge``) live with the other
lists in ``history_events`` and keep their shapes; this router adds the
record around each entry. Its fixed paths (``browse``, ``facilities``,
``from-facility``) are declared before ``{station_id}``.

Who receives what is decided by the server: members read a station
published to members or the public, without research notes or the
Facilities link; the archive's keepers read everything, drafts included.

The Facilities routes also need the Facilities module on: with it off there
is no facility to start from or link to.

Audit entries carry ids, never names or text.
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user, require_module, require_permission
from app.api.v1.endpoints.history_events import (
    _audit,
    _check_decade,
    _clearance_state,
    _may_read_revisions,
    _revisions,
)
from app.core.database import get_db
from app.core.utils import ensure_found, handle_service_errors
from app.models.history import HistoryStation, PublicationLevel
from app.models.user import User
from app.schemas.history import (
    PublishRequest,
    RevisionResponse,
    StationFacilityLink,
    StationFacilityOption,
    StationFromFacility,
    StationFullView,
    StationList,
    StationMemberView,
    StationSummary,
    StationUpdate,
    StationView,
    TimelineEntry,
    UnpublishRequest,
)
from app.services.history_service import Viewer
from app.services.history_station_service import (
    RECORD_STATION,
    HistoryStationService,
)
from app.services.history_timeline_service import HistoryTimelineService

router = APIRouter()

_STATION = "Station"

_FACILITIES = Depends(require_module("facilities", "Facilities"))


async def _managed_station(
    db: AsyncSession, user: User, station_id: str
) -> HistoryStation:
    return ensure_found(
        await HistoryStationService(db).get_station(
            str(user.organization_id), station_id
        ),
        _STATION,
    )


async def _station_full(
    db: AsyncSession, viewer: Viewer, item: HistoryStation
) -> StationFullView:
    service = HistoryStationService(db)
    state = await _clearance_state(db, viewer, RECORD_STATION, item, item.name)
    return StationFullView(
        **service.full_view(
            viewer,
            item,
            state["clearance"],
            clearance_required=state["clearance_required"],
            cleared_for_public=state["cleared_for_public"],
            facility_label=await service.facility_label(item),
        )
    )


async def _reloaded_station(
    db: AsyncSession, user: User, station_id: str
) -> StationFullView:
    # Re-read after every write: on MySQL the database-set timestamps are not
    # returned with an INSERT or UPDATE.
    item = await _managed_station(db, user, station_id)
    return await _station_full(db, Viewer.of(user), item)


@router.get("/stations/browse", response_model=StationList)
async def browse_stations(
    search: Optional[str] = Query(None, max_length=100),
    decade: Optional[int] = Query(None, ge=1700, le=2100),
    level: Optional[PublicationLevel] = None,
    retired: Optional[bool] = None,
    limit: int = Query(60, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The archive's stations as records. Search covers the name, number,
    address, names over time, description and current use. A decade lists
    the stations open during it. Members see what is published; the
    archive's keepers also see drafts and may filter by level.

    **Authentication required**
    """
    _check_decade(decade)
    service = HistoryStationService(db)
    items, total = await service.list_stations(
        Viewer.of(current_user),
        search=search,
        decade=decade,
        level=level,
        retired=retired,
        limit=limit,
        offset=offset,
    )
    return StationList(
        items=[StationSummary(**service.summary(i)) for i in items], total=total
    )


@router.get(
    "/stations/facilities",
    response_model=list[StationFacilityOption],
    dependencies=[_FACILITIES],
)
async def list_station_facilities(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("history.manage")),
):
    """
    The department's Facilities records, stations first, to start a History
    station from or link one to. Each says which station already links it.
    Needs the Facilities module on.

    **Requires permission: history.manage**
    """
    return [
        StationFacilityOption(**option)
        for option in await HistoryStationService(db).facility_options(
            str(current_user.organization_id)
        )
    ]


@router.post(
    "/stations/from-facility",
    response_model=StationFullView,
    status_code=201,
    dependencies=[_FACILITIES],
)
async def create_station_from_facility(
    payload: StationFromFacility,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("history.manage")),
):
    """
    Start a History station from a Facilities record, as a draft. Its name,
    number and address are copied once; nothing syncs afterwards, and nothing
    operational is copied. A facility has at most one History station. Needs
    the Facilities module on.

    **Requires permission: history.manage**
    """
    async with handle_service_errors("Could not start a station from this facility"):
        try:
            item = await HistoryStationService(db).create_from_facility(
                str(current_user.organization_id),
                payload.facility_id,
                str(current_user.id),
            )
            await db.commit()
        except IntegrityError as exc:
            # Two requests for the same facility, or the same name, at once:
            # the unique keys, not the reads before them, decide (pitfall
            # #36).
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail="This facility already has a History station",
            ) from exc
    await _audit(
        db,
        current_user,
        "history_station_created",
        {"entry_id": item.id, "facility_id": payload.facility_id},
    )
    return await _reloaded_station(db, current_user, item.id)


@router.get("/stations/{station_id}", response_model=StationView)
async def get_station(
    station_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    One station. Members receive the published view; the archive's keepers
    receive every field. A station merged into another leads to the kept one.

    **Authentication required**
    """
    viewer = Viewer.of(current_user)
    service = HistoryStationService(db)
    item = await service.get_readable_station(viewer, station_id)
    redirected_from = None
    if item is None:
        new_id = await service.redirected_id(viewer.organization_id, station_id)
        if new_id:
            item = await service.get_readable_station(viewer, new_id)
            redirected_from = station_id
    item = ensure_found(item, _STATION)
    view: StationFullView | StationMemberView
    if viewer.can_view_archive:
        view = await _station_full(db, viewer, item)
    else:
        view = StationMemberView(**service.member_view(item))
    view.redirected_from = redirected_from
    return view


@router.put("/stations/{station_id}", response_model=StationFullView)
async def update_station_record(
    station_id: str,
    payload: StationUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("history.manage")),
):
    """
    Edit the station's record, and replace its names over time when they are
    sent. A change to anything a reader sees is recorded as substantial
    whatever was chosen, so a public station keeps its cleared version until
    the change is cleared.

    **Requires permission: history.manage**
    """
    item = await _managed_station(db, current_user, station_id)
    values = payload.model_dump(exclude_unset=True)
    edit_kind = values.pop("edit_kind", "minor")
    edit_note = values.pop("edit_note", None)
    names = values.pop("names", None)
    async with handle_service_errors("Could not save this station"):
        await HistoryStationService(db).update(
            item,
            values,
            names,
            edit_kind=edit_kind,
            edit_note=edit_note,
            actor_id=str(current_user.id),
        )
    await db.commit()
    await _audit(
        db,
        current_user,
        "history_station_updated",
        {
            "entry_id": station_id,
            "fields": sorted(values) + (["names"] if names is not None else []),
        },
    )
    return await _reloaded_station(db, current_user, station_id)


@router.delete("/stations/{station_id}", status_code=204)
async def delete_station(
    station_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("history.manage")),
):
    """
    Delete a draft station that nothing uses. One used by an event, an
    apparatus, a photo, a document or an article is retired or merged
    instead.

    **Requires permission: history.manage**
    """
    item = await _managed_station(db, current_user, station_id)
    async with handle_service_errors("Could not delete this station"):
        await HistoryStationService(db).delete(item)
    await db.commit()
    await _audit(db, current_user, "history_station_deleted", {"entry_id": station_id})


@router.post("/stations/{station_id}/publish", response_model=StationFullView)
async def publish_station(
    station_id: str,
    payload: PublishRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("history.publish")),
):
    """
    Publish to members, or to the public once the clearance list has cleared
    the station's latest substantial revision.

    **Requires permission: history.publish**
    """
    item = await _managed_station(db, current_user, station_id)
    async with handle_service_errors("Could not publish this station"):
        await HistoryStationService(db).publish(
            item, PublicationLevel(payload.level), str(current_user.id)
        )
    await db.commit()
    await _audit(
        db,
        current_user,
        "history_station_published",
        {"entry_id": station_id, "level": payload.level},
    )
    return await _reloaded_station(db, current_user, station_id)


@router.post("/stations/{station_id}/unpublish", response_model=StationFullView)
async def unpublish_station(
    station_id: str,
    payload: UnpublishRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("history.publish")),
):
    """
    Return a station to members only, or to draft.

    **Requires permission: history.publish**
    """
    item = await _managed_station(db, current_user, station_id)
    async with handle_service_errors("Could not unpublish this station"):
        await HistoryStationService(db).unpublish(
            item, PublicationLevel(payload.level), str(current_user.id)
        )
    await db.commit()
    await _audit(
        db,
        current_user,
        "history_station_unpublished",
        {"entry_id": station_id, "level": payload.level},
    )
    return await _reloaded_station(db, current_user, station_id)


@router.get("/stations/{station_id}/revisions", response_model=list[RevisionResponse])
async def list_station_revisions(
    station_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The station's change history. Readable by the archive's keepers and by
    members holding a position on the department's clearance list.

    **Authentication required**
    """
    viewer = Viewer.of(current_user)
    await _may_read_revisions(db, viewer)
    item = await _managed_station(db, current_user, station_id)
    return await _revisions(db, viewer, RECORD_STATION, item.id)


@router.get("/stations/{station_id}/timeline", response_model=list[TimelineEntry])
async def station_timeline(
    station_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    A station's own timeline: its opening and closing, and the events at it
    that the caller may read.

    **Authentication required**
    """
    viewer = Viewer.of(current_user)
    item = ensure_found(
        await HistoryStationService(db).get_readable_station(viewer, station_id),
        _STATION,
    )
    return [
        TimelineEntry(**entry)
        for entry in await HistoryTimelineService(db).for_station(viewer, item)
    ]


@router.put(
    "/stations/{station_id}/facility",
    response_model=StationFullView,
    dependencies=[_FACILITIES],
)
async def link_station_facility(
    station_id: str,
    payload: StationFacilityLink,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("history.manage")),
):
    """
    Link the station to a Facilities record, or unlink it with no facility.
    Nothing is copied: the link says where the building is managed today. A
    facility links at most one station. Needs the Facilities module on.

    **Requires permission: history.manage**
    """
    item = await _managed_station(db, current_user, station_id)
    async with handle_service_errors("Could not link this facility"):
        try:
            await HistoryStationService(db).link_facility(
                item, payload.facility_id, str(current_user.id)
            )
            await db.commit()
        except IntegrityError as exc:
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail="This facility is already linked to another station",
            ) from exc
    await _audit(
        db,
        current_user,
        "history_station_facility_linked",
        {"entry_id": station_id, "facility_id": payload.facility_id},
    )
    return await _reloaded_station(db, current_user, station_id)
