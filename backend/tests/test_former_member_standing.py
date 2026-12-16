"""
A former member is graded up to the day they left, on the profile card and
the officer's view.

The compliance matrix lists only current members (``ACTIVE_ACCOUNT_STATUSES``,
CLAUDE.md pitfall 32), but the profile card
(``GET /training/compliance-summary/{user_id}``) and the training officer's
member view (``GET /training/module-config/members/{user_id}/requirements``)
graded anyone in the department. A member who had left read green or red on
those two screens with no matrix row to agree with (pitfall 29). Both then
reported a "not a current member" standing with no grade at all, which lost
the figures a returning member would need.

Owner decision 2026-12-15: a former member keeps their grade up to the point
they left, labelled "Not a Current Member"; the matrix still lists current
members only.
"""

from datetime import datetime, timedelta, timezone
from uuid import UUID

import pytest

from app.api.v1.endpoints.training import get_compliance_summary
from app.api.v1.endpoints.training_module_config import get_member_requirements
from app.models.training import TrainingRecord, TrainingStatus
from app.models.user import User, UserStatus
from app.services.training_service import TrainingService
from tests.test_profile_card_standing import (
    HOURS_TYPES,
    _cert,
    _cert_req,
    _config,
    _hours_reqs,
    _load,
    _meet,
    _member,
    _org,
    _rows,
    _uid,
)

pytestmark = [pytest.mark.integration]

FORMER_STATUSES = [
    UserStatus.INACTIVE,
    UserStatus.RETIRED,
    UserStatus.DROPPED_VOLUNTARY,
    UserStatus.ARCHIVED,
]


async def _record(db, org, user, training_type, day) -> None:
    db.add(
        TrainingRecord(
            id=_uid(),
            organization_id=org.id,
            user_id=user.id,
            course_name="Company Drill",
            training_type=training_type,
            status=TrainingStatus.COMPLETED,
            completion_date=day,
            hours_completed=4.0,
        )
    )
    await db.flush()


async def _member_who_left_yesterday(db, status: UserStatus):
    """Met one requirement the day they left, the other only after it."""
    org, today = await _org(db)
    await _config(db, org)
    await _hours_reqs(db, org, 2)
    user = await _member(db, org, "Former")
    left = today - timedelta(days=1)
    await _record(db, org, user, HOURS_TYPES[0], left)
    await _record(db, org, user, HOURS_TYPES[1], today)
    user.status = status
    # The department runs on UTC; noon on the day they left.
    user.status_changed_at = datetime(
        left.year, left.month, left.day, 12, tzinfo=timezone.utc
    )
    await db.flush()
    return org, await _load(db, user.id), left


@pytest.mark.parametrize("status", FORMER_STATUSES)
async def test_the_profile_card_grades_a_former_member_to_their_departure(
    db_session, status
):
    org, user, left = await _member_who_left_yesterday(db_session, status)

    # The live matrix still lists current members only.
    assert user.id not in await _rows(db_session, org)

    caller = User(id=user.id, organization_id=org.id)
    card = await get_compliance_summary(
        user_id=UUID(user.id), db=db_session, current_user=caller
    )

    assert card.compliance_status == "not_current_member"
    assert card.compliance_label == "Not a Current Member"
    # The record after they left does not count.
    assert (card.requirements_met, card.requirements_total) == (1, 2)
    assert card.graded_as_of == left


@pytest.mark.parametrize("status", FORMER_STATUSES)
async def test_the_officer_view_grades_a_former_member_to_their_departure(
    db_session, status
):
    org, user, left = await _member_who_left_yesterday(db_session, status)

    view = await get_member_requirements(
        user_id=user.id,
        db=db_session,
        current_user=User(id=user.id, organization_id=org.id),
    )

    assert view["standing"] == "not_current_member"
    assert view["standing_label"] == "Not a Current Member"
    assert view["as_of"] == str(left)
    assert len(view["requirements_detail"]) == 2
    summary = view["requirements_summary"]
    assert (summary["met_requirements"], summary["total_requirements"]) == (1, 2)


@pytest.mark.parametrize("status", [UserStatus.ACTIVE, UserStatus.PROBATIONARY])
async def test_a_current_member_is_still_graded_on_both(db_session, status):
    org, today = await _org(db_session)
    await _config(db_session, org)
    await _hours_reqs(db_session, org, 2)
    user = await _member(db_session, org, "Current")
    await _meet(db_session, org, user, 2, today)
    user.status = status
    await db_session.flush()
    user = await _load(db_session, user.id)

    caller = User(id=user.id, organization_id=org.id)
    card = await get_compliance_summary(
        user_id=UUID(user.id), db=db_session, current_user=caller
    )
    view = await get_member_requirements(
        user_id=user.id, db=db_session, current_user=caller
    )

    assert (card.compliance_status, card.compliance_label) == ("green", "Compliant")
    assert (card.requirements_met, card.requirements_total) == (2, 2)
    assert view["standing"] is None
    assert view["standing_label"] is None
    assert view["requirements_summary"]["met_requirements"] == 2


async def test_a_certificate_earned_after_leaving_does_not_count(db_session):
    """A one-time certification has no window, so the grader takes the
    latest matching record whenever it was completed. Graded as of the day
    a member left, a certificate earned after it is not theirs to count --
    on the card, the officer's view or the member's own report."""
    org, today = await _org(db_session)
    await _config(db_session, org)
    req = await _cert_req(db_session, org)
    user = await _member(db_session, org, "Former")
    left = today - timedelta(days=1)
    await _cert(
        db_session,
        org,
        user,
        completed=today,
        expires=today + timedelta(days=700),
    )
    user.status = UserStatus.RETIRED
    user.status_changed_at = datetime(
        left.year, left.month, left.day, 12, tzinfo=timezone.utc
    )
    await db_session.flush()
    user = await _load(db_session, user.id)
    caller = User(id=user.id, organization_id=org.id)

    card = await get_compliance_summary(
        user_id=UUID(user.id), db=db_session, current_user=caller
    )
    view = await get_member_requirements(
        user_id=user.id, db=db_session, current_user=caller
    )
    report = await TrainingService(db_session).generate_training_report(
        org.id, today - timedelta(days=365), today, user_id=UUID(user.id)
    )

    assert (card.requirements_met, card.requirements_total) == (0, 1)
    summary = view["requirements_summary"]
    assert (summary["met_requirements"], summary["total_requirements"]) == (0, 1)
    assert [str(r) for r in report.requirements_met] == []
    assert [str(r) for r in report.requirements_pending] == [str(req.id)]
