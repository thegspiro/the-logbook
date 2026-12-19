"""
A membership tier's voting-attendance percentage counts business meetings only.

A tier's benefits carry no choice of meeting types, and the ballot check used
to count every meeting in the Meetings module. A department that recorded its
board or trustee meetings there therefore lowered every regular member's
percentage with meetings those members were never invited to, and could refuse
them a ballot for it (owner decision, 2026-12-19: voting attendance is measured
over the general business meeting).

Both readers of the tier rule are held to this: the ballot check for an
election without per-type rules, and ``rules_from_v1``, which seeds a
department's first per-type rules from the tiers. Run against MySQL because
the type filter is applied in the attendance query.
"""

import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from dateutil.relativedelta import relativedelta
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.meeting import Meeting, MeetingAttendee, MeetingType
from app.services.election_service import ElectionService
from app.services.voter_rules import TIER_ATTENDANCE_MEETING_TYPES, rules_from_v1

SETTINGS = {
    "membership_tiers": {
        "tiers": [
            {
                "id": "active",
                "name": "Active Member",
                "sort_order": 1,
                "benefits": {
                    "voting_requires_meeting_attendance": True,
                    "voting_min_attendance_pct": 50.0,
                    "voting_attendance_period_months": 12,
                },
            },
        ]
    }
}


@pytest.mark.unit
class TestSeededRuleCountsBusinessMeetings:
    def test_the_tier_percentage_seeds_a_rule_limited_to_business_meetings(self):
        types = rules_from_v1({}, SETTINGS["membership_tiers"]["tiers"])["types"]
        assert types["regular"]["attendance"] == [
            {
                "mode": "percent",
                "min_pct": 50.0,
                "period_months": 12,
                "meeting_types": ["business"],
            }
        ]

    def test_the_tier_meeting_types_are_a_recognised_meeting_type(self):
        values = {t.value for t in MeetingType}
        assert set(TIER_ATTENDANCE_MEETING_TYPES) <= values


def _uid() -> str:
    return str(uuid.uuid4())


async def _org(db: AsyncSession) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, :name, 'fire_department', :slug, 'UTC', :settings)"
        ),
        {
            "id": org_id,
            "name": f"Tier Meetings FD {org_id[:8]}",
            "slug": f"tm-{org_id[:8]}",
            "settings": json.dumps(SETTINGS),
        },
    )
    return org_id


async def _voter(db: AsyncSession, org_id: str) -> str:
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users "
            "(id, organization_id, username, first_name, last_name, email, "
            "password_hash, status, membership_type, member_status, member_class) "
            "VALUES (:id, :org, :un, 'Tier', 'Voter', :em, 'hashed', 'active', "
            "'active', 'regular', 'operational')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"tm-{user_id[:8]}",
            "em": f"tm-{user_id[:8]}@test.com",
        },
    )
    return user_id


async def _election(db: AsyncSession, org_id: str, creator: str) -> str:
    election_id = _uid()
    now = datetime.now(timezone.utc)
    await db.execute(
        text(
            "INSERT INTO elections "
            "(id, organization_id, title, election_type, positions, "
            "start_date, end_date, status, anonymous_voting, allow_write_ins, "
            "max_votes_per_position, voting_method, victory_condition, "
            "voter_anonymity_salt, quorum_type, created_by, email_sent, "
            "results_visible_immediately, enable_runoffs, runoff_type, "
            "max_runoff_rounds, is_runoff, runoff_round, created_at, updated_at) "
            "VALUES (:id, :org, 'Tier Meetings Election', 'general', "
            "'[\"President\"]', :start, :end, 'open', 1, 0, 1, "
            "'simple_majority', 'most_votes', 'salt', 'none', :creator, 0, 0, 0, "
            "'top_two', 3, 0, 0, NOW(), NOW())"
        ),
        {
            "id": election_id,
            "org": org_id,
            "start": now - timedelta(days=1),
            "end": now + timedelta(days=1),
            "creator": creator,
        },
    )
    return election_id


async def _meeting(
    db: AsyncSession, org_id: str, kind: MeetingType, months_ago: int
) -> Meeting:
    # The organization's time zone is UTC, so its today is UTC's.
    today = datetime.now(timezone.utc).date()
    meeting = Meeting(
        organization_id=org_id,
        title=f"{kind.value} meeting",
        meeting_type=kind,
        meeting_date=today - relativedelta(months=months_ago),
    )
    db.add(meeting)
    await db.flush()
    return meeting


async def _attend(db: AsyncSession, org_id: str, user_id: str, meeting: Meeting):
    db.add(
        MeetingAttendee(
            organization_id=org_id,
            meeting_id=meeting.id,
            user_id=user_id,
            present=True,
        )
    )
    await db.flush()


@pytest.mark.integration
class TestBallotCheckCountsBusinessMeetings:
    async def test_unattended_trustee_meetings_do_not_cost_a_ballot(
        self, db_session: AsyncSession
    ):
        org_id = await _org(db_session)
        voter = await _voter(db_session, org_id)
        election_id = await _election(db_session, org_id, voter)
        business = await _meeting(db_session, org_id, MeetingType.BUSINESS, 1)
        await _meeting(db_session, org_id, MeetingType.TRUSTEE, 1)
        await _meeting(db_session, org_id, MeetingType.BOARD, 2)
        await _attend(db_session, org_id, voter, business)

        result = await ElectionService(db_session).check_voter_eligibility(
            voter, uuid.UUID(election_id), org_id
        )

        assert result.is_eligible is True, result.reason

    async def test_attending_trustee_meetings_does_not_make_up_for_business(
        self, db_session: AsyncSession
    ):
        org_id = await _org(db_session)
        voter = await _voter(db_session, org_id)
        election_id = await _election(db_session, org_id, voter)
        await _meeting(db_session, org_id, MeetingType.BUSINESS, 1)
        await _meeting(db_session, org_id, MeetingType.BUSINESS, 2)
        trustee = await _meeting(db_session, org_id, MeetingType.TRUSTEE, 1)
        await _attend(db_session, org_id, voter, trustee)

        result = await ElectionService(db_session).check_voter_eligibility(
            voter, uuid.UUID(election_id), org_id
        )

        assert result.is_eligible is False
        assert "business meeting attendance is 0.0%" in (result.reason or "")
