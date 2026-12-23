"""History phase 8 against the database: stations as records.

Covered: a station on the phase 5 list is a draft record with the same id;
who reads what; browsing and searching, names over time included; the change
history, a rename from the settings list among it; delete only while a draft
and unused; merge only from a draft, carrying events, designations, tags,
article links and names over time, and leaving a redirect; starting from and
linking a Facilities record; photo, document and article station tags, each
checked against the department; a station's name shown on events and
apparatus whatever its level, linked only when readable; the opened and
closed timeline entries; the clearance list; the website's Stations part,
off by default; and nothing reaching across departments.
"""

import uuid
from datetime import date, datetime, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints import history_events as events_endpoint
from app.api.v1.endpoints import history_stations as stations_endpoint
from app.models.facilities import (
    Facility,
    FacilityCategory,
    FacilityStatus,
    FacilityType,
)
from app.models.history import (
    ClearancePurpose,
    DatePrecision,
    HistoryArticleStation,
    HistoryDocumentStationTag,
    HistoryEvent,
    HistoryMediaStationTag,
    HistoryRecordRedirect,
    HistoryRevision,
    HistoryStation,
    HistoryStationName,
    PublicationLevel,
    RevisionKind,
    StationFate,
)
from app.schemas.history import (
    HistoryListEntryCreate,
    HistoryListEntryMerge,
    HistoryListEntryUpdate,
    StationFacilityLink,
    StationFromFacility,
    StationUpdate,
)
from app.services.history_apparatus_service import HistoryApparatusService
from app.services.history_article_service import HistoryArticleService
from app.services.history_clearance_service import HistoryClearanceService
from app.services.history_document_service import HistoryDocumentService
from app.services.history_event_service import HistoryEventService
from app.services.history_media_service import HistoryMediaService
from app.services.history_public_service import (
    TIMELINE_KINDS,
    TYPE_ARTICLES,
    TYPE_DOCUMENTS,
    TYPE_PHOTOS,
    HistoryPublicService,
)
from app.services.history_station_service import (
    HistoryStationService,
    facility_address,
    station_span,
)
from app.services.history_timeline_service import HistoryTimelineService
from app.services.public_site_history import section_list, section_record
from tests.test_history_articles import _article
from tests.test_history_documents import _upload as _upload_document
from tests.test_history_events import _apparatus, _event
from tests.test_history_media import _Dept
from tests.test_history_media import _upload as _upload_photo
from tests.test_history_module import _org, _position, _user

pytestmark = pytest.mark.integration

DRAFT = PublicationLevel.DRAFT
MEMBERS = PublicationLevel.MEMBERS
PUBLIC = PublicationLevel.PUBLIC
EVERY_KIND = (*TIMELINE_KINDS, TYPE_PHOTOS, TYPE_DOCUMENTS, TYPE_ARTICLES)


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    from app.services import file_storage_service

    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    return tmp_path


async def _dept(db) -> _Dept:
    org_id = await _org(db)
    historian_pos = await _position(
        db,
        org_id,
        "Historian",
        ["history.view", "history.manage", "history.publish"],
        slug=f"historian-{org_id[:6]}",
    )
    historian = await _user(db, org_id, "Hannah", historian_pos)
    member = await _user(db, org_id, "Mark")
    return _Dept(org_id, historian, member, historian_pos, historian)


@pytest.fixture
async def dept(db_session, uploads):
    return await _dept(db_session)


@pytest.fixture
async def other_dept(db_session):
    return await _dept(db_session)


def _service(db) -> HistoryStationService:
    return HistoryStationService(db)


async def _station(db, dept, name="Central Station", names=(), **values):
    return await _service(db).create(
        dept.org_id, {"name": name, **values}, list(names), dept.actor
    )


async def _reload(db, item):
    return await _service(db).get_station(item.organization_id, item.id)


async def _publish(db, dept, item, level=MEMBERS):
    return await _service(db).publish(await _reload(db, item), level, dept.actor)


async def _go_public(db, item):
    """What publishing to the public does once clearance has passed."""
    service = _service(db)
    loaded = await service.get_station(item.organization_id, item.id)
    loaded.public_snapshot = service._public_snapshot(loaded)
    loaded.public_revision_number = loaded.revision_number
    loaded.publication_level = PUBLIC
    loaded.published_at = datetime.now(timezone.utc)
    await db.flush()
    return loaded


async def _kinds(db, station_id) -> list[RevisionKind]:
    rows = await db.execute(
        select(HistoryRevision.kind)
        .where(
            HistoryRevision.record_type == "station",
            HistoryRevision.record_id == station_id,
        )
        .order_by(HistoryRevision.revision_number, HistoryRevision.created_at)
    )
    return list(rows.scalars())


async def _facility(
    db, dept, name="Station 3", category=FacilityCategory.STATION, number="3"
):
    kind = FacilityType(
        id=str(uuid.uuid4()),
        organization_id=dept.org_id,
        name=f"{category.value}-{uuid.uuid4().hex[:6]}",
        category=category,
    )
    status = FacilityStatus(
        id=str(uuid.uuid4()),
        organization_id=dept.org_id,
        name=f"Operational-{uuid.uuid4().hex[:6]}",
    )
    db.add_all([kind, status])
    await db.flush()
    facility = Facility(
        id=str(uuid.uuid4()),
        organization_id=dept.org_id,
        name=name,
        # Unique in the department; the start copies whatever it is.
        facility_number=number,
        facility_type_id=kind.id,
        status_id=status.id,
        address_line1="12 Main St",
        city="Springfield",
        state="IL",
        zip_code="62701",
    )
    db.add(facility)
    await db.flush()
    return facility


# ----------------------------------------------------------------------
# The record
# ----------------------------------------------------------------------


class TestTheRecord:
    async def test_a_list_entry_is_a_draft_record_with_the_same_id(
        self, db_session, dept
    ):
        response = await events_endpoint.create_station(
            HistoryListEntryCreate(name="Hose Company 2"),
            db=db_session,
            current_user=dept.historian,
        )
        item = await _service(db_session).get_station(dept.org_id, response.id)
        assert item.publication_level == DRAFT
        assert item.fate == StationFate.UNKNOWN
        # The settings list's add starts the change history like any record.
        assert await _kinds(db_session, item.id) == [RevisionKind.CREATED]

    async def test_members_read_only_published_stations(self, db_session, dept):
        item = await _station(db_session, dept)
        service = _service(db_session)
        assert await service.get_readable_station(dept.reader, item.id) is None
        assert await service.get_readable_station(dept.keeper, item.id) is not None
        await _publish(db_session, dept, item)
        found = await service.get_readable_station(dept.reader, item.id)
        assert found is not None
        member = service.member_view(found)
        assert "research_notes" not in member
        assert "facility_id" not in member

    async def test_the_endpoint_gives_members_the_member_view(self, db_session, dept):
        item = await _station(
            db_session, dept, research_notes="Ask the widow about the bell"
        )
        with pytest.raises(HTTPException) as refused:
            await stations_endpoint.get_station(
                item.id, db=db_session, current_user=dept.member
            )
        assert refused.value.status_code == 404
        full = await stations_endpoint.get_station(
            item.id, db=db_session, current_user=dept.historian
        )
        assert full.view == "full"
        assert full.research_notes == "Ask the widow about the bell"
        await _publish(db_session, dept, item)
        member = await stations_endpoint.get_station(
            item.id, db=db_session, current_user=dept.member
        )
        assert member.view == "member"
        assert not hasattr(member, "research_notes")

    async def test_dates_settle_and_the_span_reads(self, db_session, dept):
        item = await _station(
            db_session,
            dept,
            opened_date=date(1911, 6, 15),
            opened_precision=DatePrecision.YEAR,
            closed_date=date(1972, 3, 1),
            closed_precision=DatePrecision.MONTH,
            closed_circa=True,
            fate=StationFate.DEMOLISHED,
        )
        assert item.opened_date == date(1911, 1, 1)
        assert item.closed_date == date(1972, 3, 1)
        assert station_span(item) == "1911–c. 1972"
        in_use = await _station(
            db_session, dept, "Station 5", opened_date=date(1950, 1, 1)
        )
        in_use.fate = StationFate.IN_USE
        assert station_span(in_use) == "1950–present"

    async def test_a_station_cannot_close_before_it_opens(self, db_session, dept):
        with pytest.raises(ValueError, match="close before it opens"):
            await _station(
                db_session,
                dept,
                opened_date=date(1950, 1, 1),
                closed_date=date(1940, 1, 1),
            )

    async def test_an_edit_replaces_names_over_time(self, db_session, dept):
        item = await _station(
            db_session,
            dept,
            names=[{"name": "Hose House", "start_date": date(1890, 1, 1)}],
        )
        updated = await _service(db_session).update(
            await _reload(db_session, item),
            {"number": "3", "address": " 12 Main St "},
            [
                {"name": "Engine 3", "number": "3", "start_date": date(1920, 1, 1)},
                {"name": "Hose House", "start_date": date(1890, 1, 1)},
            ],
            edit_kind="minor",
            edit_note=None,
            actor_id=dept.actor,
        )
        assert updated.address == "12 Main St"
        assert [n["name"] for n in _service(db_session)._names(updated)] == [
            "Hose House",
            "Engine 3",
        ]
        # The names are what readers see, so the edit is substantial.
        assert (await _kinds(db_session, item.id))[-1] == RevisionKind.SUBSTANTIAL

    async def test_the_edit_endpoint_clears_a_field_sent_as_null(
        self, db_session, dept
    ):
        item = await _station(db_session, dept, address="12 Main St", number="3")
        view = await stations_endpoint.update_station_record(
            item.id,
            StationUpdate(address=None, current_use="Museum", names=[]),
            db=db_session,
            current_user=dept.historian,
        )
        assert view.address is None
        assert view.number == "3"
        assert view.current_use == "Museum"

    async def test_a_research_note_alone_is_minor(self, db_session, dept):
        item = await _station(db_session, dept)
        await _service(db_session).update(
            await _reload(db_session, item),
            {"research_notes": "Check the 1920 council minutes"},
            None,
            edit_kind="minor",
            edit_note=None,
            actor_id=dept.actor,
        )
        assert (await _kinds(db_session, item.id))[-1] == RevisionKind.MINOR

    async def test_a_source_from_another_department_is_refused(
        self, db_session, dept, other_dept
    ):
        from app.services.history_collection_service import HistorySourceService

        theirs = await HistorySourceService(db_session).create_source(
            other_dept.org_id, "Their scrapbook", other_dept.actor
        )
        with pytest.raises(ValueError, match="source"):
            await _station(db_session, dept, source_id=theirs.id)

    async def test_a_rename_from_the_settings_list_is_in_the_change_history(
        self, db_session, dept
    ):
        item = await _go_public(db_session, await _station(db_session, dept))
        await events_endpoint.update_station(
            item.id,
            HistoryListEntryUpdate(name="Central Fire Station"),
            db=db_session,
            current_user=dept.historian,
        )
        renamed = await _reload(db_session, item)
        assert renamed.name == "Central Fire Station"
        assert (await _kinds(db_session, item.id))[-1] == RevisionKind.SUBSTANTIAL
        # The public keeps the cleared name until the new one is cleared.
        assert _service(db_session).public_changes_pending(renamed)
        assert renamed.public_snapshot["name"] == "Central Station"

    async def test_retiring_from_the_list_is_not_a_change(self, db_session, dept):
        item = await _station(db_session, dept)
        await events_endpoint.update_station(
            item.id,
            HistoryListEntryUpdate(is_retired=True),
            db=db_session,
            current_user=dept.historian,
        )
        assert (await _reload(db_session, item)).is_retired
        assert await _kinds(db_session, item.id) == [RevisionKind.CREATED]


class TestBrowse:
    async def test_search_covers_names_over_time_and_the_text(self, db_session, dept):
        hose = await _station(
            db_session,
            dept,
            "Station 1",
            names=[{"name": "Washington Hose", "number": "W1"}],
        )
        moved = await _station(
            db_session, dept, "Station 2", current_use="Now a bakery"
        )
        await _station(db_session, dept, "Station 3", address="9 Elm St")
        service = _service(db_session)

        async def found(search):
            items, _ = await service.list_stations(dept.keeper, search=search)
            return {i.id for i in items}

        assert await found("washington") == {hose.id}
        assert await found("W1") == {hose.id}
        assert await found("bakery") == {moved.id}
        assert len(await found("elm")) == 1
        # A wildcard typed by a member is a literal, not "everything".
        assert await found("%") == set()

    async def test_members_browse_only_published(self, db_session, dept):
        draft = await _station(db_session, dept, "Draft Station")
        shown = await _station(db_session, dept, "Shown Station")
        await _publish(db_session, dept, shown)
        items, total = await _service(db_session).list_stations(dept.reader)
        assert [i.id for i in items] == [shown.id]
        assert total == 1
        items, _ = await _service(db_session).list_stations(dept.keeper, level=DRAFT)
        assert [i.id for i in items] == [draft.id]

    async def test_a_decade_lists_the_stations_open_in_it(self, db_session, dept):
        old = await _station(
            db_session,
            dept,
            "Old House",
            opened_date=date(1890, 1, 1),
            closed_date=date(1925, 1, 1),
        )
        standing = await _station(
            db_session,
            dept,
            "Standing",
            opened_date=date(1950, 1, 1),
            fate=StationFate.IN_USE,
        )
        await _station(db_session, dept, "Undated")
        service = _service(db_session)

        async def decade(d):
            items, _ = await service.list_stations(dept.keeper, decade=d)
            return {i.id for i in items}

        assert await decade(1900) == {old.id}
        assert await decade(1920) == {old.id}
        assert await decade(1930) == set()
        assert await decade(1990) == {standing.id}

    async def test_another_department_sees_none(self, db_session, dept, other_dept):
        mine = await _station(db_session, dept)
        await _publish(db_session, dept, mine)
        items, _ = await _service(db_session).list_stations(other_dept.keeper)
        assert items == []
        assert (
            await _service(db_session).get_station(other_dept.org_id, mine.id) is None
        )


# ----------------------------------------------------------------------
# Delete and merge
# ----------------------------------------------------------------------


class TestDeleteAndMerge:
    async def test_delete_only_a_draft_nothing_uses(self, db_session, dept):
        service = _service(db_session)
        unused = await _station(db_session, dept, "Unused")
        await service.delete(await _reload(db_session, unused))
        assert await _reload(db_session, unused) is None

        used = await _station(db_session, dept, "Used")
        await _event(db_session, dept, station_id=used.id)
        with pytest.raises(ValueError, match="retire it or merge it"):
            await service.delete(await _reload(db_session, used))

        published = await _station(db_session, dept, "Published")
        await _publish(db_session, dept, published)
        with pytest.raises(ValueError, match="Unpublish"):
            await service.delete(await _reload(db_session, published))

    async def test_a_tag_alone_keeps_a_station_from_deletion(self, db_session, dept):
        station = await _station(db_session, dept)
        photo = await _upload_photo(db_session, dept)
        await HistoryMediaService(db_session).replace_station_tags(
            photo, [station.id], dept.actor
        )
        with pytest.raises(ValueError, match="retire it or merge it"):
            await _service(db_session).delete(await _reload(db_session, station))

    async def test_a_merge_carries_everything_and_leaves_a_redirect(
        self, db_session, dept
    ):
        gone = await _station(
            db_session, dept, "Centrl Station", names=[{"name": "Hose 1"}]
        )
        kept = await _station(
            db_session, dept, "Central Station", names=[{"name": "Engine 1"}]
        )
        event = await _event(db_session, dept, station_id=gone.id)
        truck = await _apparatus(
            db_session,
            dept,
            designations=[{"designation": "Engine 1", "station_id": gone.id}],
        )
        both = await _upload_photo(db_session, dept, name="both.jpg")
        only = await _upload_photo(db_session, dept, name="only.jpg")
        media = HistoryMediaService(db_session)
        await media.replace_station_tags(both, [gone.id, kept.id], dept.actor)
        await media.replace_station_tags(only, [gone.id], dept.actor)
        paper = await _upload_document(db_session, dept)
        await HistoryDocumentService(db_session).replace_station_tags(
            paper, [gone.id], dept.actor
        )
        article = await _article(db_session, dept, links={"station_ids": [gone.id]})

        await events_endpoint.merge_station(
            gone.id,
            HistoryListEntryMerge(into_id=kept.id),
            db=db_session,
            current_user=dept.historian,
        )

        assert await _reload(db_session, gone) is None
        assert (
            await db_session.scalar(
                select(HistoryEvent.station_id).where(HistoryEvent.id == event.id)
            )
            == kept.id
        )
        truck = await HistoryApparatusService(db_session).get_apparatus(
            dept.org_id, truck.id
        )
        assert [d.station_id for d in truck.designations] == [kept.id]
        tags = (
            await db_session.execute(
                select(
                    HistoryMediaStationTag.media_id, HistoryMediaStationTag.station_id
                )
            )
        ).all()
        mine = sorted((m, s) for m, s in tags if m in (both.id, only.id))
        # The photo tagged with both keeps one tag, not two.
        assert mine == sorted([(both.id, kept.id), (only.id, kept.id)])
        assert (
            await db_session.scalar(
                select(HistoryDocumentStationTag.station_id).where(
                    HistoryDocumentStationTag.document_id == paper.document_id
                )
            )
            == kept.id
        )
        assert (
            await db_session.scalar(
                select(HistoryArticleStation.station_id).where(
                    HistoryArticleStation.article_id == article.id
                )
            )
            == kept.id
        )
        kept_now = await _reload(db_session, kept)
        assert sorted(n.name for n in kept_now.names) == ["Engine 1", "Hose 1"]
        assert (await _kinds(db_session, kept.id))[-1] == RevisionKind.SUBSTANTIAL
        assert await _kinds(db_session, gone.id) == []

        # The merged-away address leads to the kept station.
        view = await stations_endpoint.get_station(
            gone.id, db=db_session, current_user=dept.historian
        )
        assert view.id == kept.id
        assert view.redirected_from == gone.id

    async def test_only_a_draft_can_be_merged_away(self, db_session, dept):
        gone = await _station(db_session, dept, "Station A")
        kept = await _station(db_session, dept, "Station B")
        await _publish(db_session, dept, gone)
        with pytest.raises(ValueError, match="draft"):
            await _service(db_session).merge(
                await _reload(db_session, gone),
                await _reload(db_session, kept),
                dept.actor,
            )

    async def test_redirects_never_chain(self, db_session, dept):
        first = await _station(db_session, dept, "First")
        second = await _station(db_session, dept, "Second")
        third = await _station(db_session, dept, "Third")
        service = _service(db_session)
        await service.merge(
            await _reload(db_session, first),
            await _reload(db_session, second),
            dept.actor,
        )
        await service.merge(
            await _reload(db_session, second),
            await _reload(db_session, third),
            dept.actor,
        )
        rows = (
            await db_session.execute(
                select(
                    HistoryRecordRedirect.old_id, HistoryRecordRedirect.new_id
                ).where(HistoryRecordRedirect.organization_id == dept.org_id)
            )
        ).all()
        assert sorted(rows) == sorted([(first.id, third.id), (second.id, third.id)])

    async def test_merging_into_another_departments_station_is_404(
        self, db_session, dept, other_dept
    ):
        mine = await _station(db_session, dept, "Mine")
        theirs = await _station(db_session, other_dept, "Theirs")
        with pytest.raises(HTTPException) as refused:
            await events_endpoint.merge_station(
                mine.id,
                HistoryListEntryMerge(into_id=theirs.id),
                db=db_session,
                current_user=dept.historian,
            )
        assert refused.value.status_code == 404


# ----------------------------------------------------------------------
# Facilities
# ----------------------------------------------------------------------


class TestFacilities:
    async def test_options_list_stations_first_and_say_which_are_linked(
        self, db_session, dept
    ):
        hall = await _facility(
            db_session, dept, "Assembly Hall", FacilityCategory.MEETING_HALL, "H1"
        )
        house = await _facility(db_session, dept, "Station 3")
        started = await _service(db_session).create_from_facility(
            dept.org_id, house.id, dept.actor
        )
        options = await _service(db_session).facility_options(dept.org_id)
        assert [o["id"] for o in options] == [house.id, hall.id]
        assert options[0]["is_station"]
        assert not options[1]["is_station"]
        assert options[0]["history_station_id"] == started.id
        assert options[1]["history_station_id"] is None

    async def test_a_start_copies_name_number_and_address_once(self, db_session, dept):
        house = await _facility(db_session, dept)
        view = await stations_endpoint.create_station_from_facility(
            StationFromFacility(facility_id=house.id),
            db=db_session,
            current_user=dept.historian,
        )
        assert (view.name, view.number) == ("Station 3", "3")
        assert view.address == "12 Main St, Springfield, IL 62701"
        assert view.facility_id == house.id
        assert view.facility_label == "Station 3"
        assert view.publication_level == DRAFT
        # Copied once: a later change to the facility is not followed.
        house.name = "Renamed"
        await db_session.flush()
        assert (await _service(db_session).get_station(dept.org_id, view.id)).name == (
            "Station 3"
        )

    async def test_one_station_per_facility(self, db_session, dept):
        house = await _facility(db_session, dept)
        service = _service(db_session)
        await service.create_from_facility(dept.org_id, house.id, dept.actor)
        with pytest.raises(ValueError, match="already has a History station"):
            await service.create_from_facility(dept.org_id, house.id, dept.actor)
        other = await _station(db_session, dept, "Other")
        with pytest.raises(ValueError, match="already linked"):
            await service.link_facility(
                await _reload(db_session, other), house.id, dept.actor
            )

    async def test_a_name_already_on_the_list_is_linked_not_duplicated(
        self, db_session, dept
    ):
        await _station(db_session, dept, "Station 3")
        house = await _facility(db_session, dept, "station 3")
        with pytest.raises(ValueError, match="link the facility to it instead"):
            await _service(db_session).create_from_facility(
                dept.org_id, house.id, dept.actor
            )

    async def test_link_and_unlink(self, db_session, dept):
        house = await _facility(db_session, dept)
        item = await _station(db_session, dept, "Old Central")
        view = await stations_endpoint.link_station_facility(
            item.id,
            StationFacilityLink(facility_id=house.id),
            db=db_session,
            current_user=dept.historian,
        )
        assert view.facility_id == house.id
        # Linking copies nothing.
        assert view.name == "Old Central"
        assert view.address is None
        view = await stations_endpoint.link_station_facility(
            item.id,
            StationFacilityLink(facility_id=None),
            db=db_session,
            current_user=dept.historian,
        )
        assert view.facility_id is None
        assert (await _kinds(db_session, item.id))[-2:] == [
            RevisionKind.MINOR,
            RevisionKind.MINOR,
        ]

    async def test_another_departments_facility_is_refused(
        self, db_session, dept, other_dept
    ):
        theirs = await _facility(db_session, other_dept)
        service = _service(db_session)
        with pytest.raises(ValueError, match="Facility not found"):
            await service.create_from_facility(dept.org_id, theirs.id, dept.actor)
        mine = await _station(db_session, dept)
        with pytest.raises(ValueError, match="Facility not found"):
            await service.link_facility(
                await _reload(db_session, mine), theirs.id, dept.actor
            )

    async def test_deleting_the_facility_keeps_the_station(self, db_session, dept):
        house = await _facility(db_session, dept)
        started = await _service(db_session).create_from_facility(
            dept.org_id, house.id, dept.actor
        )
        await db_session.delete(house)
        await db_session.flush()
        kept = await _service(db_session).get_station(dept.org_id, started.id)
        assert kept is not None
        assert kept.facility_id is None

    def test_the_address_line(self):
        facility = Facility(
            name="x",
            address_line1="12 Main St",
            address_line2=" ",
            city="Springfield",
            state=None,
            zip_code="62701",
        )
        assert facility_address(facility) == "12 Main St, Springfield 62701"
        assert facility_address(Facility(name="x")) is None


# ----------------------------------------------------------------------
# Tags and links
# ----------------------------------------------------------------------


class TestTagsAndLinks:
    async def test_photo_tags_show_only_readable_stations_to_members(
        self, db_session, dept
    ):
        draft = await _station(db_session, dept, "Draft Station")
        shown = await _station(db_session, dept, "Shown Station")
        await _publish(db_session, dept, shown)
        photo = await _upload_photo(db_session, dept)
        service = HistoryMediaService(db_session)
        await service.replace_station_tags(photo, [draft.id, shown.id], dept.actor)
        tagged = await service.get_media(dept.org_id, photo.id)
        assert [
            s["name"] for s in service.member_view(dept.reader, tagged)["stations"]
        ] == ["Shown Station"]
        full = await service.full_view(
            dept.keeper,
            tagged,
            None,
            clearance_required=False,
            cleared_for_public=False,
        )
        assert [s["name"] for s in full["stations"]] == [
            "Draft Station",
            "Shown Station",
        ]
        items, _ = await service.list_media(dept.keeper, station_id=draft.id)
        assert [i.id for i in items] == [photo.id]

    async def test_a_public_copy_names_only_public_stations(self, db_session, dept):
        hidden = await _station(db_session, dept, "Members Only")
        await _publish(db_session, dept, hidden)
        public = await _go_public(db_session, await _station(db_session, dept, "Open"))
        photo = await _upload_photo(db_session, dept)
        tagged = await HistoryMediaService(db_session).replace_station_tags(
            photo, [hidden.id, public.id], dept.actor
        )
        snapshot = HistoryMediaService(db_session)._public_snapshot(tagged)
        assert snapshot["stations"] == ["Open"]
        # Every tagged station's id, for the station's public page to match
        # once it is public; a public view never returns them.
        assert snapshot["station_ids"] == sorted([hidden.id, public.id])
        assert "tag_station_ids" not in snapshot

    async def test_a_station_tag_change_is_substantial(self, db_session, dept):
        station = await _station(db_session, dept)
        paper = await _upload_document(db_session, dept)
        service = HistoryDocumentService(db_session)
        before = paper.substantial_revision_number
        tagged = await service.replace_station_tags(paper, [station.id], dept.actor)
        assert tagged.substantial_revision_number > before
        items, _ = await service.list_documents(dept.keeper, station_id=station.id)
        assert [i.document_id for i in items] == [paper.document_id]

    async def test_another_departments_station_cannot_be_tagged(
        self, db_session, dept, other_dept
    ):
        theirs = await _station(db_session, other_dept, "Theirs")
        photo = await _upload_photo(db_session, dept)
        with pytest.raises(ValueError, match="not in this department"):
            await HistoryMediaService(db_session).replace_station_tags(
                photo, [theirs.id], dept.actor
            )
        with pytest.raises(ValueError, match="not in this department"):
            await _article(db_session, dept, links={"station_ids": [theirs.id]})

    async def test_an_article_links_stations(self, db_session, dept):
        station = await _station(db_session, dept)
        created = await _article(db_session, dept, links={"station_ids": [station.id]})
        service = HistoryArticleService(db_session)
        article = await service.get_article(dept.org_id, created.id)
        view = service.member_view(dept.keeper, article)
        assert [s["station_id"] for s in view["stations"]] == [station.id]
        assert service.member_view(dept.reader, article)["stations"] == []
        items, _ = await service.list_articles(dept.keeper, station_id=station.id)
        assert [i.id for i in items] == [article.id]


class TestNamesOnEventsAndApparatus:
    async def test_the_name_shows_and_the_link_follows_the_level(
        self, db_session, dept
    ):
        station = await _station(db_session, dept, "Central Station")
        event = await _event(db_session, dept, station_id=station.id)
        service = HistoryEventService(db_session)
        event = await service.get_event(dept.org_id, event.id)
        await service.publish(event, MEMBERS, dept.actor)
        view = service.member_view(dept.reader, event)
        assert view["station_name"] == "Central Station"
        assert view["station_readable"] is False
        assert service.member_view(dept.keeper, event)["station_readable"] is True
        await _publish(db_session, dept, station)
        event = await service.get_event(dept.org_id, event.id)
        assert service.member_view(dept.reader, event)["station_readable"] is True

    async def test_a_designation_links_its_station_only_when_readable(
        self, db_session, dept
    ):
        station = await _station(db_session, dept, "Central Station")
        truck = await _apparatus(
            db_session,
            dept,
            designations=[{"designation": "Engine 1", "station_id": station.id}],
        )
        service = HistoryApparatusService(db_session)
        truck = await service.get_apparatus(dept.org_id, truck.id)
        held = service.member_view(truck)["designations"][0]
        assert held["station_name"] == "Central Station"
        assert held["station_readable"] is False
        full = service.full_view(
            dept.keeper, truck, None, clearance_required=False, cleared_for_public=False
        )
        assert full["designations"][0]["station_readable"] is True
        # The public copy keeps the id, for the website to link while the
        # station is public, and never the reader-specific flag.
        public = service._public_snapshot(truck)["designations"][0]
        assert public["station_id"] == station.id
        assert "station_readable" not in public


# ----------------------------------------------------------------------
# Timeline and clearance
# ----------------------------------------------------------------------


class TestTimeline:
    async def test_opened_and_closed_entries_follow_the_level(self, db_session, dept):
        station = await _station(
            db_session,
            dept,
            "Old House",
            opened_date=date(1911, 6, 15),
            opened_precision=DatePrecision.DAY,
            closed_date=date(1972, 1, 1),
            fate=StationFate.DEMOLISHED,
        )
        timeline = HistoryTimelineService(db_session)
        assert await timeline.decade(dept.reader, 1910) == []
        keeper = await timeline.decade(dept.keeper, 1910)
        assert [(e["kind"], e["label"]) for e in keeper] == [
            ("station_opened", "Old House opened")
        ]
        closed = await timeline.decade(dept.keeper, 1970)
        assert closed[0]["detail"] == "demolished"
        await _publish(db_session, dept, station)
        assert len(await timeline.decade(dept.reader, 1910)) == 1
        today = await timeline.today_in_history(dept.reader, date(2026, 6, 15))
        assert [e["kind"] for e in today] == ["station_opened"]

    async def test_a_stations_own_timeline_holds_its_events(self, db_session, dept):
        station = await _station(db_session, dept, opened_date=date(1900, 1, 1))
        other = await _station(db_session, dept, "Elsewhere")
        await _event(db_session, dept, title="Here", station_id=station.id)
        await _event(db_session, dept, title="There", station_id=other.id)
        entries = await HistoryTimelineService(db_session).for_station(
            dept.keeper, await _reload(db_session, station)
        )
        assert [e["label"] for e in entries] == ["Central Station opened", "Here"]

    async def test_a_closing_some_day_that_year_follows_the_opening(
        self, db_session, dept
    ):
        """ "Closed in 1972" is stored as 1 January 1972; it still follows an
        opening on 15 June 1972, and keeps the date it was given."""
        station = await _station(
            db_session,
            dept,
            opened_date=date(1972, 6, 15),
            opened_precision=DatePrecision.DAY,
            closed_date=date(1972, 1, 1),
            closed_precision=DatePrecision.YEAR,
        )
        truck = await _apparatus(
            db_session,
            dept,
            in_service_date=date(1972, 6, 15),
            in_service_precision=DatePrecision.DAY,
            out_of_service_date=date(1972, 1, 1),
            out_of_service_precision=DatePrecision.YEAR,
        )
        timeline = HistoryTimelineService(db_session)
        own = await timeline.for_station(
            dept.keeper, await _reload(db_session, station)
        )
        assert [(e["kind"], e["date"]) for e in own] == [
            ("station_opened", date(1972, 6, 15)),
            ("station_closed", date(1972, 1, 1)),
        ]
        assert all("_record_start" not in e for e in own)
        decade = await timeline.decade(dept.keeper, 1970)
        assert [e["kind"] for e in decade] == [
            "apparatus_in",
            "station_opened",
            "apparatus_out",
            "station_closed",
        ]
        assert truck.id in {e["record_id"] for e in decade}


class TestClearance:
    async def test_a_station_goes_through_the_clearance_list(self, db_session, dept):
        from app.schemas.history import ClearanceSubmit

        clearance = HistoryClearanceService(db_session)
        await clearance.replace_steps(
            dept.org_id, [{"name": "President", "position_id": dept.president_position}]
        )
        station = await _station(db_session, dept)
        request, _ = await clearance.submit(
            await _reload(db_session, station), ClearancePurpose.PUBLIC, dept.actor
        )
        assert request.record_type == "station"
        with pytest.raises(ValueError, match="clearance list"):
            await _service(db_session).publish(
                await _reload(db_session, station), PUBLIC, dept.actor
            )
        assert ClearanceSubmit(record_type="station", record_id=station.id)


# ----------------------------------------------------------------------
# The website
# ----------------------------------------------------------------------


class TestPublic:
    async def _records(self, db, dept, **switches):
        service = HistoryPublicService(db)
        await service.update_settings(dept.org_id, switches, dept.actor)
        return service, await service.records(dept.org_id, EVERY_KIND)

    async def test_stations_are_off_until_switched_on(self, db_session, dept):
        await _go_public(db_session, await _station(db_session, dept))
        service, records = await self._records(db_session, dept, events=True)
        assert records.stations == {}
        assert not service.is_on(records.settings, "stations")
        service, records = await self._records(db_session, dept, stations=True)
        assert len(records.stations) == 1

    async def test_only_public_stations_and_their_cleared_copy(self, db_session, dept):
        public = await _go_public(
            db_session,
            await _station(
                db_session,
                dept,
                "Open House",
                research_notes="private",
                opened_date=date(1911, 1, 1),
            ),
        )
        await _publish(db_session, dept, await _station(db_session, dept, "Members"))
        service, records = await self._records(db_session, dept, stations=True)
        page = await service.list_stations(records, None, 25, 0)
        assert [i["id"] for i in page["items"]] == [public.id]
        view = await service.station_view(records.stations[public.id], records)
        assert view["name"] == "Open House"
        assert "research_notes" not in view
        assert "facility_id" not in view
        # A later edit waits for clearance; the website keeps the cleared copy.
        await _service(db_session).update(
            await _reload(db_session, public),
            {"name": "Renamed House"},
            None,
            edit_kind="minor",
            edit_note=None,
            actor_id=dept.actor,
        )
        service, records = await self._records(db_session, dept, stations=True)
        view = await service.station_view(records.stations[public.id], records)
        assert view["name"] == "Open House"

    async def test_an_event_links_its_station_only_when_public_and_on(
        self, db_session, dept
    ):
        from tests.test_history_public import _go_public as _public_record

        station = await _station(db_session, dept)
        event = await _event(db_session, dept, station_id=station.id)
        await _public_record(db_session, HistoryEventService, event)
        service, records = await self._records(
            db_session, dept, events=True, stations=True
        )
        view = service.event_view(records.events[event.id], records)
        assert view["station_name"] == "Central Station"
        assert view["station_id"] is None
        await _go_public(db_session, station)
        service, records = await self._records(db_session, dept, stations=True)
        view = service.event_view(records.events[event.id], records)
        assert view["station_id"] == station.id
        station_view = await service.station_view(records.stations[station.id], records)
        assert [e["id"] for e in station_view["events"]] == [event.id]
        service, records = await self._records(db_session, dept, stations=False)
        assert (
            service.event_view(records.events[event.id], records)["station_id"] is None
        )

    async def test_timeline_entries_need_the_stations_switch(self, db_session, dept):
        await _go_public(
            db_session,
            await _station(db_session, dept, opened_date=date(1911, 1, 1)),
        )
        service, records = await self._records(
            db_session, dept, timeline=True, stations=False
        )
        assert await service.timeline_entries(records) == []
        service, records = await self._records(db_session, dept, stations=True)
        entries = await service.timeline_entries(records)
        assert [(e["kind"], e["label"]) for e in entries] == [
            ("station_opened", "Central Station opened")
        ]
        feed = await service.feed(records, None, 10)
        assert [f["type"] for f in feed] == ["station"]

    async def test_the_website_timeline_puts_a_closing_after_its_opening(
        self, db_session, dept
    ):
        await _go_public(
            db_session,
            await _station(
                db_session,
                dept,
                opened_date=date(1972, 6, 15),
                opened_precision=DatePrecision.DAY,
                closed_date=date(1972, 1, 1),
                closed_precision=DatePrecision.YEAR,
            ),
        )
        service, records = await self._records(
            db_session, dept, timeline=True, stations=True
        )
        entries = await service.timeline_entries(records)
        assert [(e["kind"], e["date"]) for e in entries] == [
            ("station_opened", date(1972, 6, 15)),
            ("station_closed", date(1972, 1, 1)),
        ]
        assert all("_record_start" not in e for e in entries)

    async def test_the_website_section(self, db_session, dept):
        public = await _go_public(
            db_session,
            await _station(
                db_session,
                dept,
                opened_date=date(1911, 1, 1),
                names=[{"name": "Hose House", "number": "1"}],
                fate=StationFate.MUSEUM,
            ),
        )
        service, records = await self._records(db_session, dept, stations=True)
        items, total = await section_list(service, records, "stations", 1, timezone.utc)
        assert total == 1
        assert items[0]["path"] == f"/history/stations/{public.id}"
        page = await section_record(
            service, records, "stations", public.id, timezone.utc
        )
        assert page["title"] == "Central Station"
        assert ("What became of it", "became a museum") in page["facts"]
        assert [s["heading"] for s in page["sections"]] == ["Names and numbers"]


async def test_every_name_over_time_goes_with_its_station(db_session, dept):
    station = await _station(db_session, dept, names=[{"name": "Hose 1"}])
    await _service(db_session).delete(await _reload(db_session, station))
    left = await db_session.scalar(
        select(HistoryStationName.id).where(HistoryStationName.station_id == station.id)
    )
    assert left is None
    assert await db_session.get(HistoryStation, station.id) is None


# ----------------------------------------------------------------------
# Review of #5038
# ----------------------------------------------------------------------


class TestSources:
    async def test_a_source_merge_carries_a_stations_citation(self, db_session, dept):
        from app.services.history_collection_service import HistorySourceService

        sources = HistorySourceService(db_session)
        duplicate = await sources.create_source(
            dept.org_id, "Council minutes", dept.actor
        )
        kept = await sources.create_source(
            dept.org_id, "City council minutes", dept.actor
        )
        item = await _station(db_session, dept, source_id=duplicate.id)
        uses = {
            s.id: n
            for s, n in await sources.list_sources(dept.org_id, include_retired=True)
        }
        assert uses[duplicate.id] == 1
        await sources.merge_source(duplicate, kept)
        assert (
            await db_session.scalar(
                select(HistoryStation.source_id).where(HistoryStation.id == item.id)
            )
            == kept.id
        )


class TestPartialDates:
    async def test_a_station_may_close_in_the_year_it_opened(self, db_session, dept):
        item = await _station(
            db_session,
            dept,
            opened_date=date(1972, 6, 15),
            opened_precision=DatePrecision.DAY,
            closed_date=date(1972, 1, 1),
            closed_precision=DatePrecision.YEAR,
        )
        assert item.closed_date == date(1972, 1, 1)
        with pytest.raises(ValueError, match="close before it opens"):
            await _station(
                db_session,
                dept,
                "Station 9",
                opened_date=date(1972, 6, 15),
                opened_precision=DatePrecision.DAY,
                closed_date=date(1971, 1, 1),
                closed_precision=DatePrecision.YEAR,
            )

    async def test_an_apparatus_may_leave_service_in_the_month_it_entered(
        self, db_session, dept
    ):
        truck = await _apparatus(
            db_session,
            dept,
            in_service_date=date(1924, 5, 20),
            in_service_precision=DatePrecision.DAY,
            out_of_service_date=date(1924, 5, 1),
            out_of_service_precision=DatePrecision.MONTH,
        )
        assert truck.out_of_service_date == date(1924, 5, 1)


class TestReviewedLinks:
    async def test_reordered_station_links_alone_are_not_substantial(
        self, db_session, dept
    ):
        west = await _station(db_session, dept, "West Station")
        central = await _station(db_session, dept, "Central Station")
        created = await _article(
            db_session, dept, links={"station_ids": [west.id, central.id]}
        )
        service = HistoryArticleService(db_session)
        article = await service.get_article(dept.org_id, created.id)
        before = article.substantial_revision_number
        # The editor sends the links back in the name order it was shown.
        shown = [
            s["station_id"]
            for s in service.member_view(dept.keeper, article)["stations"]
        ]
        assert shown == [central.id, west.id]
        updated = await service.update(
            article,
            {"research_notes": "Check the 1920 minutes"},
            None,
            {"station_ids": shown},
            edit_kind="minor",
            edit_note=None,
            actor_id=dept.actor,
        )
        assert updated.substantial_revision_number == before

    async def test_a_member_cannot_filter_by_a_draft_station(self, db_session, dept):
        draft = await _station(db_session, dept, "Draft Station")
        photo = await _upload_photo(db_session, dept)
        media = HistoryMediaService(db_session)
        await media.replace_station_tags(photo, [draft.id], dept.actor)
        await media.publish(
            await media.get_media(dept.org_id, photo.id), MEMBERS, dept.actor
        )
        paper = await _upload_document(db_session, dept)
        documents = HistoryDocumentService(db_session)
        await documents.replace_station_tags(paper, [draft.id], dept.actor)
        await documents.publish(
            await documents.get_document(dept.org_id, paper.document_id),
            MEMBERS,
            dept.actor,
        )
        created = await _article(db_session, dept, links={"station_ids": [draft.id]})
        articles = HistoryArticleService(db_session)
        await articles.publish(
            await articles.get_article(dept.org_id, created.id), MEMBERS, dept.actor
        )

        assert (await media.list_media(dept.reader, station_id=draft.id))[1] == 0
        assert (await documents.list_documents(dept.reader, station_id=draft.id))[
            1
        ] == 0
        assert (await articles.list_articles(dept.reader, station_id=draft.id))[1] == 0
        assert (await media.list_media(dept.keeper, station_id=draft.id))[1] == 1

        await _publish(db_session, dept, draft)
        assert (await media.list_media(dept.reader, station_id=draft.id))[1] == 1
        assert (await documents.list_documents(dept.reader, station_id=draft.id))[
            1
        ] == 1
        assert (await articles.list_articles(dept.reader, station_id=draft.id))[1] == 1


class TestPublishedBeforeTheStation:
    async def test_a_photo_published_first_joins_the_station_page_later(
        self, db_session, dept
    ):
        from tests.test_history_public import _go_public as _public_record

        station = await _station(db_session, dept)
        photo = await _upload_photo(db_session, dept)
        media = HistoryMediaService(db_session)
        await media.replace_station_tags(photo, [station.id], dept.actor)
        published = await _public_record(db_session, HistoryMediaService, photo)
        # The draft station is neither named nor reachable from the photo.
        assert published.public_snapshot["stations"] == []
        public = HistoryPublicService(db_session)
        await public.update_settings(
            dept.org_id, {"photos": True, "stations": True}, dept.actor
        )
        records = await public.records(dept.org_id, EVERY_KIND)
        view = public.media_view(records.media[photo.id])
        assert view["stations"] == []
        assert "station_ids" not in view

        await _go_public(db_session, station)
        records = await public.records(dept.org_id, EVERY_KIND)
        page = await public.station_view(records.stations[station.id], records)
        assert [p["id"] for p in page["photos"]] == [photo.id]
