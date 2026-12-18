"""A public event placed at a facility publishes the facility's name.

Events pick their place from the department's locations (``location_id``);
the free-text ``location`` column is the "Other" fallback. ``/events/public``
read only the free text, so an open house scheduled at Station 1 through the
picker went out to the department's website with no location at all (W76).
The department calendar feed already resolved the facility's name; the portal
now does the same.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.public import portal
from app.models.event import Event, EventType
from app.models.event_request import EventRequest
from app.models.location import Location
from app.models.public_portal import (
    PublicPortalAPIKey,
    PublicPortalConfig,
    PublicPortalDataWhitelist,
)
from tests.fake_request import fake_request

pytestmark = [pytest.mark.integration]


async def _portal(db: AsyncSession, org_id: str) -> None:
    config = PublicPortalConfig(
        organization_id=org_id,
        enabled=True,
        allowed_origins=[],
        default_rate_limit=1000,
        cache_ttl_seconds=300,
        settings={},
    )
    db.add(config)
    await db.flush()
    for field in ("id", "title", "location"):
        db.add(
            PublicPortalDataWhitelist(
                organization_id=org_id,
                config_id=str(config.id),
                data_category="events",
                field_name=field,
                is_enabled=True,
            )
        )
    await db.flush()


def _event(org_id: str, admin_id: str, title: str, **place) -> Event:
    start = datetime.now(timezone.utc) + timedelta(days=3)
    return Event(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        title=title,
        event_type=EventType.PUBLIC_EDUCATION,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        created_by=admin_id,
        **place,
    )


async def _published(db: AsyncSession, org_id: str) -> list[tuple[str, str | None]]:
    with (
        patch.object(portal, "check_portal_enabled", new=AsyncMock()),
        patch.object(portal, "log_public_api_request", new=AsyncMock()),
    ):
        events = await portal.get_public_events(
            request=fake_request(),
            api_key=PublicPortalAPIKey(organization_id=org_id),
            db=db,
            limit=10,
            offset=0,
        )
    # A list, not a dict keyed by title, so a duplicated event is not hidden.
    return sorted((e.title or "", e.location) for e in events)


class TestThePublishedLocation:
    async def test_a_facility_event_publishes_the_facility_name(
        self, db_session: AsyncSession, setup_org_and_admin
    ) -> None:
        org_id, admin_id = setup_org_and_admin
        await _portal(db_session, org_id)
        station = Location(organization_id=org_id, name="Station 1")
        db_session.add(station)
        await db_session.flush()
        db_session.add_all(
            [
                _event(org_id, admin_id, "Open house", location_id=str(station.id)),
                _event(org_id, admin_id, "Park safety day", location="City Park"),
            ]
        )
        await db_session.flush()
        db_session.expunge_all()

        published = await _published(db_session, org_id)

        assert published == [
            ("Open house", "Station 1"),
            ("Park safety day", "City Park"),
        ]


class TestTheSharedPublicRule:
    """``/events/public`` lists what the public calendar and the website list.

    The route kept a query of its own after the other two moved to
    ``upcoming_public_events``: it listed Public Education only, though the
    owner made fundraisers, ceremonies and social events public too
    (2026-11-30), and it published an outreach request's event with the
    requester's name, intake text and address, which the other two hide.
    """

    async def test_every_public_type_is_listed(
        self, db_session: AsyncSession, setup_org_and_admin
    ) -> None:
        org_id, admin_id = setup_org_and_admin
        await _portal(db_session, org_id)
        for kind in EventType:
            event = _event(org_id, admin_id, kind.value, location="Hall")
            event.event_type = kind
            db_session.add(event)
        await db_session.flush()
        db_session.expunge_all()

        published = await _published(db_session, org_id)

        assert [title for title, _place in published] == [
            "ceremony",
            "fundraiser",
            "public_education",
            "social",
        ]

    @pytest.mark.parametrize("linked", [True, False], ids=["linked", "copied"])
    async def test_an_outreach_request_is_published_without_its_details(
        self, db_session: AsyncSession, setup_org_and_admin, linked: bool
    ) -> None:
        org_id, admin_id = setup_org_and_admin
        await _portal(db_session, org_id)
        db_session.add(
            PublicPortalDataWhitelist(
                organization_id=org_id,
                config_id=(
                    await db_session.scalar(
                        select(PublicPortalConfig.id).where(
                            PublicPortalConfig.organization_id == org_id
                        )
                    )
                ),
                data_category="events",
                field_name="description",
                is_enabled=True,
            )
        )
        intake = "Private intake details from requester@example.test"
        event = _event(
            org_id,
            admin_id,
            "Station Tour — Example Requester",
            description=(
                intake
                if linked
                else f"Public outreach event request from Example Requester.\n\n{intake}"
            ),
            location="1 Private Lane",
        )
        db_session.add(event)
        await db_session.flush()
        if linked:
            db_session.add(
                EventRequest(
                    organization_id=org_id,
                    event_id=event.id,
                    contact_name="Example Requester",
                    outreach_type="station_tour",
                    description=intake,
                )
            )
            await db_session.flush()
        db_session.expunge_all()

        with (
            patch.object(portal, "check_portal_enabled", new=AsyncMock()),
            patch.object(portal, "log_public_api_request", new=AsyncMock()),
        ):
            (item,) = await portal.get_public_events(
                request=fake_request(),
                api_key=PublicPortalAPIKey(organization_id=org_id),
                db=db_session,
                limit=10,
                offset=0,
            )

        assert (item.title, item.description, item.location) == (
            "Community outreach event",
            None,
            None,
        )
