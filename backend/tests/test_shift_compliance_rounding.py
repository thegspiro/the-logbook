"""Shift compliance grades hours on the quarter-hour figure it shows.

Owner decision (2026-12-12): a pass/fail bar compares the rounded value shown,
so a member is never shown "1 of 1" beside "not compliant".
"""

from datetime import date

import pytest

from tests.test_external_shift_hours import _add_org, _add_user
from tests.test_shift_compliance_hours_shared_grader import (
    _hours_req,
    _row,
    _shift,
    _waiver,
)

pytestmark = [pytest.mark.integration]


async def test_hours_compliance_grades_the_figure_shown(db_session):
    # 53 minutes shows as 1.0 hour at quarter-hour precision, so it meets a
    # one-hour target.
    org_id = await _add_org(db_session)
    user_id = await _add_user(db_session, org_id)
    await _hours_req(db_session, org_id, 1)
    await _shift(db_session, org_id, user_id, date(2025, 8, 25), 53)

    member = await _row(db_session, org_id)

    assert member["completed_value"] == 1.0
    assert member["total_hours"] == 1.0
    assert member["compliant"] is True
    # The bar beside it reads full, as it does on My Training, rather than
    # the 88.3% the raw minutes give.
    assert member["percentage"] == 100


async def test_hours_compliance_is_short_when_the_figure_shown_is(db_session):
    # 52 minutes shows as 0.75 hours, short of a one-hour target.
    org_id = await _add_org(db_session)
    user_id = await _add_user(db_session, org_id)
    await _hours_req(db_session, org_id, 1)
    await _shift(db_session, org_id, user_id, date(2025, 8, 25), 52)

    member = await _row(db_session, org_id)

    assert member["completed_value"] == 0.75
    assert member["compliant"] is False


async def test_hours_percentage_is_of_the_figure_shown(db_session):
    # 53 minutes shows as 1.0 hour and meets a one-hour target, so the
    # percentage beside it reads 100, not the 88.3 of the raw minutes.
    org_id = await _add_org(db_session)
    user_id = await _add_user(db_session, org_id)
    await _hours_req(db_session, org_id, 1)
    await _shift(db_session, org_id, user_id, date(2025, 8, 25), 53)

    member = await _row(db_session, org_id)

    assert member["compliant"] is True
    assert member["percentage"] == 100


async def test_hours_percentage_is_full_when_recorded_hours_meet_the_target(
    db_session,
):
    # A one-month waiver prorates a two-hour target to 1.83. 111 minutes
    # (1.85 hours) meets it, though the quarter-hour figure shown is 1.75.
    # Rounding never takes a pass away, so the member is compliant and the
    # percentage beside that grade reads 100, not 95.5.
    org_id = await _add_org(db_session)
    user_id = await _add_user(db_session, org_id)
    await _hours_req(db_session, org_id, 2)
    await _waiver(db_session, org_id, user_id, date(2025, 1, 1), date(2025, 1, 31))
    await _shift(db_session, org_id, user_id, date(2025, 8, 25), 111)

    member = await _row(db_session, org_id)

    assert member["completed_value"] == 1.75
    assert member["compliant"] is True
    assert member["percentage"] == 100
