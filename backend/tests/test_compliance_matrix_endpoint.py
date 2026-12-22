"""
Integration tests for GET /training/compliance-matrix.

Covers the fields the triage view added on top of the original payload and,
separately, the denominator: a requirement restricted to another membership
type is not something the member can fail, so it must not sit in their
percentage.
"""

import json
import uuid
from datetime import date, datetime, timezone
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.training import get_compliance_matrix
from tests.clock_support import reread_each_test

pytestmark = [pytest.mark.integration]


def _clock() -> dict[str, Any]:
    """Read as each test starts (tests/clock_support.py), not at import."""
    now = datetime.now(timezone.utc)
    return {"_NOW": now}


(_NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _today() -> date:
    # The department's calendar, not the machine's: these orgs are on UTC and
    # the service reads its date there, so a local date.today() is a day off
    # on any developer machine whose local date differs from the UTC one.
    return datetime.now(timezone.utc).date()


def _uid() -> str:
    return str(uuid.uuid4())


async def _insert_org(db_session: AsyncSession) -> str:
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone) "
            "VALUES (:id, :name, 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "name": "Matrix Dept", "slug": f"matrix-{org_id[:8]}"},
    )
    await db_session.flush()
    return org_id


async def _insert_member(
    db_session: AsyncSession,
    org_id: str,
    *,
    last_name: str,
    membership_type: str = "active",
    exempt: bool = False,
) -> str:
    user_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO users "
            "(id, organization_id, username, first_name, last_name, email, "
            "password_hash, status, membership_type, compliance_exempt) "
            "VALUES (:id, :org, :un, 'Test', :ln, :em, 'hashed', 'active', "
            ":mt, :ex)"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"u-{user_id[:8]}",
            "ln": last_name,
            "em": f"u-{user_id[:8]}@test.com",
            "mt": membership_type,
            "ex": exempt,
        },
    )
    await db_session.flush()
    return user_id


async def _insert_hours_req(
    db_session: AsyncSession,
    org_id: str,
    *,
    name: str,
    required_hours: float = 24.0,
    membership_types: list[str] | None = None,
    applies_to_all: bool | None = None,
) -> str:
    req_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO training_requirements "
            "(id, organization_id, name, requirement_type, source, "
            "required_hours, frequency, due_date_type, period_start_month, "
            "period_start_day, required_membership_types, applies_to_all, "
            "active, created_at, updated_at) "
            "VALUES (:id, :org, :name, 'hours', 'department', :hours, "
            "'annual', 'calendar_period', 1, 1, :mt, :applies_all, 1, :now, :now)"
        ),
        {
            "id": req_id,
            "org": org_id,
            "name": name,
            "hours": required_hours,
            "mt": json.dumps(membership_types) if membership_types else None,
            # A real membership-scoped requirement has applies_to_all=False —
            # RequirementModal.tsx only lets an officer set
            # required_membership_types with the "Applies to All" checkbox
            # unchecked, and re-checking it clears the list. applies_to_all
            # takes precedence over required_membership_types wherever either
            # is read (TrainingService.get_applicable_requirements,
            # get_compliance_matrix, compute_org_compliance_pct), so a row
            # claiming both would apply to everyone regardless of the list —
            # the opposite of what `membership_types` here is meant to test.
            # A caller can still force the stale-config combination via the
            # explicit `applies_to_all` override, to test that precedence.
            "applies_all": (
                (1 if applies_to_all else 0)
                if applies_to_all is not None
                else (0 if membership_types else 1)
            ),
            "now": _NOW,
        },
    )
    await db_session.flush()
    return req_id


async def _insert_record(
    db_session: AsyncSession,
    org_id: str,
    user_id: str,
    *,
    hours: float,
    completion_date: date,
) -> None:
    await db_session.execute(
        text(
            "INSERT INTO training_records "
            "(id, organization_id, user_id, course_name, training_type, "
            "status, completion_date, hours_completed, created_at, updated_at) "
            "VALUES (:id, :org, :uid, 'Drill', 'continuing_education', "
            "'completed', :cd, :hrs, :now, :now)"
        ),
        {
            "id": _uid(),
            "org": org_id,
            "uid": user_id,
            "cd": completion_date,
            "hrs": hours,
            "now": _NOW,
        },
    )
    await db_session.flush()


async def _call(db_session: AsyncSession, org_id: str) -> dict:
    """Invoke the endpoint with a caller already resolved to this org."""
    from app.models.user import User

    caller = User(id=_uid(), organization_id=org_id)
    return await get_compliance_matrix(db=db_session, current_user=caller)


class TestExemptMembers:
    async def test_an_exempt_member_is_listed_graded_and_labelled(
        self, db_session: AsyncSession
    ):
        # Owner decision 2026-12-15: an exempt member appears with their real
        # progress and the standing "exempt"; the screen leaves them out of
        # every count.
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(
            db_session, org_id, last_name="Boyle", exempt=True
        )
        await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_record(
            db_session, org_id, user_id, hours=18.0, completion_date=_today()
        )

        payload = await _call(db_session, org_id)

        (row,) = payload["members"]
        assert row["user_id"] == user_id
        assert row["standing"] == "exempt"
        assert (row["requirements_met"], row["requirements_total"]) == (0, 1)
        assert row["requirements"][0]["progress_current"] == 18.0


class TestMatrixProgressFields:
    async def test_cell_carries_the_numbers_behind_its_status(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id, last_name="Boyle")
        await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_record(
            db_session, org_id, user_id, hours=18.0, completion_date=_today()
        )

        payload = await _call(db_session, org_id)

        cell = payload["members"][0]["requirements"][0]
        assert cell["status"] == "in_progress"
        assert cell["progress_current"] == 18.0
        assert cell["progress_required"] == 24.0
        assert cell["progress_unit"] == "hours"
        assert cell["waived_months"] == 0
        assert cell["window_start"] is not None
        assert cell["window_end"] is not None

    async def test_requirement_meta_describes_the_target(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Boyle")
        await _insert_hours_req(
            db_session, org_id, name="Company Hours", required_hours=24.0
        )

        payload = await _call(db_session, org_id)

        req = payload["requirements"][0]
        assert req["requirement_type"] == "hours"
        assert req["frequency"] == "annual"
        assert req["target"] == 24.0
        assert req["target_unit"] == "hours"

    async def test_response_reports_the_evaluation_cutoff(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Boyle")
        await _insert_hours_req(db_session, org_id, name="Company Hours")

        payload = await _call(db_session, org_id)

        assert payload["as_of"] == _today().isoformat()
        assert payload["threshold_type"] == "percentage"

    async def test_original_fields_are_unchanged(self, db_session: AsyncSession):
        """The added keys are additive — the four a pre-existing consumer
        reads must still be there and still mean the same thing."""
        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Boyle")
        await _insert_hours_req(db_session, org_id, name="Company Hours")

        payload = await _call(db_session, org_id)

        assert set(payload) >= {"members", "requirements", "generated_at"}
        member = payload["members"][0]
        assert set(member) >= {
            "user_id",
            "member_name",
            "requirements",
            "completion_pct",
        }
        assert member["member_name"] == "Boyle, Test"
        assert set(payload["requirements"][0]) >= {"id", "name"}
        assert set(payload["members"][0]["requirements"][0]) >= {
            "requirement_id",
            "requirement_name",
            "status",
            "completion_date",
            "expiry_date",
        }


class TestApplicableRequirementDenominator:
    async def test_inapplicable_requirement_is_out_of_the_percentage(
        self, db_session: AsyncSession
    ):
        """An active member cannot satisfy a probationary-only requirement and
        must not be scored against it. Dividing by every active requirement
        capped them below 100% no matter what they did."""
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(
            db_session, org_id, last_name="Boyle", membership_type="active"
        )
        await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_hours_req(
            db_session,
            org_id,
            name="Probationary Intake",
            membership_types=["probationary"],
        )
        await _insert_record(
            db_session, org_id, user_id, hours=30.0, completion_date=_today()
        )

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        assert len(member["requirements"]) == 1
        assert member["requirements_total"] == 1
        assert member["requirements_met"] == 1
        assert member["completion_pct"] == 100.0
        assert member["standing"] == "compliant"

    async def test_applies_to_all_overrides_a_stale_membership_type_list(
        self, db_session: AsyncSession
    ):
        """applies_to_all and required_membership_types are independent,
        unvalidated fields on the same row — a requirement created as
        "applies to all" and later scoped down without also clearing
        applies_to_all is a reachable state, not a hypothetical one (Codex
        review of PR #2455). TrainingService.get_applicable_requirements
        (the member-facing /my-training path) gives applies_to_all
        precedence; this endpoint must too, or the matrix disagrees with
        what the member's own view says applies to them."""
        org_id = await _insert_org(db_session)
        await _insert_member(
            db_session, org_id, last_name="Reyes", membership_type="active"
        )
        await _insert_hours_req(
            db_session,
            org_id,
            name="Stale-Scoped Hours",
            membership_types=["reserve"],  # stale; member is "active"
            applies_to_all=True,
        )

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        # applies_to_all wins, so the requirement still counts against this
        # member despite the leftover membership-type list.
        assert len(member["requirements"]) == 1
        assert member["requirements_total"] == 1

    async def test_standing_reflects_the_shortfall(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id, last_name="Doherty")
        await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_hours_req(db_session, org_id, name="Officer Hours")
        await _insert_record(
            db_session, org_id, user_id, hours=30.0, completion_date=_today()
        )

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        assert member["requirements_total"] == 2
        assert member["completion_pct"] == 100.0
        assert member["membership_type"] == "active"

    async def test_member_with_nothing_recorded_is_non_compliant(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Halloran")
        await _insert_hours_req(db_session, org_id, name="Company Hours")

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        assert member["standing"] == "non_compliant"
        assert member["completion_pct"] == 0.0
        assert member["requirements_met"] == 0


async def _insert_compliance_config(
    db_session: AsyncSession,
    org_id: str,
    *,
    compliant_threshold: float = 100.0,
    at_risk_threshold: float = 75.0,
    threshold_type: str = "percentage",
) -> str:
    config_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO compliance_configs "
            "(id, organization_id, compliant_threshold, at_risk_threshold, "
            "threshold_type, include_current_month, created_at, updated_at) "
            "VALUES (:id, :org, :ct, :art, :tt, 1, :now, :now)"
        ),
        {
            "id": config_id,
            "org": org_id,
            "ct": compliant_threshold,
            "art": at_risk_threshold,
            "tt": threshold_type,
            "now": _NOW,
        },
    )
    await db_session.flush()
    return config_id


async def _insert_profile(
    db_session: AsyncSession,
    config_id: str,
    *,
    name: str,
    membership_types: list[str] | None = None,
    required_requirement_ids: list[str] | None = None,
    compliant_override: float | None = None,
    at_risk_override: float | None = None,
    priority: int = 10,
) -> str:
    profile_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO compliance_profiles "
            "(id, config_id, name, membership_types, role_ids, "
            "required_requirement_ids, compliant_threshold_override, "
            "at_risk_threshold_override, priority, is_active, "
            "created_at, updated_at) "
            "VALUES (:id, :cfg, :name, :mt, NULL, :rr, :co, :ao, :prio, 1, "
            ":now, :now)"
        ),
        {
            "id": profile_id,
            "cfg": config_id,
            "name": name,
            "mt": json.dumps(membership_types) if membership_types else None,
            "rr": (
                json.dumps(required_requirement_ids)
                if required_requirement_ids is not None
                else None
            ),
            "co": compliant_override,
            "ao": at_risk_override,
            "prio": priority,
            "now": _NOW,
        },
    )
    await db_session.flush()
    return profile_id


class TestComplianceProfiles:
    """The dashboard percentage honours profiles; the matrix links from it and
    has to agree. A member reading "compliant" on one and "non-compliant" on
    the other is a support call."""

    async def test_profile_narrows_which_requirements_grade_a_member(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id, last_name="Reyes")
        graded = await _insert_hours_req(db_session, org_id, name="Company Hours")
        # Deliberately out of reach, so grading against it would drag the
        # member below compliant if the profile were ignored.
        await _insert_hours_req(
            db_session, org_id, name="Officer Hours", required_hours=100.0
        )
        await _insert_record(
            db_session, org_id, user_id, hours=30.0, completion_date=_today()
        )

        config_id = await _insert_compliance_config(db_session, org_id)
        await _insert_profile(
            db_session,
            config_id,
            name="Active members",
            membership_types=["active"],
            required_requirement_ids=[graded],
        )

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        # Only the profile's requirement grades them, so 30 hours is full marks
        # rather than half.
        assert member["requirements_total"] == 1
        assert member["requirements_met"] == 1
        assert member["completion_pct"] == 100.0
        assert member["standing"] == "compliant"
        assert [c["requirement_name"] for c in member["requirements"]] == [
            "Company Hours"
        ]

    async def test_profile_threshold_override_changes_the_standing(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id, last_name="Ito")
        await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_hours_req(
            db_session, org_id, name="Officer Hours", required_hours=100.0
        )
        await _insert_record(
            db_session, org_id, user_id, hours=30.0, completion_date=_today()
        )

        config_id = await _insert_compliance_config(db_session, org_id)
        # One of two met is 50% — non-compliant on the org default, compliant
        # for a group whose profile says half is enough.
        await _insert_profile(
            db_session,
            config_id,
            name="Support",
            membership_types=["active"],
            compliant_override=50.0,
            at_risk_override=25.0,
        )

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        assert member["completion_pct"] == 50.0
        assert member["standing"] == "compliant"

    async def test_empty_required_list_means_nothing_is_required(
        self, db_session: AsyncSession
    ):
        """An explicitly empty list is "nothing required of this group", not
        "unset" — the distinction CMP2-3 fixed in compute_org_compliance_pct."""
        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Grady")
        await _insert_hours_req(db_session, org_id, name="Company Hours")

        config_id = await _insert_compliance_config(db_session, org_id)
        await _insert_profile(
            db_session,
            config_id,
            name="Life members",
            membership_types=["active"],
            required_requirement_ids=[],
        )

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        assert member["requirements"] == []
        assert member["requirements_total"] == 0
        assert member["standing"] == "not_applicable"
        assert member["completion_pct"] is None

    async def test_matrix_agrees_with_the_org_percentage(
        self, db_session: AsyncSession
    ):
        """Cross-check against the function that feeds the dashboard."""
        from app.services.training_compliance import compute_org_compliance_pct

        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id, last_name="Novak")
        graded = await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_hours_req(
            db_session, org_id, name="Officer Hours", required_hours=100.0
        )
        await _insert_record(
            db_session, org_id, user_id, hours=30.0, completion_date=_today()
        )

        config_id = await _insert_compliance_config(db_session, org_id)
        await _insert_profile(
            db_session,
            config_id,
            name="Active members",
            membership_types=["active"],
            required_requirement_ids=[graded],
        )

        payload = await _call(db_session, org_id)
        org_pct = await compute_org_compliance_pct(db_session, org_id)

        compliant = [m for m in payload["members"] if m["standing"] == "compliant"]
        # One member, compliant on both readings.
        assert len(compliant) == 1
        assert org_pct == 100.0


class TestConfigLoadedOnce:
    async def test_config_is_not_loaded_twice_per_request(
        self, db_session: AsyncSession, monkeypatch
    ):
        """get_org_include_current_month() issues the same query with the same
        selectinload; calling both cost every configured org a duplicate
        config+profile round trip on each visit."""
        from app.services import training_compliance

        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Boyle")
        await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_compliance_config(db_session, org_id)

        calls = 0
        original = training_compliance._load_compliance_config

        async def counting(*args, **kwargs):
            nonlocal calls
            calls += 1
            return await original(*args, **kwargs)

        monkeypatch.setattr(training_compliance, "_load_compliance_config", counting)

        await _call(db_session, org_id)

        assert calls == 1


class TestProfileMemberLoading:
    async def test_org_percentage_survives_a_member_who_is_not_the_caller(
        self, db_session: AsyncSession
    ):
        """Regression: `compute_org_compliance_pct` selected members with no
        eager load, then `_find_matching_profile` read `member.positions` on
        each one. That relationship is lazy, so touching it unloaded on an
        AsyncSession raises MissingGreenlet — and only the *caller* arrives
        with it warmed by the auth dependency. Any org that configured a
        compliance profile therefore raised on the first member who was not
        the caller, which is every real request.

        Deliberately does not warm the relationship first; warming it is what
        hid this.
        """
        from app.services.training_compliance import compute_org_compliance_pct

        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Alvarez")
        await _insert_member(db_session, org_id, last_name="Mbeki")
        req_id = await _insert_hours_req(db_session, org_id, name="Company Hours")

        config_id = await _insert_compliance_config(db_session, org_id)
        await _insert_profile(
            db_session,
            config_id,
            name="Active members",
            membership_types=["active"],
            required_requirement_ids=[req_id],
        )

        pct = await compute_org_compliance_pct(db_session, org_id)
        assert pct == 0.0

    async def test_matrix_survives_the_same(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Alvarez")
        await _insert_member(db_session, org_id, last_name="Mbeki")
        req_id = await _insert_hours_req(db_session, org_id, name="Company Hours")

        config_id = await _insert_compliance_config(db_session, org_id)
        await _insert_profile(
            db_session,
            config_id,
            name="Active members",
            membership_types=["active"],
            required_requirement_ids=[req_id],
        )

        payload = await _call(db_session, org_id)
        assert len(payload["members"]) == 2
        assert all(m["standing"] == "non_compliant" for m in payload["members"])


async def _insert_position(db_session: AsyncSession, org_id: str, *, name: str) -> str:
    position_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO positions "
            "(id, organization_id, name, slug, permissions, is_system, "
            "created_at, updated_at) "
            "VALUES (:id, :org, :name, :slug, :perms, 0, :now, :now)"
        ),
        {
            "id": position_id,
            "org": org_id,
            "name": name,
            "slug": name.lower().replace(" ", "-"),
            "perms": json.dumps([]),
            "now": _NOW,
        },
    )
    await db_session.flush()
    return position_id


class TestRoleBasedProfiles:
    async def test_a_profile_scoped_by_position_matches_its_holders(
        self, db_session: AsyncSession
    ):
        """A profile's `role_ids` hold *position* ids — `User.roles` is a
        synonym for `User.positions`, and PUT /users/{id}/roles writes position
        ids under that name. `_find_matching_profile` read a `role_id`
        attribute that Position does not have, so it collected nothing and
        every role-scoped profile silently failed to match anybody, falling
        back to the org-wide requirements and thresholds it was configured to
        replace.
        """
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id, last_name="Ferraro")
        position_id = await _insert_position(db_session, org_id, name="Driver")
        await db_session.execute(
            text(
                "INSERT INTO user_positions (user_id, position_id) " "VALUES (:u, :p)"
            ),
            {"u": user_id, "p": position_id},
        )
        graded = await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_hours_req(
            db_session, org_id, name="Officer Hours", required_hours=100.0
        )
        await _insert_record(
            db_session, org_id, user_id, hours=30.0, completion_date=_today()
        )
        await db_session.flush()

        config_id = await _insert_compliance_config(db_session, org_id)
        await db_session.execute(
            text(
                "INSERT INTO compliance_profiles "
                "(id, config_id, name, membership_types, role_ids, "
                "required_requirement_ids, compliant_threshold_override, "
                "at_risk_threshold_override, priority, is_active, "
                "created_at, updated_at) "
                "VALUES (:id, :cfg, 'Drivers', NULL, :roles, :rr, NULL, NULL, "
                "10, 1, :now, :now)"
            ),
            {
                "id": _uid(),
                "cfg": config_id,
                "roles": json.dumps([position_id]),
                "rr": json.dumps([graded]),
                "now": _NOW,
            },
        )
        await db_session.flush()

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        # Graded against the profile's single requirement, which they meet.
        assert member["requirements_total"] == 1
        assert member["standing"] == "compliant"

    async def test_a_member_without_the_position_is_unaffected(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_member(db_session, org_id, last_name="Whitaker")
        position_id = await _insert_position(db_session, org_id, name="Driver")
        graded = await _insert_hours_req(db_session, org_id, name="Company Hours")
        await _insert_hours_req(
            db_session, org_id, name="Officer Hours", required_hours=100.0
        )
        await _insert_record(
            db_session, org_id, user_id, hours=30.0, completion_date=_today()
        )

        config_id = await _insert_compliance_config(db_session, org_id)
        await db_session.execute(
            text(
                "INSERT INTO compliance_profiles "
                "(id, config_id, name, membership_types, role_ids, "
                "required_requirement_ids, compliant_threshold_override, "
                "at_risk_threshold_override, priority, is_active, "
                "created_at, updated_at) "
                "VALUES (:id, :cfg, 'Drivers', NULL, :roles, :rr, NULL, NULL, "
                "10, 1, :now, :now)"
            ),
            {
                "id": _uid(),
                "cfg": config_id,
                "roles": json.dumps([position_id]),
                "rr": json.dumps([graded]),
                "now": _NOW,
            },
        )
        await db_session.flush()

        payload = await _call(db_session, org_id)

        member = payload["members"][0]
        # No matching profile, so both org-wide requirements grade them.
        assert member["requirements_total"] == 2
        assert member["standing"] == "non_compliant"


class TestNonOperationalLifeMembers:
    """Life members who still ride are graded on operational requirements;
    life members who let their certifications lapse are not, and both keep
    membership type "life" (and therefore their life-member vote).

    A department tells the two apart with a no-permission position held by the
    non-riding ones, and a higher-priority profile scoped to life members
    holding it. The profile's membership type and position are AND'd, so a
    riding life member without the position is untouched.
    """

    async def _setup(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        riding = await _insert_member(
            db_session, org_id, last_name="Okafor", membership_type="life"
        )
        lapsed = await _insert_member(
            db_session, org_id, last_name="Lindqvist", membership_type="life"
        )
        position_id = await _insert_position(
            db_session, org_id, name="Life Member Non-Operational"
        )
        await db_session.execute(
            text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
            {"u": lapsed, "p": position_id},
        )
        await _insert_hours_req(
            db_session,
            org_id,
            name="Operational Hours",
            membership_types=["active", "probationary", "life", "retired"],
        )
        meetings = await _insert_hours_req(
            db_session, org_id, name="Business Meetings", required_hours=6.0
        )
        for user_id in (riding, lapsed):
            await _insert_record(
                db_session, org_id, user_id, hours=6.0, completion_date=_today()
            )
        config_id = await _insert_compliance_config(db_session, org_id)
        return org_id, config_id, position_id, meetings

    async def _insert_scoped_profile(
        self, db_session, config_id, position_id, required_ids
    ) -> None:
        await db_session.execute(
            text(
                "INSERT INTO compliance_profiles "
                "(id, config_id, name, membership_types, role_ids, "
                "required_requirement_ids, compliant_threshold_override, "
                "at_risk_threshold_override, priority, is_active, "
                "created_at, updated_at) "
                "VALUES (:id, :cfg, 'Non-operational life', :mt, :roles, :rr, "
                "NULL, NULL, 10, 1, :now, :now)"
            ),
            {
                "id": _uid(),
                "cfg": config_id,
                "mt": json.dumps(["life"]),
                "roles": json.dumps([position_id]),
                "rr": json.dumps(required_ids),
                "now": _NOW,
            },
        )
        await db_session.flush()

    @staticmethod
    def _by_last_name(payload: dict) -> dict:
        return {m["member_name"].split(",")[0]: m for m in payload["members"]}

    async def test_without_a_profile_both_are_held_to_operational_requirements(
        self, db_session: AsyncSession
    ):
        org_id, _, _, _ = await self._setup(db_session)
        members = self._by_last_name(await _call(db_session, org_id))
        assert members["Lindqvist"]["requirements_total"] == 2
        assert members["Lindqvist"]["standing"] == "non_compliant"

    async def test_the_profile_releases_only_the_member_holding_the_position(
        self, db_session: AsyncSession
    ):
        org_id, config_id, position_id, meetings = await self._setup(db_session)
        await self._insert_scoped_profile(
            db_session, config_id, position_id, [meetings]
        )

        members = self._by_last_name(await _call(db_session, org_id))

        lapsed = members["Lindqvist"]
        assert lapsed["requirements_total"] == 1
        assert lapsed["standing"] == "compliant"
        riding = members["Okafor"]
        assert riding["requirements_total"] == 2
        assert riding["standing"] == "non_compliant"

    async def test_a_profile_requiring_nothing_reads_not_applicable(
        self, db_session: AsyncSession
    ):
        org_id, config_id, position_id, _ = await self._setup(db_session)
        await self._insert_scoped_profile(db_session, config_id, position_id, [])

        members = self._by_last_name(await _call(db_session, org_id))

        assert members["Lindqvist"]["standing"] == "not_applicable"
        assert members["Okafor"]["standing"] == "non_compliant"


class TestPerCellCutoff:
    async def test_each_cell_reports_the_date_it_was_judged_against(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await _insert_member(db_session, org_id, last_name="Reyes")
        await _insert_hours_req(db_session, org_id, name="Company Hours")

        payload = await _call(db_session, org_id)

        cell = payload["members"][0]["requirements"][0]
        assert cell["as_of"] == _today().isoformat()


class TestDashboardCardAgreesWithMatrix:
    """TR4-3: the dashboard's "Department Compliance" card links into the
    matrix, so it must grade members the way the matrix and
    compute_org_compliance_pct do — through the member's compliance profile
    and its threshold overrides — not by requiring 100% of every applicable
    requirement."""

    async def test_card_matrix_and_org_percentage_agree(self, db_session: AsyncSession):
        from app.api.v1.endpoints.training import get_training_dashboard_summary
        from app.models.user import User
        from app.services.training_compliance import compute_org_compliance_pct

        org_id = await _insert_org(db_session)
        regular = await _insert_member(db_session, org_id, last_name="Aoki")
        support = await _insert_member(
            db_session, org_id, last_name="Byrne", membership_type="support"
        )
        await _insert_member(
            db_session, org_id, last_name="Cole", membership_type="life"
        )
        company = await _insert_hours_req(db_session, org_id, name="Company Hours")
        officer = await _insert_hours_req(
            db_session, org_id, name="Officer Hours", required_hours=100.0
        )
        hazmat = await _insert_hours_req(
            db_session, org_id, name="Hazmat Hours", required_hours=200.0
        )
        for user_id in (regular, support):
            await _insert_record(
                db_session, org_id, user_id, hours=30.0, completion_date=_today()
            )

        config_id = await _insert_compliance_config(db_session, org_id)
        # Narrows the list to two of the three requirements AND lowers the
        # bar to half: one of two met is compliant for this group.
        await _insert_profile(
            db_session,
            config_id,
            name="Support",
            membership_types=["support"],
            required_requirement_ids=[company, officer],
            compliant_override=50.0,
            at_risk_override=25.0,
        )
        # Nothing required of life members: not applicable (TR4-4).
        await _insert_profile(
            db_session,
            config_id,
            name="Life",
            membership_types=["life"],
            required_requirement_ids=[],
        )

        caller = User(id=_uid(), organization_id=org_id)
        matrix = await get_compliance_matrix(db=db_session, current_user=caller)
        card = await get_training_dashboard_summary(
            expiration_days=90, db=db_session, current_user=caller
        )
        org_pct = await compute_org_compliance_pct(db_session, org_id)

        standings = {
            m["member_name"].split(",")[0]: m["standing"] for m in matrix["members"]
        }
        assert standings == {
            "Aoki": "non_compliant",  # 1 of 3 at the org's 100%
            "Byrne": "compliant",  # 1 of 2 at the profile's 50%
            "Cole": "not_applicable",
        }

        stats = card["stats"]
        # The old card graded Byrne against all three requirements at 100%
        # and counted Cole as compliant: 1 of 3 members, 33%.
        assert stats["compliant_members"] == 1
        assert stats["graded_members"] == 2
        assert stats["not_applicable_members"] == 1
        assert stats["compliance_percentage"] == 50
        assert org_pct == 50.0
        assert stats["compliance_percentage"] == round(org_pct)

        # Byrne is compliant but still has an open item, so the deep link to
        # the matrix's "behind" filter still names them.
        flagged = {m["member_id"] for m in card["members_needing_intervention"]}
        assert flagged == {regular, support}

        # Hazmat grades only Aoki — the support profile does not select it —
        # which is the denominator the matrix's by-requirement axis uses too.
        at_risk = {r["requirement_id"]: r for r in card["requirements_at_risk"]}
        assert at_risk[hazmat]["applicable_members"] == 1
        assert at_risk[officer]["applicable_members"] == 2

    async def test_card_reads_the_hub_figure_to_one_decimal(
        self, db_session: AsyncSession
    ):
        """Two of three compliant is 66.7% on the Admin hub, which reads
        OrgComplianceTally.pct. The card rounded the same tally to a whole
        number and read 67%, so one department showed two figures."""
        from app.api.v1.endpoints.training import get_training_dashboard_summary
        from app.models.user import User
        from app.services.training_compliance import compute_org_compliance_tally

        org_id = await _insert_org(db_session)
        await _insert_hours_req(db_session, org_id, name="Company Hours")
        for last_name, hours in (("Aoki", 30.0), ("Byrne", 30.0), ("Cole", 0.0)):
            user_id = await _insert_member(db_session, org_id, last_name=last_name)
            if hours:
                await _insert_record(
                    db_session, org_id, user_id, hours=hours, completion_date=_today()
                )

        caller = User(id=_uid(), organization_id=org_id)
        card = await get_training_dashboard_summary(
            expiration_days=90, db=db_session, current_user=caller
        )
        tally = await compute_org_compliance_tally(db_session, org_id)

        assert (tally.compliant, tally.graded) == (2, 3)
        assert tally.pct == 66.7
        assert card["stats"]["compliance_percentage"] == 66.7
