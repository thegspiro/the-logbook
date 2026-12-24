"""The ``events.restricted_meetings`` data source: the private meetings a
member was invited to and how many they attended, one line per audience,
named by the department's own positions ("Board of Trustees meetings
attended: 2 of 3"). Owner decision, 2026-12-19: restricted meetings stay out
of the general meeting figure and get their own line."""

import uuid
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import text

from app.models.event import (
    AudienceEntryKind,
    Event,
    EventAudienceEntry,
    EventRSVP,
    EventType,
)
from app.services.evaluation_data_service import (
    EvaluationDataService,
    compute_coverage,
)
from tests.test_shift_evaluations import _member, _org

pytestmark = [pytest.mark.integration]

KEY = "events.restricted_meetings"


async def _position(db, org_id, name):
    position_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, :name, :slug, '[]')"
        ),
        {"id": position_id, "org": org_id, "name": name, "slug": position_id[:12]},
    )
    return position_id


async def _hold(db, member, position_id):
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": member.id, "p": position_id},
    )


async def _meeting(
    db, org_id, on, *, positions=(), added=(), removed=(), restricted=True, **cols
):
    start = datetime(on.year, on.month, on.day, 19, tzinfo=timezone.utc)
    event = Event(
        organization_id=org_id,
        title=f"Board meeting {on}",
        event_type=EventType.BUSINESS_MEETING,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        is_restricted=restricted,
        **cols,
    )
    db.add(event)
    await db.flush()
    rows = [(AudienceEntryKind.POSITION, {"position_id": p}) for p in positions]
    rows += [(AudienceEntryKind.MEMBER_ADDED, {"user_id": m.id}) for m in added]
    rows += [(AudienceEntryKind.MEMBER_REMOVED, {"user_id": m.id}) for m in removed]
    for kind, ref in rows:
        db.add(
            EventAudienceEntry(
                organization_id=org_id, event_id=event.id, kind=kind.value, **ref
            )
        )
    await db.flush()
    return event


async def _check_in(db, org_id, event, member):
    db.add(
        EventRSVP(
            organization_id=org_id,
            event_id=event.id,
            user_id=member.id,
            checked_in=True,
        )
    )
    await db.flush()


async def _figure(db, org_id, member):
    coverage = compute_coverage(
        date(2026, 1, 1), date(2026, 12, 31), [(date(2020, 1, 1), None)], []
    )
    assert coverage is not None
    figures = await EvaluationDataService(db).compute(
        org_id, member, coverage, [KEY], ZoneInfo("UTC")
    )
    return figures[KEY]


def _labels(figure):
    return [line["label"] for line in figure["value"]]


async def test_a_line_per_audience_named_by_its_position(db_session):
    org_id = await _org(db_session)
    trustee = await _member(db_session, org_id, "Terry")
    board = await _position(db_session, org_id, "Board of Trustees")
    finance = await _position(db_session, org_id, "Finance Committee")
    await _hold(db_session, trustee, board)
    await _hold(db_session, trustee, finance)
    held = [
        await _meeting(db_session, org_id, date(2026, m, 5), positions=[board])
        for m in (2, 3, 4)
    ]
    for meeting in held[:2]:
        await _check_in(db_session, org_id, meeting, trustee)
    await _meeting(db_session, org_id, date(2026, 5, 5), positions=[finance])

    figure = await _figure(db_session, org_id, trustee)

    assert figure["available"] is True
    assert figure["value"] == [
        {
            "label": "Board of Trustees meetings attended: 2 of 3",
            "audience": "Board of Trustees",
            "attended": 2,
            "held": 3,
        },
        {
            "label": "Finance Committee meetings attended: 0 of 1",
            "audience": "Finance Committee",
            "attended": 0,
            "held": 1,
        },
    ]


async def test_only_meetings_that_expected_the_member_are_counted(db_session):
    org_id = await _org(db_session)
    trustee = await _member(db_session, org_id, "Terry")
    board = await _position(db_session, org_id, "Board of Trustees")
    await _hold(db_session, trustee, board)
    await _meeting(db_session, org_id, date(2026, 2, 5), positions=[board])
    # Not counted: an ordinary meeting, a cancelled one, a draft, one the
    # member was removed from, another audience's, and one not yet held.
    await _meeting(
        db_session, org_id, date(2026, 2, 6), positions=[board], restricted=False
    )
    await _meeting(
        db_session, org_id, date(2026, 2, 7), positions=[board], is_cancelled=True
    )
    await _meeting(
        db_session, org_id, date(2026, 2, 8), positions=[board], is_draft=True
    )
    await _meeting(
        db_session, org_id, date(2026, 2, 9), positions=[board], removed=[trustee]
    )
    other = await _position(db_session, org_id, "Finance Committee")
    await _meeting(db_session, org_id, date(2026, 2, 10), positions=[other])
    later = datetime.now(timezone.utc).date() + timedelta(days=2)
    if later.year == 2026:
        await _meeting(db_session, org_id, later, positions=[board])

    figure = await _figure(db_session, org_id, trustee)

    assert _labels(figure) == ["Board of Trustees meetings attended: 0 of 1"]


async def test_a_member_added_by_name_and_one_who_has_left(db_session):
    org_id = await _org(db_session)
    member = await _member(db_session, org_id, "Pat")
    board = await _position(db_session, org_id, "Board of Trustees")
    # Added by name to a meeting with no position: it has no office to be
    # named after.
    update = await _meeting(db_session, org_id, date(2026, 3, 5), added=[member])
    await _check_in(db_session, org_id, update, member)
    # Attended a board meeting while a trustee, and no longer holds the
    # position: the meeting stays on their record.
    past = await _meeting(db_session, org_id, date(2026, 2, 5), positions=[board])
    await _check_in(db_session, org_id, past, member)

    figure = await _figure(db_session, org_id, member)

    assert _labels(figure) == [
        "Board of Trustees meetings attended: 1 of 1",
        "Private meetings attended: 1 of 1",
    ]


async def test_a_member_outside_every_audience_has_none(db_session):
    org_id = await _org(db_session)
    member = await _member(db_session, org_id, "Lee")
    board = await _position(db_session, org_id, "Board of Trustees")
    await _meeting(db_session, org_id, date(2026, 2, 5), positions=[board])

    figure = await _figure(db_session, org_id, member)

    assert figure == {
        "available": False,
        "value": None,
        "note": "The member was not invited to any private meetings in the period.",
    }
