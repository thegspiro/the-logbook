"""A member is not offered a waiver for a session the grader never charges.

``tally_session_attendance`` drops a session held before the member joined
and one outside the requirement's period; eligibility used to ask only
whether the session was linked to a requirement that applies, so a new
member, or one asking about a session outside a fixed-year requirement,
could spend a capped waiver on nothing (waiver review 2026-11-30).
``session_counts_for`` is now the one rule both read.
"""

from datetime import date

import pytest
from sqlalchemy import text

from app.models.training import (
    RequirementFrequency,
    RequirementSource,
    RequirementType,
    TrainingRequirement,
)
from app.services import attendance_waiver_service as engine
from app.services.attendance_waiver_service import AttendanceWaiverService
from app.services.training_compliance import session_counts_for
from tests.waiver_request_support import (
    load,
    make_member,
    make_org,
    make_requirement,
    make_session,
    set_policy,
    utc,
)

NOW = utc(2026, 11, 13, 15)
# 18:00 on 20 November in New York.
DRILL = utc(2026, 11, 20, 23)


def _annual(**fields) -> TrainingRequirement:
    return TrainingRequirement(
        name="Drills",
        requirement_type=RequirementType.SESSION_ATTENDANCE,
        source=RequirementSource.DEPARTMENT,
        frequency=RequirementFrequency.ANNUAL,
        **fields,
    )


@pytest.mark.unit
class TestTheRule:
    def test_a_session_in_the_period_after_joining_counts(self):
        assert session_counts_for(_annual(), date(2026, 11, 20), date(2025, 1, 1))

    def test_not_before_the_member_joined(self):
        assert not session_counts_for(_annual(), date(2026, 11, 20), date(2026, 11, 21))

    def test_the_join_day_itself_counts(self):
        assert session_counts_for(_annual(), date(2026, 11, 20), date(2026, 11, 20))

    def test_not_outside_a_fixed_year(self):
        assert not session_counts_for(
            _annual(year=2025), date(2026, 11, 20), date(2020, 1, 1)
        )

    def test_no_join_date_skips_that_rule(self):
        assert session_counts_for(_annual(), date(2026, 11, 20), None)


@pytest.fixture(autouse=True)
def _clock(monkeypatch):
    monkeypatch.setattr(engine, "_now", lambda: NOW)


async def _answer(db, org_id, member_id, event_id):
    member = await load(db, member_id)
    return await AttendanceWaiverService(db).eligibility(org_id, member, event_id)


@pytest.mark.integration
class TestEligibility:
    async def test_a_member_who_joined_after_the_session_cannot_ask(self, db_session):
        org_id = await make_org(db_session)
        await set_policy(db_session, org_id)
        member = await make_member(db_session, org_id, "Newly")
        await db_session.execute(
            text("UPDATE users SET hire_date = :d WHERE id = :id"),
            {"d": date(2026, 11, 25), "id": member},
        )
        requirement = await make_requirement(db_session, org_id)
        drill = await make_session(db_session, org_id, DRILL, link=[requirement])

        answer = await _answer(db_session, org_id, member, drill)

        assert answer.allowed is False
        assert answer.refusal_code == "not_counted"

    async def test_a_session_outside_a_fixed_year_cannot_be_asked_about(
        self, db_session
    ):
        org_id = await make_org(db_session)
        await set_policy(db_session, org_id)
        member = await make_member(db_session, org_id, "Sam")
        requirement = await make_requirement(db_session, org_id, year=2025)
        drill = await make_session(db_session, org_id, DRILL, link=[requirement])

        answer = await _answer(db_session, org_id, member, drill)

        assert answer.allowed is False
        assert answer.refusal_code == "not_counted"

    async def test_a_counting_session_still_can(self, db_session):
        org_id = await make_org(db_session)
        await set_policy(db_session, org_id)
        member = await make_member(db_session, org_id, "Sam")
        requirement = await make_requirement(db_session, org_id)
        drill = await make_session(db_session, org_id, DRILL, link=[requirement])

        answer = await _answer(db_session, org_id, member, drill)

        assert answer.allowed is True
