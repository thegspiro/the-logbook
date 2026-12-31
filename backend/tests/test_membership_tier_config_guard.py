"""The tier ladder is who votes, so the config endpoint has to defend it.

``organization.settings["membership_tiers"]`` decides voting eligibility,
office eligibility, the meeting-attendance threshold for voting and training
exemption, and a scheduled task advances members along it unattended. Until now
the endpoint that writes it took a raw dict, checked two fields of nine, and
stored the rest verbatim.

Two failures matter, and neither raises anything at the time:

* A malformed rung is not rejected by its readers — they are defensive
  ``.get()`` calls, so the rung silently answers "no" to whatever it is asked
  and the member is quietly out of the electorate.
* A tier id is what ``User.membership_type`` stores, and nothing cascades a
  rename or backfills a removal. Dropping a rung members stand on does not move
  them down it: ``split_membership_type`` refuses to guess a class for an id it
  does not recognise, so they leave the operational body and the ballot
  electorate at once.
"""

import uuid
from datetime import date

import pytest
from fastapi import HTTPException
from fastapi.exceptions import RequestValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.member_status import (
    MembershipTypeChangeRequest,
    change_membership_type,
    get_membership_tier_config,
    update_membership_tier_config,
)
from app.api.v1.endpoints.users import update_user_profile
from app.models.audit import AuditLog
from app.models.user import Organization, Position, User
from app.schemas.organization import MembershipTierSettings
from app.schemas.user import UserUpdate
from app.services.membership_tier_service import MembershipTierService
from app.services.onboarding import OnboardingService
from app.utils.membership import ranks_as_from_tiers
from tests.fake_request import fake_request

pytestmark = [pytest.mark.integration]


def _tier(tier_id: str, name: str, years: int = 0, order: int = 0, **benefits) -> dict:
    return {
        "id": tier_id,
        "name": name,
        "years_required": years,
        "sort_order": order,
        "benefits": benefits,
    }


def _config(*tiers: dict, auto_advance: bool = True) -> dict:
    return {"auto_advance": auto_advance, "tiers": list(tiers)}


async def _org(db_session: AsyncSession, tiers: list[dict] | None = None):
    unique = str(uuid.uuid4())[:8]
    org = Organization(
        name=f"Tier Test VFD {unique}",
        slug=f"tier-test-{unique}",
        settings=(
            {"membership_tiers": {"auto_advance": True, "tiers": tiers}}
            if tiers is not None
            else {}
        ),
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(db_session: AsyncSession, org, membership_type: str):
    unique = str(uuid.uuid4())[:8]
    user = User(
        organization_id=org.id,
        username=f"m-{unique}",
        email=f"m-{unique}@example.com",
        password_hash="x",
        first_name="Test",
        last_name="Member",
        membership_type=membership_type,
    )
    db_session.add(user)
    await db_session.flush()
    return user


def _caller(org):
    return User(organization_id=org.id, username="officer", email="o@example.com")


class TestTheConfigIsValidatedByItsOwnModel:
    async def test_a_negative_years_requirement_is_refused(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)
        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(_tier("active", "Active", years=-1)),
                db_session,
                _caller(org),
            )
        assert exc.value.status_code == 400

    async def test_an_out_of_range_attendance_threshold_is_refused(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)
        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(_tier("active", "Active", voting_min_attendance_pct=140.0)),
                db_session,
                _caller(org),
            )
        assert exc.value.status_code == 400

    async def test_a_tier_with_no_name_is_refused(self, db_session: AsyncSession):
        org = await _org(db_session)
        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config({"id": "active", "benefits": {}}),
                db_session,
                _caller(org),
            )
        assert exc.value.status_code == 400

    async def test_duplicate_tier_ids_are_refused(self, db_session: AsyncSession):
        """Two rungs with one id is a ladder whose readers disagree.

        ``get_tier_by_id`` returns the first match and ``resolve_tier`` the
        highest sort_order, so the same member is on different rungs depending
        on which asked.
        """
        org = await _org(db_session)
        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(
                    _tier("active", "Active", order=0),
                    _tier("active", "Active Member", order=1),
                ),
                db_session,
                _caller(org),
            )
        assert exc.value.status_code == 400
        assert "Duplicate tier ids" in exc.value.detail

    async def test_no_dues_takes_the_finance_permission(self, db_session: AsyncSession):
        """Excusing one member from dues does, and this excuses a whole tier."""
        org = await _org(db_session)
        excused = _config(_tier("life", "Life", dues_exempt=True))
        coordinator = await _member(db_session, org, "active")
        await db_session.refresh(coordinator, ["positions"])

        with pytest.raises(HTTPException) as refused:
            await update_membership_tier_config(excused, db_session, coordinator)
        assert refused.value.status_code == 403
        assert "membership_tiers" not in org.settings

        coordinator.positions.append(
            Position(
                organization_id=org.id,
                name="Treasurer",
                slug="treasurer-test",
                permissions=["finance.manage"],
            )
        )
        await db_session.flush()
        await update_membership_tier_config(excused, db_session, coordinator)
        event = await db_session.scalar(
            select(AuditLog).where(
                AuditLog.event_type == "membership_tier_config_updated",
                AuditLog.user_id == str(coordinator.id),
            )
        )
        assert event.event_data["dues_exempt_changes"] == {
            "life": {"from": False, "to": True}
        }

        # Without it, everything else on the ladder can still be changed.
        coordinator.positions.clear()
        await db_session.flush()
        renamed = _config(_tier("life", "Life Member", dues_exempt=True))
        await update_membership_tier_config(renamed, db_session, coordinator)
        assert org.settings["membership_tiers"]["tiers"][0]["name"] == "Life Member"

    @pytest.mark.parametrize(
        "loosened",
        [
            {"years_required": 1},
            {"requires_confirmation": False},
            {"hours_required": 10, "criteria_match": "any"},
            {"calls_required": 10, "criteria_match": "any"},
        ],
    )
    async def test_who_reaches_a_no_dues_tier_takes_it_too(
        self, db_session: AsyncSession, loosened
    ):
        """Fewer years, or no officer to confirm, excuses more members."""
        life = _tier("life", "Life", 25, 1, dues_exempt=True)
        life["requires_confirmation"] = True
        active = _tier("active", "Active", 1)
        org = await _org(db_session, [active, life])
        coordinator = await _member(db_session, org, "active")
        await db_session.refresh(coordinator, ["positions"])

        with pytest.raises(HTTPException) as refused:
            await update_membership_tier_config(
                _config(active, {**life, **loosened}), db_session, coordinator
            )
        assert refused.value.status_code == 403
        assert "Life pays no dues" in refused.value.detail
        assert org.settings["membership_tiers"]["tiers"][1] == life

        # The tiers that do pay are still the coordinator's.
        await update_membership_tier_config(
            _config({**active, "years_required": 0}, life), db_session, coordinator
        )
        assert org.settings["membership_tiers"]["tiers"][0]["years_required"] == 0

    @pytest.mark.parametrize(
        ("was_automatic", "was", "ladder"),
        [
            # Automatic advancement switched on.
            (False, ["active", "life"], ["active", "life"]),
            # No officer at the tier below, so nobody stops there first.
            (
                True,
                ["active", "senior", "life"],
                ["active", "senior:automatic", "life"],
            ),
            (True, ["active", "senior", "life"], ["active", "life"]),
            # That tier moved above.
            (True, ["active", "senior", "life"], ["active", "life", "senior"]),
            # Switched on along with a tier that was not there before.
            (False, ["active", "life"], ["member", "life"]),
        ],
    )
    async def test_advancing_by_itself_onto_a_no_dues_tier_takes_it_too(
        self, db_session: AsyncSession, was_automatic, was, ladder
    ):
        """The monthly run acts for nobody, so it would excuse the officer who
        changed the ladder as readily as anyone else."""

        def rung(name: str, order: int) -> dict:
            tier_id, _, automatic = name.partition(":")
            tier = _tier(
                tier_id, tier_id.title(), 10, order, dues_exempt=tier_id == "life"
            )
            tier["requires_confirmation"] = tier_id == "senior" and not automatic
            return tier

        stored = [rung(n, i) for i, n in enumerate(was)]
        org = await _org(db_session, stored)
        org.settings = {
            "membership_tiers": {"auto_advance": was_automatic, "tiers": stored}
        }
        coordinator = await _member(db_session, org, "active")
        await db_session.refresh(coordinator, ["positions"])
        changed = _config(*(rung(n, i) for i, n in enumerate(ladder)))

        with pytest.raises(HTTPException) as refused:
            await update_membership_tier_config(changed, db_session, coordinator)
        assert refused.value.status_code == 403
        assert "advance onto it automatically" in refused.value.detail
        assert org.settings["membership_tiers"]["tiers"] == stored

        # What moves nobody onto it is still the coordinator's: switching the
        # run off, and a ladder left as it was.
        for automatic in (was_automatic, False):
            await update_membership_tier_config(
                _config(*stored, auto_advance=automatic), db_session, coordinator
            )
            assert org.settings["membership_tiers"]["auto_advance"] is automatic

    async def test_hours_that_open_the_way_to_a_no_dues_tier_take_it_too(
        self, db_session: AsyncSession
    ):
        """An automatic tier above one whose hours change is reached sooner."""
        senior = {**_tier("senior", "Senior", 10, 1), "hours_required": 500}
        life = _tier("life", "Life", 20, 2, dues_exempt=True)
        org = await _org(db_session, [_tier("active", "Active"), senior, life])
        coordinator = await _member(db_session, org, "active")
        await db_session.refresh(coordinator, ["positions"])
        easier = _config(
            _tier("active", "Active"), {**senior, "hours_required": 5}, life
        )

        with pytest.raises(HTTPException) as refused:
            await update_membership_tier_config(easier, db_session, coordinator)
        assert refused.value.status_code == 403
        assert "advance onto it automatically" in refused.value.detail

        # A new name moves nobody.
        renamed = _config(
            _tier("active", "Active"), {**senior, "name": "Senior Member"}, life
        )
        await update_membership_tier_config(renamed, db_session, coordinator)
        assert org.settings["membership_tiers"]["tiers"][1]["name"] == "Senior Member"

    async def test_a_tier_reached_by_hours_alone_needs_no_years(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)
        by_hours = {**_tier("life", "Life", 0, 2), "hours_required": 5000}
        await update_membership_tier_config(
            _config(
                _tier("active", "Active", 1, 0),
                _tier("senior", "Senior", 10, 1),
                by_hours,
            ),
            db_session,
            _caller(org),
        )
        stored = org.settings["membership_tiers"]["tiers"][2]
        assert (stored["years_required"], stored["hours_required"]) == (0, 5000)

    async def test_adding_the_tier_members_already_hold_takes_it_too(
        self, db_session: AsyncSession
    ):
        """A status off the ladder advances nowhere until its tier is added."""
        active = _tier("active", "Active", 0)
        life = _tier("life", "Life", 10, 2, dues_exempt=True)
        org = await _org(db_session, [active, life])
        coordinator = await _member(db_session, org, "active")
        await db_session.refresh(coordinator, ["positions"])
        unused = _tier("captain", "Captain", 0, 1)
        await update_membership_tier_config(
            _config(active, unused, life), db_session, coordinator
        )

        honorary = await _member(db_session, org, "active")
        honorary.member_status = "honorary"
        await db_session.flush()
        with pytest.raises(HTTPException) as refused:
            await update_membership_tier_config(
                _config(active, _tier("honorary", "Honorary", 0, 1), life),
                db_session,
                coordinator,
            )
        assert refused.value.status_code == 403
        assert "advance onto it automatically" in refused.value.detail

    @pytest.mark.parametrize(
        ("tier_id", "name"),
        [("regular", "Regular"), ("administrative", "Administrative")],
    )
    async def test_two_tiers_stored_as_one_standing_are_refused(
        self, db_session: AsyncSession, tier_id, name
    ):
        org = await _org(db_session)
        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(
                    _tier("active", "Active", order=0),
                    _tier(tier_id, name, years=5, order=1),
                ),
                db_session,
                _caller(org),
            )
        assert exc.value.status_code == 400
        assert f"'Active' and '{name}'" in exc.value.detail
        assert "membership_tiers" not in org.settings

    async def test_a_valid_ladder_is_stored_in_full(self, db_session: AsyncSession):
        org = await _org(db_session)
        await update_membership_tier_config(
            _config(
                _tier(
                    "probationary",
                    "Probationary",
                    years=0,
                    order=0,
                    voting_eligible=False,
                ),
                _tier("active", "Active Member", years=2, order=1),
                auto_advance=False,
            ),
            db_session,
            _caller(org),
        )
        stored = org.settings["membership_tiers"]
        assert stored["auto_advance"] is False
        assert [t["id"] for t in stored["tiers"]] == ["probationary", "active"]
        assert stored["tiers"][0]["benefits"]["voting_eligible"] is False
        # Defaults are materialized rather than left absent, so a reader's
        # fallback and the stored answer cannot disagree.
        assert stored["tiers"][1]["benefits"]["can_hold_office"] is True


class TestAnOccupiedTierCannotBeRemoved:
    async def test_removing_a_tier_members_hold_is_refused(
        self, db_session: AsyncSession
    ):
        org = await _org(
            db_session, [_tier("active", "Active"), _tier("senior", "Senior", order=1)]
        )
        await _member(db_session, org, "senior")
        await _member(db_session, org, "senior")

        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(_tier("active", "Active")),
                db_session,
                _caller(org),
            )

        assert exc.value.status_code == 400
        assert "'senior' is held by 2 members" in exc.value.detail

    async def test_renaming_a_tier_id_reads_as_removing_it(
        self, db_session: AsyncSession
    ):
        """There is no cascade, so a changed id is a removal plus an addition.

        The display name is what a department wants to change anyway, and that
        is free — only the id is load-bearing.
        """
        org = await _org(db_session, [_tier("senior", "Senior")])
        await _member(db_session, org, "senior")

        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(_tier("senior_member", "Senior Member")),
                db_session,
                _caller(org),
            )

        assert exc.value.status_code == 400
        assert "'senior' is held by 1 member" in exc.value.detail

    async def test_renaming_only_the_display_name_is_allowed(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session, [_tier("senior", "Senior")])
        await _member(db_session, org, "senior")

        await update_membership_tier_config(
            _config(_tier("senior", "Life Member")),
            db_session,
            _caller(org),
        )

        assert org.settings["membership_tiers"]["tiers"][0]["name"] == "Life Member"

    async def test_removing_an_empty_tier_is_allowed(self, db_session: AsyncSession):
        """A department that does not have a rung must be able to say so."""
        org = await _org(
            db_session, [_tier("active", "Active"), _tier("senior", "Senior", order=1)]
        )
        await _member(db_session, org, "active")

        await update_membership_tier_config(
            _config(_tier("active", "Active")),
            db_session,
            _caller(org),
        )

        assert [t["id"] for t in org.settings["membership_tiers"]["tiers"]] == [
            "active"
        ]


class TestTheEditorIsToldWhoIsOnEachRung:
    async def test_the_config_reports_member_counts(self, db_session: AsyncSession):
        org = await _org(db_session, [_tier("active", "Active")])
        await _member(db_session, org, "active")
        await _member(db_session, org, "active")
        await _member(db_session, org, "administrative")
        await _member(db_session, org, "honorary")

        result = await get_membership_tier_config(db_session, _caller(org))

        # Counted by standing, keyed by the ladder's own ids: the ladder is
        # tenure and every class is on it, so an administrative member in
        # regular standing stands on the Active rung beside the two
        # operational ones (owner decision 2026-10-29).
        assert result["member_counts"]["active"] == 3
        # A standing no rung claims is still reported under its own name, so
        # the editor can see who holds it.
        assert result["member_counts"]["honorary"] == 1
        assert "administrative" not in result["member_counts"]

    async def test_a_tier_held_by_an_administrative_member_is_occupied(
        self, db_session: AsyncSession
    ):
        """The legacy column derives ``administrative`` for them, so a count
        keyed on it could not see them standing on the rung."""
        org = await _org(
            db_session, [_tier("active", "Active"), _tier("senior", "Senior", 10, 1)]
        )
        jane = await _member(db_session, org, "administrative")
        jane.member_status = "senior"
        await db_session.flush()

        result = await get_membership_tier_config(db_session, _caller(org))
        assert result["member_counts"]["senior"] == 1

        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(_tier("active", "Active")), db_session, _caller(org)
            )
        assert "'senior' is held by 1 member" in exc.value.detail

    async def test_ranks_as_is_validated_and_stored(self, db_session: AsyncSession):
        org = await _org(db_session, [_tier("active", "Active")])

        tier = _tier("senior", "Senior", 10, 1)
        tier["ranks_as"] = "regular"
        await update_membership_tier_config(
            _config(_tier("active", "Active"), tier), db_session, _caller(org)
        )
        stored = org.settings["membership_tiers"]["tiers"][1]
        assert stored["ranks_as"] == "regular"

        bad = _tier("cadet", "Cadet", 0, 2)
        bad["ranks_as"] = "operational"
        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(_tier("active", "Active"), tier, bad),
                db_session,
                _caller(org),
            )
        assert "ranks_as" in exc.value.detail

    async def test_the_shipped_senior_tier_counts_as_regular(self):
        """Owner decision 2026-12-26, reversing 2026-10-29: a senior member is
        a regular member with more years in, so the shipped rung votes with
        the regular members unless the department says otherwise."""
        ladder = MembershipTierSettings().model_dump()["tiers"]
        assert ranks_as_from_tiers(ladder) == {"senior": "regular"}

    async def test_a_reported_count_is_not_stored_back(self, db_session: AsyncSession):
        """member_counts is a report, not configuration.

        Persisting it would store a snapshot that is wrong the moment anybody
        joins, and readers would have a second, staler answer to a question the
        roster already answers.
        """
        org = await _org(db_session, [_tier("active", "Active")])
        config = await get_membership_tier_config(db_session, _caller(org))

        await update_membership_tier_config(config, db_session, _caller(org))

        assert "member_counts" not in org.settings["membership_tiers"]


class TestTheLadderAFreshDepartmentGets:
    """A department must not finish setup with no ladder at all.

    `advance_all` returns "No membership tiers configured" while
    `settings["membership_tiers"]` is absent, and every benefit reader is a
    defensive `.get()` that answers "no" — so an organization created with
    `settings = {}` had no advancement, no electorate rule, and a setup screen
    reading "No tiers configured" directly beneath its own copy about the
    arrangement we ship.
    """

    async def test_a_new_organization_is_created_with_the_shipped_ladder(
        self, db_session: AsyncSession
    ):
        service = OnboardingService(db_session)
        unique = str(uuid.uuid4())[:8]
        org = await service.create_organization(
            name=f"Ladder Test VFD {unique}",
            slug=f"ladder-test-{unique}",
            organization_type="fire_department",
            timezone="America/New_York",
        )

        stored = org.settings["membership_tiers"]
        assert [t["id"] for t in stored["tiers"]] == [
            t.id for t in MembershipTierSettings().tiers
        ]
        assert stored["auto_advance"] is True

    async def test_a_caller_supplying_its_own_ladder_keeps_it(
        self, db_session: AsyncSession
    ):
        service = OnboardingService(db_session)
        unique = str(uuid.uuid4())[:8]
        org = await service.create_organization(
            name=f"Own Ladder VFD {unique}",
            slug=f"own-ladder-{unique}",
            organization_type="fire_department",
            timezone="America/New_York",
            settings_dict={
                "membership_tiers": {"auto_advance": False, "tiers": []},
            },
        )

        assert org.settings["membership_tiers"] == {
            "auto_advance": False,
            "tiers": [],
        }


class TestAnOrderThatWouldDemote:
    """`sort_order` and `years_required` have to climb together.

    `resolve_tier` returns the qualifying rung with the greatest `sort_order`,
    while qualification is by `years_required`. Reorder Life above Senior and a
    25-year Life member qualifies for both, resolves to Senior because its
    sort_order is now the greater, and the nightly `advance_all` rewrites them
    overnight. Nothing raises; the member finds out at the next election.
    """

    async def test_a_lower_threshold_above_a_higher_one_is_refused(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)

        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(
                    _tier("life", "Life", years=20, order=0),
                    _tier("senior", "Senior", years=10, order=1),
                ),
                db_session,
                _caller(org),
            )

        assert exc.value.status_code == 400
        assert "move a long-serving member down" in exc.value.detail

    async def test_the_message_names_both_rungs_and_their_years(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)

        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(
                    _tier("life", "Life", years=20, order=0),
                    _tier("senior", "Senior", years=10, order=1),
                ),
                db_session,
                _caller(org),
            )

        assert "'Senior'" in exc.value.detail
        assert "'Life'" in exc.value.detail
        assert "10 vs 20" in exc.value.detail

    async def test_equal_thresholds_are_allowed(self, db_session: AsyncSession):
        # Two rungs a department separates by something other than tenure —
        # Active and Administrative, both at one year — is a real ladder, and
        # neither can demote the other.
        org = await _org(db_session)

        result = await update_membership_tier_config(
            _config(
                _tier("active", "Active", years=1, order=0),
                _tier("admin_member", "Administrative", years=1, order=1),
            ),
            db_session,
            _caller(org),
        )

        assert [t["id"] for t in result["tiers"]] == ["active", "admin_member"]

    async def test_the_shipped_ladder_passes(self, db_session: AsyncSession):
        # It has to, or every department is blocked from saving the defaults
        # the screen shows them.
        org = await _org(db_session)

        result = await update_membership_tier_config(
            MembershipTierSettings().model_dump(),
            db_session,
            _caller(org),
        )

        assert len(result["tiers"]) == len(MembershipTierSettings().tiers)


class TestBenefitKeysNothingReads:
    """A stored benefit no code reads looks granted and does nothing."""

    async def test_an_unknown_benefit_key_is_not_stored(self, db_session: AsyncSession):
        org = await _org(db_session)

        result = await update_membership_tier_config(
            _config(
                _tier(
                    "active",
                    "Active",
                    voting_eligible=False,
                    discount_percentage=15,
                    custom_benefits={"parking": True},
                )
            ),
            db_session,
            _caller(org),
        )

        benefits = result["tiers"][0]["benefits"]
        assert benefits["voting_eligible"] is False
        assert "discount_percentage" not in benefits
        assert "custom_benefits" not in benefits

    async def test_the_named_fields_are_still_validated(self, db_session: AsyncSession):
        org = await _org(db_session)

        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(_tier("active", "Active", voting_attendance_period_months=0)),
                db_session,
                _caller(org),
            )

        assert exc.value.status_code == 400


class TestDuplicateDetectionIsBounded:
    async def test_a_ladder_beyond_the_bound_is_refused(self, db_session: AsyncSession):
        # Reachable directly from the API, and the per-tier checks below it are
        # linear in the list, so the list itself has to be bounded.
        org = await _org(db_session)

        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(
                    *[_tier(f"t{i}", f"Tier {i}", years=i, order=i) for i in range(60)]
                ),
                db_session,
                _caller(org),
            )

        assert exc.value.status_code == 400

    async def test_duplicates_are_still_named(self, db_session: AsyncSession):
        org = await _org(db_session)

        with pytest.raises(HTTPException) as exc:
            await update_membership_tier_config(
                _config(
                    _tier("active", "Active", years=1, order=0),
                    _tier("active", "Active Again", years=1, order=1),
                ),
                db_session,
                _caller(org),
            )

        assert "active" in exc.value.detail


class TestWhatTheScreenIsShownWhenNothingWasConfigured:
    async def test_an_organization_with_no_section_is_shown_the_shipped_ladder(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)  # settings == {}

        result = await get_membership_tier_config(db_session, _caller(org))

        assert [t["id"] for t in result["tiers"]] == [
            t.id for t in MembershipTierSettings().tiers
        ]

    async def test_a_synthesized_ladder_is_reported_as_unsaved(
        self, db_session: AsyncSession
    ):
        """Proposed, not in effect.

        ``MembershipTierService._load_tiers`` reads the stored section, so a
        ladder this endpoint synthesized advances nobody and confers nothing
        until it is saved. An editor told the response was clean would show a
        department settings no reader honours — the same false report the
        fallback exists to fix, moved one step along.
        """
        org = await _org(db_session)  # settings == {}

        result = await get_membership_tier_config(db_session, _caller(org))

        assert result["is_saved"] is False

    async def test_a_stored_ladder_is_reported_as_saved(self, db_session: AsyncSession):
        org = await _org(db_session, tiers=[_tier("active", "Active")])

        result = await get_membership_tier_config(db_session, _caller(org))

        assert result["is_saved"] is True

    async def test_the_saved_flag_is_not_stored_back(self, db_session: AsyncSession):
        # It is a statement about whether the section exists; persisting it
        # would be storing an answer about the storage.
        org = await _org(db_session)

        await update_membership_tier_config(
            {**_config(_tier("active", "Active")), "is_saved": False},
            db_session,
            _caller(org),
        )

        await db_session.refresh(org)
        assert "is_saved" not in org.settings["membership_tiers"]

    async def test_a_deliberately_empty_ladder_is_left_empty(
        self, db_session: AsyncSession
    ):
        # Saving a ladder with no rungs is a decision. Resurrecting the defaults
        # over it is the same overreach as showing nothing to a department that
        # never configured one.
        org = await _org(db_session, tiers=[])

        result = await get_membership_tier_config(db_session, _caller(org))

        assert result["tiers"] == []


class TestNobodyExcusesTheirOwnDues:
    """The member record needs no finance permission, so a move onto a No dues
    tier would be a way round the rule that nobody excuses their own dues."""

    LADDER = [
        _tier("active", "Active"),
        _tier("life", "Life", order=1, dues_exempt=True),
    ]

    async def _officer(self, db_session: AsyncSession, org, standing="active"):
        officer = await _member(db_session, org, standing)
        await db_session.refresh(officer, ["positions"])
        officer.positions.append(
            Position(
                organization_id=org.id,
                name="Coordinator",
                slug=f"coordinator-{uuid.uuid4().hex[:8]}",
                permissions=["members.manage"],
            )
        )
        await db_session.flush()
        await db_session.refresh(officer, ["positions", "stored_rank_permissions"])
        return officer

    async def test_by_changing_their_own_tier(self, db_session: AsyncSession):
        org = await _org(db_session, self.LADDER)
        officer = await self._officer(db_session, org)
        to_life = MembershipTypeChangeRequest(membership_type="life", reason="Vote")

        with pytest.raises(HTTPException) as refused:
            await change_membership_type(
                uuid.UUID(officer.id), to_life, db_session, officer
            )
        assert refused.value.status_code == 400
        assert "pays no dues" in refused.value.detail
        assert officer.membership_type == "active"

        # Somebody else's move is still theirs to make.
        other = await _member(db_session, org, "active")
        await change_membership_type(uuid.UUID(other.id), to_life, db_session, officer)
        await db_session.refresh(other)
        assert other.member_status == "life"

    @pytest.mark.parametrize(
        ("exempt", "standing", "sent"),
        [("life", "active", "life"), ("active", "life", None)],
    )
    async def test_by_editing_their_own_record(
        self, db_session: AsyncSession, exempt, standing, sent
    ):
        """A cleared status is stored as Regular, so it is a move there."""
        ladder = [
            _tier("active", "Active", dues_exempt=exempt == "active"),
            _tier("life", "Life", order=1, dues_exempt=exempt == "life"),
        ]
        org = await _org(db_session, ladder)
        officer = await self._officer(db_session, org, standing)

        with pytest.raises(RequestValidationError) as refused:
            await update_user_profile(
                uuid.UUID(officer.id),
                UserUpdate(member_status=sent),
                db_session,
                officer,
                request=fake_request(),
            )
        (error,) = refused.value.errors()
        assert error["loc"] == ("body", "member_status")
        assert "pays no dues" in error["msg"]

    async def test_by_running_the_advancement(self, db_session: AsyncSession):
        org = await _org(db_session, self.LADDER)
        officer = await self._officer(db_session, org)
        other = await _member(db_session, org, "active")
        officer.hire_date = other.hire_date = date(2000, 1, 1)
        await db_session.flush()

        await MembershipTierService(db_session).advance_all(org.id, officer.id)

        await db_session.refresh(officer)
        await db_session.refresh(other)
        assert (officer.member_status, other.member_status) == ("regular", "life")
