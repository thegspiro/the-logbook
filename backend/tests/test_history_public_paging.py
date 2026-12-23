"""Public History lists page in SQL (owner decision PP7-6).

Every request used to load each switched-on kind in full, files included, and
page the result in Python. The lists now order and filter by the cleared copy
in SQL, so these hold the order and the decade rules the Python had, and count
what a list loads.
"""

import uuid
from datetime import date, datetime, timezone

import pytest
from sqlalchemy import event, inspect

from app.models.history import (
    HistoricalMember,
    HistoryApparatus,
    HistoryArticle,
    HistoryEvent,
    HistoryMedia,
    HistoryStation,
    MediaKind,
    PublicationLevel,
)
from app.services.history_public_service import HistoryPublicService
from tests.test_history_module import _org

pytestmark = pytest.mark.integration

PARTS = ("people", "honor_roll", "photos", "events", "apparatus", "articles")


@pytest.fixture
async def org_id(db_session):
    organization_id = await _org(db_session)
    await HistoryPublicService(db_session).update_settings(
        organization_id, dict.fromkeys((*PARTS, "stations"), True), None
    )
    return organization_id


async def _add(db, model, org_id, snapshot, **values):
    """A public record whose live fields say something the copy does not."""
    row = model(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        publication_level=PublicationLevel.PUBLIC,
        public_snapshot=snapshot,
        published_at=values.pop("published_at", datetime(2026, 1, 1)),
        **values,
    )
    db.add(row)
    await db.flush()
    return row


async def _event(db, org_id, title, start=None, end=None, **values):
    return await _add(
        db,
        HistoryEvent,
        org_id,
        {"title": title, "start_date": start, "end_date": end},
        title="Draft title",
        start_date=date(1700, 1, 1),
        **values,
    )


async def _person(db, org_id, last, first, *periods, **snapshot):
    return await _add(
        db,
        HistoricalMember,
        org_id,
        {
            "display_name": f"{first} {last}",
            "last_name": last,
            "first_name": first,
            "service_periods": [{"start_date": s, "end_date": e} for s, e in periods],
            **snapshot,
        },
        last_name="Draft",
    )


async def _lister(db, org_id, name):
    service = HistoryPublicService(db)
    records = await service.records(org_id, ())
    return service, records, getattr(service, name)


async def _titles(db, org_id, name, decade=None, limit=25, offset=0, field="title"):
    _, records, lister = await _lister(db, org_id, name)
    page = await lister(records, decade, limit, offset)
    return [item[field] for item in page["items"]], page["total"]


class TestOrder:
    async def test_by_the_cleared_date_then_title_with_undated_last(
        self, db_session, org_id
    ):
        await _event(db_session, org_id, "undated")
        await _event(db_session, org_id, "Zoo fire", "1911-03-04")
        await _event(db_session, org_id, "apple fire", "1911-03-04")
        await _event(db_session, org_id, "École fire", "1911-03-04")
        await _event(db_session, org_id, "First", "1880-01-01")

        everything = await _titles(db_session, org_id, "list_events")
        second_page = await _titles(
            db_session, org_id, "list_events", limit=2, offset=2
        )

        # "É" follows "z" by code point, as Python's own sort had it.
        ordered = ["First", "apple fire", "Zoo fire", "École fire", "undated"]
        assert everything == (ordered, 5)
        assert second_page == (ordered[2:4], 5)

    async def test_people_by_surname_whatever_its_capitals(self, db_session, org_id):
        await _person(db_session, org_id, "Stone", "Zed")
        await _person(db_session, org_id, "de Vries", "Ann")
        await _person(db_session, org_id, "Stone", "amy")
        await _person(db_session, org_id, None, "Unknown")

        names, total = await _titles(
            db_session, org_id, "list_people", field="display_name"
        )

        assert names == ["Unknown None", "Ann de Vries", "amy Stone", "Zed Stone"]
        assert total == 4

    async def test_articles_newest_first(self, db_session, org_id):
        for title, when in (
            ("Old", datetime(2025, 1, 1)),
            ("Never dated", None),
            ("New", datetime(2026, 1, 1)),
        ):
            await _add(
                db_session,
                HistoryArticle,
                org_id,
                {"title": title},
                title="Draft",
                published_at=when,
            )
        service, records, _ = await _lister(db_session, org_id, "list_articles")

        page = await service.list_articles(records, 25, 0)

        assert [a["title"] for a in page["items"]] == ["Old", "New"][::-1] + [
            "Never dated"
        ]


class TestDecade:
    async def test_events_touching_it_at_either_end(self, db_session, org_id):
        await _event(db_session, org_id, "before", "1949-12-31")
        await _event(db_session, org_id, "across", "1940-01-01", "1961-01-01")
        await _event(db_session, org_id, "into", "1948-01-01", "1950-01-01")
        await _event(db_session, org_id, "last day", "1959-12-31")
        await _event(db_session, org_id, "only an end", None, "1955-06-01")
        await _event(db_session, org_id, "after", "1960-01-01")
        await _event(db_session, org_id, "undated")

        titles, total = await _titles(db_session, org_id, "list_events", 1950)

        assert titles == ["across", "into", "last day", "only an end"]
        assert total == 4

    async def test_people_by_the_whole_span_of_their_service(self, db_session, org_id):
        await _person(db_session, org_id, "A", "Twice", ("1931-01-01", "1935-01-01"))
        await _person(
            db_session,
            org_id,
            "B",
            "Returned",
            ("1940-01-01", "1941-01-01"),
            ("1962-01-01", None),
        )
        await _person(db_session, org_id, "C", "EndOnly", (None, "1958-01-01"))
        await _person(db_session, org_id, "D", "Undated", (None, None))
        await _person(db_session, org_id, "E", "NoPeriods")

        names, total = await _titles(
            db_session, org_id, "list_people", 1950, field="display_name"
        )

        assert names == ["Returned B", "EndOnly C"]
        assert total == 2

    async def test_a_standing_station_is_open_in_every_decade_since(
        self, db_session, org_id
    ):
        for name, opened, closed, fate in (
            ("Standing", "1930-01-01", None, "in_use"),
            ("Gone, date unknown", "1930-01-01", None, "demolished"),
            ("Closed since", "1930-01-01", "1951-01-01", "demolished"),
            ("Opening unknown", None, "1955-01-01", "demolished"),
        ):
            await _add(
                db_session,
                HistoryStation,
                org_id,
                {
                    "name": name,
                    "opened_date": opened,
                    "closed_date": closed,
                    "fate": fate,
                },
                name="Draft",
                name_key=name.casefold(),
            )

        names, total = await _titles(
            db_session, org_id, "list_stations", 1950, field="name"
        )

        assert names == ["Closed since", "Standing"]
        assert total == 2


class TestWhatIsLoaded:
    @pytest.fixture
    def loaded(self, db_session):
        """The records read from the database, by class."""
        db_session.sync_session.expunge_all()
        seen: list[str] = []

        def note(_session, instance):
            seen.append(inspect(instance).class_.__name__)

        event.listen(db_session.sync_session, "loaded_as_persistent", note)
        yield seen
        event.remove(db_session.sync_session, "loaded_as_persistent", note)

    async def _archive(self, db, org_id):
        for number in range(6):
            await _event(db, org_id, f"Event {number}", f"19{number}0-01-01")
            await _add(
                db,
                HistoryMedia,
                org_id,
                {"title": f"Photo {number}"},
                title="Draft",
                kind=MediaKind.PHOTO,
                original_filename="p.jpg",
            )
        db.sync_session.expunge_all()

    async def test_a_list_loads_its_own_page_and_nothing_else(
        self, db_session, org_id, loaded
    ):
        await self._archive(db_session, org_id)
        loaded.clear()

        titles, total = await _titles(db_session, org_id, "list_events", limit=2)

        assert (titles, total) == (["Event 0", "Event 1"], 6)
        assert loaded.count("HistoryEvent") == 2
        assert loaded.count("HistoryMedia") == 0

    async def test_whats_new_loads_at_most_its_limit_of_each_kind(
        self, db_session, org_id, loaded
    ):
        await self._archive(db_session, org_id)
        loaded.clear()
        service = HistoryPublicService(db_session)

        items = await service.feed(
            await service.records(org_id, ()),
            datetime(2027, 1, 1, tzinfo=timezone.utc),
            3,
        )

        assert len(items) == 3
        assert loaded.count("HistoryEvent") == 3
        assert loaded.count("HistoryMedia") == 3

    async def test_a_stations_page_loads_only_what_is_at_it(
        self, db_session, org_id, loaded
    ):
        await self._archive(db_session, org_id)
        station = await _add(
            db_session,
            HistoryStation,
            org_id,
            {"name": "Station 1"},
            name="Draft",
            name_key="station 1",
        )
        at_it = await _event(db_session, org_id, "At it", "1950-01-01")
        at_it.public_snapshot = {**at_it.public_snapshot, "station_id": station.id}
        truck = await _add(
            db_session,
            HistoryApparatus,
            org_id,
            {
                "name": "Engine 1",
                "designations": [
                    {"designation": "E1", "station_id": "elsewhere"},
                    {"designation": "E6", "station_id": station.id},
                ],
            },
            name="Draft",
        )
        await _add(
            db_session,
            HistoryApparatus,
            org_id,
            {"name": "Engine 2", "designations": [{"station_id": None}]},
            name="Draft",
        )
        await db_session.flush()
        db_session.sync_session.expunge_all()
        loaded.clear()
        service = HistoryPublicService(db_session)

        records = await service.records_for(org_id, "stations", station.id)
        view = await service.station_view(records.stations[station.id], records)

        assert [e["title"] for e in view["events"]] == ["At it"]
        assert [a["id"] for a in view["apparatus"]] == [truck.id]
        assert loaded.count("HistoryEvent") == 1
        assert loaded.count("HistoryApparatus") == 1
        assert loaded.count("HistoryMedia") == 0

    async def test_the_sitemap_takes_ids_only(self, db_session, org_id, loaded):
        await self._archive(db_session, org_id)
        loaded.clear()
        service = HistoryPublicService(db_session)
        records = await service.records(org_id, ())

        ids = await service.public_ids(records.settings, "events", 4)

        assert len(ids) == 4
        assert ids == sorted(ids)
        assert "HistoryEvent" not in loaded
