"""A Recruitment event can open a volunteer signup sheet (2026-12-12).

Owner decision: members who work a recruitment night sign up for a job the
same way they do for outreach, and are credited the hours through the sheet.
Recruitment joins the types that can open a sheet without joining the ones
counted as outreach, and gets a default hour mapping so the sheet credits
something.
"""

import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.event_requests import list_outreach_roles
from app.core.seed_admin_hours import (
    DEFAULT_ADMIN_HOURS_CATEGORIES,
    DEFAULT_EVENT_HOUR_MAPPINGS,
)
from app.models.event import EventTemplate, EventType
from app.models.training import Shift
from app.services.dashboard_widget_service import (
    PUBLIC_EVENT_TYPES,
    STAFFABLE_EVENT_TYPES,
    can_open_signup_sheet,
    is_outreach_event,
)
from app.services.event_service import EventService
from tests.test_event_planned_staffing import (
    EDUCATORS_AND_A_GREETER,
    SETTLED,
    _create,
    _dept,
    _row,
    _staffing,
)


@pytest.mark.unit
def test_recruitment_opens_a_sheet_without_counting_as_outreach():
    assert "recruitment" in STAFFABLE_EVENT_TYPES
    assert set(PUBLIC_EVENT_TYPES) < set(STAFFABLE_EVENT_TYPES)
    # What the impact report, the dashboard and CRR count as outreach.
    assert "recruitment" not in PUBLIC_EVENT_TYPES


@pytest.mark.unit
def test_a_recruitment_sheet_credits_hours_by_default():
    mapped = {m["event_type"]: m["category_name"] for m in DEFAULT_EVENT_HOUR_MAPPINGS}
    assert mapped["recruitment"] == "Community Outreach"
    assert mapped["recruitment"] in {c["name"] for c in DEFAULT_ADMIN_HOURS_CATEGORIES}


@pytest.mark.integration
async def test_a_recruitment_event_opens_its_sheet(db_session):
    org, officer = await _dept(db_session)

    created = await _create(
        db_session, officer, title="Open House Recruiting", event_type="recruitment"
    )

    event = await _row(db_session, created.id)
    assert event.staffing_roles == SETTLED
    shift = await db_session.scalar(
        select(Shift).where(Shift.id == event.staffing_shift_id)
    )
    assert shift is not None
    # The credit path keys on this flag and nothing about the event's type.
    assert shift.is_outreach is True
    assert shift.notes.startswith("Recruitment: Open House Recruiting.")
    state = await _staffing(db_session, officer, created.id)
    assert state["slots_total"] == 3

    assert await can_open_signup_sheet(db_session, org.id, created.id) is True
    # The sheet does not make the night outreach for the counts.
    assert await is_outreach_event(db_session, org.id, created.id) is False


@pytest.mark.integration
async def test_a_cancelled_recruitment_event_cannot_open_one(db_session):
    org, officer = await _dept(db_session)
    created = await _create(
        db_session, officer, event_type="recruitment", staffing_roles=None
    )
    event = await _row(db_session, created.id)
    event.is_cancelled = True
    await db_session.flush()

    assert await can_open_signup_sheet(db_session, org.id, created.id) is False


@pytest.mark.integration
async def test_another_departments_recruitment_event_is_not_staffable(db_session):
    org, officer = await _dept(db_session)
    other, _ = await _dept(db_session)
    created = await _create(
        db_session, officer, event_type="recruitment", staffing_roles=None
    )

    assert await can_open_signup_sheet(db_session, other.id, created.id) is False


@pytest.mark.integration
async def test_a_type_outside_the_list_is_still_refused(db_session):
    org, officer = await _dept(db_session)

    with pytest.raises(HTTPException) as exc:
        await _create(db_session, officer, event_type="business_meeting")

    assert exc.value.status_code == 400
    assert "outreach or recruitment event" in exc.value.detail


@pytest.mark.integration
async def test_a_recruitment_template_keeps_its_roles(db_session):
    org, officer = await _dept(db_session)

    template = await EventService(db_session).create_template(
        {
            "name": f"Recruiting table {uuid.uuid4().hex[:6]}",
            "event_type": "recruitment",
            "staffing_roles": EDUCATORS_AND_A_GREETER,
        },
        org.id,
        officer.id,
    )

    stored = await db_session.scalar(
        select(EventTemplate).where(EventTemplate.id == template.id)
    )
    assert stored.event_type == EventType.RECRUITMENT
    assert stored.staffing_roles == SETTLED


@pytest.mark.integration
async def test_the_form_is_told_recruitment_can_carry_a_sheet(db_session):
    org, officer = await _dept(db_session)

    answer = await list_outreach_roles(db=db_session, current_user=officer)

    assert answer["staffable_event_types"] == STAFFABLE_EVENT_TYPES


@pytest.mark.integration
async def test_reseeding_leaves_a_departments_own_recruitment_mapping_alone(
    db_session,
):
    """A default beside a department's own mapping would credit hours twice."""
    from app.core.seed_admin_hours import seed_admin_hours_data
    from app.models.admin_hours import AdminHoursCategory, EventHourMapping

    org, officer = await _dept(db_session)
    await seed_admin_hours_data(db_session, org.id, officer.id)
    volunteer_hours = await db_session.scalar(
        select(AdminHoursCategory.id).where(
            AdminHoursCategory.organization_id == org.id,
            AdminHoursCategory.name == "Volunteer Hours",
        )
    )
    seeded = await db_session.scalar(
        select(EventHourMapping).where(
            EventHourMapping.organization_id == org.id,
            EventHourMapping.event_type == "recruitment",
        )
    )
    # The department moves Recruitment to a category of its own choosing.
    seeded.admin_hours_category_id = volunteer_hours
    await db_session.flush()

    result = await seed_admin_hours_data(db_session, org.id, officer.id)

    assert result["mappings_created"] == 0
    rows = (
        await db_session.execute(
            select(EventHourMapping.admin_hours_category_id).where(
                EventHourMapping.organization_id == org.id,
                EventHourMapping.event_type == "recruitment",
            )
        )
    ).all()
    assert [r[0] for r in rows] == [volunteer_hours]
