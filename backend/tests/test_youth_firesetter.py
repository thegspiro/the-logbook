"""Juvenile firesetter intervention cases (owner decisions, 2026-11-29).

A minimal case behind its own permission; identifying details cleared a set
period after the case closes; counts only on Outreach Impact. Run against real
rows through the endpoints.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import text

from app.api.dependencies import PermissionChecker
from app.api.v1.endpoints import youth_firesetter as endpoints
from app.api.v1.endpoints.dashboard import get_community_engagement
from app.api.v1.endpoints.youth_firesetter import (
    add_session,
    create_case,
    delete_session,
    get_case,
    get_form_options,
    list_cases,
    update_case,
    update_settings,
)
from app.models.user import Organization, User, UserStatus
from app.models.youth_firesetter import YouthFiresetterCase
from app.schemas.youth_firesetter import (
    YouthFiresetterCaseCreate,
    YouthFiresetterCaseUpdate,
    YouthFiresetterSessionCreate,
    YouthFiresetterSettingsUpdate,
)
from app.services.scheduled_tasks import run_youth_firesetter_retention
from app.services.youth_firesetter_service import YouthFiresetterService
from tests.clock_support import reread_each_test

pytestmark = pytest.mark.integration

NEW_YORK = "America/New_York"


def _clock() -> dict[str, Any]:
    now = datetime.now(timezone.utc).replace(microsecond=0)
    today = now.astimezone(ZoneInfo(NEW_YORK)).date()
    return {"NOW": now, "TODAY": today}


NOW, TODAY = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


async def _org(db_session, label):
    org = Organization(
        name=f"{label} FD",
        slug=f"{label.lower()}-{uuid.uuid4().hex[:10]}",
        timezone=NEW_YORK,
        settings={},
    )
    db_session.add(org)
    await db_session.flush()
    users = []
    for i in range(2):
        user = User(
            organization_id=org.id,
            username=f"{label.lower()}{i}-{org.id[:8]}",
            email=f"{label.lower()}{i}-{org.id[:8]}@example.test",
            first_name="Member",
            last_name=str(i),
            status=UserStatus.ACTIVE,
        )
        db_session.add(user)
        users.append(user)
    await db_session.flush()
    return org, users


@pytest.fixture
async def dept(db_session):
    return await _org(db_session, "Yfs")


async def _open(db_session, user, **fields):
    body = YouthFiresetterCaseCreate(
        referred_on=fields.pop("referred_on", TODAY - timedelta(days=30)),
        referral_source=fields.pop("referral_source", "school"),
        **fields,
    )
    return await create_case(body=body, db=db_session, current_user=user)


async def _update(db_session, user, case_id, **fields):
    return await update_case(
        case_id=case_id,
        body=YouthFiresetterCaseUpdate(**fields),
        db=db_session,
        current_user=user,
    )


async def _audit_rows(db_session, event_type):
    return [
        str(data)
        for data in (
            await db_session.execute(
                text("SELECT event_data FROM audit_logs WHERE event_type = :t"),
                {"t": event_type},
            )
        ).scalars()
    ]


class TestRecording:
    async def test_a_case_keeps_its_details_encrypted_and_audits_by_id(
        self, db_session, dept
    ):
        _, (worker, _other) = dept
        case = await _open(
            db_session,
            worker,
            child_first_name="Sam",
            child_age=9,
            guardian_name="Pat Parent",
            guardian_phone="703-555-0100",
            notes="Matches in the garage",
        )

        assert (case.child_first_name, case.child_age, case.status) == (
            "Sam",
            9,
            "open",
        )
        stored = (
            await db_session.execute(
                text(
                    "SELECT child_first_name, guardian_name, child_age FROM "
                    "youth_firesetter_cases WHERE id = :id"
                ),
                {"id": case.id},
            )
        ).one()
        assert "Sam" not in stored[0]
        assert "Pat" not in stored[1]
        assert stored[2].startswith("$gcm")
        created = await _audit_rows(db_session, "youth_firesetter.case_created")
        assert any(case.id in row for row in created)
        assert all("Sam" not in row for row in created)

        await get_case(case_id=case.id, db=db_session, current_user=worker)
        viewed = await _audit_rows(db_session, "youth_firesetter.case_viewed")
        assert any(case.id in row for row in viewed)

    def test_an_age_over_17_or_a_surname_field_is_not_accepted(self):
        with pytest.raises(ValidationError):
            YouthFiresetterCaseCreate(
                referred_on=date(2026, 1, 1), referral_source="school", child_age=18
            )
        assert "child_last_name" not in YouthFiresetterCaseCreate.model_fields
        assert "child_birth_date" not in YouthFiresetterCaseCreate.model_fields

    async def test_an_unknown_code_or_a_future_referral_is_refused(
        self, db_session, dept
    ):
        _, (worker, _other) = dept
        for fields in (
            {"referral_source": "neighbour"},
            {"referred_on_to": "the moon"},
            {"referred_on": TODAY + timedelta(days=1)},
        ):
            with pytest.raises(HTTPException) as caught:
                await _open(db_session, worker, **fields)
            assert caught.value.status_code == 400

    async def test_another_departments_case_reads_as_not_found(self, db_session, dept):
        _, (worker, _other) = dept
        _, (theirs, _x) = await _org(db_session, "Other")
        case = await _open(db_session, theirs, child_first_name="Lee")

        with pytest.raises(HTTPException) as caught:
            await get_case(case_id=case.id, db=db_session, current_user=worker)
        assert caught.value.status_code == 404
        listed = await list_cases(
            status=None, limit=50, offset=0, db=db_session, current_user=worker
        )
        assert listed.items == []


class TestClosing:
    async def test_closing_needs_a_date_and_an_outcome_and_reopening_clears_them(
        self, db_session, dept
    ):
        _, (worker, _other) = dept
        case = await _open(db_session, worker)

        with pytest.raises(HTTPException) as caught:
            await _update(db_session, worker, case.id, status="closed")
        assert caught.value.status_code == 400

        closed = await _update(
            db_session,
            worker,
            case.id,
            status="closed",
            closed_on=TODAY,
            outcome="completed",
            referred_on_to="mental_health",
        )
        assert (closed.status, closed.closed_on, closed.outcome) == (
            "closed",
            TODAY,
            "completed",
        )

        reopened = await _update(db_session, worker, case.id, status="open")
        assert (reopened.closed_on, reopened.outcome) == (None, None)

    async def test_a_case_cannot_close_before_its_referral(self, db_session, dept):
        _, (worker, _other) = dept
        case = await _open(db_session, worker, referred_on=TODAY - timedelta(days=3))
        with pytest.raises(HTTPException) as caught:
            await _update(
                db_session,
                worker,
                case.id,
                status="closed",
                closed_on=TODAY - timedelta(days=10),
                outcome="declined",
            )
        assert caught.value.status_code == 400

    async def test_clearing_a_detail_persists(self, db_session, dept):
        _, (worker, _other) = dept
        case = await _open(db_session, worker, guardian_phone="703-555-0100")
        changed = await _update(db_session, worker, case.id, guardian_phone=None)
        assert changed.guardian_phone is None


class TestSessions:
    async def test_a_session_is_recorded_and_removed(self, db_session, dept):
        _, (worker, colleague) = dept
        case = await _open(db_session, worker)

        with_session = await add_session(
            case_id=case.id,
            body=YouthFiresetterSessionCreate(
                held_on=TODAY - timedelta(days=2), minutes=45, delivered_by=colleague.id
            ),
            db=db_session,
            current_user=worker,
        )
        [session] = with_session.sessions
        assert (session.minutes, session.delivered_by_name) == (45, "Member 1")

        without = await delete_session(
            case_id=case.id, session_id=session.id, db=db_session, current_user=worker
        )
        assert without.sessions == []

    async def test_a_session_by_another_departments_member_or_before_referral_is_refused(
        self, db_session, dept
    ):
        _, (worker, _other) = dept
        _, (theirs, _x) = await _org(db_session, "Other")
        case = await _open(db_session, worker, referred_on=TODAY - timedelta(days=5))
        for body in (
            YouthFiresetterSessionCreate(held_on=TODAY, delivered_by=theirs.id),
            YouthFiresetterSessionCreate(held_on=TODAY - timedelta(days=9)),
            YouthFiresetterSessionCreate(held_on=TODAY + timedelta(days=1)),
        ):
            with pytest.raises(HTTPException) as caught:
                await add_session(
                    case_id=case.id, body=body, db=db_session, current_user=worker
                )
            assert caught.value.status_code == 400


class TestRetention:
    async def _closed(self, db_session, user, days_ago, **fields):
        case = await _open(
            db_session,
            user,
            referred_on=TODAY - timedelta(days=days_ago + 30),
            child_first_name="Sam",
            child_age=9,
            guardian_email="pat@example.test",
            notes="Garage",
            **fields,
        )
        return await _update(
            db_session,
            user,
            case.id,
            status="closed",
            closed_on=TODAY - timedelta(days=days_ago),
            outcome="completed",
        )

    async def test_old_closed_cases_are_cleared_and_open_or_recent_ones_kept(
        self, db_session, dept
    ):
        org, (worker, _other) = dept
        old = await self._closed(db_session, worker, 800)
        recent = await self._closed(db_session, worker, 30)
        still_open = await _open(
            db_session,
            worker,
            referred_on=TODAY - timedelta(days=900),
            child_first_name="Ari",
        )
        service = YouthFiresetterService(db_session)

        assert await service.clear_expired_details(org) == 1

        for case_id, expect_cleared in (
            (old.id, True),
            (recent.id, False),
            (still_open.id, False),
        ):
            row = await db_session.get(YouthFiresetterCase, case_id)
            await db_session.refresh(row)
            assert (row.details_cleared_at is not None) is expect_cleared
            if expect_cleared:
                assert (row.child_first_name, row.child_age, row.notes) == (
                    None,
                    None,
                    None,
                )
                assert (row.referral_source, row.outcome) == ("school", "completed")
        assert await service.clear_expired_details(org) == 0

    async def test_a_cleared_case_takes_no_more_writes(self, db_session, dept):
        org, (worker, _other) = dept
        old = await self._closed(db_session, worker, 800)
        await YouthFiresetterService(db_session).clear_expired_details(org)

        with pytest.raises(HTTPException) as caught:
            await _update(db_session, worker, old.id, child_first_name="Sam")
        assert caught.value.status_code == 400
        with pytest.raises(HTTPException) as caught:
            await add_session(
                case_id=old.id,
                body=YouthFiresetterSessionCreate(held_on=TODAY),
                db=db_session,
                current_user=worker,
            )
        assert caught.value.status_code == 400

    async def test_a_cleared_cases_sessions_cannot_be_deleted(self, db_session, dept):
        org, (worker, _other) = dept
        old = await self._closed(db_session, worker, 800)
        with_session = await add_session(
            case_id=old.id,
            body=YouthFiresetterSessionCreate(held_on=TODAY - timedelta(days=810)),
            db=db_session,
            current_user=worker,
        )
        session_id = with_session.sessions[0].id
        await YouthFiresetterService(db_session).clear_expired_details(org)

        with pytest.raises(HTTPException) as caught:
            await delete_session(
                case_id=old.id,
                session_id=session_id,
                db=db_session,
                current_user=worker,
            )
        assert caught.value.status_code == 400
        case = await YouthFiresetterService(db_session).get(org.id, old.id)
        assert [s.id for s in case.sessions] == [session_id]

    async def test_the_departments_period_is_honoured(self, db_session, dept):
        org, (worker, _other) = dept
        await self._closed(db_session, worker, 60)
        await update_settings(
            body=YouthFiresetterSettingsUpdate(retention_months=1),
            db=db_session,
            current_user=worker,
        )
        await db_session.refresh(org)
        assert await YouthFiresetterService(db_session).clear_expired_details(org) == 1
        options = await get_form_options(db=db_session, current_user=worker)
        assert options.retention_months == 1

    async def test_the_daily_tasks_audit_row_is_committed(self, db_session, dept):
        org, (worker, _other) = dept
        org_id = str(org.id)
        await self._closed(db_session, worker, 800)

        result = await run_youth_firesetter_retention(db_session)
        await db_session.rollback()

        assert result["cases_cleared"] >= 1
        audited = (
            await db_session.execute(
                text(
                    "SELECT COUNT(*) FROM audit_logs WHERE event_type = "
                    "'youth_firesetter_retention' AND event_data LIKE :org"
                ),
                {"org": f"%{org_id}%"},
            )
        ).scalar_one()
        assert audited == 1


class TestOnOutreachImpact:
    async def test_the_report_carries_counts_and_nothing_else(self, db_session, dept):
        org, (worker, _other) = dept
        case = await _open(
            db_session,
            worker,
            referred_on=TODAY,
            child_first_name="Sam",
            guardian_name="Pat Parent",
        )
        await add_session(
            case_id=case.id,
            body=YouthFiresetterSessionCreate(held_on=TODAY),
            db=db_session,
            current_user=worker,
        )
        await _update(
            db_session,
            worker,
            case.id,
            status="closed",
            closed_on=TODAY,
            outcome="completed",
        )

        report = await get_community_engagement(
            period="month", db=db_session, current_user=worker
        )

        assert report.youth_firesetter.current.model_dump() == {
            "referrals": 1,
            "sessions": 1,
            "closed": 1,
        }
        dumped = report.model_dump_json()
        assert "Sam" not in dumped
        assert "Pat Parent" not in dumped


@pytest.mark.parametrize(
    ("path", "method"),
    [
        ("/form-options", "GET"),
        ("/cases", "GET"),
        ("/cases", "POST"),
        ("/cases/{case_id}", "GET"),
        ("/cases/{case_id}", "PATCH"),
        ("/cases/{case_id}", "DELETE"),
        ("/cases/{case_id}/sessions", "POST"),
        ("/cases/{case_id}/sessions/{session_id}", "DELETE"),
        ("/settings", "GET"),
        ("/settings", "PUT"),
    ],
)
def test_every_route_needs_the_youth_firesetter_permission(path, method):
    route = next(
        r
        for r in endpoints.router.routes
        if getattr(r, "path", None) == path and method in getattr(r, "methods", ())
    )
    [checker] = [
        d.call
        for d in route.dependant.dependencies
        if isinstance(d.call, PermissionChecker)
    ]
    assert checker.required_permissions == ["youth_firesetter.manage"]


class TestTheDatesOfACase:
    async def _refused(self, change) -> str:
        with pytest.raises(HTTPException) as refused:
            await change
        assert refused.value.status_code == 400
        return str(refused.value.detail)

    async def test_it_cannot_close_in_the_future(self, db_session, dept):
        """The details are cleared a set period after the close date."""
        _, (worker, _other) = dept
        case = await _open(db_session, worker)

        reason = await self._refused(
            _update(
                db_session,
                worker,
                case.id,
                status="closed",
                outcome="completed",
                closed_on=TODAY + timedelta(days=1),
            )
        )

        assert "cannot close in the future" in reason

    async def test_the_referral_date_cannot_be_cleared(self, db_session, dept):
        _, (worker, _other) = dept
        case = await _open(db_session, worker)

        reason = await self._refused(
            _update(db_session, worker, case.id, referred_on=None)
        )

        assert "date of the referral" in reason

    async def test_the_referral_cannot_move_past_a_session(self, db_session, dept):
        _, (worker, _other) = dept
        case = await _open(db_session, worker)
        await add_session(
            case_id=case.id,
            body=YouthFiresetterSessionCreate(held_on=TODAY - timedelta(days=10)),
            db=db_session,
            current_user=worker,
        )

        reason = await self._refused(
            _update(db_session, worker, case.id, referred_on=TODAY - timedelta(days=5))
        )

        assert "after a recorded session" in reason
