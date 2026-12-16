"""The reporting-lines org chart, drawn from ``member_supervisor_assignments``.

The chart reads "today" exactly as crew access and approvals do, so most of
this runs against MySQL with dated rows around today. ``members_in_loops`` is
pure and tested without a database.
"""

import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from app.models.member_supervisor import MemberSupervisorAssignment
from app.models.user import Organization, User, UserStatus
from app.services.member_supervisor_service import (
    MemberSupervisorService,
    members_in_loops,
)
from app.utils.org_timezone import org_today


async def _org(db):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Reporting Lines Department",
        slug=f"rl-{uuid.uuid4().hex[:8]}",
        organization_type="fire_department",
        # UTC, so the department's today is the date the fixtures expect.
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    return org


async def _user(db, org, last, *, status=UserStatus.ACTIVE, deleted=False):
    name = f"u{uuid.uuid4().hex[:8]}"
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=name,
        email=f"{name}@rl.test",
        first_name="Test",
        last_name=last,
        password_hash="x",
        status=status,
    )
    db.add(user)
    await db.flush()
    if deleted:
        await db.execute(
            text("UPDATE users SET deleted_at = NOW() WHERE id = :id"), {"id": user.id}
        )
    return user


async def _assign(db, org, member, supervisor, starts_on, ends_on=None):
    """A row written directly, as one recorded before a rule existed would be."""
    db.add(
        MemberSupervisorAssignment(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            member_id=member.id,
            supervisor_id=supervisor.id if supervisor else None,
            starts_on=starts_on,
            ends_on=ends_on,
        )
    )
    await db.flush()


def _by_name(lines):
    return {line.member.last_name: line for line in lines}


@pytest.mark.unit
class TestMembersInLoops:
    def test_a_plain_tree_has_no_loop(self):
        assert members_in_loops({"b": "a", "c": "a", "d": "b"}) == set()

    def test_a_two_member_loop(self):
        assert members_in_loops({"a": "b", "b": "a"}) == {"a", "b"}

    def test_reporting_into_a_loop_is_not_being_on_it(self):
        links = {"a": "b", "b": "c", "c": "a", "d": "a", "e": "d"}
        assert members_in_loops(links) == {"a", "b", "c"}

    def test_two_separate_loops(self):
        links = {"a": "b", "b": "a", "x": "y", "y": "z", "z": "x", "k": "m"}
        assert members_in_loops(links) == {"a", "b", "x", "y", "z"}


@pytest.mark.integration
class TestReportingLines:
    async def test_today_lines_with_ended_and_future_rows_ignored(self, db_session):
        org = await _org(db_session)
        today = org_today(org)
        chief = await _user(db_session, org, "Chief")
        captain = await _user(db_session, org, "Captain")
        firefighter = await _user(db_session, org, "Firefighter")
        former = await _user(db_session, org, "Formerly")
        upcoming = await _user(db_session, org, "Upcoming")
        loner = await _user(db_session, org, "Loner")

        await _assign(db_session, org, captain, chief, today - timedelta(days=30))
        await _assign(db_session, org, firefighter, captain, today)
        # Ended yesterday: no line today.
        await _assign(
            db_session,
            org,
            former,
            chief,
            today - timedelta(days=10),
            today - timedelta(days=1),
        )
        # Starts tomorrow: no line yet.
        await _assign(db_session, org, upcoming, chief, today + timedelta(days=1))

        as_of, lines = await MemberSupervisorService(db_session).reporting_lines(org.id)
        assert as_of == today
        rows = _by_name(lines)
        assert [line.member.last_name for line in lines] == [
            "Captain",
            "Chief",
            "Firefighter",
            "Formerly",
            "Loner",
            "Upcoming",
        ]
        assert rows["Captain"].supervisor_id == chief.id
        assert rows["Captain"].supervised_since == today - timedelta(days=30)
        assert rows["Firefighter"].supervisor_id == captain.id
        assert rows["Firefighter"].supervised_since == today
        for last in ("Chief", "Formerly", "Upcoming", "Loner"):
            assert rows[last].supervisor_id is None
            assert rows[last].supervised_since is None
            assert rows[last].supervisor_not_current is False
            assert rows[last].in_loop is False
        assert loner.id not in {line.supervisor_id for line in lines}

    async def test_former_members_are_left_out_and_flagged(self, db_session):
        org = await _org(db_session)
        today = org_today(org)
        dropped = await _user(
            db_session, org, "Dropped", status=UserStatus.DROPPED_VOLUNTARY
        )
        deleted = await _user(db_session, org, "Deleted", deleted=True)
        probationary = await _user(
            db_session, org, "Probie", status=UserStatus.PROBATIONARY
        )
        under_dropped = await _user(db_session, org, "UnderDropped")
        under_deleted = await _user(db_session, org, "UnderDeleted")
        orphaned = await _user(db_session, org, "Orphaned")
        under_probie = await _user(db_session, org, "UnderProbie")

        start = today - timedelta(days=5)
        await _assign(db_session, org, under_dropped, dropped, start)
        await _assign(db_session, org, under_deleted, deleted, start)
        # A hard-deleted supervisor leaves the row naming nobody (SET NULL).
        await _assign(db_session, org, orphaned, None, start)
        # Probationary is a current member (pitfall #32).
        await _assign(db_session, org, under_probie, probationary, start)
        # A dropped member's own row does not put them on the chart.
        await _assign(db_session, org, dropped, probationary, start)

        _, lines = await MemberSupervisorService(db_session).reporting_lines(org.id)
        rows = _by_name(lines)
        assert "Dropped" not in rows
        assert "Deleted" not in rows
        for last in ("UnderDropped", "UnderDeleted", "Orphaned"):
            assert rows[last].supervisor_id is None
            assert rows[last].supervisor_not_current is True
        assert rows["UnderProbie"].supervisor_id == probationary.id
        assert rows["UnderProbie"].supervisor_not_current is False
        assert {line.supervisor_id for line in lines} - {None} == {probationary.id}

    async def test_a_loop_recorded_before_the_rule_is_flagged(self, db_session):
        org = await _org(db_session)
        today = org_today(org)
        alpha = await _user(db_session, org, "Alpha")
        bravo = await _user(db_session, org, "Bravo")
        charlie = await _user(db_session, org, "Charlie")
        start = today - timedelta(days=3)
        await _assign(db_session, org, alpha, bravo, start)
        await _assign(db_session, org, bravo, alpha, start)
        await _assign(db_session, org, charlie, alpha, start)

        _, lines = await MemberSupervisorService(db_session).reporting_lines(org.id)
        rows = _by_name(lines)
        assert rows["Alpha"].in_loop
        assert rows["Bravo"].in_loop
        assert not rows["Charlie"].in_loop
        assert rows["Charlie"].supervisor_id == alpha.id

    async def test_another_department_is_never_read(self, db_session):
        org = await _org(db_session)
        other = await _org(db_session)
        today = org_today(org)
        mine = await _user(db_session, org, "Mine")
        theirs = await _user(db_session, other, "Theirs")
        their_boss = await _user(db_session, other, "TheirBoss")
        await _assign(db_session, other, theirs, their_boss, today)

        _, lines = await MemberSupervisorService(db_session).reporting_lines(org.id)
        assert [line.member.id for line in lines] == [mine.id]


@pytest.mark.integration
class TestReportingLinesEndpoint:
    async def test_response_shape(self, db_session):
        from app.api.v1.endpoints import member_supervisors as ep

        org = await _org(db_session)
        today = org_today(org)
        chief = await _user(db_session, org, "Chief")
        captain = await _user(db_session, org, "Captain")
        await _assign(db_session, org, captain, chief, today - timedelta(days=2))
        caller = SimpleNamespace(id=chief.id, organization_id=org.id)

        result = await ep.list_reporting_lines(db=db_session, current_user=caller)
        assert result.as_of == today
        assert [(m.name, m.supervisor_id) for m in result.members] == [
            ("Test Captain", chief.id),
            ("Test Chief", None),
        ]
        assert result.members[0].supervised_since == today - timedelta(days=2)


@pytest.mark.unit
class TestReportingLinesPermission:
    def test_the_route_requires_members_manage_alone(self):
        from app.api.dependencies import PermissionChecker
        from app.api.v1.endpoints import member_supervisors as ep

        route = next(
            r
            for r in ep.router.routes
            if getattr(r, "path", None) == "/reporting-lines"
        )
        checkers = [
            d.call
            for d in route.dependant.dependencies
            if isinstance(d.call, PermissionChecker)
        ]
        assert len(checkers) == 1
        assert checkers[0].required_permissions == ["members.manage"]
