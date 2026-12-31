"""Counting a member's check-ins against an event count requirement.

Owner decisions, 2026-12-19: a compliance profile can require "3 community
outreach events a year"; a validated check-in at an event of a named type or
custom category counts, and the member and officers see which events did.
"""

import uuid
from datetime import date, datetime, timezone

import pytest

from app.api.v1.endpoints.compliance_config import router as compliance_router
from app.models.compliance_config import ComplianceConfig, ComplianceProfile
from app.models.event import Event, EventRSVP
from app.models.user import Organization, User, UserStatus
from app.services.compliance_config_service import ComplianceConfigService
from app.services.event_count_requirement_service import EventCountRequirementService
from app.utils.event_count_requirements import normalize_event_count_requirements

pytestmark = [pytest.mark.integration]

#: A day in a period long past, so a status never depends on today's date.
AS_OF = date(2025, 6, 15)

OUTREACH = {
    "id": "outreach",
    "name": "Community outreach",
    "event_types": ["public_education"],
    "custom_categories": ["outreach"],
    "required_count": 3,
}


async def _org(db_session, **fields) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Event Count Department",
        slug=f"eventcount-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        **fields,
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(db_session, org, last="Member", **fields) -> User:
    handle = uuid.uuid4().hex[:10]
    fields.setdefault("status", UserStatus.ACTIVE)
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"{handle}@eventcount.test",
        first_name="Test",
        last_name=last,
        password_hash="x",
        hire_date=date(2020, 1, 1),
        **fields,
    )
    db_session.add(user)
    await db_session.flush()
    return user


async def _profile(db_session, org, requirements, **fields) -> ComplianceProfile:
    config = ComplianceConfig(id=str(uuid.uuid4()), organization_id=org.id)
    db_session.add(config)
    await db_session.flush()
    fields.setdefault("name", "Everyone")
    profile = ComplianceProfile(
        id=str(uuid.uuid4()),
        config_id=config.id,
        is_active=True,
        priority=0,
        event_count_requirements=normalize_event_count_requirements(requirements),
        **fields,
    )
    db_session.add(profile)
    await db_session.flush()
    return profile


async def _event(db_session, org, starts, **fields) -> Event:
    fields.setdefault("event_type", "public_education")
    fields.setdefault("title", f"Event {uuid.uuid4().hex[:6]}")
    event = Event(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        start_datetime=starts,
        end_datetime=starts.replace(hour=starts.hour + 2),
        **fields,
    )
    db_session.add(event)
    await db_session.flush()
    return event


async def _rsvp(db_session, org, event, user, **fields) -> EventRSVP:
    rsvp = EventRSVP(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        event_id=event.id,
        user_id=user.id,
        **fields,
    )
    db_session.add(rsvp)
    await db_session.flush()
    return rsvp


def _at(month, day):
    return datetime(2025, month, day, 15, 0, tzinfo=timezone.utc)


async def _progress(db_session, org, user):
    db_session.expunge_all()
    return await EventCountRequirementService(db_session).member_progress(
        org.id, user.id, AS_OF
    )


async def test_validated_check_ins_of_the_named_kinds_count(db_session):
    org = await _org(db_session)
    member = await _member(db_session, org)
    await _profile(db_session, org, [OUTREACH])

    by_type = await _event(db_session, org, _at(2, 1), title="School visit")
    by_category = await _event(
        db_session,
        org,
        _at(3, 1),
        title="Station tour",
        event_type="other",
        custom_category="outreach",
    )
    override = await _event(db_session, org, _at(4, 1), title="Fair booth")
    await _rsvp(db_session, org, by_type, member, checked_in=True)
    await _rsvp(db_session, org, by_category, member, checked_in=True)
    await _rsvp(db_session, org, override, member, override_check_in_at=_at(4, 1))

    # None of these count: RSVP'd only, cancelled, a draft, another kind,
    # last year.
    rsvp_only = await _event(db_session, org, _at(5, 1))
    cancelled = await _event(db_session, org, _at(5, 2), is_cancelled=True)
    draft = await _event(db_session, org, _at(5, 4), is_draft=True)
    meeting = await _event(db_session, org, _at(5, 3), event_type="business_meeting")
    last_year = await _event(
        db_session, org, datetime(2024, 12, 31, 15, tzinfo=timezone.utc)
    )
    await _rsvp(db_session, org, rsvp_only, member)
    for event in (cancelled, draft, meeting, last_year):
        await _rsvp(db_session, org, event, member, checked_in=True)

    [progress] = await _progress(db_session, org, member)

    assert [e.title for e in progress.events] == [
        "School visit",
        "Station tour",
        "Fair booth",
    ]
    assert progress.attended_count == 3
    assert progress.target == 3
    assert progress.status == "met"
    assert (progress.period_start, progress.period_end) == (
        date(2025, 1, 1),
        date(2025, 12, 31),
    )


async def test_a_period_that_ended_short_is_not_met(db_session):
    org = await _org(db_session)
    member = await _member(db_session, org)
    await _profile(db_session, org, [OUTREACH])
    event = await _event(db_session, org, _at(2, 1))
    await _rsvp(db_session, org, event, member, checked_in=True)

    [progress] = await _progress(db_session, org, member)

    assert (progress.attended_count, progress.status) == (1, "not_met")


async def test_the_period_follows_the_department_calendar(db_session):
    """An event at 02:00 UTC on New Year's Day is still December 31 in New
    York, so it belongs to the year before."""
    org = await _org(db_session)
    org.timezone = "America/New_York"
    member = await _member(db_session, org)
    await _profile(db_session, org, [OUTREACH])
    event = await _event(
        db_session, org, datetime(2025, 1, 1, 2, 0, tzinfo=timezone.utc)
    )
    await _rsvp(db_session, org, event, member, checked_in=True)

    [progress] = await _progress(db_session, org, member)

    assert progress.attended_count == 0


async def test_another_departments_check_ins_never_count(db_session):
    org = await _org(db_session)
    other = await _org(db_session)
    member = await _member(db_session, org)
    await _profile(db_session, org, [OUTREACH])
    elsewhere = await _event(db_session, other, _at(2, 1))
    await _rsvp(db_session, other, elsewhere, member, checked_in=True)

    [progress] = await _progress(db_session, org, member)

    assert progress.attended_count == 0


async def test_a_mid_year_joiner_owes_the_department_chosen_share(db_session):
    org = await _org(db_session)
    member = await _member(db_session, org)
    member.hire_date = date(2025, 7, 2)
    await _profile(
        db_session,
        org,
        [
            {**OUTREACH, "id": "time-left", "name": "Time left"},
            {
                **OUTREACH,
                "id": "fixed",
                "name": "Fixed",
                "required_count": 4,
                "proration": "fixed_percent",
                "proration_percent": 25,
            },
            {**OUTREACH, "id": "none", "name": "None", "proration": "none"},
        ],
    )

    progress = {p.requirement_id: p for p in await _progress(db_session, org, member)}

    assert (progress["time-left"].target, progress["time-left"].prorated) == (
        2,
        True,
    )
    assert (progress["fixed"].target, progress["fixed"].prorated) == (1, True)
    assert (progress["none"].target, progress["none"].prorated) == (3, False)


async def test_a_member_no_profile_matches_has_no_requirements(db_session):
    org = await _org(db_session)
    member = await _member(db_session, org, membership_type="active")
    await _profile(db_session, org, [OUTREACH], membership_types=["life"])

    assert await _progress(db_session, org, member) == []


async def test_standings_cover_current_members_with_their_counts(db_session):
    org = await _org(db_session)
    adams = await _member(db_session, org, last="Adams")
    baker = await _member(db_session, org, last="Baker")
    await _member(db_session, org, last="Gone", status=UserStatus.DROPPED_VOLUNTARY)
    await _profile(db_session, org, [OUTREACH])
    for month in (2, 3, 4):
        event = await _event(db_session, org, _at(month, 1))
        await _rsvp(db_session, org, event, adams, checked_in=True)

    db_session.expunge_all()
    standings = await EventCountRequirementService(db_session).standings(
        org.id, AS_OF, AS_OF
    )

    assert [
        (s.member.id, s.progress.attended_count, s.progress.status) for s in standings
    ] == [(adams.id, 3, "met"), (baker.id, 0, "not_met")]
    assert len(standings[0].progress.events) == 3


async def test_another_departments_requirement_gives_no_standing(db_session):
    org = await _org(db_session)
    await _member(db_session, org)
    other = await _org(db_session)
    await _profile(db_session, other, [OUTREACH])

    assert (
        await EventCountRequirementService(db_session).standings(org.id, AS_OF, AS_OF)
        == []
    )


def test_the_unused_roster_routes_are_gone():
    """Owner decision 2026-12-22: the Event Attendance Requirements report
    takes their place; the profile card's own route stays."""
    paths = {route.path for route in compliance_router.routes}

    assert {p for p in paths if "event-requirements" in p} == {
        "/event-requirements/members/{user_id}"
    }


class TestSavingAProfile:
    async def _config(self, db_session, org):
        db_session.add(ComplianceConfig(id=str(uuid.uuid4()), organization_id=org.id))
        await db_session.flush()

    async def test_a_saved_requirement_gets_an_id_and_the_canonical_shape(
        self, db_session
    ):
        org = await _org(db_session)
        await self._config(db_session, org)
        profile = await ComplianceConfigService(db_session).create_profile(
            org.id,
            {
                "name": "Everyone",
                "event_count_requirements": [
                    {
                        "name": "Outreach",
                        "event_types": ["public_education"],
                        "required_count": 3,
                    }
                ],
            },
        )

        [stored] = profile.event_count_requirements
        assert stored["id"]
        assert stored["proration"] == "time_left"
        assert stored["custom_categories"] == []

    async def test_an_id_another_profile_holds_is_replaced(self, db_session):
        org = await _org(db_session)
        await self._config(db_session, org)
        service = ComplianceConfigService(db_session)
        item = {
            "id": "shared",
            "name": "Outreach",
            "event_types": ["public_education"],
            "required_count": 3,
        }
        first = await service.create_profile(
            org.id, {"name": "Firefighters", "event_count_requirements": [item]}
        )
        second = await service.create_profile(
            org.id, {"name": "Probationary", "event_count_requirements": [item]}
        )

        assert first.event_count_requirements[0]["id"] == "shared"
        assert second.event_count_requirements[0]["id"] != "shared"

        # Saving the first profile again keeps its own id.
        again = await service.update_profile(
            first.id, org.id, {"event_count_requirements": [item]}
        )
        assert again.event_count_requirements[0]["id"] == "shared"

    async def test_a_category_the_department_lacks_is_refused(self, db_session):
        org = await _org(db_session)
        await self._config(db_session, org)

        with pytest.raises(ValueError, match="does not have"):
            await ComplianceConfigService(db_session).create_profile(
                org.id,
                {
                    "name": "Everyone",
                    "event_count_requirements": [
                        {
                            "name": "Outreach",
                            "custom_categories": ["typo"],
                            "required_count": 3,
                        }
                    ],
                },
            )

    async def test_a_category_the_department_defines_is_accepted(self, db_session):
        org = await _org(
            db_session,
            settings={
                "events": {
                    "custom_event_categories": [
                        {"value": "outreach", "label": "Outreach", "color": "red"}
                    ]
                }
            },
        )
        await self._config(db_session, org)

        profile = await ComplianceConfigService(db_session).create_profile(
            org.id,
            {
                "name": "Everyone",
                "event_count_requirements": [
                    {
                        "name": "Outreach",
                        "custom_categories": ["outreach"],
                        "required_count": 3,
                    }
                ],
            },
        )

        assert profile.event_count_requirements[0]["custom_categories"] == ["outreach"]

    async def test_a_retired_category_already_stored_does_not_block_an_edit(
        self, db_session
    ):
        org = await _org(db_session)
        profile = await _profile(
            db_session,
            org,
            [{**OUTREACH, "event_types": [], "custom_categories": ["retired"]}],
        )

        updated = await ComplianceConfigService(db_session).update_profile(
            profile.id,
            org.id,
            {
                "event_count_requirements": [
                    {
                        "id": "outreach",
                        "name": "Outreach",
                        "custom_categories": ["retired"],
                        "required_count": 2,
                    }
                ]
            },
        )

        [stored] = updated.event_count_requirements
        assert (stored["id"], stored["required_count"]) == ("outreach", 2)
