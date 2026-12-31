"""Tiers an officer confirms (owner decision 2026-12-26, "Choose per tier").

The monthly run stops below a tier marked ``requires_confirmation``, the member
appears on a waiting list, and an officer confirms them with the date it was
granted or sets them aside with "Not now".
"""

import json
from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import MagicMock
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, text

from app.api.dependencies import user_has_permission
from app.api.v1.endpoints import member_status as endpoints
from app.api.v1.endpoints.users import get_member_audit_history
from app.models.audit import AuditLog
from app.models.training import Shift, ShiftAttendance
from app.models.user import (
    MemberServicePeriod,
    MembershipTierDeferral,
    Organization,
    Position,
    User,
    UserStatus,
)
from app.schemas.membership_tier import TierConfirmRequest, TierDeferRequest
from app.schemas.organization import MembershipTier, MembershipTierSettings
from app.services.admin_hub_service import AdminHubService
from app.services.hours_board_service import HoursBoardService
from app.services.membership_tier_service import MembershipTierService, reaches_tier
from app.services.service_totals import ServiceTotals, clear_totals_cache


def _tier(tier_id: str, years: int, order: int, confirm: bool = False) -> dict:
    return {
        "id": tier_id,
        "name": tier_id.title(),
        "years_required": years,
        "sort_order": order,
        "requires_confirmation": confirm,
    }


ACTIVE = _tier("active", 0, 1)
SENIOR = _tier("senior", 10, 2)
LIFE = _tier("life", 20, 3, confirm=True)
LADDER = [ACTIVE, SENIOR, LIFE]


@pytest.mark.unit
class TestNextRungs:
    def _ids(self, tiers: list[dict], current: dict, years: int) -> tuple:
        return tuple(
            rung and rung["id"]
            for rung in MembershipTierService(MagicMock()).next_rungs(
                tiers, current, years
            )
        )

    def test_an_automatic_rung_is_climbed_and_a_confirmed_one_waits(self):
        assert self._ids(LADDER, ACTIVE, 25) == ("senior", "life")

    def test_a_member_short_of_the_years_does_not_wait(self):
        assert self._ids(LADDER, ACTIVE, 19) == ("senior", None)

    def test_nobody_is_carried_past_a_rung_that_needs_confirming(self):
        honor = _tier("fifty_year", 50, 4)
        assert self._ids([*LADDER, honor], SENIOR, 55) == (None, "life")

    def test_an_unreached_rung_to_confirm_holds_a_member_below_it(self):
        """Life asks for hours nobody has read here; the rung above does not."""
        life = {**LIFE, "hours_required": 5000}
        automatic = _tier("fifty_year", 25, 4)
        assert self._ids([ACTIVE, life, automatic], ACTIVE, 30) == (None, None)
        assert self._ids([*LADDER[:2], life, automatic], ACTIVE, 30) == (
            "senior",
            None,
        )
        # An officer can still place them on a higher one.
        confirmed = {**automatic, "requires_confirmation": True}
        assert self._ids([ACTIVE, life, confirmed], ACTIVE, 30) == (
            None,
            "fifty_year",
        )

    def test_a_member_already_there_waits_for_nothing(self):
        assert self._ids(LADDER, LIFE, 30) == (None, None)

    @pytest.mark.parametrize("twin", ["regular", "administrative"])
    def test_nobody_waits_for_a_rung_stored_as_the_one_they_hold(self, twin):
        rung = _tier(twin, 5, 2, confirm=True)
        assert self._ids([ACTIVE, rung], ACTIVE, 25) == (None, None)

    def test_a_ladder_with_no_confirmed_rung_climbs_to_the_top(self):
        life = {k: v for k, v in LIFE.items() if k != "requires_confirmation"}
        assert self._ids([ACTIVE, SENIOR, life], ACTIVE, 25) == ("life", None)


@pytest.mark.unit
class TestWhatATierAsksFor:
    """Hours and calls beside the years (owner decision 2026-12-27)."""

    @pytest.mark.parametrize(
        ("match", "years", "hours", "calls", "reached"),
        [
            ("all", 10, 500, 100, True),
            ("all", 10, 499.75, 100, False),
            ("all", 10, 500, 99, False),
            ("all", 9, 900, 900, False),
            ("any", 10, 0, 0, True),
            ("any", 0, 500, 0, True),
            ("any", 0, 0, 100, True),
            ("any", 9, 499.75, 99, False),
        ],
    )
    def test_all_or_any_of_them(self, match, years, hours, calls, reached):
        tier = {
            **SENIOR,
            "hours_required": 500,
            "calls_required": 100,
            "criteria_match": match,
        }
        totals = ServiceTotals(hours=hours, calls=calls)
        assert reaches_tier(tier, years, totals) is reached

    def test_no_years_asked_is_not_a_way_in(self):
        """Any of "0 years or 500 hours" would otherwise admit everybody."""
        tier = {
            **SENIOR,
            "years_required": 0,
            "hours_required": 500,
            "criteria_match": "any",
        }
        assert reaches_tier(tier, 30, ServiceTotals(499, 0)) is False
        assert reaches_tier(tier, 0, ServiceTotals(500, 0)) is True

    @pytest.mark.parametrize("field", ["hours_required", "calls_required"])
    def test_zero_is_refused_rather_than_read_as_not_asked(self, field):
        with pytest.raises(ValidationError):
            MembershipTier(id="senior", name="Senior", **{field: 0})


@pytest.mark.unit
class TestTheSetting:
    def test_senior_and_life_ship_needing_confirmation(self):
        tiers = MembershipTierSettings().tiers
        assert [t.id for t in tiers if t.requires_confirmation] == ["senior", "life"]

    def test_a_blank_note_is_no_note(self):
        body = TierConfirmRequest(
            tier_id="life", granted_on=date(2026, 1, 1), note="  "
        )
        assert body.note is None

    def test_a_note_longer_than_the_column_is_refused(self):
        with pytest.raises(ValidationError):
            TierDeferRequest(tier_id="life", note="x" * 501)


@pytest.fixture(autouse=True)
def _fresh_totals():
    """Totals kept by one test must not answer the next."""
    clear_totals_cache()
    yield
    clear_totals_cache()


def _years_ago(years: int) -> date:
    # The 1st to the 28th exist in every month, so no leap-day special case.
    # The department's day, which is still yesterday's for part of the UTC one.
    today = datetime.now(ZoneInfo("America/New_York")).date()
    return today.replace(year=today.year - years, day=min(today.day, 28))


async def _seed(db, *, auto_advance: bool = True, tiers: Any = None) -> tuple:
    org = Organization(
        id=str(uuid4()),
        name="Tier Dept",
        slug=f"tier-{uuid4().hex[:8]}",
        timezone="America/New_York",
        settings={
            "membership_tiers": {
                "auto_advance": auto_advance,
                "tiers": tiers or LADDER,
            }
        },
    )
    db.add(org)
    await db.flush()
    officer = await _member(db, org, "active", 2)
    await db.refresh(officer, ["positions"])
    return org, officer


async def _member(db, org, standing: str, years: int, **extra: Any) -> User:
    handle = uuid4().hex[:8]
    user = User(
        id=str(uuid4()),
        organization_id=org.id,
        username=f"u{handle}",
        email=f"{handle}@example.test",
        password_hash="x",
        first_name="Pat",
        last_name=handle,
        membership_type=standing,
        status=UserStatus.ACTIVE,
        hire_date=_years_ago(years),
        **extra,
    )
    db.add(user)
    await db.flush()
    return user


async def _grant(db, user, permission: str) -> None:
    position = Position(
        organization_id=user.organization_id,
        name="Test Office",
        slug=f"office-{uuid4().hex[:8]}",
        permissions=[permission],
    )
    user.positions.append(position)
    await db.flush()


async def _waiting(db, officer) -> dict[str, Any]:
    body = await endpoints.list_tier_advancements(db=db, current_user=officer)
    return {m.user_id: m for m in body.members}


def _confirm(member, granted_on: date, tier_id: str = "life", note: Any = None) -> dict:
    return {
        "user_id": UUID(member.id),
        "request": TierConfirmRequest(
            tier_id=tier_id, granted_on=granted_on, note=note
        ),
    }


async def _events(db, member, event_type: str) -> list[dict]:
    rows = await db.execute(select(AuditLog).where(AuditLog.event_type == event_type))
    return [
        r.event_data
        for r in rows.scalars().all()
        if r.event_data.get("target_user_id") == member.id
    ]


@pytest.mark.integration
class TestTheWaitingList:
    async def test_the_monthly_run_stops_below_life(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)

        await MembershipTierService(db_session).advance_all(org.id, officer.id)

        assert member.member_status == "senior"
        listed = (await _waiting(db_session, officer))[member.id]
        assert (listed.current_tier, listed.tier_id) == ("Senior", "life")
        assert listed.credited_years == 25

    async def test_a_scheduled_promotion_shows_in_the_members_history(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 12)

        await MembershipTierService(db_session).advance_all(org.id, "system")

        history = await get_member_audit_history(
            user_id=UUID(member.id),
            page=1,
            page_size=50,
            event_type="membership_change",
            db=db_session,
            current_user=officer,
        )
        assert [e.event_type for e in history] == ["membership_tier_auto_advanced"]

    async def test_the_list_works_with_automatic_advancement_off(self, db_session):
        org, officer = await _seed(db_session, auto_advance=False)
        member = await _member(db_session, org, "active", 25)
        assert set(await _waiting(db_session, officer)) == {member.id}

    async def test_former_members_and_other_departments_are_left_out(self, db_session):
        org, officer = await _seed(db_session)
        gone = await _member(db_session, org, "active", 25)
        gone.status = UserStatus.DECEASED
        other_org, _ = await _seed(db_session)
        await _member(db_session, other_org, "active", 25)
        await db_session.flush()
        assert await _waiting(db_session, officer) == {}

    async def test_a_ladder_with_nothing_to_confirm_says_so(self, db_session):
        org, officer = await _seed(db_session, tiers=[ACTIVE, SENIOR])
        body = await endpoints.list_tier_advancements(
            db=db_session, current_user=officer
        )
        assert (body.has_confirmed_tier, body.members) == (False, [])

    async def test_the_members_page_asks_for_the_ones_not_set_aside(self, db_session):
        org, officer = await _seed(db_session)
        await _member(db_session, org, "active", 25)
        aside = await _member(db_session, org, "active", 30)
        await endpoints.defer_tier_advancement(
            user_id=UUID(aside.id),
            request=TierDeferRequest(tier_id="life"),
            db=db_session,
            current_user=officer,
        )
        items = {
            i.key: i
            for i in (
                await AdminHubService(db_session).get_summary("members", officer)
            ).attention
        }
        assert items["tier_confirmations"].count == 1
        assert items["tier_confirmations"].href == "/members/admin/advancements"


@pytest.mark.integration
class TestConfirming:
    async def test_the_granted_date_is_when_they_became_life(self, db_session):
        org, officer = await _seed(db_session)
        await _grant(db_session, officer, "elections.manage")
        member = await _member(db_session, org, "active", 25)
        voted = _years_ago(1)

        await endpoints.confirm_tier_advancement(
            **_confirm(member, voted, note="Voted at the annual meeting"),
            db=db_session,
            current_user=officer,
        )

        await db_session.refresh(member)
        assert (member.member_status, member.member_class) == ("life", "operational")
        since = member.member_status_since.replace(tzinfo=timezone.utc)
        # Midnight in New York, four or five hours into the UTC day.
        assert since.date() == voted
        assert since.hour in (4, 5)
        # The class did not change, so neither does the date it was taken on.
        assert member.member_class_since.date() != voted
        (event,) = await _events(db_session, member, "membership_tier_confirmed")
        assert event["note"] == "Voted at the annual meeting"
        assert event["granted_on"] == voted.isoformat()
        assert await _waiting(db_session, officer) == {}

    async def test_an_officer_whose_own_move_takes_their_rank_keeps_the_date(
        self, db_session
    ):
        """The administrative class holds no rank, and the rank was what let
        them set when the wait began."""
        desk = _tier("administrative", 20, 3, confirm=True)
        org, _ = await _seed(db_session, tiers=[SENIOR, desk])
        chief = await _member(db_session, org, "senior", 25, rank="fire_chief")
        await db_session.refresh(chief, ["positions", "stored_rank_permissions"])
        assert user_has_permission(chief, "elections.manage")
        keeper = await _member(db_session, org, "active", 5)
        await db_session.refresh(keeper, ["positions"])
        await _grant(db_session, keeper, "*")
        granted = _years_ago(1)

        await endpoints.confirm_tier_advancement(
            **_confirm(chief, granted, "administrative"),
            db=db_session,
            current_user=chief,
        )

        await db_session.refresh(chief)
        assert (chief.member_class, chief.rank) == ("administrative", None)
        since = chief.member_class_since.replace(tzinfo=timezone.utc)
        assert since.date() == granted

    async def test_an_officer_cannot_confirm_themselves_onto_no_dues(self, db_session):
        life = {**LIFE, "benefits": {"dues_exempt": True}}
        org, _ = await _seed(db_session, tiers=[ACTIVE, life])
        officer = await _member(db_session, org, "active", 25)
        await db_session.refresh(officer, ["positions", "stored_rank_permissions"])

        with pytest.raises(HTTPException) as refused:
            await endpoints.confirm_tier_advancement(
                **_confirm(officer, _years_ago(0)),
                db=db_session,
                current_user=officer,
            )
        assert "pays no dues" in refused.value.detail

    async def test_a_past_date_does_not_shorten_a_voting_wait_by_itself(
        self, db_session
    ):
        """Moving the start of a voting wait takes elections.manage elsewhere."""
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        voted = _years_ago(1)

        await endpoints.confirm_tier_advancement(
            **_confirm(member, voted), db=db_session, current_user=officer
        )

        await db_session.refresh(member)
        assert member.member_status == "life"
        since = member.member_status_since.replace(tzinfo=timezone.utc)
        assert datetime.now(timezone.utc) - since < timedelta(minutes=5)
        (event,) = await _events(db_session, member, "membership_tier_confirmed")
        assert event["granted_on"] == voted.isoformat()
        assert event["voting_wait_from_grant"] is False

    async def test_a_non_riding_member_keeps_their_class(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "administrative", 25)
        await endpoints.confirm_tier_advancement(
            **_confirm(member, _years_ago(0)), db=db_session, current_user=officer
        )
        await db_session.refresh(member)
        assert (member.member_status, member.member_class) == ("life", "administrative")

    @pytest.mark.parametrize(
        ("granted_on", "problem"),
        [
            (lambda: datetime.now(timezone.utc).date() + timedelta(days=2), "future"),
            (lambda: _years_ago(26), "hire date"),
        ],
    )
    async def test_an_impossible_date_is_refused(self, db_session, granted_on, problem):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        with pytest.raises(HTTPException) as refused:
            await endpoints.confirm_tier_advancement(
                **_confirm(member, granted_on()), db=db_session, current_user=officer
            )
        assert refused.value.status_code == 400
        assert problem in refused.value.detail
        assert member.member_status == "regular"

    async def test_a_member_not_waiting_for_the_tier_is_refused(self, db_session):
        org, officer = await _seed(db_session)
        junior = await _member(db_session, org, "active", 12)
        for tier_id in ("life", "senior"):
            with pytest.raises(HTTPException) as refused:
                await endpoints.confirm_tier_advancement(
                    **_confirm(junior, _years_ago(0), tier_id),
                    db=db_session,
                    current_user=officer,
                )
            assert refused.value.status_code == 400

    async def test_confirming_twice_grants_once(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        call = _confirm(member, _years_ago(0))
        await endpoints.confirm_tier_advancement(
            **call, db=db_session, current_user=officer
        )
        with pytest.raises(HTTPException) as refused:
            await endpoints.confirm_tier_advancement(
                **call, db=db_session, current_user=officer
            )
        assert refused.value.status_code == 400
        assert len(await _events(db_session, member, "membership_tier_confirmed")) == 1

    async def test_another_departments_member_is_not_found(self, db_session):
        _, officer = await _seed(db_session)
        other_org, _ = await _seed(db_session)
        stranger = await _member(db_session, other_org, "active", 25)
        with pytest.raises(HTTPException) as refused:
            await endpoints.confirm_tier_advancement(
                **_confirm(stranger, _years_ago(0)),
                db=db_session,
                current_user=officer,
            )
        assert refused.value.status_code == 404
        assert stranger.member_status == "regular"


@pytest.mark.integration
class TestNotNow:
    async def _defer(self, db, officer, member, note: Any = None) -> None:
        await endpoints.defer_tier_advancement(
            user_id=UUID(member.id),
            request=TierDeferRequest(tier_id="life", note=note),
            db=db,
            current_user=officer,
        )

    async def _rows(self, db, member) -> list[MembershipTierDeferral]:
        rows = await db.execute(
            select(MembershipTierDeferral).where(
                MembershipTierDeferral.user_id == member.id
            )
        )
        return list(rows.scalars().all())

    async def test_said_twice_it_keeps_one_row_and_the_latest_note(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        await self._defer(db_session, officer, member, "Asked to wait")
        await self._defer(db_session, officer, member, "Waiting on the vote")

        assert len(await self._rows(db_session, member)) == 1
        listed = (await _waiting(db_session, officer))[member.id]
        assert listed.deferral.note == "Waiting on the vote"
        assert listed.deferral.by_name == officer.display_name

    async def test_the_reason_is_ciphertext_in_the_table(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        await self._defer(db_session, officer, member, "Away for surgery")
        stored = (
            await db_session.execute(
                text("SELECT note FROM membership_tier_deferrals WHERE user_id = :u"),
                {"u": str(member.id)},
            )
        ).scalar_one()
        assert "surgery" not in stored
        (row,) = await self._rows(db_session, member)
        await db_session.refresh(row)
        assert row.note == "Away for surgery"

    async def test_the_reason_stays_out_of_the_audit_log(self, db_session):
        """People who read the audit log need not be able to manage members."""
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        await self._defer(db_session, officer, member, "Illness in the family")

        (event,) = await _events(db_session, member, "membership_tier_deferred")
        assert "Illness" not in json.dumps(event)

    async def test_the_time_is_sent_as_utc(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        await self._defer(db_session, officer, member)
        db_session.expire_all()
        await db_session.refresh(officer)

        listed = (await _waiting(db_session, officer))[member.id]
        sent = json.loads(listed.model_dump_json())["deferral"]["deferred_at"]
        assert sent.endswith("Z")

    async def test_put_back_they_wait_again(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        await self._defer(db_session, officer, member)
        # Twice, because a double click must not fail.
        for _ in range(2):
            await endpoints.resume_tier_advancement(
                user_id=UUID(member.id),
                tier_id="life",
                db=db_session,
                current_user=officer,
            )
        assert (await _waiting(db_session, officer))[member.id].deferral is None
        assert (
            len(await _events(db_session, member, "membership_tier_deferral_ended"))
            == 1
        )

    async def test_confirming_someone_set_aside_clears_the_row(self, db_session):
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        await self._defer(db_session, officer, member)
        await endpoints.confirm_tier_advancement(
            **_confirm(member, _years_ago(0)), db=db_session, current_user=officer
        )
        assert await self._rows(db_session, member) == []


async def _worked(db, org, member, day: date, hours: int, calls: int) -> None:
    start = datetime(day.year, day.month, day.day, 8, 0, tzinfo=timezone.utc)
    end = start + timedelta(hours=hours)
    shift = Shift(
        id=str(uuid4()),
        organization_id=org.id,
        shift_date=day,
        start_time=start,
        end_time=end,
        is_finalized=True,
    )
    db.add(shift)
    db.add(
        ShiftAttendance(
            id=str(uuid4()),
            shift_id=shift.id,
            user_id=member.id,
            checked_in_at=start,
            checked_out_at=end,
            duration_minutes=hours * 60,
            call_count=calls,
        )
    )
    await db.flush()


@pytest.mark.integration
class TestHoursAndCalls:
    LADDER = [
        ACTIVE,
        {
            **SENIOR,
            "hours_required": 20,
            "calls_required": 5,
            "criteria_match": "any",
            "requires_confirmation": True,
        },
    ]

    async def test_enough_hours_puts_a_newer_member_on_the_list(self, db_session):
        org, officer = await _seed(db_session, tiers=self.LADDER)
        member = await _member(db_session, org, "active", 3)
        await _worked(db_session, org, member, _years_ago(2), 12, 1)
        assert await _waiting(db_session, officer) == {}

        clear_totals_cache()
        await _worked(db_session, org, member, _years_ago(1), 8, 0)

        listed = (await _waiting(db_session, officer))[member.id]
        assert (listed.credited_years, listed.credited_hours) == (3, 20.0)
        assert (listed.hours_required, listed.calls_required) == (20, 5)
        assert (listed.credited_calls, listed.criteria_match) == (1, "any")

        await endpoints.confirm_tier_advancement(
            **_confirm(member, _years_ago(0), tier_id="senior"),
            db=db_session,
            current_user=officer,
        )
        await db_session.refresh(member)
        assert member.member_status == "senior"

    async def test_the_monthly_run_counts_them_too(self, db_session):
        automatic = [
            {**t, "requires_confirmation": False, "criteria_match": "all"}
            for t in self.LADDER
        ]
        org, officer = await _seed(db_session, tiers=automatic)
        busy = await _member(db_session, org, "active", 12)
        await _worked(db_session, org, busy, _years_ago(1), 24, 5)
        # The years alone are not enough when the tier asks for all three.
        quiet = await _member(db_session, org, "active", 12)

        await MembershipTierService(db_session).advance_all(org.id, officer.id)

        assert busy.member_status == "senior"
        assert quiet.member_status != "senior"

    async def test_service_that_does_not_count_brings_no_hours(self, db_session):
        """A member brought back from zero starts their hours there as well."""
        org, officer = await _seed(db_session, tiers=self.LADDER)
        member = await _member(db_session, org, "active", 9)
        await _worked(db_session, org, member, _years_ago(8), 40, 9)
        for start, end, counts in (
            (_years_ago(9), _years_ago(7), False),
            (_years_ago(2), None, True),
        ):
            db_session.add(
                MemberServicePeriod(
                    organization_id=org.id,
                    user_id=member.id,
                    start_date=start,
                    end_date=end,
                    counts_toward_service=counts,
                )
            )
        await db_session.flush()
        assert await _waiting(db_session, officer) == {}

    async def test_time_between_and_after_counted_service_brings_no_hours(
        self, db_session
    ):
        """Work on a day outside every counted stint, or in one that does not
        count, is left out even when counted service came before it."""
        org, officer = await _seed(db_session, tiers=self.LADDER)
        member = await _member(db_session, org, "active", 9)
        for start, end, counts in (
            (_years_ago(9), _years_ago(7), True),
            (_years_ago(5), _years_ago(4), False),
            (_years_ago(2), None, True),
        ):
            db_session.add(
                MemberServicePeriod(
                    organization_id=org.id,
                    user_id=member.id,
                    start_date=start,
                    end_date=end,
                    counts_toward_service=counts,
                )
            )
        await db_session.flush()
        await _worked(db_session, org, member, _years_ago(8), 12, 1)
        await _worked(db_session, org, member, _years_ago(6), 40, 9)
        await _worked(
            db_session, org, member, _years_ago(4) - timedelta(days=30), 40, 9
        )
        assert await _waiting(db_session, officer) == {}

        clear_totals_cache()
        await _worked(db_session, org, member, _years_ago(1), 8, 1)
        listed = (await _waiting(db_session, officer))[member.id]
        assert (listed.credited_hours, listed.credited_calls) == (20.0, 2)

    async def test_a_member_whose_service_never_counted_has_none(self, db_session):
        org, officer = await _seed(db_session, tiers=self.LADDER)
        member = await _member(db_session, org, "active", 9)
        db_session.add(
            MemberServicePeriod(
                organization_id=org.id,
                user_id=member.id,
                start_date=_years_ago(9),
                counts_toward_service=False,
            )
        )
        await db_session.flush()
        await _worked(db_session, org, member, _years_ago(1), 40, 9)
        assert await _waiting(db_session, officer) == {}

    async def test_a_ladder_that_asks_for_years_alone_reads_no_totals(
        self, db_session, monkeypatch
    ):
        async def refuse(*_args, **_kwargs):
            raise AssertionError("hours were read for a ladder that never asks")

        monkeypatch.setattr(HoursBoardService, "totals_between", refuse)
        org, officer = await _seed(db_session)
        member = await _member(db_session, org, "active", 25)
        listed = (await _waiting(db_session, officer))[member.id]
        assert (listed.credited_hours, listed.credited_calls) == (None, None)
