"""A member's own typical election eligibility (``GET /elections/me/eligibility``).

The lookup answers only for the caller, per meeting kind, from the
department's Election Settings defaults: the verdict, the waiting period, the
attendance numbers pass or fail, the check-in requirement and each position.
"""

import inspect
import json
import uuid
from datetime import date, datetime, timezone
from unittest.mock import patch

import pytest
from dateutil.relativedelta import relativedelta

from app.api.v1.endpoints import elections
from app.api.v1.endpoints.elections import (
    get_member_voting_eligibility,
    get_my_election_eligibility,
)
from app.models.meeting import Meeting, MeetingAttendee, MeetingType
from app.models.user import Organization, User, UserStatus
from app.schemas.election import MyElectionEligibilityResponse
from app.services.election_defaults import _defaults_for_kind
from app.services.membership_tier_service import MembershipTierService
from app.services.voter_rules import row_labels, type_rules_reason
from app.utils.membership import configured_tiers
from app.utils.org_timezone import org_today

KINDS = ["regular", "annual", "bylaws", "special"]
COUNT_6_OF_12 = [{"mode": "count", "min_meetings": 6, "of_last_meetings": 12}]


def _v2(types, **extra):
    return {"rules": {"version": 2, "types": types}, **extra}


async def _org(db, settings=None):
    org = Organization(
        name="Mine FD", slug=f"mine-{uuid.uuid4().hex[:8]}", settings=settings or {}
    )
    db.add(org)
    await db.flush()
    return org


async def _member(db, org, tag, **fields):
    user = User(
        organization_id=org.id,
        username=f"{tag}-{uuid.uuid4().hex[:8]}",
        email=f"{tag}-{uuid.uuid4().hex[:8]}@example.org",
        first_name=tag.capitalize(),
        last_name="Member",
        hire_date=date(2010, 1, 1),
        status=UserStatus.ACTIVE,
        **fields,
    )
    db.add(user)
    await db.flush()
    return user


async def _regular(db, org):
    return await _member(
        db, org, "reg", member_class="operational", member_status="regular"
    )


async def _administrative(db, org, **fields):
    return await _member(
        db,
        org,
        "adm",
        member_class="administrative",
        member_status="regular",
        **fields,
    )


async def _meetings(db, org, member, *, attended, of):
    """``of`` monthly business meetings before today; ``member`` was present
    at the ``attended`` most recent."""
    today = org_today(org)
    meetings = [
        Meeting(
            organization_id=org.id,
            title=f"Meeting {k}",
            meeting_date=today - relativedelta(months=k),
            meeting_type=MeetingType.BUSINESS,
        )
        for k in range(1, of + 1)
    ]
    db.add_all(meetings)
    await db.flush()
    db.add_all(
        MeetingAttendee(
            organization_id=org.id, meeting_id=m.id, user_id=member.id, present=True
        )
        for m in meetings[:attended]
    )
    await db.flush()


ANNUAL_NEEDS_6_OF_12 = {
    "election_eligibility": _v2({"regular": {"may_vote": True}}),
    "election_eligibility_annual": _v2(
        {"regular": {"may_vote": True, "attendance": COUNT_6_OF_12}}
    ),
}


@pytest.mark.unit
class TestShape:
    def test_route_is_declared_before_any_election_id_route(self):
        # "/me/eligibility" also fits "/{election_id}/<something>", so an
        # earlier such route would answer it with a 422 on the id.
        paths = [r.path for r in elections.router.routes]
        first_id = next(
            i for i, p in enumerate(paths) if p.startswith("/{election_id}")
        )
        assert paths.index("/me/eligibility") < first_id

    def test_the_handler_takes_no_member_id(self):
        params = inspect.signature(get_my_election_eligibility).parameters
        assert set(params) == {"db", "current_user"}

    def test_the_response_has_no_override_reason_field(self):
        schema = json.dumps(MyElectionEligibilityResponse.model_json_schema())
        assert "voting_wait_override_reason" not in schema


@pytest.mark.integration
class TestMyElectionEligibility:
    async def test_no_saved_defaults_gives_four_kinds_from_the_built_ins(
        self, db_session
    ):
        org = await _org(db_session)
        me = await _regular(db_session, org)
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert [k.meeting_kind for k in r.kinds] == KINDS
        assert all(k.eligible and k.other_items_may_vote for k in r.kinds)
        assert all(k.reason is None for k in r.kinds)
        assert r.as_of == org_today(org)
        assert r.member_type_label == "Regular"

    async def test_the_member_type_names_the_rows_that_judge_them(self, db_session):
        # A prospective member has a row of their own and may vote under the
        # built-in defaults, so "not a voting member type" above four
        # "Eligible" verdicts would be the card contradicting itself.
        org = await _org(db_session)
        prospective = await _member(
            db_session,
            org,
            "pro",
            member_class="operational",
            member_status="prospective",
        )
        r = await get_my_election_eligibility(db=db_session, current_user=prospective)
        assert r.member_type_label == "Prospective"
        assert all(k.eligible for k in r.kinds)

        administrative = await _administrative(db_session, org)
        r = await get_my_election_eligibility(
            db=db_session, current_user=administrative
        )
        assert r.member_type_label == "Regular · Administrative"

    async def test_since_is_when_the_member_came_to_hold_every_named_row(
        self, db_session
    ):
        # Class and standing are stamped separately. Administrative since
        # 2020 and regular since 2026 is "Regular · Administrative" since
        # 2026, not since 2020.
        org = await _org(db_session)
        me = await _administrative(db_session, org)
        me.member_class_since = datetime(2020, 1, 15, 17, tzinfo=timezone.utc)
        me.member_status_since = datetime(2026, 3, 1, 17, tzinfo=timezone.utc)
        await db_session.flush()
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert r.member_type_label == "Regular · Administrative"
        assert r.type_since == date(2026, 3, 1)

        me.member_class_since = datetime(2026, 9, 2, 17, tzinfo=timezone.utc)
        await db_session.flush()
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert r.type_since == date(2026, 9, 2)

    async def test_since_for_a_single_row_is_that_rows_own_date(self, db_session):
        org = await _org(db_session)
        me = await _regular(db_session, org)
        me.member_class_since = datetime(2026, 9, 2, 17, tzinfo=timezone.utc)
        me.member_status_since = datetime(2021, 3, 3, 17, tzinfo=timezone.utc)
        await db_session.flush()
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert r.member_type_label == "Regular"
        assert r.type_since == date(2021, 3, 3)

    async def test_annual_short_on_attendance_reports_the_numbers(self, db_session):
        org = await _org(db_session, ANNUAL_NEEDS_6_OF_12)
        me = await _regular(db_session, org)
        await _meetings(db_session, org, me, attended=4, of=12)
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        regular, annual, bylaws = r.kinds[0], r.kinds[1], r.kinds[2]
        assert regular.eligible
        assert regular.attendance == []
        # Bylaws has no defaults of its own, so it uses the regular ones.
        assert bylaws.eligible
        assert bylaws.attendance == []
        assert not annual.eligible
        assert not annual.other_items_may_vote
        a = annual.attendance[0]
        assert (a.mode, a.met, a.attended, a.considered, a.required) == (
            "count",
            False,
            4,
            12,
            6,
        )
        assert annual.reason.startswith("Attended 4 of the last 12")

    async def test_attendance_met_still_reports_the_numbers(self, db_session):
        org = await _org(db_session, ANNUAL_NEEDS_6_OF_12)
        me = await _regular(db_session, org)
        await _meetings(db_session, org, me, attended=7, of=12)
        annual = (
            await get_my_election_eligibility(db=db_session, current_user=me)
        ).kinds[1]
        a = annual.attendance[0]
        assert annual.eligible
        assert annual.reason is None
        assert (a.met, a.attended, a.considered, a.required) == (True, 7, 12, 6)

    async def test_a_new_joiner_with_no_meetings_is_not_held_back(self, db_session):
        org = await _org(db_session, ANNUAL_NEEDS_6_OF_12)
        me = await _regular(db_session, org)
        annual = (
            await get_my_election_eligibility(db=db_session, current_user=me)
        ).kinds[1]
        a = annual.attendance[0]
        assert annual.eligible
        assert (a.met, a.attended, a.considered, a.required) == (True, 0, 0, 0)

    async def test_administrative_member_votes_on_administrative_positions_only(
        self, db_session
    ):
        org = await _org(
            db_session,
            {
                "election_eligibility": _v2(
                    {
                        "regular": {"may_vote": True},
                        "administrative": {"may_vote": True},
                    },
                    position_voter_types={
                        "President": ["all"],
                        "Chief": ["operational"],
                    },
                    default_voter_types=["all"],
                )
            },
        )
        me = await _administrative(db_session, org)
        k = (await get_my_election_eligibility(db=db_session, current_user=me)).kinds[0]
        assert k.eligible
        assert k.other_items_may_vote
        assert [(p.name, p.may_vote) for p in k.positions] == [
            ("President", True),
            ("Chief", False),
        ]

    async def test_a_type_that_may_not_vote_is_ineligible_everywhere(self, db_session):
        org = await _org(
            db_session,
            {
                "election_eligibility": _v2(
                    {"regular": {"may_vote": True}, "social": {"may_vote": False}},
                    position_voter_types={"President": ["all"]},
                )
            },
        )
        me = await _member(
            db_session, org, "soc", member_class="social", member_status="regular"
        )
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert [k.eligible for k in r.kinds] == [False] * 4
        assert {k.wait.state for k in r.kinds} == {"never"}
        assert not any(k.other_items_may_vote for k in r.kinds)
        assert not any(p.may_vote for k in r.kinds for p in k.positions)
        assert all(k.reason for k in r.kinds)

    async def test_rules_pass_but_no_item_allows_the_type(self, db_session):
        org = await _org(
            db_session,
            {
                "election_eligibility": _v2(
                    {
                        "regular": {"may_vote": True},
                        "administrative": {"may_vote": True},
                    },
                    position_voter_types={"Chief": ["operational"]},
                    default_voter_types=["operational"],
                )
            },
        )
        me = await _administrative(db_session, org)
        k = (await get_my_election_eligibility(db=db_session, current_user=me)).kinds[0]
        assert not k.eligible
        assert k.reason == "Your member type cannot vote on any item at this meeting."
        assert [(p.name, p.may_vote) for p in k.positions] == [("Chief", False)]

    async def test_a_pending_wait_and_a_waiver(self, db_session):
        org = await _org(
            db_session,
            {
                "election_eligibility": _v2(
                    {
                        "regular": {"may_vote": True},
                        "administrative": {"may_vote": True, "wait": {"months": 12}},
                    }
                )
            },
        )
        became = datetime.now(timezone.utc) - relativedelta(months=3)
        me = await _administrative(db_session, org)
        # Stamped on insert; backdate it the way the stamp tests do.
        me.member_class_since = became
        await db_session.flush()
        k = (await get_my_election_eligibility(db=db_session, current_user=me)).kinds[0]
        assert not k.eligible
        assert (k.wait.state, k.wait.months) == ("waiting", 12)
        assert k.wait.eligible_from is not None
        assert k.wait.reason is None
        assert k.reason.startswith("Administrative members may vote")

        me.voting_wait_waived = True
        me.voting_wait_override_reason = "Board vote of March"
        await db_session.flush()
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert r.kinds[0].eligible
        assert r.kinds[0].wait.state == "waived"
        assert "Board vote of March" not in r.model_dump_json()

    async def test_check_in_requirement_is_reported_per_kind(self, db_session):
        org = await _org(
            db_session,
            {
                "election_eligibility": _v2(
                    {"regular": {"may_vote": True}}, default_require_attendance=False
                ),
                "election_eligibility_annual": _v2(
                    {"regular": {"may_vote": True}}, default_require_attendance=True
                ),
            },
        )
        me = await _regular(db_session, org)
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert [k.requires_check_in for k in r.kinds] == [False, True, False, False]

    async def test_malformed_stored_defaults_fall_back(self, db_session):
        org = await _org(db_session, {"election_eligibility": {"rules": "nonsense"}})
        me = await _regular(db_session, org)
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert len(r.kinds) == 4
        assert r.kinds[0].eligible

    async def test_it_agrees_with_the_secretarys_card_on_the_wait(self, db_session):
        org = await _org(
            db_session,
            {
                "election_eligibility": _v2(
                    {
                        "regular": {"may_vote": True},
                        "administrative": {"may_vote": True, "wait": {"months": 12}},
                    }
                )
            },
        )
        secretary = await _member(db_session, org, "secretary")
        me = await _administrative(db_session, org)
        theirs = await get_member_voting_eligibility(
            user_id=me.id, db=db_session, current_user=secretary
        )
        mine = await get_my_election_eligibility(db=db_session, current_user=me)
        assert [
            (o.meeting_kind, o.state, o.months, o.eligible_from)
            for o in theirs.outcomes
        ] == [
            (k.meeting_kind, k.wait.state, k.wait.months, k.wait.eligible_from)
            for k in mine.kinds
        ]
        assert {o.state for o in theirs.outcomes} == {"waiting"}

    async def test_each_attendance_rule_is_tallied_once_per_kind(self, db_session):
        # The tally is several reads; judging the verdict and reporting the
        # numbers from one pass keeps a profile view from paying for it twice.
        org = await _org(db_session, ANNUAL_NEEDS_6_OF_12)
        me = await _regular(db_session, org)
        await _meetings(db_session, org, me, attended=4, of=12)
        with patch.object(
            MembershipTierService,
            "get_recent_meeting_attendance",
            autospec=True,
            side_effect=MembershipTierService.get_recent_meeting_attendance,
        ) as tally:
            r = await get_my_election_eligibility(db=db_session, current_user=me)
        # Only the annual kind has an attendance rule.
        assert tally.await_count == 1
        assert r.kinds[1].attendance[0].attended == 4

    async def test_kinds_sharing_the_regular_rules_share_one_reading(self, db_session):
        # Annual, bylaws and special use the regular defaults until given
        # their own, so most departments have four kinds and one rule set.
        org = await _org(
            db_session,
            {
                "election_eligibility": _v2(
                    {"regular": {"may_vote": True, "attendance": COUNT_6_OF_12}}
                )
            },
        )
        me = await _regular(db_session, org)
        await _meetings(db_session, org, me, attended=4, of=12)
        with patch.object(
            MembershipTierService,
            "get_recent_meeting_attendance",
            autospec=True,
            side_effect=MembershipTierService.get_recent_meeting_attendance,
        ) as tally:
            r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert tally.await_count == 1
        assert [k.eligible for k in r.kinds] == [False] * 4
        assert [k.attendance[0].attended for k in r.kinds] == [4] * 4

    @pytest.mark.parametrize(
        ("member_fields", "attended"),
        [
            ({"member_class": "operational", "member_status": "regular"}, 4),
            ({"member_class": "operational", "member_status": "regular"}, 7),
            ({"member_class": "administrative", "member_status": "regular"}, 7),
            ({"member_class": "administrative", "member_status": "regular"}, 2),
            ({"member_class": "social", "member_status": "regular"}, 12),
        ],
    )
    async def test_the_reason_is_the_ballots_own(
        self, db_session, member_fields, attended
    ):
        # The card's verdict is assembled from waits and tallies read once;
        # the ballot asks type_rules_reason. One must equal the other.
        settings = {
            "election_eligibility": _v2(
                {
                    "regular": {"may_vote": True, "attendance": COUNT_6_OF_12},
                    "administrative": {"may_vote": True, "wait": {"months": 12}},
                    "social": {"may_vote": False},
                }
            )
        }
        org = await _org(db_session, settings)
        me = await _member(db_session, org, "any", **member_fields)
        await _meetings(db_session, org, me, attended=attended, of=12)
        mine = await get_my_election_eligibility(db=db_session, current_user=me)
        tiers = configured_tiers(org.settings)
        ranks_as = MembershipTierService.ranks_as_by_tier(org)
        for kind in mine.kinds:
            rules = _defaults_for_kind(org.settings, kind.meeting_kind).rules
            ballots = await type_rules_reason(
                MembershipTierService(db_session),
                me,
                str(org.id),
                rules.model_dump(),
                ranks_as,
                row_labels(tiers),
                org_today(org),
            )
            assert kind.reason == ballots
            assert kind.eligible is (ballots is None)
